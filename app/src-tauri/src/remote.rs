//! pal's UI served to a browser on another device (docs/design/remote.md).
//! With `[remote] enabled` an HTTP server on `[remote] port` serves the
//! frontend from the shell's own assets, `icon://` and `ext://` as the
//! `/__icon/` and `/__ext/` routes through the same handlers, and the IPC
//! socket at `/__pal/ws`. A call on the socket goes to the command handlers
//! through Tauri's own entry point (`Webview::on_message`) on the panel's
//! webview, with the connection's label in a header that [`Caller`] reads;
//! events reach the socket through `events::emit`/`emit_to`. A connection's
//! label is `remote:<id>:<page>`, chosen by the page (app/src/remote.ts).

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{CallbackFn, CommandArg, CommandItem, InvokeBody, InvokeError, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::mpsc;

use crate::lock;

/// What every remote label starts with.
pub const PREFIX: &str = "remote:";
/// The header a remote call carries its connection's label in.
const CALLER_HEADER: &str = "x-pal-caller";
/// The cookie a token sign-in is kept in.
const COOKIE: &str = "pal_token";
/// The pages a connection may stand for: the panel, the bar popover, Settings.
const PAGES: [&str; 3] = ["main", "bar", "settings"];

/// The page a remote label stands for (`main`, `bar`, `settings`), or
/// `None` for a local window's label.
pub fn page_of(label: &str) -> Option<&str> {
    let rest = label.strip_prefix(PREFIX)?;
    let (_, page) = rest.split_once(':')?;
    PAGES.contains(&page).then_some(page)
}

pub fn is_remote(label: &str) -> bool {
    page_of(label).is_some()
}

/// Which page called a command: the calling window's label, or a remote
/// connection's (docs/design/remote.md, "Callers"). Commands that care
/// which page called take this instead of `tauri::Window`.
pub struct Caller(pub String);

impl Caller {
    pub fn label(&self) -> &str {
        &self.0
    }
}

impl<'de, R: Runtime> CommandArg<'de, R> for Caller {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        let remote = command.message.headers().get(CALLER_HEADER).and_then(|v| v.to_str().ok()).filter(|l| connected(l));
        Ok(Caller(remote.map_or_else(|| command.message.webview_ref().window_ref().label().to_string(), str::to_string)))
    }
}

// ---- connections ---------------------------------------------------------

struct Conn {
    /// Which socket holds the label: a page that reconnects takes it over
    /// while its old socket may still be closing.
    gen: u64,
    tx: mpsc::UnboundedSender<Message>,
    events: HashSet<String>,
    /// The page is too narrow for the panel's own layout (a phone): its
    /// views and lists are drawn compact, as in the bar popover.
    compact: bool,
    /// The page is in the Android app, which takes a paste (phone.ts `replace`).
    phone: bool,
}

#[derive(Default)]
struct Conns(Mutex<HashMap<String, Conn>>);

static CONNS: std::sync::OnceLock<Conns> = std::sync::OnceLock::new();

fn conns() -> &'static Conns {
    CONNS.get_or_init(Conns::default)
}

fn connected(label: &str) -> bool {
    lock(&conns().0).contains_key(label)
}

/// Whether the remote page `label` asked for compact views (`views::is_compact`).
pub fn compact(label: &str) -> bool {
    lock(&conns().0).get(label).is_some_and(|c| c.compact)
}

/// Whether the remote page `label` is in the Android app.
pub fn phone(label: &str) -> bool {
    lock(&conns().0).get(label).is_some_and(|c| c.phone)
}

/// An event to every connection listening for it (`target: None`), or to
/// the one connection `target` names. Called by `events::emit`/`emit_to`;
/// the payload is serialised once, and only when someone listens.
pub fn send<S: Serialize>(event: &str, target: Option<&str>, payload: &S) {
    send_where(event, target, payload, |label| target.is_none_or(|t| t == label));
}

/// An event to every connected home page (`main`) listening for it: what
/// no page asked for (a HUD line from a link or a timer) is shown once per
/// device, not again in a bar sheet open over it.
pub fn send_home<S: Serialize>(event: &str, payload: &S) {
    send_where(event, None, payload, |label| page_of(label) == Some("main"));
}

fn send_where<S: Serialize>(event: &str, target: Option<&str>, payload: &S, to: impl Fn(&str) -> bool) {
    let conns = lock(&conns().0);
    let wants = |(label, c): &(&String, &Conn)| c.events.contains(event) && to(label);
    if !conns.iter().any(|e| wants(&e)) {
        return;
    }
    let Ok(payload) = serde_json::to_value(payload) else { return };
    let text = json!({ "event": event, "target": target, "payload": payload }).to_string();
    for (_, c) in conns.iter().filter(wants) {
        let _ = c.tx.send(Message::Text(text.clone().into()));
    }
}

/// Every page's socket closed; each page's own loop then forgets it.
fn close_all() {
    for c in lock(&conns().0).values() {
        let _ = c.tx.send(Message::Close(None));
    }
}

/// Whether any page is connected, or a phone's widget just asked: the bar's `web` target draws while one is.
pub fn any_connected() -> bool {
    !lock(&conns().0).is_empty() || GLANCED.load(Ordering::Relaxed)
}

/// A widget is being drawn with no page open (`draw_a_while`).
static GLANCED: AtomicBool = AtomicBool::new(false);

