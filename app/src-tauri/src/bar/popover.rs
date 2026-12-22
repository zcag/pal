//! The popover: pal's one rich surface for bar items on every target, the
//! fourth window `bar` (`index.html?bar`), an NSPanel like the main one
//! (`panel::bar_install`) with the Launcher on one level and no root. It
//! opens under the anchor rect a target reported (a tray icon's frame, a
//! sketchybar item's `bounding_rects`), or at the panel's usual place from
//! a hotkey; 420 wide, as tall as its content up to 720, clamped to the
//! display the anchor is on.
//!
//! Peek and engage (`docs/design/bar.md`, Hover): the pointer resting on
//! an item for `hover_delay` opens a peek, shown without key focus and
//! closed `hover_grace` after the pointer has left both the item and the
//! popover (the popover's own tracking area reports it). A click, the
//! item's hotkey or a key pressed while a peek is up engages it: key, and
//! up until Escape, a hiding effect or a click outside (resign key). The
//! rules are the pure [`Machine`], tested as a table; this module runs its
//! actions (timers, the window, the page's `pal://bar` event) and reads
//! the key that engages a peek through an `NSEvent` monitor (below).
//!
//! **Key while peeking.** A non-key panel receives no key events, and an
//! Accessory app that is not active gets none either, so a local monitor
//! (`addLocalMonitorForEventsMatchingMask`) sees nothing during a peek:
//! measured on hornet 2026-09-16 with the scratch bundle (both monitors
//! installed, an F13 pressed during a peek, `key via local monitor` never
//! logged). The global monitor (`addGlobalMonitorForEventsMatchingMask`,
//! keyDown) observes without swallowing, and fires only for a process
//! with the **Input Monitoring** grant (`IOHIDCheckAccess(
//! kIOHIDRequestTypeListenEvent)`; a separate pane from Accessibility,
//! which pal asks for paste): measured with a probe from a trusted
//! terminal (`ax=true inputMonitoring=0`: F13 delivered) against the
//! unlisted scratch bundle (`input_monitoring=false`: nothing). A
//! `CGEventTap` needs the same grant and could swallow, so it buys
//! nothing. Decision: the global monitor, installed for the length of a
//! peek and removed after; without the grant a key during a peek reaches
//! the front app as before and the peek stays until the pointer leaves,
//! so click and hotkey remain the engage paths. The first key engages; it
//! is not replayed into the page (a global monitor cannot swallow it, and
//! the app in front already handled it), which is what the spec asks:
//! the first key engages, the grammar takes over from the next. The popover
//! never asks for Input Monitoring itself (a peek only degrades without it);
//! expansion asks once when it is switched on (`expansion::apply_config`).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use super::{drawn, entry, split_key, Rect};
use crate::remote::Caller;
use crate::{events, lock, panel, settings};

pub const WINDOW: &str = "bar";
pub const WIDTH: f64 = 420.0;
/// Bumped by each veiled show (`show`); a fallback reveal fires only if no later show came.
static REVEAL_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// The most a fresh item stays veiled when the page never says it is drawn.
const REVEAL_MAX: Duration = Duration::from_millis(400);
pub const MAX_HEIGHT: f64 = 720.0;
/// Between the anchor's bottom edge and the popover.
pub const GAP: f64 = 8.0;

// ---- placement (pure) ----------------------------------------------------

/// A display's work area in logical points, top-left origin, and the
/// OS's name for it (`[sidebar] display` picks one by it).
#[derive(Debug, Clone, PartialEq)]
pub struct Display {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub name: String,
}

impl Display {
    #[cfg(test)]
    pub fn at(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h, name: String::new() }
    }

    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
}

/// Top-left for a `size` popover centred under `anchor`, [`GAP`] down,
/// clamped to the work area of the display holding the anchor's centre
/// (the first display when none does). With no anchor: centred on
/// `fallback` (the display under the cursor), a fifth of the way down,
/// where the panel goes.
pub fn place(anchor: Option<Rect>, size: (f64, f64), displays: &[Display], fallback: usize) -> (f64, f64) {
    let (w, h) = size;
    let Some(first) = displays.first() else { return (0.0, 0.0) };
    match anchor {
        Some(a) => {
            let (cx, cy) = (a.x + a.w / 2.0, a.y + a.h / 2.0);
            let d = displays.iter().find(|d| d.contains(cx, cy)).unwrap_or(first);
            let x = (cx - w / 2.0).clamp(d.x, (d.x + d.w - w).max(d.x));
            let y = (a.y + a.h + GAP).clamp(d.y, (d.y + d.h - h).max(d.y));
            (x, y)
        }
        None => {
            let d = displays.get(fallback).unwrap_or(first);
            ((d.x + (d.w - w) / 2.0).max(d.x), d.y + (d.h * 0.2).round())
        }
    }
}

// ---- the state machine (pure) -------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum State {
    #[default]
    Hidden,
    /// Shown without key focus for `key`.
    Peek(String),
    /// Key, until Escape, a hiding effect or a click outside.
    Engaged(String),
}

