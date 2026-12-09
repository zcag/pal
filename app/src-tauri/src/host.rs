//! The extension host: one long-lived Bun process speaking newline-delimited
//! JSON over stdio. Requests carry an id and get a oneshot; notifications
//! (no id) feed the index (`crate::index::on_notification`) and go to the
//! webview as `pal://host` events; an exit restarts it. The host asks back
//! the same way: a line with an id and a `core/...` method is a request for
//! a core capability (`crate::bridge`), answered on its stdin.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{oneshot, watch, Mutex as AsyncMutex};

use crate::{events, lock};

pub(crate) const REPO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
/// The sidecar's file name next to our executable (`bundle.externalBin`): not
/// `bun`, which the .deb would install as /usr/bin/bun over the user's own.
const SIDECAR: &str = "pal-bun";
/// Between a host exit and the respawn, doubled for each exit in a row up
/// to [`RESTART_MAX`] (a host that cannot start, or one extension crashing
/// it on load, must not respawn Bun and reload everything twice a second
/// for good), and back to this once a host stayed up [`RESTART_SETTLED`].
const RESTART_DELAY: Duration = Duration::from_millis(500);
const RESTART_MAX: Duration = Duration::from_secs(30);
const RESTART_SETTLED: Duration = Duration::from_secs(60);
/// A hung extension must not hang a keystroke or a pick for good; long
/// enough for a `list` that shells out (`scripts` runs `gh`), and the
/// write of the request counts too, since a host that stopped reading
/// fills its pipe.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// A `reload` waits for the load itself: the host gives an extension's
/// import 10 s (`LOAD_TIMEOUT_MS`), then its instances start.
const RELOAD_TIMEOUT: Duration = Duration::from_secs(30);
/// How long `stop` waits for the host to exit on EOF before quitting
/// anyway: an extension's own shutdown (a file flush) gets this long.
const STOP_TIMEOUT: Duration = Duration::from_secs(2);
/// A core call the host made is logged from this long: the ones worth a
/// look (a window list, a scan), not the settings reads.
const SLOW_CALL: Duration = Duration::from_millis(10);
/// What a request gets while the host is down (between an exit and the
/// respawn, or during "Reload Extensions"): the panel's "Failed" toast
/// shows it, so it says what to do.
pub const HOST_DOWN: &str = "the extension host is restarting; try again in a moment";
/// What a request in flight gets when the host exits under it.
pub const HOST_EXITED: &str = "the extension host exited before it answered; try again in a moment";

type Reply = oneshot::Sender<Result<Value, String>>;

/// The answer to `reload` (`Reloaded` in sdk/src/protocol.ts): whether the
/// name loaded (a `multi` one: any instance), the load's error, the root
/// it came from, and whether it is turned off.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize)]
pub struct Reloaded {
    pub loaded: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub root: Option<String>,
    #[serde(default)]
    pub disabled: bool,
}

/// Where the host and its extensions come from, decided once at start.
///
/// The bun binary is the sidecar next to our executable (tauri-build copies
/// `binaries/pal-bun-<triple>` there in dev too), else `bun` on PATH. A debug
/// build prefers PATH: tauri-build recopies the sidecar on every build and
/// macOS spends ~600 ms verifying a fresh binary on its first exec. The host
/// script and the bundled extensions are the repo's own files in a debug
/// build (so edits reload live) and the resource tree staged by
/// `scripts/build-extensions.sh` otherwise; a release binary run from the
/// repo, without that tree, falls back to the repo. The roots are
/// [`roots`]: a later root's extension replaces an earlier one's by name.
#[derive(Debug)]
struct Layout {
    bun: PathBuf,
    host: PathBuf,
    roots: Vec<PathBuf>,
}

/// The bun that runs the host and installs an extension's dependencies
/// (`pal_core::extensions`): needs no app handle, so the CLI resolves it too.
pub(crate) fn bun() -> PathBuf {
    // Through the link too (`~/.local/bin/pal`): the sidecar is beside the real binary.
    let sidecar = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.canonicalize().ok())
        .and_then(|exe| exe.parent().map(|d| d.join(SIDECAR)))
        .filter(|p| p.is_file());
    let on_path = std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join("bun")).find(|b| b.is_file()));
    if cfg!(debug_assertions) { on_path.or(sidecar) } else { sidecar.or(on_path) }.unwrap_or_else(|| PathBuf::from("bun"))
}