/// The bar's items rendering for a widget that asks while nothing shows them: started, given a moment, and stopped again a little later unless a page came.
pub async fn draw_a_while(app: &AppHandle) {
    if crate::bar::SUPPORTED || any_connected() {
        return;
    }
    GLANCED.store(true, Ordering::Relaxed);
    crate::bar::on_pages(app, true);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(crate::phone::DRAW_FOR).await;
        GLANCED.store(false, Ordering::Relaxed);
        if !any_connected() {
            crate::bar::on_pages(&app, false);
        }
    });
    tokio::time::sleep(crate::phone::DRAW_IN).await;
}

/// Which build of the frontend is served: its index names every other file by hash, but the embed module, which other sites load by name.
fn build(app: &AppHandle) -> &'static str {
    static BUILD: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BUILD.get_or_init(|| {
        use sha2::Digest;
        let mut h = sha2::Sha256::new();
        for path in ["/index.html", "/__pal/embed.js"] {
            h.update(frontend(app, path).map(|(_, b)| b).unwrap_or_default());
        }
        h.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect()
    })
}

// ---- the server ----------------------------------------------------------

/// The running server: its port and the task serving it.
#[derive(Default)]
pub struct Server(Mutex<Option<(u16, tauri::async_runtime::JoinHandle<()>)>>);

#[derive(Clone)]
struct Ctx {
    app: AppHandle,
}

pub fn install(app: &AppHandle) {
    app.manage(Server::default());
    apply(app, &crate::settings::config(app).remote);
}

pub fn apply_config(app: &AppHandle, prev: &pal_core::config::Config, next: &pal_core::config::Config) {
    if prev.remote.enabled != next.remote.enabled || prev.remote.port != next.remote.port {
        apply(app, &next.remote);
    }
}

fn apply(app: &AppHandle, remote: &pal_core::config::Remote) {
    let server = app.state::<Server>();
    let mut running = lock(&server.0);
    if let Some((port, task)) = running.take() {
        task.abort();
        close_all();
        eprintln!("remote\tstopped\t:{port}");
    }
    if !remote.enabled {
        return;
    }
    let port = remote.port;
    let ctx = Ctx { app: app.clone() };
    let router = Router::new()
        .route("/__pal/ws", get(socket))
        .route("/__icon/{*rest}", get(icon))
        .route("/__ext/{*rest}", get(ext))
        .route("/__pal/web.js", get(web_module))
        .route("/__pal/embed.js", get(embed_module))
        .route("/__pal/embed.json", get(embed_site))
        .route("/__pal/cards.json", get(cards))
        .route("/__pal/run", axum::routing::post(run_link))
        .route("/__pal/{*rest}", get(kit))
        .route("/app", get(|| async { crate::phone::page() }))
        .route("/app/{name}", get(app_file))
        .fallback(get(asset))
        .with_state(ctx);
    let task = tauri::async_runtime::spawn(async move {
        let addr = SocketAddr::from(([0, 0, 0, 0], port));
        match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => {
                eprintln!("remote\tserving\t:{port}");
                if let Err(e) = axum::serve(l, router.into_make_service_with_connect_info::<SocketAddr>()).await {
                    eprintln!("remote\tstopped\t:{port}\t{e}");
                }
            }
            Err(e) => eprintln!("remote\tcannot listen\t:{port}\t{e}"),
        }
    });
    *running = Some((port, task));
}

// ---- auth ----------------------------------------------------------------

#[derive(Deserialize)]
struct Auth {
    token: Option<String>,
    embed: Option<String>,
}

/// Whether the request may in: with the token (the query's, else the
/// cookie's), or from one of the user's own tailnet devices when the page
/// is named for this machine. This machine is no exception: a reverse proxy
/// on it would let anyone in as loopback. Behind a proxy in
/// `[remote] trusted_proxies` the device is the last `X-Forwarded-For` hop.
async fn allowed(app: &AppHandle, peer: IpAddr, headers: &HeaderMap, query: Option<&str>) -> bool {
    let token = token(app);
    let remote = crate::settings::config(app).remote;
    let given = query.map(str::to_string).or_else(|| cookie(headers));
    let known = |g: &str| eq(g.as_bytes(), token.as_bytes()) || embed_origins(&remote.embed_origins).any(|o| eq(g.as_bytes(), embed_token(&token, &o).as_bytes()));
    if !token.is_empty() && given.as_deref().is_some_and(known) {
        return true;
    }
    named_for_us(headers) && tailnet::own(proxy::client(&remote.trusted_proxies, peer, headers).await).await
}

/// Whether the page's host could be this machine's own name: an address, a
/// bare hostname, a tailnet or a `.lan` name. A page on another site that
/// rebinds its own name to this machine sends that name, and trust by
/// address must not let it in.
fn named_for_us(headers: &HeaderMap) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|h| h.to_str().ok()) else { return false };
    let host = host.rsplit_once(':').filter(|(_, p)| p.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(h, _)| h).trim_matches(['[', ']']).to_ascii_lowercase();
    host.parse::<IpAddr>().is_ok() || !host.contains('.') || host.ends_with(".ts.net") || host.ends_with(".lan")
}

/// Whether a browser says another site's page opened this socket (`Origin`
/// not the page's own host): a socket a foreign page opens carries the
/// device's address, which proves the device, not the page. Only the socket
/// asks: a game's sandboxed frame loads its files as `Origin: null`.
fn from_another_site(headers: &HeaderMap) -> bool {
    let (Some(origin), Some(host)) = (headers.get(header::ORIGIN).and_then(|h| h.to_str().ok()), headers.get(header::HOST).and_then(|h| h.to_str().ok())) else { return false };
    url::Url::parse(origin).ok().is_none_or(|u| u.host_str().map(|h| u.port().map_or(h.to_string(), |p| format!("{h}:{p}"))).as_deref() != Some(host))
}