/// What reaches the machine: the targets' hover and click, the popover's
/// own pointer tracking, the timers it armed (with the generation that
/// armed them; a stale one is ignored), the hotkey, a key during a peek,
/// the ways out.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Input {
    Enter(String),
    Exit(String),
    PopoverEnter,
    PopoverExit,
    Delay(u64),
    Grace(u64),
    Click(String),
    Hotkey(String),
    Key,
    Escape,
    Resign,
    Gone(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Start `hover_delay`; feed `Delay(gen)` when it ends.
    ArmDelay(String, u64),
    /// Start `hover_grace`; feed `Grace(gen)` when it ends.
    ArmGrace(u64),
    /// Show the popover on `key`, key (engaged) or not (a peek).
    Show(String, bool),
    /// Make the showing peek key.
    Engage(String),
    Hide,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Armed {
    Delay(String),
    Grace,
}

#[derive(Debug, Default)]
pub struct Machine {
    pub state: State,
    over_item: Option<String>,
    over_popover: bool,
    gen: u64,
    armed: Option<Armed>,
}

impl Machine {
    fn disarm(&mut self) {
        self.gen += 1;
        self.armed = None;
    }

    fn arm_delay(&mut self, key: &str) -> Action {
        self.disarm();
        self.armed = Some(Armed::Delay(key.to_string()));
        Action::ArmDelay(key.to_string(), self.gen)
    }

    fn arm_grace(&mut self) -> Action {
        self.disarm();
        self.armed = Some(Armed::Grace);
        Action::ArmGrace(self.gen)
    }

    fn hide(&mut self) -> Vec<Action> {
        self.disarm();
        self.state = State::Hidden;
        self.over_popover = false;
        vec![Action::Hide]
    }

    pub fn step(&mut self, input: Input) -> Vec<Action> {
        use State::*;
        let is_click = matches!(input, Input::Click(_));
        match input {
            Input::Enter(k) => {
                if matches!(self.state, Engaged(_)) {
                    return vec![];
                }
                self.over_item = Some(k.clone());
                match &self.state {
                    Peek(cur) if *cur == k => {
                        self.disarm();
                        vec![]
                    }
                    _ => vec![self.arm_delay(&k)],
                }
            }
            Input::Exit(k) => {
                if self.over_item.as_deref() == Some(&k) {
                    self.over_item = None;
                }
                if matches!(self.state, Engaged(_)) {
                    return vec![];
                }
                if self.armed == Some(Armed::Delay(k)) {
                    self.disarm();
                }
                match self.state {
                    Peek(_) if !self.over_popover && self.over_item.is_none() => vec![self.arm_grace()],
                    _ => vec![],
                }
            }
            Input::PopoverEnter => {
                if self.state == Hidden {
                    return vec![];
                }
                self.over_popover = true;
                if self.armed == Some(Armed::Grace) {
                    self.disarm();
                }
                vec![]
            }
            Input::PopoverExit => {
                if self.state == Hidden {
                    return vec![];
                }
                self.over_popover = false;
                match self.state {
                    Peek(_) if self.over_item.is_none() => vec![self.arm_grace()],
                    _ => vec![],
                }
            }
            Input::Delay(g) => match (&self.armed, g == self.gen) {
                (Some(Armed::Delay(k)), true) => {
                    let k = k.clone();
                    self.armed = None;
                    self.state = Peek(k.clone());
                    self.over_popover = false;
                    vec![Action::Show(k, false)]
                }
                _ => vec![],
            },
            Input::Grace(g) => match (&self.armed, g == self.gen, &self.state) {
                (Some(Armed::Grace), true, Peek(_)) => self.hide(),
                _ => vec![],
            },
            Input::Click(k) | Input::Hotkey(k) => {
                self.disarm();
                match &self.state {
                    Peek(cur) if *cur == k => {
                        self.state = Engaged(k.clone());
                        vec![Action::Engage(k)]
                    }
                    Engaged(cur) if *cur == k && is_click => self.hide(),
                    _ => {
                        self.state = Engaged(k.clone());
                        self.over_popover = false;
                        vec![Action::Show(k, true)]
                    }
                }
            }
            Input::Key => match &self.state {
                Peek(k) => {
                    let k = k.clone();
                    self.disarm();
                    self.state = Engaged(k.clone());
                    vec![Action::Engage(k)]
                }
                _ => vec![],
            },
            Input::Escape => match self.state {
                Hidden => vec![],
                _ => self.hide(),
            },
            Input::Resign => match self.state {
                Engaged(_) => self.hide(),
                _ => vec![],
            },
            Input::Gone(k) => match &self.state {
                Peek(cur) | Engaged(cur) if *cur == k => self.hide(),
                _ => vec![],
            },
        }
    }
}

// ---- runtime -------------------------------------------------------------

#[derive(Debug, Clone)]
struct Showing {
    key: String,
    engaged: bool,
    anchor: Option<Rect>,
    /// `bar/open` answered a level (`push`, `view`, `show`) instead of the item's `menu`.
    effect: Option<Value>,
}

#[derive(Default)]
pub struct Popover {
    machine: Mutex<Machine>,
    anchors: Mutex<HashMap<String, (Rect, &'static str)>>,
    showing: Mutex<Option<Showing>>,
    height: Mutex<f64>,
    /// The item each remote page's bar sheet shows, by its label (`web_show`).
    remote: Mutex<HashMap<String, Showing>>,
}

/// What the page gets on `pal://bar`: the item to show on one level, or
/// `engage` / `hide`. The sidebar sends the same shape to its window
/// (`sidebar: true`, its palette as the menu).
#[derive(Clone, Serialize)]
#[serde(untagged)]
pub(crate) enum Payload {
    Show {
        key: String,
        title: String,
        engaged: bool,
        urgent: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        tooltip: Option<String>,
        menu: Value,
        item: Value,
        #[serde(skip_serializing_if = "Option::is_none")]
        effect: Option<Value>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        sidebar: bool,
        /// A fresh render is on its way (the item renders on `show` and this
        /// is its last one): the page says it is loading until the item's
        /// next payload replaces this one (`on_item_changed`).
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        refreshing: bool,
    },
    Engage {
        engage: bool,
    },
    Hide {
        hide: bool,
    },
}

pub fn install(app: &AppHandle) {
    app.manage(Popover::default());
    *lock(&app.state::<Popover>().height) = MAX_HEIGHT;
    // The machine is managed everywhere (every caller feeds it); the window only where an item can be clicked.
    if !super::SUPPORTED {
        return;
    }
    let builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html?bar".into()))
        .title("pal Bar")
        .inner_size(WIDTH, MAX_HEIGHT)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .visible(false);
    match builder.build() {
        Ok(w) => panel::bar_install(&w),
        Err(e) => eprintln!("bar\tpopover\twindow failed\t{e}"),
    }
}

fn feed(app: &AppHandle, input: Input) {
    let actions = {
        let st = app.state::<Popover>();
        let mut m = lock(&st.machine);
        let before = m.state.clone();
        let actions = m.step(input.clone());
        if !actions.is_empty() || !matches!(input, Input::Delay(_) | Input::Grace(_)) {
            eprintln!("bar\tpopover\t{input:?}\t{before:?} -> {:?}\t{actions:?}", m.state);
        }
        actions
    };
    for a in actions {
        run(app, a);
    }
}

fn run(app: &AppHandle, action: Action) {
    match action {
        Action::ArmDelay(_, gen) => arm(app, hover_delay(app), move |app| feed(app, Input::Delay(gen))),
        Action::ArmGrace(gen) => arm(app, hover_grace(app), move |app| feed(app, Input::Grace(gen))),
        Action::Show(key, engaged) => show(app, &key, engaged, None),
        Action::Engage(key) => engage(app, &key),
        Action::Hide => hide_now(app),
    }
}

/// `[bar] hover_delay`: the pointer resting before a peek (the sidebar's too).
pub(crate) fn hover_delay(app: &AppHandle) -> Duration {
    Duration::from_millis(settings::config(app).bar.hover_delay)
}

/// `[bar] hover_grace`: the pointer gone before a peek closes.
pub(crate) fn hover_grace(app: &AppHandle) -> Duration {
    Duration::from_millis(settings::config(app).bar.hover_grace)
}

/// A machine's timer: `then` runs `after` (on the runtime), feeding the
/// generation it was armed with.
pub(crate) fn arm(app: &AppHandle, after: Duration, then: impl FnOnce(&AppHandle) + Send + 'static) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(after).await;
        then(&app);
    });
}