/// Where the host script and the bundled extensions are: the staged
/// resource tree in a release build that has one, the repo otherwise
/// (`Layout`). `resource_dir` is tauri's, which the CLI resolves without
/// an app handle.
pub(crate) fn base(resource_dir: Option<PathBuf>) -> PathBuf {
    match (cfg!(debug_assertions), resource_dir.filter(|d| d.join("host/src/host.ts").is_file())) {
        (false, Some(dir)) => dir,
        _ => PathBuf::from(REPO),
    }
}

/// The app's resources, also when it was started through the link (a CLI
/// command run while no pal was up becomes the app): without the fallback
/// such an app takes the build machine's checkout for its host.
pub(crate) fn resources(app: &AppHandle) -> Option<PathBuf> {
    app.path().resource_dir().ok().or_else(resource_dir_through_link)
}

/// The bundle's resources when pal runs through a symlink (`~/.local/bin/pal`
/// -> `pal.app/Contents/MacOS/pal`): Tauri refuses to resolve the starting
/// binary through a link on macOS, so its `resource_dir` fails there and the
/// CLI's store commands would take the bundle for a checkout. Only paths are
/// read from it; nothing is relaunched.
pub(crate) fn resource_dir_through_link() -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    Some(exe.parent()?.parent()?.join("Resources"))
}

/// Whether the extensions come from a checkout (a debug build, or a
/// release binary run from the repo): a dev layout, where the checkouts'
/// extensions win over the store's.
pub(crate) fn dev_layout(base: &Path) -> bool {
    base == Path::new(REPO)
}

/// Where the extensions that come with pal are: the bundle's
/// `extensions/`, or in a dev layout the extension repos' checkouts
/// (`../pal-extensions`, `../pal-games` or `PAL_EXTENSION_REPOS`,
/// `pal_core::extensions::dev`), every extension in them.
pub(crate) fn bundled_roots(base: &Path) -> Vec<PathBuf> {
    if dev_layout(base) {
        pal_core::extensions::dev::repos(base).into_iter().map(|r| r.dir).collect()
    } else {
        vec![base.join("extensions")]
    }
}

/// The roots in load order, a later one winning a name: the bundled ones,
/// the store (`<data dir>/extensions`, `pal_core::extensions::Store`), then
/// every `general.extension_dirs` entry. In a dev layout the checkouts come
/// after the store, so a registry build installed there never shadows the
/// file being edited.
pub(crate) fn roots(bundled: Vec<PathBuf>, store: &Path, extra: Vec<PathBuf>, dev: bool) -> Vec<PathBuf> {
    let mut roots = vec![store.to_path_buf()];
    if dev {
        roots.extend(bundled);
    } else {
        roots.splice(0..0, bundled);
    }
    roots.extend(extra);
    roots
}

/// What the store's rules and the update check need to know of the other
/// roots (`pal_core::updates::Inputs`): the bundled extensions with their
/// builds, and the names a local root provides. In a dev layout every name
/// in the checkouts is local: edits there are never shadowed by a registry
/// build nor updated from one.
pub(crate) fn store_inputs(base: &Path, config: &pal_core::config::Config) -> pal_core::updates::Inputs {
    let names_in = |dir: &Path| -> Vec<String> {
        std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().join("pal.json").is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect()
    };
    let bundled = bundled_roots(base).iter().rev().flat_map(|r| pal_core::updates::bundled_builds(r)).collect::<std::collections::BTreeMap<_, _>>();
    let mut local: std::collections::BTreeSet<String> = config.general.extension_dirs().iter().flat_map(|d| names_in(d)).collect();
    if dev_layout(base) {
        local.extend(bundled.keys().cloned());
    }
    pal_core::updates::Inputs { bundled, local }
}

/// The extension operations (`pal_core::manage`) for the running app.
pub(crate) fn manager(app: &AppHandle) -> pal_core::manage::Manager {
    let inputs = store_inputs(&base(resources(app)), &crate::settings::config(app));
    pal_core::manage::Manager::new(crate::settings::file(app), inputs)
}