mod proxy {
    use std::net::IpAddr;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use axum::http::HeaderMap;

    static CONTAINERS: Mutex<Option<(Instant, Vec<IpAddr>)>> = Mutex::new(None);

    /// The device behind `peer`: the last `X-Forwarded-For` hop when `peer`
    /// is a trusted proxy (an address, a CIDR, or `docker:<container>`),
    /// else `peer`.
    pub async fn client(trusted: &[String], peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        if !trusts(trusted, peer).await {
            return peer;
        }
        headers.get("x-forwarded-for").and_then(|h| h.to_str().ok()).and_then(|v| v.rsplit(',').next()).and_then(|ip| ip.trim().parse().ok()).unwrap_or(peer)
    }

    async fn trusts(trusted: &[String], ip: IpAddr) -> bool {
        if trusted.iter().any(|t| t.parse::<IpAddr>().is_ok_and(|a| a == ip) || cidr(t, ip)) {
            return true;
        }
        let names: Vec<&str> = trusted.iter().filter_map(|t| t.strip_prefix("docker:")).collect();
        !names.is_empty() && containers(&names).await.contains(&ip)
    }

    fn cidr(spec: &str, ip: IpAddr) -> bool {
        let Some((net, bits)) = spec.split_once('/') else { return false };
        let (Ok(net), Ok(bits)) = (net.parse::<IpAddr>(), bits.parse::<u32>()) else { return false };
        match (net, ip) {
            (IpAddr::V4(n), IpAddr::V4(i)) if bits <= 32 => bits == 0 || (u32::from(n) ^ u32::from(i)) >> (32 - bits) == 0,
            (IpAddr::V6(n), IpAddr::V6(i)) if bits <= 128 => bits == 0 || (u128::from(n) ^ u128::from(i)) >> (128 - bits) == 0,
            _ => false,
        }
    }

    /// The containers' addresses (`docker inspect`), looked up again after a minute.
    async fn containers(names: &[&str]) -> Vec<IpAddr> {
        if let Some((_, ips)) = crate::lock(&CONTAINERS).as_ref().filter(|(at, _)| at.elapsed() < Duration::from_secs(60)) {
            return ips.clone();
        }
        let out = tokio::process::Command::new("docker").args(["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}"]).args(names).output().await;
        let ips: Vec<IpAddr> = out.ok().map(|o| String::from_utf8_lossy(&o.stdout).split_whitespace().filter_map(|s| s.parse().ok()).collect()).unwrap_or_default();
        *crate::lock(&CONTAINERS) = Some((Instant::now(), ips.clone()));
        ips
    }

    #[cfg(test)]
    #[test]
    fn a_cidr_holds_its_addresses() {
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert!(cidr("172.18.0.0/16", ip("172.18.4.2")));
        assert!(!cidr("172.18.0.0/16", ip("172.19.0.2")));
        assert!(cidr("10.0.0.5/32", ip("10.0.0.5")));
        assert!(!cidr("10.0.0.0/8", ip("::1")));
    }
}

fn cookie(headers: &HeaderMap) -> Option<String> {
    let named = |c: &str, name: &str| c.strip_prefix(name).and_then(|v| v.strip_prefix('=')).map(str::to_string);
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|c| named(c.trim(), COOKIE).or_else(|| named(c.trim(), EMBED_COOKIE)))
}

// ---- other sites' pages ----------------------------------------------------

/// The cookie a page framed by another site keeps its token in: partitioned
/// by that site, the one kind a browser keeps for a third-party frame.
const EMBED_COOKIE: &str = "pal_embed";

/// The origins allowed to frame the pages (`[remote] embed_origins`), each
/// as `scheme://host[:port]`; anything that does not parse as one is
/// dropped, so nothing in the list can add to the header it goes in.
fn embed_origins(list: &[String]) -> impl Iterator<Item = String> + '_ {
    list.iter().filter_map(|o| origin_of(o))
}

/// Who may frame the pages: pal's own (a bar item's sheet) and the allowed origins.
fn frame_ancestors(list: &[String]) -> String {
    std::iter::once("frame-ancestors 'self'".to_string()).chain(embed_origins(list)).collect::<Vec<_>>().join(" ")
}