/// The item's title for the popover: the manifest's, with the instance's
/// label when it has one ("Unread (Work)", `Entry::instance`).
pub(crate) fn title_of(app: &AppHandle, key: &str) -> String {
    let e = entry(app, key);
    let title = e.as_ref().map(|e| e.manifest.title.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| split_key(key).map_or(key.to_string(), |(_, id)| id.to_string()));
    super::labelled(Some(&title), e.and_then(|e| e.instance).as_deref()).unwrap_or(title)
}

fn payload(app: &AppHandle, key: &str, engaged: bool, effect: Option<&Value>, refreshing: bool) -> Option<Payload> {
    entry(app, key)?;
    let item = drawn(app, key).unwrap_or_default();
    Some(Payload::Show {
        key: key.to_string(),
        title: title_of(app, key),
        engaged,
        urgent: item.urgent,
        tooltip: item.tooltip.clone(),
        menu: item.menu.clone().unwrap_or(Value::Null),
        item: serde_json::to_value(&item).unwrap_or(Value::Null),
        effect: effect.cloned(),
        sidebar: false,
        refreshing,
    })
}

fn show(app: &AppHandle, key: &str, engaged: bool, effect: Option<Value>) {
    if !super::SUPPORTED {
        return eprintln!("bar\tpopover\t{key}\tnot on Linux: no bar draws the item, so there is no window to open it in");
    }
    let st = app.state::<Popover>();
    let anchor = lock(&st.anchors).get(key).map(|(r, _)| *r);
    // A fresh item that renders on `show` (`super::shown` below asks for it): its last render shows now, marked as on its way.
    let fresh = lock(&st.showing).as_ref().is_none_or(|s| s.key != key);
    let refreshing = fresh && entry(app, key).is_some_and(|e| e.manifest.wants("show") && !e.fixture && !e.native);
    let Some(p) = payload(app, key, engaged, effect.as_ref(), refreshing) else { return };
    let first = {
        let mut s = lock(&st.showing);
        let first = s.as_ref().is_none_or(|s| s.key != key);
        *s = Some(Showing { key: key.to_string(), engaged, anchor, effect });
        first
    };
    // A fresh item: the page starts its level over and reports its view anew; the same item again keeps what it reported.
    crate::views::set_visible(app, WINDOW, true, first);
    events::emit_to(app, WINDOW, events::BAR, p);
    let handle = app.clone();
    // A fresh item shows veiled until the page has drawn it at its size (`bar_ready`), so the last item's content, an empty frame or rows squeezed into the old size never show; at most `REVEAL_MAX` later it shows anyway.
    let veil = first.then(|| REVEAL_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1);
    let _ = app.run_on_main_thread(move || {
        place_window(&handle);
        if veil.is_some() { panel::bar_show_veiled(&handle, WINDOW, engaged) } else { panel::bar_show(&handle, WINDOW, engaged) }
        if engaged {
            keys::stop(WINDOW);
        } else {
            keys::start(WINDOW, |app| feed(app, Input::Key), &handle);
        }
    });
    if let Some(gen) = veil {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(REVEAL_MAX).await;
            if REVEAL_GEN.load(std::sync::atomic::Ordering::SeqCst) == gen {
                eprintln!("bar\tpopover\treveal\tthe page did not report in {} ms", REVEAL_MAX.as_millis());
                panel::bar_reveal(&handle, WINDOW);
            }
        });
    }
    eprintln!("bar\tpopover\t{}\t{key}", if engaged { "engaged" } else { "peek" });
    if first {
        super::shown(app, key);
    }
}

