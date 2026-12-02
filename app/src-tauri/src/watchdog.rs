//! A main-thread watchdog: every [`EVERY`] a ping is posted to the main
//! thread; one that is not answered within [`STALL`] means pal has hung
//! (a deadlock between the main thread and a worker, or a main-thread wait
//! that never returns). Then the process samples itself once per stall
//! (`/usr/bin/sample`, every thread's stack for a few seconds) into
//! `hang-<unix>.txt` beside `pal.log`, and the log says where it is, so a
//! hang that cannot be reproduced on demand still leaves its stacks behind.
//! A main thread still stuck after [`GIVE_UP`] does not come back (AppKit
//! deadlocked inside a status item's scene update stays so for hours): a
//! release build then ends itself at once, without the quit path that needs
//! that thread, and comes back as a restart does (the agent's relaunch,
//! else [`commands::spawn_relauncher`]).
//! macOS only (`sample`); a build that keeps its symbols names the frames.

use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::AppHandle;

use crate::{autostart, commands};

/// How often the main thread is pinged.
const EVERY: Duration = Duration::from_secs(2);
/// How long an unanswered ping takes to count as a hang.
const STALL: Duration = Duration::from_secs(5);
/// How long a hang lasts before pal restarts itself.
const GIVE_UP: Duration = Duration::from_secs(30);

pub fn install(app: &AppHandle) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("watchdog".into()).spawn(move || loop {
        std::thread::sleep(EVERY);
        let (tx, rx) = mpsc::channel();
        if app.run_on_main_thread(move || { let _ = tx.send(()); }).is_err() {
            return; // the app is going away
        }
        if rx.recv_timeout(STALL).is_ok() {
            continue;
        }
        let since = Instant::now() - STALL;
        report();
        match rx.recv_timeout(GIVE_UP.saturating_sub(since.elapsed())) {
            Ok(()) => eprintln!("watchdog\tmain thread back after {:.0}s", since.elapsed().as_secs_f64()),
            Err(mpsc::RecvTimeoutError::Timeout) if !cfg!(debug_assertions) => restart(&app),
            Err(_) => {
                let _ = rx.recv();
            }
        }
    });
}

fn report() {
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let file = pal_core::log::path().with_file_name(format!("hang-{at}.txt"));
    eprintln!("watchdog\tmain thread stalled {}s\tsampling into {}", STALL.as_secs(), file.display());
    let pid = std::process::id().to_string();
    match std::process::Command::new("/usr/bin/sample").args([pid.as_str(), "3", "-file"]).arg(&file).output() {
        Ok(o) if o.status.success() => eprintln!("watchdog\tsampled\t{}", file.display()),
        Ok(o) => eprintln!("watchdog\tsample failed\t{}", String::from_utf8_lossy(&o.stderr).trim()),
        Err(e) => eprintln!("watchdog\tsample failed\t{e}"),
    }
}

/// End this process without the quit path, which needs the stuck main
/// thread, and come back: launchd relaunches an agent's pal on the
/// non-zero exit, anything else gets the relaunch helper first.
fn restart(app: &AppHandle) -> ! {
    eprintln!("watchdog\tmain thread stuck {}s\trestarting", GIVE_UP.as_secs());
    if !autostart::supervised(app) {
        if let Err(e) = commands::spawn_relauncher() {
            eprintln!("watchdog\t{e}");
        }
    }
    unsafe { libc::_exit(crate::RESTART_EXIT) }
}