/// An allowed origin's own token: the token and the origin hashed, so a
/// site holds a key no other was given, removing the origin revokes it and
/// Replace changes it with the token.
fn embed_token(token: &str, origin: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(format!("pal-embed\n{token}\n{origin}")).iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Constant-time equality, so the token is not read off the answer's timing.
fn eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// Where the token is kept: pal's data folder, readable by the user alone.
fn token_file(app: &AppHandle) -> std::path::PathBuf {
    crate::welcome::data_dir(app).join("remote-token")
}

/// The token, made on first use.
fn token(app: &AppHandle) -> String {
    match std::fs::read_to_string(token_file(app)) {
        Ok(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => replace_token(app).unwrap_or_default(),
    }
}

/// A fresh token (two v4 uuids, 244 random bits), written with mode 0600.
fn replace_token(app: &AppHandle) -> Result<String, String> {
    let t = uuid::Uuid::new_v4().simple().to_string() + &uuid::Uuid::new_v4().simple().to_string();
    let path = token_file(app);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    std::io::Write::write_all(&mut o.open(&path).map_err(|e| e.to_string())?, t.as_bytes()).map_err(|e| e.to_string())?;
    Ok(t)
}

const SIGN_IN: &str = "<!doctype html><meta name=viewport content=\"width=device-width\"><title>pal</title><body style=\"font:16px system-ui;padding:2rem;max-width:30rem;margin:auto\"><h1>pal</h1><p>This page needs the token from Settings › General › Remote on the machine pal runs on.</p><form><input name=token placeholder=Token autofocus style=\"font:inherit;width:100%;padding:.5rem\"></form>";

mod tailnet {
    use std::collections::HashMap;
    use std::net::IpAddr;
    use std::sync::Mutex;

    use serde_json::Value;

    static SEEN: Mutex<Option<HashMap<IpAddr, bool>>> = Mutex::new(None);

    /// Whether `peer` is a device of the tailnet user this machine belongs
    /// to (`tailscale whois`), remembered per address for the run.
    pub async fn own(peer: IpAddr) -> bool {
        if let Some(&known) = crate::lock(&SEEN).get_or_insert_with(HashMap::new).get(&peer) {
            return known;
        }
        let ok = check(peer).await.unwrap_or(false);
        crate::lock(&SEEN).get_or_insert_with(HashMap::new).insert(peer, ok);
        ok
    }

    async fn json(args: &[&str]) -> Option<Value> {
        let out = tokio::process::Command::new("tailscale").args(args).output().await.ok()?;
        out.status.success().then(|| serde_json::from_slice(&out.stdout).ok()).flatten()
    }

    async fn check(peer: IpAddr) -> Option<bool> {
        let me = json(&["status", "--json"]).await?;
        let my_user = me["Self"]["UserID"].as_u64()?;
        let who = json(&["whois", "--json", &peer.to_string()]).await?;
        Some(who["UserProfile"]["ID"].as_u64() == Some(my_user) || who["Node"]["User"].as_u64() == Some(my_user))
    }
}

// ---- routes --------------------------------------------------------------

/// The answer to a request that may not in.
type Refusal = Box<Response>;

async fn gate(ctx: &Ctx, peer: SocketAddr, headers: &HeaderMap, token: Option<&str>) -> Result<(), Refusal> {
    if allowed(&ctx.app, peer.ip(), headers, token).await {
        return Ok(());
    }
    Err(Box::new((StatusCode::UNAUTHORIZED, [(header::CONTENT_TYPE, "text/html; charset=utf-8")], SIGN_IN).into_response()))
}

/// A response that sets the cookie when the request signed in with `?token=`.
/// An embed (`?embed`, framed by another site) keeps it partitioned instead.
fn remember(mut r: Response, token: Option<&str>, embed: bool) -> Response {
    if let Some(t) = token {
        let c = if embed { format!("{EMBED_COOKIE}={t}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None; Partitioned") } else { format!("{COOKIE}={t}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict") };
        if let Ok(v) = HeaderValue::from_str(&c) {
            r.headers_mut().append(header::SET_COOKIE, v);
        }
    }
    r
}

/// Every page and its refusal say who may frame them (`frame_ancestors`).
async fn asset(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Query(auth): Query<Auth>, uri: Uri) -> Response {
    let mut r = match gate(&ctx, peer, &headers, auth.token.as_deref()).await {
        Err(r) => *r,
        Ok(()) => {
            let path = match uri.path() {
                "/" => "/index.html",
                p => p,
            };
            let r = match frontend(&ctx.app, path) {
                Some((mime, bytes)) => ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, cache_of(path).to_string())], bytes).into_response(),
                None => StatusCode::NOT_FOUND.into_response(),
            };
            remember(r, auth.token.as_deref(), auth.embed.is_some())
        }
    };
    if let Ok(v) = HeaderValue::from_str(&frame_ancestors(&crate::settings::config(&ctx.app).remote.embed_origins)) {
        r.headers_mut().insert(header::CONTENT_SECURITY_POLICY, v);
    }
    r
}

/// How long a browser keeps a file: one named by its hash for good, the index never.
fn cache_of(path: &str) -> &'static str {
    match path {
        "/index.html" => "no-cache",
        p if p.starts_with("/assets/") => "max-age=31536000, immutable",
        _ => "max-age=3600",
    }
}

/// A file of the frontend: the shell's embedded assets in a release build,
/// `app/dist` on disk in a dev one (which loads its pages from Vite).
fn frontend(app: &AppHandle, path: &str) -> Option<(String, Vec<u8>)> {
    if let Some(a) = app.asset_resolver().get(path.to_string()) {
        return Some((a.mime_type, a.bytes));
    }
    let rel = path.trim_start_matches('/');
    if rel.split('/').any(|s| s == "..") {
        return None;
    }
    let file = std::path::Path::new(crate::host::REPO).join("app/dist").join(rel);
    let bytes = std::fs::read(&file).ok()?;
    let mime = match file.extension().and_then(|e| e.to_str()).unwrap_or_default() {
        "html" => "text/html",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "json" | "webmanifest" => "application/json",
        _ => "application/octet-stream",
    };
    Some((mime.to_string(), bytes))
}

/// `/__icon/<rest>` and `/__ext/<rest>` as the scheme `icon://localhost/<rest>`
/// or `ext://localhost/<rest>` answers them.
/// The request a scheme handler takes for `/<prefix>/<rest>`: `<to><rest>`.
async fn scheme(ctx: &Ctx, peer: SocketAddr, headers: &HeaderMap, uri: &Uri, prefix: &str, to: &str) -> Result<tauri::http::Request<Vec<u8>>, Refusal> {
    gate(ctx, peer, headers, None).await?;
    let rest = uri.path_and_query().map_or("", |p| p.as_str()).trim_start_matches(prefix);
    tauri::http::Request::builder().uri(format!("{to}{rest}")).body(Vec::new()).map_err(|_| Box::new(StatusCode::BAD_REQUEST.into_response()))
}