/// A remote page's bar sheet shows `key` (`bar_web_open`), engaged: the
/// same payload the popover gets, to that page alone, and the item's
/// `show` as a fresh popover runs it.
pub fn web_show(app: &AppHandle, label: &str, key: &str, effect: Option<Value>) {
    let st = app.state::<Popover>();
    let first = lock(&st.remote).get(label).is_none_or(|s| s.key != key);
    let refreshing = first && entry(app, key).is_some_and(|e| e.manifest.wants("show") && !e.fixture && !e.native);
    let Some(p) = payload(app, key, true, effect.as_ref(), refreshing) else { return };
    lock(&st.remote).insert(label.to_string(), Showing { key: key.to_string(), engaged: true, anchor: None, effect });
    crate::views::set_visible(app, label, true, true);
    events::emit_to(app, label, events::BAR, p);
    eprintln!("bar\tpopover\tremote\t{label}\t{key}");
    if first {
        super::shown(app, key);
    }
}

/// A remote page left: its sheet shows nothing any more.
pub fn on_page_gone(app: &AppHandle, label: &str) {
    if let Some(st) = app.try_state::<Popover>() {
        lock(&st.remote).remove(label);
    }
}

fn engage(app: &AppHandle, key: &str) {
    if let Some(s) = lock(&app.state::<Popover>().showing).as_mut() {
        s.engaged = true;
    }
    events::emit_to(app, WINDOW, events::BAR, Payload::Engage { engage: true });
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        keys::stop(WINDOW);
        panel::bar_show(&handle, WINDOW, true);
    });
    eprintln!("bar\tpopover\tengaged\t{key}");
}

fn hide_now(app: &AppHandle) {
    let was = lock(&app.state::<Popover>().showing).take();
    crate::views::set_visible(app, WINDOW, false, false);
    events::emit_to(app, WINDOW, events::BAR, Payload::Hide { hide: true });
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        keys::stop(WINDOW);
        panel::bar_hide(&handle, WINDOW);
    });
    if let Some(s) = was {
        eprintln!("bar\tpopover\thidden\t{}", s.key);
    }
}

/// Every display's work area in logical points (the primary first, as
/// AppKit lists them), and the index of the one under the cursor.
/// The pointer's y in the logical top-left space `Display` and `set_frame`
/// use: AppKit's `mouseLocation` (bottom-left, points) flipped on the
/// primary screen's height, the hinge `panel::strip` flips with too. Read
/// here rather than through tauri's `cursor_position`, which answered
/// nothing from the strip's own (main-thread) callback on hornet.
#[cfg(target_os = "macos")]
pub(crate) fn cursor_y(_app: &AppHandle) -> Option<f64> {
    use objc2_app_kit::{NSEvent, NSScreen};
    let mtm = objc2::MainThreadMarker::new()?;
    let hinge = NSScreen::screens(mtm).iter().next().map(|s| s.frame().size.height)?;
    Some(hinge - NSEvent::mouseLocation().y)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn cursor_y(app: &AppHandle) -> Option<f64> {
    let c = app.cursor_position().ok()?;
    let m = app.monitor_from_point(c.x, c.y).ok()??;
    Some(c.y / m.scale_factor())
}

pub(crate) fn displays(app: &AppHandle) -> (Vec<Display>, usize) {
    let all = app.available_monitors().unwrap_or_default();
    let cursor = app.cursor_position().ok();
    let mut under = 0;
    let out: Vec<Display> = all
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let s = m.scale_factor();
            let a = m.work_area();
            if let Some(c) = cursor {
                let (px, py) = (m.position().x as f64, m.position().y as f64);
                if c.x >= px && c.x < px + m.size().width as f64 && c.y >= py && c.y < py + m.size().height as f64 {
                    under = i;
                }
            }
            Display { x: a.position.x as f64 / s, y: a.position.y as f64 / s, w: a.size.width as f64 / s, h: a.size.height as f64 / s, name: m.name().cloned().unwrap_or_default() }
        })
        .collect();
    (out, under)
}

/// Size and place the window for what is showing (main thread).
fn place_window(app: &AppHandle) {
    let st = app.state::<Popover>();
    let Some(w) = app.get_webview_window(WINDOW) else { return };
    let anchor = lock(&st.showing).as_ref().and_then(|s| s.anchor);
    let h = lock(&st.height).clamp(80.0, MAX_HEIGHT);
    let (ds, under) = displays(app);
    let (x, y) = place(anchor, (WIDTH, h), &ds, under);
    set_frame(&w, (x, y, WIDTH, h));
}

/// Size and position a popover-kind window in one change (main thread).
pub(crate) fn set_frame(w: &tauri::WebviewWindow, frame: (f64, f64, f64, f64)) {
    panel::set_frame(w, frame);
}

// ---- what the targets, the CLI and the page feed ---------------------------