impl Layout {
    fn resolve(app: &AppHandle) -> Layout {
        let bun = bun();
        let base = base(resources(app));
        let store = pal_core::extensions::Store::locate();
        // There before the host starts, so the host links the SDK into it
        // (`linkApi`) before anything there imports `@zcag/pal`: Bun keeps a
        // failed package lookup for the life of the process, and the first
        // install (reloaded, not restarted) would never load.
        if let Err(e) = std::fs::create_dir_all(store.dir()) {
            eprintln!("host	store dir	{}	{e}", store.dir().display());
        }
        let roots = roots(bundled_roots(&base), store.dir(), crate::settings::config(app).general.extension_dirs(), dev_layout(&base));
        Layout { bun, host: base.join("host/src/host.ts"), roots }
    }
}

pub struct Host {
    app: AppHandle,
    next_id: AtomicU64,
    stdin: AsyncMutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<u64, Reply>>,
    /// Last spawn, the origin of the timing lines.
    started: Mutex<Instant>,
    /// Set by `stop`: the loop in `start` then ends instead of respawning.
    stopping: AtomicBool,
    /// Set by `restart`: an exit asked for, respawned without the crash backoff.
    restarting: AtomicBool,
    /// Whether a host process is up; `stop` waits for it to go down.
    alive: watch::Sender<bool>,
}

impl Host {
    pub fn start(app: &AppHandle) {
        let host = Arc::new(Host {
            app: app.clone(),
            next_id: AtomicU64::new(1),
            stdin: AsyncMutex::new(None),
            pending: Mutex::new(HashMap::new()),
            started: Mutex::new(Instant::now()),
            stopping: AtomicBool::new(false),
            restarting: AtomicBool::new(false),
            alive: watch::Sender::new(false),
        });
        app.manage(host.clone());
        tauri::async_runtime::spawn(async move {
            let mut delay = RESTART_DELAY;
            loop {
                let ran = Instant::now();
                match host.run_once().await {
                    Ok(status) => eprintln!("host\texit\t{status}"),
                    Err(e) => eprintln!("host\tspawn failed\t{e}"),
                }
                host.fail_pending(HOST_EXITED);
                events::emit(&host.app, events::HOST, json!({ "method": "host/exit" }));
                if host.stopping.load(Ordering::SeqCst) {
                    return;
                }
                if ran.elapsed() >= RESTART_SETTLED || host.restarting.swap(false, Ordering::SeqCst) {
                    delay = RESTART_DELAY;
                }
                eprintln!("host\trespawn in\t{:.1}s", delay.as_secs_f64());
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(RESTART_MAX);
            }
        });
    }

    pub fn uptime_ms(&self) -> f64 {
        lock(&self.started).elapsed().as_secs_f64() * 1000.0
    }