/// `ext://`'s form with the extension as the first segment (`surface::target`).
const EXT_BASE: &str = "http://ext.localhost/";

/// A surface's answer with its CSP naming the page's real origin: the
/// frame is sandboxed, so `'self'` matches nothing and the origin is
/// spelled out, which over HTTP is this server's (`surface::csp`).
fn surface_response(r: tauri::http::Response<Vec<u8>>, headers: &HeaderMap) -> Response {
    let mut r = convert(r);
    let proto = headers.get("x-forwarded-proto").and_then(|h| h.to_str().ok()).unwrap_or("http");
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or_default();
    let csp = r.headers().get(header::CONTENT_SECURITY_POLICY).and_then(|v| v.to_str().ok()).map(|v| v.replace(EXT_BASE.trim_end_matches('/'), &format!("{proto}://{host}")));
    if let Some(v) = csp.and_then(|v| HeaderValue::from_str(&v).ok()) {
        r.headers_mut().insert(header::CONTENT_SECURITY_POLICY, v);
    }
    r
}

fn convert(r: tauri::http::Response<Vec<u8>>) -> Response {
    let (parts, body) = r.into_parts();
    Response::from_parts(parts, axum::body::Body::from(body))
}

async fn icon(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, uri: Uri) -> Response {
    match scheme(&ctx, peer, &headers, &uri, "/__icon/", "icon://localhost/").await {
        Ok(req) => {
            let app = ctx.app.clone();
            tauri::async_runtime::spawn_blocking(move || convert(crate::icon::respond(&app, &req))).await.unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Err(r) => *r,
    }
}

/// `/__ext/<extension>/<path>`: an extension's surface files. Over HTTP every
/// surface shares this origin, so a page's `/__ext/<name>/` of a required
/// extension reaches it by name like any other.
async fn ext(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, uri: Uri) -> Response {
    match scheme(&ctx, peer, &headers, &uri, "/__ext/", EXT_BASE).await {
        Ok(req) => surface_response(crate::surface::respond(&ctx.app, &req).await, &headers),
        Err(r) => *r,
    }
}

/// `/__pal/web.js`: `@zcag/pal-web`'s elements as one module (app/vite.web.config.ts),
/// so a site imports the copy that matches the pal it frames. The public
/// package, so no sign-in; readable cross-origin by an allowed site (`import()`).
async fn web_module(State(ctx): State<Ctx>, headers: HeaderMap) -> Response {
    let allowed = allowed_origin(&crate::settings::config(&ctx.app).remote.embed_origins, &headers);
    module(&ctx.app, "/__pal/web.js", allowed)
}

/// `/__pal/embed.js`: pal on a page with one tag (`@zcag/pal-web/embed`). Any
/// site may load it, so one not yet allowed can ask (`embed_site`); it draws
/// nothing until pal says the site is allowed.
async fn embed_module(State(ctx): State<Ctx>) -> Response {
    module(&ctx.app, "/__pal/embed.js", Some("*".into()))
}

fn module(app: &AppHandle, path: &str, cors: Option<String>) -> Response {
    let Some((_, bytes)) = frontend(app, path) else { return StatusCode::NOT_FOUND.into_response() };
    let mut r = ([(header::CONTENT_TYPE, "text/javascript"), (header::CACHE_CONTROL, "no-cache")], bytes).into_response();
    if let Some(v) = cors.and_then(|o| HeaderValue::from_str(&o).ok()) {
        r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
    }
    r.headers_mut().insert(header::VARY, HeaderValue::from_static("Origin"));
    r
}

/// The request's `Origin` when it is one of `[remote] embed_origins`.
fn allowed_origin(list: &[String], headers: &HeaderMap) -> Option<String> {
    let origin = headers.get(header::ORIGIN)?.to_str().ok()?;
    embed_origins(list).find(|o| o == origin)
}

/// What `/__pal/embed.json` tells the page that loaded `embed.js`.
#[derive(Serialize, Debug, PartialEq)]
struct Site {
    /// The site is in `[remote] embed_origins`.
    allowed: bool,
    /// This device gets in (its tailnet, or the site's token), so the frames will not ask to sign in.
    signed: bool,
    /// The bar items hidden on this site unless the device picked its own (`[remote] embed_bar_hide`).
    #[serde(skip_serializing_if = "Option::is_none")]
    hide: Option<Vec<String>>,
    /// The pages this pal serves (`build`), for a page left open to see it was updated.
    #[serde(skip_serializing_if = "Option::is_none")]
    build: Option<&'static str>,
}

/// `/__pal/embed.json`: whether the asking site may show pal, and this
/// device with it. A site neither allowed nor turned down is listed in
/// Settings to allow or deny (`remote_embed_answer`); it learns no more than no.
async fn embed_site(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Query(auth): Query<Auth>) -> Response {
    let remote = crate::settings::config(&ctx.app).remote;
    let origin = headers.get(header::ORIGIN).and_then(|h| h.to_str().ok()).and_then(origin_of);
    let site = match origin.as_deref().filter(|o| embed_origins(&remote.embed_origins).any(|a| &a == o)) {
        Some(o) => {
            let signed = allowed(&ctx.app, peer.ip(), &headers, auth.token.as_deref()).await;
            Site { allowed: true, signed, hide: Some(bar_hide(&remote, o)), build: signed.then(|| build(&ctx.app)) }
        }
        None => {
            if let Some(o) = origin.filter(|o| !embed_origins(&remote.embed_denied).any(|d| &d == o)) {
                ask(&ctx.app, o);
            }
            Site { allowed: false, signed: false, hide: None, build: None }
        }
    };
    let mut r = ([(header::CACHE_CONTROL, "no-store")], axum::Json(site)).into_response();
    if let Some(v) = headers.get(header::ORIGIN).cloned() {
        r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
    }
    r.headers_mut().insert(header::VARY, HeaderValue::from_static("Origin"));
    r
}

/// `scheme://host[:port]` of an `Origin` or an address someone typed; `None` for anything else.
fn origin_of(s: &str) -> Option<String> {
    url::Url::parse(s.trim()).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some()).map(|u| u.origin().ascii_serialization())
}