fn remember(app: &AppHandle, key: &str, rect: Option<Rect>, anchor: &'static str) {
    if let Some(r) = rect {
        eprintln!("bar\tanchor\t{key}\t{},{},{},{}\t{anchor}", r.x, r.y, r.w, r.h);
        lock(&app.state::<Popover>().anchors).insert(key.to_string(), (r, anchor));
    }
}

fn hoverable(app: &AppHandle, key: &str) -> bool {
    let config = settings::config(app);
    config.bar.item(key).enabled && drawn(app, key).is_some_and(|i| i.has_menu() && !i.hidden)
}

/// A click on the item: opens its popover engaged, or `bar/open` when it
/// has no `menu` or explicitly says `click: "open"`. `anchor` names the
/// target for the extension's ctx.
pub fn on_click(app: &AppHandle, key: &str, rect: Option<Rect>, anchor: &'static str) {
    remember(app, key, rect, anchor);
    if entry(app, key).is_none() {
        return eprintln!("bar\tclick\t{key}\tunknown item");
    }
    if drawn(app, key).is_some_and(|i| i.has_menu() && !i.opens_directly()) {
        feed(app, Input::Click(key.to_string()));
    } else {
        let (app, key) = (app.clone(), key.to_string());
        tauri::async_runtime::spawn(async move {
            if let Err(e) = super::open(&app, &key, anchor, rect).await {
                eprintln!("bar\topen\t{key}\tfailed\t{e}");
            }
        });
    }
}

/// A click on one of the item's segments (a status item of its own on the
/// menu bar, a sketchybar item of its own): the item's `segment:<id>`
/// action, whose `view`, `push` or `show` opens the popover on that level;
/// any other answer (`keep`, nothing, a failure) opens the item's popover
/// as a click on the item does. With the item's popover already up, the
/// click is the item's (it closes it).
pub fn on_segment_click(app: &AppHandle, key: &str, segment: &str, rect: Option<Rect>, anchor: &'static str) {
    let up = lock(&app.state::<Popover>().showing).as_ref().is_some_and(|s| s.key == key);
    if up || entry(app, key).is_none() {
        return on_click(app, key, rect, anchor);
    }
    remember(app, key, rect, anchor);
    let (app, key, segment) = (app.clone(), key.to_string(), segment.to_string());
    tauri::async_runtime::spawn(async move {
        match super::open_segment(&app, &key, &segment, anchor, rect).await {
            Ok(r) if crate::effects::stays_open(&r) => eprintln!("bar\tsegment\t{key}\t{segment}"),
            Ok(_) => on_click(&app, &key, rect, anchor),
            Err(e) => {
                eprintln!("bar\tsegment\t{key}\t{segment}\tfailed\t{e}");
                on_click(&app, &key, rect, anchor);
            }
        }
    });
}

/// The pointer entered (`entered`) or left the item on a target.
pub fn on_hover(app: &AppHandle, key: &str, rect: Option<Rect>, entered: bool, anchor: &'static str) {
    if entered {
        remember(app, key, rect, anchor);
        if hoverable(app, key) {
            feed(app, Input::Enter(key.to_string()));
        }
    } else {
        feed(app, Input::Exit(key.to_string()));
    }
}

/// The item's hotkey: engaged on its level, under the icon when a target
/// draws it (sketchybar first: an auto-hidden menu bar's items sit above
/// the screen), else at the panel's place; `bar/open` for an item with no
/// menu or one that explicitly opens directly.
pub fn on_hotkey(app: &AppHandle, key: &str) {
    let rect = [super::Kind::Sketchybar, super::Kind::Menubar].iter().find_map(|k| super::target(*k).anchor(app, key));
    if let Some(r) = rect {
        remember(app, key, Some(r), "hotkey");
    }
    if entry(app, key).is_none() {
        return;
    }
    if drawn(app, key).is_some_and(|i| i.has_menu() && !i.opens_directly()) {
        feed(app, Input::Hotkey(key.to_string()));
    } else {
        let (app, key) = (app.clone(), key.to_string());
        tauri::async_runtime::spawn(async move {
            if let Err(e) = super::open(&app, &key, "hotkey", rect).await {
                eprintln!("bar\topen\t{key}\tfailed\t{e}");
            }
        });
    }
}

/// `bar/open` answered a level: show it engaged.
pub fn open_effect(app: &AppHandle, key: &str, rect: Option<Rect>, effect: &Value) {
    remember(app, key, rect, "open");
    {
        let st = app.state::<Popover>();
        let mut m = lock(&st.machine);
        m.disarm();
        m.state = State::Engaged(key.to_string());
    }
    show(app, key, true, Some(effect.clone()));
}

/// The popover's own tracking area.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn on_pointer(app: &AppHandle, entered: bool) {
    feed(app, if entered { Input::PopoverEnter } else { Input::PopoverExit });
}

/// The panel resigned key (a click outside, another app came forward).
pub fn on_resign(app: &AppHandle) {
    feed(app, Input::Resign);
}

/// Escape, a hiding effect, `pal bar` asking: down.
pub fn hide(app: &AppHandle) {
    feed(app, Input::Escape);
}

pub fn is_visible(app: &AppHandle) -> bool {
    lock(&app.state::<Popover>().showing).is_some()
}