    /// Spawns the host and pumps its stdout until it exits.
    async fn run_once(self: &Arc<Self>) -> std::io::Result<std::process::ExitStatus> {
        let t0 = Instant::now();
        *lock(&self.started) = t0;
        let layout = Layout::resolve(&self.app);
        eprintln!("host\tspawn\t{} {} {}\t{:.1}ms since start", layout.bun.display(), layout.host.display(), layout.roots.iter().map(|r| r.display().to_string()).collect::<Vec<_>>().join(" "), crate::since_start_ms());
        // Without --no-install Bun fetches any unresolved bare import from npm
        // at load time; an extension's typo would pull arbitrary code.
        // Bun's own CA list leaves out certificates only the OS trusts (a
        // self-hosted or company CA); --use-system-ca reads the OS store.
        let mut child = Command::new(&layout.bun)
            .arg("--use-system-ca")
            .arg("run")
            .arg("--no-install")
            .arg(&layout.host)
            .args(&layout.roots)
            .current_dir(layout.host.parent().unwrap_or(Path::new("/")))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        // A `stop` that landed while spawning: drop the stdin now (EOF at
        // once) instead of installing it after `stop` cleared the slot, or
        // `stop` waits its whole timeout for an EOF that never comes.
        let stdin = child.stdin.take().filter(|_| !self.stopping.load(Ordering::SeqCst));
        *self.stdin.lock().await = stdin;
        self.alive.send_replace(true);
        let mut lines = BufReader::new(child.stdout.take().expect("stdout is piped")).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut msg = match serde_json::from_str::<Value>(&line) {
                Ok(msg) => msg,
                Err(e) => {
                    eprintln!("host\tunreadable line\t{e}\t{}", line.chars().take(120).collect::<String>());
                    continue;
                }
            };
            // With a method it is the host speaking (a request when it has an
            // id, a notification otherwise); without one, a reply to ours.
            // The payload is moved out, not cloned: a listing is megabytes.
            let (id, method) = (msg.get("id").and_then(Value::as_u64), msg.get("method").and_then(Value::as_str).map(str::to_string));
            match (id, method) {
                (Some(id), Some(method)) => self.serve(id, method, msg["params"].take()),
                (Some(id), None) => {
                    let reply = lock(&self.pending).remove(&id);
                    if let Some(tx) = reply {
                        let _ = tx.send(match msg.get("error") {
                            Some(e) => Err(e.as_str().unwrap_or("error").to_string()),
                            None => Ok(msg["result"].take()),
                        });
                    }
                }
                (None, Some(method)) => {
                    if method == "host/ready" {
                        eprintln!("host\tready\t{:.1}ms\t{:.1}ms since start", t0.elapsed().as_secs_f64() * 1000.0, crate::since_start_ms());
                    }
                    crate::index::on_notification(&self.app, self, &method, &msg["params"]);
                    events::emit(&self.app, events::HOST, msg);
                }
                (None, None) => {}
            }
        }
        *self.stdin.lock().await = None;
        let status = child.wait().await;
        self.alive.send_replace(false);
        status
    }

    /// A host request for a core capability: runs off this task (the reader
    /// must keep draining stdout) and writes the reply back. Logged when it
    /// failed or took [`SLOW_CALL`] or longer: every extension reads its
    /// settings at load, and sixty `core/settings.get 0.05ms` lines buried
    /// the first run's log.
    fn serve(self: &Arc<Self>, id: u64, method: String, params: Value) {
        let host = self.clone();
        tauri::async_runtime::spawn(async move {
            let t0 = Instant::now();
            let app = host.app.clone();
            let m = method.clone();
            let r = tauri::async_runtime::spawn_blocking(move || crate::bridge::call(&app, &m, params))
                .await
                .unwrap_or_else(|e| Err(format!("core handler panicked: {e}")));
            let took = t0.elapsed();
            if r.is_err() || took >= SLOW_CALL {
                eprintln!("core\t{method}\t{:.2}ms{}", took.as_secs_f64() * 1000.0, r.as_ref().err().map(|e| format!("\t{e}")).unwrap_or_default());
            }
            let reply = match r {
                Ok(result) => json!({ "id": id, "result": result }),
                Err(error) => json!({ "id": id, "error": error }),
            };
            if let Err(e) = host.write_line(&reply).await {
                eprintln!("core\t{method}\treply failed\t{e}");
            }
        });
    }

    async fn write_line(&self, msg: &Value) -> Result<(), String> {
        let line = format!("{msg}\n");
        let mut stdin = self.stdin.lock().await;
        let stdin = stdin.as_mut().ok_or(HOST_DOWN)?;
        stdin.write_all(line.as_bytes()).await.map_err(|e| e.to_string())
    }

    fn fail_pending(&self, why: &str) {
        for (_, tx) in lock(&self.pending).drain() {
            let _ = tx.send(Err(why.to_string()));
        }
    }

    /// A notification to the host: no id, no reply (`settings/changed`).
    pub async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.write_line(&json!({ "method": method, "params": params })).await
    }

    /// Ends the running host: closing its stdin is its exit signal, and the
    /// loop in `start` spawns a fresh one after `RESTART_DELAY`.
    pub async fn restart(&self) {
        self.restarting.store(true, Ordering::SeqCst);
        *self.stdin.lock().await = None;
    }

    /// Ends the host for good (quit): EOF on its stdin, no respawn, and
    /// waits up to [`STOP_TIMEOUT`] for it to exit so its own shutdown (an
    /// extension flushing a file) is not cut short by ours.
    pub async fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        *self.stdin.lock().await = None;
        let mut alive = self.alive.subscribe();
        let t0 = Instant::now();
        let down = tokio::time::timeout(STOP_TIMEOUT, alive.wait_for(|up| !up)).await.is_ok();
        if down {
            eprintln!("host\tstopped\t{:.1}ms", t0.elapsed().as_secs_f64() * 1000.0);
        } else {
            eprintln!("host\tstop timed out\tafter {STOP_TIMEOUT:?}; exiting anyway");
        }
    }

    /// One request, its reply or the first of: a write that fails (host
    /// down), the host exiting (`fail_pending`), [`REQUEST_TIMEOUT`].
    pub async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        self.request_within(method, params, REQUEST_TIMEOUT).await
    }

    /// `reload {extension}` (host.ts): the host reads `name` from disk
    /// again now and answers once that load is done. Sent right after a
    /// store swap: the host's watcher then skips the same change.
    pub async fn reload(&self, name: &str) -> Result<Reloaded, String> {
        let v = self.request_within("reload", json!({ "extension": name }), RELOAD_TIMEOUT).await?;
        serde_json::from_value(v).map_err(|e| format!("reload {name}: {e}"))
    }

    pub(crate) async fn request_within(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(id, tx);
        let exchange = async {
            self.write_line(&json!({ "id": id, "method": method, "params": params })).await?;
            rx.await.unwrap_or_else(|_| Err("host dropped request".into()))
        };
        let r = tokio::time::timeout(timeout, exchange).await.unwrap_or_else(|_| Err(format!("the host did not answer {method} within {} s", timeout.as_secs())));
        if r.is_err() {
            lock(&self.pending).remove(&id);
        }
        r
    }
}