/// The site's default hidden bar items, its entry found however it was spelled.
fn bar_hide(remote: &pal_core::config::Remote, origin: &str) -> Vec<String> {
    remote.embed_bar_hide.iter().find(|(o, _)| origin_of(o).as_deref() == Some(origin)).map(|(_, keys)| keys.clone()).unwrap_or_default()
}

/// The sites that asked to show pal since it started and were not answered; a handful at most.
static PENDING: Mutex<Vec<String>> = Mutex::new(Vec::new());
const PENDING_MAX: usize = 8;

fn ask(app: &AppHandle, origin: String) {
    let mut pending = lock(&PENDING);
    if pending.contains(&origin) || pending.len() >= PENDING_MAX {
        return;
    }
    eprintln!("remote\tasks to show pal\t{origin}");
    pending.push(origin);
    drop(pending);
    crate::events::emit(app, crate::events::REMOTE, ());
}

/// Settings' Allow or Deny for a site that asked (or one turned down before):
/// allowed, it joins `embed_origins` and leaves `embed_denied`; denied, the other way round.
#[tauri::command(async)]
pub fn remote_embed_answer(app: AppHandle, origin: String, allow: bool) -> Result<Status, String> {
    let origin = origin_of(&origin).ok_or_else(|| format!("{origin}: not a site address"))?;
    let remote = crate::settings::config(&app).remote;
    let without = |list: &[String]| list.iter().filter(|o| origin_of(o).as_deref() != Some(&origin)).cloned().collect::<Vec<_>>();
    let (allowed, denied) = (without(&remote.embed_origins), without(&remote.embed_denied));
    let (mut to, from, key_to, key_from) = if allow { (allowed, denied, "remote.embed_origins", "remote.embed_denied") } else { (denied, allowed, "remote.embed_denied", "remote.embed_origins") };
    to.push(origin.clone());
    let list = |l: Vec<String>| (!l.is_empty()).then(|| json!(l));
    crate::settings::write(&app, key_to, list(to))?;
    crate::settings::write(&app, key_from, list(from))?;
    lock(&PENDING).retain(|o| o != &origin);
    crate::events::emit(&app, crate::events::REMOTE, ());
    Ok(remote_status(app))
}

/// `/app/<name>`: the Android app's own files (phone.rs).
async fn app_file(State(ctx): State<Ctx>, Path(name): Path<String>) -> Response {
    crate::phone::file(&ctx.app, &name).await
}

/// `/__pal/cards.json`: the Android app's widget (phone.rs).
async fn cards(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Query(of): Query<Of>) -> Response {
    match gate(&ctx, peer, &headers, None).await {
        Ok(()) => crate::phone::cards(&ctx.app, &headers, of.keys.map(|k| k.split(',').map(str::to_string).collect())).await,
        Err(r) => *r,
    }
}

#[derive(Deserialize)]
struct Of {
    keys: Option<String>,
}

/// `POST /__pal/run`: a link a tile or a home screen icon runs (phone.rs); the body is the link.
async fn run_link(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, link: String) -> Response {
    if from_another_site(&headers) {
        return (StatusCode::FORBIDDEN, "another site's page").into_response();
    }
    match gate(&ctx, peer, &headers, None).await {
        Ok(()) => crate::phone::run(&ctx.app, &link).await,
        Err(r) => *r,
    }
}

/// `/__pal/<path>`: the surface kit, which a surface page asks for at its
/// origin's root (`/__pal/surface.js`, `/__pal/tokens.css`).
async fn kit(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, uri: Uri) -> Response {
    match scheme(&ctx, peer, &headers, &uri, "/", EXT_BASE).await {
        Ok(req) => surface_response(crate::surface::respond(&ctx.app, &req).await, &headers),
        Err(r) => *r,
    }
}

// ---- the socket ----------------------------------------------------------

#[derive(Deserialize)]
struct Join {
    label: String,
    token: Option<String>,
}