/// The item rendered again while its popover shows: the page gets the
/// new state and replaces its level in place. A `view` the popover opened
/// on (a segment's answer) gives way to the item's own view menu, the newer
/// state of the same popover: sent again, it would put back what showed
/// when it opened.
pub fn on_item_changed(app: &AppHandle, key: &str) {
    let st = app.state::<Popover>();
    let menu = drawn(app, key).and_then(|i| i.menu);
    let stale = |s: &mut Showing| {
        if gives_way(s.effect.as_ref(), menu.as_ref()) {
            s.effect = None;
        }
    };
    let local = lock(&st.showing).as_mut().filter(|s| s.key == key).map(|s| { stale(s); (WINDOW.to_string(), s.clone()) });
    let remote: Vec<(String, Showing)> = lock(&st.remote).iter_mut().filter(|(_, s)| s.key == key).map(|(l, s)| { stale(s); (l.clone(), s.clone()) }).collect();
    for (label, s) in local.into_iter().chain(remote) {
        if let Some(p) = payload(app, key, s.engaged, s.effect.as_ref(), false) {
            events::emit_to(app, &label, events::BAR, p);
        }
    }
}

/// The `view` the popover opened on, with the item's menu now a view too.
fn gives_way(effect: Option<&Value>, menu: Option<&Value>) -> bool {
    effect.is_some_and(|e| e.get("view").is_some()) && menu.is_some_and(|m| m.get("view").is_some())
}

pub fn on_item_gone(app: &AppHandle, key: &str) {
    feed(app, Input::Gone(key.to_string()));
    let st = app.state::<Popover>();
    let gone: Vec<String> = {
        let mut remote = lock(&st.remote);
        let gone = remote.iter().filter(|(_, s)| s.key == key).map(|(l, _)| l.clone()).collect::<Vec<_>>();
        remote.retain(|_, s| s.key != key);
        gone
    };
    for label in gone {
        crate::views::set_visible(app, &label, false, false);
        events::emit_to(app, &label, events::BAR, Payload::Hide { hide: true });
    }
}

/// The page measured its content: the window follows, up to the maximum.
pub fn set_height(app: &AppHandle, height: f64) {
    *lock(&app.state::<Popover>().height) = height.clamp(80.0, MAX_HEIGHT);
    if is_visible(app) {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || place_window(&handle));
    }
}

// ---- commands ------------------------------------------------------------
//
// The popover page runs in two windows (`bar`, and the sidebar's
// `sidebar`); each command goes to the one that called by its label.

/// Which page called: the sidebar, the popover, or a remote page's bar
/// sheet (docs/design/remote.md), which sizes, shows and hides itself.
enum From {
    Sidebar,
    Popover,
    Remote,
}

fn from(caller: &Caller) -> From {
    match caller.label() {
        crate::sidebar::WINDOW => From::Sidebar,
        l if crate::remote::is_remote(l) => From::Remote,
        _ => From::Popover,
    }
}

#[tauri::command]
pub fn bar_hide(app: AppHandle, caller: Caller) {
    match from(&caller) {
        From::Sidebar => crate::sidebar::hide(&app),
        From::Popover => hide(&app),
        From::Remote => {
            on_page_gone(&app, caller.label());
            crate::views::set_visible(&app, caller.label(), false, false);
        }
    }
}

/// The page drew a fresh item at its size: the veiled popover fades in (`show`).
#[tauri::command]
pub fn bar_ready(app: AppHandle, caller: Caller) {
    if let From::Popover = from(&caller) {
        REVEAL_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst); // the fallback stands down
        panel::bar_reveal(&app, WINDOW);
    }
}

#[tauri::command]
pub fn bar_size(app: AppHandle, caller: Caller, height: f64) {
    match from(&caller) {
        From::Sidebar => crate::sidebar::set_height(&app, height),
        From::Popover => set_height(&app, height),
        From::Remote => {}
    }
}

/// A click into a peeking sidebar: engaged (the popover's peek engages
/// from its item, never from the page).
#[tauri::command]
pub fn bar_engage(app: AppHandle, caller: Caller) {
    if let From::Sidebar = from(&caller) {
        crate::sidebar::on_click(&app);
    }
}

/// A row picked in the popover's menu level, a view action,
/// a form's submit: `bar/action`. `values` is what a control read (the
/// view's text field, a form's fields, a slider's fraction), on the ctx.
/// The sidebar has no item: its rows are a palette level's, picked the
/// usual way (`index::pick`), so nothing of its reaches here.
#[tauri::command]
pub async fn bar_action(app: AppHandle, caller: Caller, key: String, action: String, values: Option<Value>, ids: Option<Vec<String>>) -> Result<Value, String> {
    let window = match from(&caller) {
        From::Sidebar => return Err(format!("{key}: the sidebar has no bar item to act on")),
        From::Popover => WINDOW,
        From::Remote => caller.label(),
    };
    let anchor = lock(&app.state::<Popover>().anchors).get(&key).map_or("hotkey", |(_, a)| a);
    super::action(&app, &key, &action, anchor, window, values, ids).await
}