#[tauri::command]
pub async fn host_request(
    host: tauri::State<'_, Arc<Host>>,
    caller: crate::remote::Caller,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let t0 = Instant::now();
    let mut params = params.unwrap_or(Value::Null);
    // A streaming list (`stream: n`, the page's request number) is told where its partials go: this window, that request.
    if method == "list" {
        if let Some(n) = params.get("stream").filter(|n| n.is_u64()).cloned() {
            params["stream"] = json!({ "window": caller.label(), "n": n });
        }
    }
    // From the bar popover or the sidebar, a listing or a tree is drawn compact (`Ctx.compact`); the pick's flag is set in index.rs.
    if crate::views::is_compact(caller.label()) && matches!(method.as_str(), "list" | "view") {
        if let Value::Object(o) = &mut params {
            o.insert("compact".into(), Value::Bool(true));
        }
    }
    let r = host.request(&method, params).await;
    eprintln!("host\t{method}\t{:.2}ms{}", t0.elapsed().as_secs_f64() * 1000.0, r.as_ref().err().map(|e| format!("\t{e}")).unwrap_or_default());
    r
}

/// `core/list.partial {stream: {window, n}, items}` (bridge.rs): a
/// streaming list's early rows, to the page that asked (`host_request`
/// named the window); the page knows the request by `n`.
pub fn partial(app: &AppHandle, func: &str, params: Value) -> Result<Value, String> {
    if func != "partial" {
        return Err(format!("unknown list function {func}"));
    }
    let window = params["stream"]["window"].as_str().ok_or("list.partial: no stream")?;
    events::emit_to(app, window, events::PARTIAL, json!({ "n": params["stream"]["n"], "items": params["items"] }));
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_repo_wins_over_the_store_in_a_dev_layout_only() {
        let (base, store, extra) = (Path::new("/app"), Path::new("/data/pal/extensions"), vec![PathBuf::from("/dots/pal")]);
        assert_eq!(bundled_roots(base), [PathBuf::from("/app/extensions")]);
        assert_eq!(roots(bundled_roots(base), store, extra.clone(), false), [PathBuf::from("/app/extensions"), store.into(), extra[0].clone()], "release: bundled, store, extension_dirs");
        let checkouts = vec![PathBuf::from("/src/pal-extensions"), PathBuf::from("/src/pal-games")];
        assert_eq!(roots(checkouts.clone(), store, extra.clone(), true), [store.into(), checkouts[0].clone(), checkouts[1].clone(), extra[0].clone()], "dev: the checkouts after the store");
        assert!(dev_layout(Path::new(REPO)) && !dev_layout(base));
    }

    #[test]
    fn a_reload_answer_reads_with_or_without_its_optionals() {
        let r: Reloaded = serde_json::from_value(json!({ "loaded": false, "root": "/r", "disabled": true })).unwrap();
        assert_eq!(r, Reloaded { loaded: false, error: None, root: Some("/r".into()), disabled: true });
        let r: Reloaded = serde_json::from_value(json!({ "loaded": false, "error": "boom" })).unwrap();
        assert_eq!(r.error.as_deref(), Some("boom"));
    }
}