/// A label a page may take: `remote:<id>:<page>`, the id a short run of
/// letters and digits.
fn valid_label(label: &str) -> bool {
    let Some(rest) = label.strip_prefix(PREFIX) else { return false };
    let Some((id, _)) = rest.split_once(':') else { return false };
    page_of(label).is_some() && (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

async fn socket(State(ctx): State<Ctx>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Query(join): Query<Join>, ws: WebSocketUpgrade) -> Response {
    if from_another_site(&headers) {
        return (StatusCode::FORBIDDEN, "another site's page").into_response();
    }
    if let Err(r) = gate(&ctx, peer, &headers, join.token.as_deref()).await {
        return *r;
    }
    if !valid_label(&join.label) {
        return (StatusCode::BAD_REQUEST, "bad label").into_response();
    }
    ws.on_upgrade(move |s| serve(ctx.app, join.label, s))
}

/// What a page sends: a call, an event it now listens to or no longer
/// does, or an event it emits (the confirm card's reply).
#[derive(Deserialize)]
#[serde(untagged)]
enum Incoming {
    Call { id: u64, cmd: String, #[serde(default)] args: Value },
    Listen { listen: String },
    Unlisten { unlisten: String },
    Visible { visible: bool },
    Compact { compact: bool },
    Phone { phone: bool },
    Emit { emit: String, #[serde(default)] payload: Value },
}

async fn serve(app: AppHandle, label: String, socket: WebSocket) {
    use futures_util::{SinkExt, StreamExt};
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let gen = GEN.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let first = {
        let mut conns = lock(&conns().0);
        conns.insert(label.clone(), Conn { gen, tx: tx.clone(), events: HashSet::new(), compact: false, phone: false });
        conns.len() == 1
    };
    eprintln!("remote\tconnected\t{label}");
    if first {
        crate::bar::on_pages(&app, true);
    }
    let _ = tx.send(Message::Text(json!({ "event": "pal://build", "payload": build(&app) }).to_string().into()));
    crate::views::set_visible(&app, &label, true, false);
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(m).await.is_err() {
                break;
            }
        }
    });
    while let Some(Ok(msg)) = stream.next().await {
        let Message::Text(text) = msg else { continue };
        match serde_json::from_str::<Incoming>(&text) {
            Ok(Incoming::Call { id, cmd, args }) => {
                let (app, label, tx) = (app.clone(), label.clone(), tx.clone());
                tauri::async_runtime::spawn(async move {
                    let reply = match call(&app, &label, cmd, args).await {
                        Ok(v) => json!({ "id": id, "ok": v }),
                        Err(e) => json!({ "id": id, "err": e }),
                    };
                    let _ = tx.send(Message::Text(reply.to_string().into()));
                });
            }
            Ok(Incoming::Listen { listen }) => {
                if let Some(c) = lock(&conns().0).get_mut(&label) {
                    c.events.insert(listen);
                }
            }
            Ok(Incoming::Unlisten { unlisten }) => {
                if let Some(c) = lock(&conns().0).get_mut(&label) {
                    c.events.remove(&unlisten);
                }
            }
            Ok(Incoming::Visible { visible }) => crate::views::set_visible(&app, &label, visible, false),
            Ok(Incoming::Compact { compact }) => {
                if let Some(c) = lock(&conns().0).get_mut(&label) {
                    c.compact = compact;
                }
            }
            Ok(Incoming::Phone { phone }) => {
                if let Some(c) = lock(&conns().0).get_mut(&label) {
                    c.phone = phone;
                }
            }
            Ok(Incoming::Emit { emit, payload }) if emit.starts_with("pal://") => {
                let _ = app.emit(&emit, payload);
            }
            Ok(Incoming::Emit { emit, .. }) => eprintln!("remote\trefused emit\t{label}\t{emit}"),
            Err(e) => eprintln!("remote\tbad message\t{label}\t{e}"),
        }
    }
    let (ours, last) = {
        let mut conns = lock(&conns().0);
        let ours = conns.get(&label).is_some_and(|c| c.gen == gen);
        if ours {
            conns.remove(&label);
        }
        (ours, conns.is_empty())
    };
    writer.abort();
    if !ours {
        return eprintln!("remote\treconnected\t{label}");
    }
    crate::views::report_gone(&app, &label);
    crate::bar::popover::on_page_gone(&app, &label);
    if last {
        crate::bar::on_pages(&app, false);
    }
    eprintln!("remote\tdisconnected\t{label}");
}

/// One call, through the command handlers the pages' `invoke` reaches:
/// `Webview::on_message` on the panel's webview, the request's url the
/// webview's own (a local origin, so the same access as the panel), the
/// caller's label in its headers. Plugin commands are the page's own
/// business (app/src/remote.ts answers them) and are refused here.
async fn call(app: &AppHandle, label: &str, cmd: String, args: Value) -> Result<Value, Value> {
    if cmd.starts_with("plugin:") {
        return Err(Value::String(format!("{cmd} is not served to a remote page")));
    }
    let webview = app.get_webview_window(crate::WINDOW).ok_or_else(|| Value::String("the panel's webview is not there".into()))?;
    let url = webview.url().map_err(|e| Value::String(e.to_string()))?;
    let mut headers = tauri::http::HeaderMap::new();
    headers.insert(CALLER_HEADER, tauri::http::HeaderValue::from_str(label).map_err(|e| Value::String(e.to_string()))?);
    let request = InvokeRequest { cmd, callback: CallbackFn(0), error: CallbackFn(1), url, body: InvokeBody::Json(args), headers, invoke_key: app.invoke_key().to_string() };
    let (tx, rx) = tokio::sync::oneshot::channel();
    let responder = Box::new(move |_: tauri::Webview, _: String, response: InvokeResponse, _: CallbackFn, _: CallbackFn| {
        let _ = tx.send(response);
    });
    app.run_on_main_thread(move || webview.on_message(request, responder)).map_err(|e| Value::String(e.to_string()))?;
    match rx.await.map_err(|_| Value::String("the command did not answer".into()))? {
        InvokeResponse::Ok(InvokeResponseBody::Json(s)) => Ok(serde_json::from_str(&s).unwrap_or(Value::Null)),
        InvokeResponse::Ok(InvokeResponseBody::Raw(b)) => Ok(Value::Array(b.into_iter().map(Value::from).collect())),
        InvokeResponse::Err(InvokeError(e)) => Err(e),
    }
}

// ---- Settings --------------------------------------------------------------

/// What Settings › General › Remote shows: whether it serves, where to open
/// it (this machine's hostname, never localhost), the token.
#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    serving: bool,
    port: u16,
    url: String,
    address: String,
    trusted_proxies: Vec<String>,
    token: String,
    connected: usize,
    /// The Android app served at `/app` (phone.rs).
    app: crate::phone::Served,
    /// `[remote] embed_origins` as written, and each one that parses with its own token and hidden bar items.
    embed_origins: Vec<String>,
    embeds: Vec<Embed>,
    /// Sites that asked to show pal, waiting on Allow or Deny, and those denied.
    pending: Vec<String>,
    denied: Vec<String>,
}