/// A tap on the remote page's strip (its `bar` page): the item's sheet on
/// its level, or for an item with no menu (or `click: "open"`) its
/// `onOpen`, a level it answers landing in the sheet. The envelope comes
/// back for the page (its `client` part is the device's to run). With
/// `line`, a glance card's line (glance.rs): that line's action instead.
#[tauri::command]
pub async fn bar_web_open(app: AppHandle, caller: Caller, key: String, line: Option<usize>, segment: Option<String>) -> Result<Value, String> {
    let label = caller.label();
    if crate::remote::page_of(label) != Some("bar") {
        return Err(format!("{key}: only a remote page's bar sheet opens items this way"));
    }
    let e = entry(&app, &key).ok_or_else(|| format!("no bar item {key}"))?;
    // One of its segments: that segment's action, whose level opens the sheet; anything else the item's own sheet.
    if let Some(s) = segment {
        let r = super::opened(&app, &key, Some(&format!("segment:{s}")), "hotkey", None, label).await?;
        if crate::effects::stays_open(&r) {
            return Ok(r);
        }
    }
    if let Some(action) = line.and_then(|n| e.last?.glance?.lines.into_iter().nth(n)?.action) {
        return super::opened(&app, &key, Some(&action), "hotkey", None, label).await;
    }
    if drawn(&app, &key).is_some_and(|i| i.has_menu() && !i.opens_directly()) {
        web_show(&app, label, &key, None);
        return Ok(Value::Null);
    }
    super::opened(&app, &key, None, "hotkey", None, label).await
}

/// `cmd+r` in the popover: render the item again; in the sidebar, list
/// its palette again.
#[tauri::command]
pub fn bar_refresh(app: AppHandle, caller: Caller, key: String) {
    if let From::Sidebar = from(&caller) {
        crate::sidebar::refresh(&app);
    } else {
        super::render(&app, &key, "update");
    }
}

// ---- the key that engages a peek ------------------------------------------

/// The monitors a peek installs, one set per peeking window (`owner`: the
/// popover's label, the sidebar's), so one peek closing never drops the
/// other's; `on_key` is what a key feeds (`Input::Key` to that machine).
#[cfg(target_os = "macos")]
pub(crate) mod keys {
    use std::cell::RefCell;
    use std::ptr::NonNull;

    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSEvent, NSEventMask};
    use tauri::AppHandle;

    thread_local! {
        static MONITORS: RefCell<Vec<(&'static str, Retained<AnyObject>)>> = const { RefCell::new(Vec::new()) };
    }

    use crate::permissions::input_monitoring;

    /// Install the monitors for a peek (main thread). Both the global and
    /// the local one are tried; the log says which delivered.
    pub fn start(owner: &'static str, on_key: fn(&AppHandle), app: &AppHandle) {
        stop(owner);
        let listen = input_monitoring();
        let h = app.clone();
        let global = block2::RcBlock::new(move |_: NonNull<NSEvent>| {
            eprintln!("bar\t{owner}\tkey via global monitor");
            on_key(&h);
        });
        let h = app.clone();
        let local = block2::RcBlock::new(move |e: NonNull<NSEvent>| -> *mut NSEvent {
            eprintln!("bar\t{owner}\tkey via local monitor");
            on_key(&h);
            e.as_ptr()
        });
        let mut got = Vec::new();
        unsafe {
            if let Some(m) = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &global) {
                got.push((owner, m));
            }
            if let Some(m) = NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &local) {
                got.push((owner, m));
            }
        }
        eprintln!("bar\t{owner}\tkey monitors\t{} installed\tinput_monitoring={listen}", got.len());
        MONITORS.with(|m| m.borrow_mut().extend(got));
    }

    pub fn stop(owner: &'static str) {
        MONITORS.with(|m| {
            m.borrow_mut().retain(|(o, mon)| {
                if *o == owner {
                    unsafe { NSEvent::removeMonitor(mon) };
                }
                *o != owner
            });
        });
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) mod keys {
    use tauri::AppHandle;
    pub fn start(_owner: &'static str, _on_key: fn(&AppHandle), _app: &AppHandle) {}
    pub fn stop(_owner: &'static str) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use Action::*;
    use Input::*;

    fn k(s: &str) -> String {
        s.to_string()
    }

    #[test]
    fn an_opening_view_gives_way_to_the_view_menu_only() {
        let view = serde_json::json!({ "view": { "tree": {} } });
        let push = serde_json::json!({ "push": { "palette": "x" } });
        assert!(gives_way(Some(&view), Some(&view)));
        assert!(!gives_way(Some(&view), None), "no menu: the answer is the popover");
        assert!(!gives_way(Some(&view), Some(&serde_json::json!([]))), "a menu of rows is another level");
        assert!(!gives_way(Some(&push), Some(&view)), "a pushed palette stays on top");
        assert!(!gives_way(None, Some(&view)));
    }

    #[test]
    fn peek_then_grace_closes() {
        let mut m = Machine::default();
        assert_eq!(m.step(Enter(k("a"))), [ArmDelay(k("a"), 1)]);
        assert_eq!(m.step(Delay(1)), [Show(k("a"), false)]);
        assert_eq!(m.state, State::Peek(k("a")));
        // Leaving the item arms the grace; crossing into the popover cancels it.
        assert_eq!(m.step(Exit(k("a"))), [ArmGrace(2)]);
        assert_eq!(m.step(PopoverEnter), []);
        assert_eq!(m.step(Grace(2)), [], "a cancelled grace is stale");
        assert_eq!(m.step(PopoverExit), [ArmGrace(4)]);
        assert_eq!(m.step(Grace(4)), [Hide]);
        assert_eq!(m.state, State::Hidden);
        assert_eq!(m.step(PopoverEnter), [], "pointer events on a hidden popover are noise");
        assert_eq!(m.step(PopoverExit), []);
    }

    #[test]
    fn a_pass_by_never_shows_and_a_key_engages_a_peek() {
        let mut m = Machine::default();
        assert_eq!(m.step(Enter(k("a"))), [ArmDelay(k("a"), 1)]);
        assert_eq!(m.step(Exit(k("a"))), [], "left before the delay: nothing armed");
        assert_eq!(m.step(Delay(1)), [], "the stale delay is ignored");
        assert_eq!(m.state, State::Hidden);
        assert_eq!(m.step(Key), [], "no peek, no engage");
        assert_eq!(m.step(Enter(k("a"))), [ArmDelay(k("a"), 3)]);
        assert_eq!(m.step(Delay(3)), [Show(k("a"), false)]);
        assert_eq!(m.step(Key), [Engage(k("a"))]);
        assert_eq!(m.state, State::Engaged(k("a")));
        assert_eq!(m.step(Exit(k("a"))), [], "engaged: the pointer leaving means nothing");
        assert_eq!(m.step(PopoverExit), []);
        assert_eq!(m.step(Enter(k("b"))), [], "a hover on another item while engaged is ignored");
        assert_eq!(m.step(Resign), [Hide]);
        assert_eq!(m.state, State::Hidden);
    }

    #[test]
    fn click_and_hotkey_engage_and_a_second_click_toggles() {
        let mut m = Machine::default();
        assert_eq!(m.step(Click(k("a"))), [Show(k("a"), true)]);
        assert_eq!(m.step(Resign), [Hide]);
        assert_eq!(m.step(Hotkey(k("b"))), [Show(k("b"), true)]);
        assert_eq!(m.step(Hotkey(k("c"))), [Show(k("c"), true)], "another item's hotkey switches");
        assert_eq!(m.step(Click(k("c"))), [Hide], "a click on the engaged item closes it");
        assert_eq!(m.step(Hotkey(k("c"))), [Show(k("c"), true)]);
        assert_eq!(m.step(Hotkey(k("c"))), [Show(k("c"), true)], "a hotkey repeat re-shows, never toggles closed");
        assert_eq!(m.step(Escape), [Hide]);
        assert_eq!(m.step(Escape), [], "nothing to hide");
        // A click while peeking the same item engages in place; on another it switches.
        let Some(ArmDelay(_, g)) = m.step(Enter(k("a"))).first().cloned() else { panic!("a delay is armed") };
        assert_eq!(m.step(Delay(g)), [Show(k("a"), false)]);
        assert_eq!(m.step(Click(k("a"))), [Engage(k("a"))]);
        assert_eq!(m.step(Click(k("b"))), [Show(k("b"), true)]);
        assert_eq!(m.state, State::Engaged(k("b")));
    }

    #[test]
    fn a_peek_moves_to_the_next_item_and_a_gone_item_hides() {
        let mut m = Machine::default();
        m.step(Enter(k("a")));
        assert_eq!(m.step(Delay(1)), [Show(k("a"), false)]);
        assert_eq!(m.step(Exit(k("a"))), [ArmGrace(2)]);
        assert_eq!(m.step(Enter(k("b"))), [ArmDelay(k("b"), 3)], "entering another item arms its delay (the grace is dropped)");
        assert_eq!(m.step(Grace(2)), [], "stale");
        assert_eq!(m.step(Delay(3)), [Show(k("b"), false)]);
        assert_eq!(m.state, State::Peek(k("b")));
        assert_eq!(m.step(Enter(k("b"))), [], "re-entering the peeked item just cancels any grace");
        assert_eq!(m.step(Gone(k("a"))), [], "not the one showing");
        assert_eq!(m.step(Gone(k("b"))), [Hide]);
        assert_eq!(m.state, State::Hidden);
        m.step(Click(k("a")));
        assert_eq!(m.step(Gone(k("a"))), [Hide], "engaged or not");
    }

    #[test]
    fn placement_centres_under_the_anchor_and_clamps_per_display() {
        let ds = [Display::at(0.0, 25.0, 1512.0, 957.0), Display::at(1512.0, 0.0, 2560.0, 1440.0)];
        let size = (WIDTH, 300.0);
        // Centred under a mid-bar icon, GAP below it.
        assert_eq!(place(Some(Rect { x: 700.0, y: 0.0, w: 24.0, h: 24.0 }), size, &ds, 0), (700.0 + 12.0 - WIDTH / 2.0, 24.0 + GAP));
        // Near the right edge of the main display: clamped inside it.
        assert_eq!(place(Some(Rect { x: 1480.0, y: 0.0, w: 24.0, h: 24.0 }), size, &ds, 0), (1512.0 - WIDTH, 25.0 + 7.0));
        // On the second display, near its left edge: its own area, not the first's.
        assert_eq!(place(Some(Rect { x: 1520.0, y: 0.0, w: 20.0, h: 24.0 }), size, &ds, 0), (1512.0, 32.0));
        // Too tall for what is left below: pushed up to fit.
        let tall = (WIDTH, 480.0);
        let (_, y) = place(Some(Rect { x: 100.0, y: 900.0, w: 20.0, h: 24.0 }), tall, &ds, 0);
        assert_eq!(y, 25.0 + 957.0 - 480.0);
        // An anchor on no display: the first one's rules.
        assert_eq!(place(Some(Rect { x: -5000.0, y: -5000.0, w: 1.0, h: 1.0 }), size, &ds, 1).0, 0.0);
        // No anchor (a hotkey): the panel's place on the display under the cursor.
        assert_eq!(place(None, size, &ds, 1), (1512.0 + (2560.0 - WIDTH) / 2.0, 288.0));
        assert_eq!(place(None, size, &ds, 0), ((1512.0 - WIDTH) / 2.0, 25.0 + 191.0));
        assert_eq!(place(None, size, &[], 0), (0.0, 0.0), "no display at all: the origin");
    }
}