#[derive(Serialize)]
struct Embed {
    origin: String,
    token: String,
    hide: Vec<String>,
}

#[tauri::command]
pub fn remote_status(app: AppHandle) -> Status {
    let remote = crate::settings::config(&app).remote;
    let serving = lock(&app.state::<Server>().0).as_ref().is_some_and(|(_, t)| !t.inner().is_finished());
    let url = if remote.address.is_empty() { format!("http://{}:{}", hostname(), remote.port) } else { remote.address.trim_end_matches('/').to_string() };
    let token = token(&app);
    let embeds = embed_origins(&remote.embed_origins).map(|origin| Embed { token: embed_token(&token, &origin), hide: bar_hide(&remote, &origin), origin }).collect();
    let denied = embed_origins(&remote.embed_denied).collect();
    let pending = lock(&PENDING).iter().filter(|o| !embed_origins(&remote.embed_origins).any(|a| &a == *o)).cloned().collect();
    Status { enabled: remote.enabled, serving, port: remote.port, url, address: remote.address, trusted_proxies: remote.trusted_proxies, token, connected: lock(&conns().0).len(), app: crate::phone::served(&app), embed_origins: remote.embed_origins, embeds, pending, denied }
}

/// Settings' Replace: a new token; every page signed in with the old one
/// is signed out (its socket closes, its next request asks again).
#[tauri::command(async)]
pub fn remote_replace_token(app: AppHandle) -> Result<Status, String> {
    replace_token(&app)?;
    close_all();
    Ok(remote_status(app))
}

fn hostname() -> String {
    std::process::Command::new("hostname").output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "this-machine".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remote_label_names_its_page() {
        assert_eq!(page_of("remote:a1:main"), Some("main"));
        assert_eq!(page_of("remote:a1:bar"), Some("bar"));
        assert_eq!(page_of("main"), None);
        assert_eq!(page_of("remote:a1:hud"), None, "only the pages a browser shows");
        assert!(valid_label("remote:Zx9:settings"));
        assert!(!valid_label("remote::main"));
        assert!(!valid_label("remote:a-b:main"));
        assert!(!valid_label("main"));
    }

    #[test]
    fn a_site_is_its_origin_however_it_was_written() {
        assert_eq!(origin_of("https://atc.lan/x?y").as_deref(), Some("https://atc.lan"));
        assert_eq!(origin_of(" http://a.example:8080 ").as_deref(), Some("http://a.example:8080"));
        assert_eq!(origin_of("null"), None);
        assert_eq!(origin_of("file:///etc"), None);
        let remote = pal_core::config::Remote { embed_bar_hide: [("https://atc.lan/".to_string(), vec!["audio/volume".to_string()])].into(), ..Default::default() };
        assert_eq!(bar_hide(&remote, "https://atc.lan"), ["audio/volume"]);
        assert!(bar_hide(&remote, "https://wisp.lan").is_empty());
    }

    #[test]
    fn the_token_cookie_is_read_among_others() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("a=1; pal_token=abc; b=2"));
        assert_eq!(cookie(&h).as_deref(), Some("abc"));
        assert!(eq(b"abc", b"abc"));
        assert!(!eq(b"abc", b"abd"));
        assert!(!eq(b"abc", b"ab"));
        h.insert(header::COOKIE, HeaderValue::from_static("pal_tokenx=no; pal_embed=e1"));
        assert_eq!(cookie(&h).as_deref(), Some("e1"), "an embed's partitioned cookie, and no name that only starts like one");
    }

    #[test]
    fn only_the_allowed_origins_frame_the_pages() {
        assert_eq!(frame_ancestors(&[]), "frame-ancestors 'self'");
        let with = |o: &'static str| {
            let mut h = HeaderMap::new();
            h.insert(header::ORIGIN, HeaderValue::from_static(o));
            h
        };
        let sites = ["https://atc.lan".to_string()];
        assert_eq!(allowed_origin(&sites, &with("https://atc.lan")).as_deref(), Some("https://atc.lan"));
        assert_eq!(allowed_origin(&sites, &with("https://other.example")), None, "only a listed site reads the module cross-origin");
        assert_eq!(allowed_origin(&sites, &HeaderMap::new()), None);
        let list = ["https://app.example/".into(), "http://127.0.0.1:8080".into(), "https://x.example; script-src *".into(), "javascript:alert(1)".into(), "nonsense".into()];
        assert_eq!(frame_ancestors(&list), "frame-ancestors 'self' https://app.example http://127.0.0.1:8080");
    }

    #[test]
    fn each_origin_has_its_own_token() {
        let a = embed_token("t", "https://a.example");
        assert_eq!(a.len(), 32);
        assert_eq!(a, embed_token("t", "https://a.example"));
        assert_ne!(a, embed_token("t", "https://b.example"));
        assert_ne!(a, embed_token("u", "https://a.example"), "Replace changes it");
    }
}
