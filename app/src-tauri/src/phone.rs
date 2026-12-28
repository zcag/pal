//! What pal serves the Android app (android/, docs/android.md) beside the
//! page itself: the app's own file and its version (`/app/`, put in pal's
//! data folder by `make android-publish`), the page that hands both out,
//! and the home screen widget's cards (`/__pal/cards.json`), drawn here
//! down to their icons so what a widget shows changes with pal.

use std::path::PathBuf;

use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use serde::Serialize;
use sha2::Digest;
use tauri::AppHandle;

use crate::bar::glyph;
use crate::glance;

/// What `/app/` serves, by name: nothing else in the folder is reachable.
const FILES: [(&str, &str); 3] = [("pal.apk", "application/vnd.android.package-archive"), ("version.json", "application/json"), ("ca.crt", "application/x-x509-ca-cert")];

fn dir(app: &AppHandle) -> PathBuf {
    crate::welcome::data_dir(app).join("app")
}

/// `/app/<name>`: no sign-in, since a phone asks before it has one, and there is nothing private in it.
pub async fn file(app: &AppHandle, name: &str) -> Response {
    let Some((name, mime)) = FILES.iter().find(|(n, _)| *n == name) else { return StatusCode::NOT_FOUND.into_response() };
    match tokio::task::spawn_blocking({ let p = dir(app).join(name); move || std::fs::read(p) }).await {
        Ok(Ok(bytes)) => ([(header::CONTENT_TYPE, *mime), (header::CACHE_CONTROL, "no-cache")], bytes).into_response(),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

/// `/app`: where Settings' code leads a phone's camera: the download, and the link that signs the installed app in.
pub fn page() -> Response {
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-cache")], include_str!("phone.html")).into_response()
}

/// Settings' row: the version served, and the fingerprint of the authority that signs this address's certificate when it is a private one (`ca.crt`).
#[derive(Serialize, Default)]
pub struct Served {
    version: Option<String>,
    ca: Option<String>,
}

pub fn served(app: &AppHandle) -> Served {
    let dir = dir(app);
    let version = std::fs::read(dir.join("version.json")).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()).and_then(|v| v["versionName"].as_str().map(str::to_string));
    Served { version, ca: std::fs::read_to_string(dir.join("ca.crt")).ok().and_then(|pem| fingerprint(&pem)) }
}

/// The SHA-256 of a PEM's first certificate, as the app compares it (Pin.kt).
fn fingerprint(pem: &str) -> Option<String> {
    let body = pem.split_once("-----BEGIN CERTIFICATE-----")?.1.split_once("-----END CERTIFICATE-----")?.0;
    let der = base64::engine::general_purpose::STANDARD.decode(body.split_whitespace().collect::<String>()).ok()?;
    Some(sha2::Sha256::digest(der).iter().map(|b| format!("{b:02x}")).collect())
}

// ---- the widget --------------------------------------------------------------

/// One card, ready to draw: colours as `#rrggbb`, pictures as base64 PNGs, `link` where a tap goes.
#[derive(Serialize)]
struct Card {
    label: String,
    value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    sub: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<f64>,
    urgent: bool,
    link: String,
}

/// `/__pal/cards.json`: the glance strip's cards (`general.glance`) as they are now, or those of the bar items in `keys` (a widget or a tile of one item).
pub async fn cards(app: &AppHandle, headers: &HeaderMap, keys: Option<Vec<String>>) -> Response {
    crate::remote::draw_a_while(app).await;
    let app = app.clone();
    let cards = tokio::task::spawn_blocking(move || {
        let cards = keys.map_or_else(|| glance::glance_items(app.clone()), |k| k.iter().filter_map(|k| glance::card(&app, k)).collect());
        cards.into_iter().map(|c| card(&app, c)).collect::<Vec<_>>()
    }).await.unwrap_or_default();
    let body = serde_json::json!({ "cards": cards }).to_string();
    let tag = format!("\"{}\"", sha2::Sha256::digest(&body).iter().take(8).map(|b| format!("{b:02x}")).collect::<String>());
    if headers.get(header::IF_NONE_MATCH).is_some_and(|v| v.as_bytes() == tag.as_bytes()) {
        return StatusCode::NOT_MODIFIED.into_response();
    }
    ([(header::CONTENT_TYPE, "application/json".to_string()), (header::CACHE_CONTROL, "no-cache".into()), (header::ETAG, tag)], body).into_response()
}

fn card(app: &AppHandle, c: glance::Card) -> Card {
    let (value, sub) = says(c.count, c.title.as_deref(), c.tooltip.as_deref());
    let ext = c.key.split('/').next().unwrap_or_default();
    let place = crate::registry::Palettes::with(app, |reg| reg.iter().find(|r| r.source.extension == ext).and_then(|r| r.meta.place.clone()));
    let tint = place.as_deref().and_then(brand);
    let png = |b: Vec<u8>| base64::engine::general_purpose::STANDARD.encode(b);
    let cover = c.icon.as_ref().and_then(picture).map(png);
    let icon = if cover.is_some() { None } else { c.icon.as_ref().and_then(|i| symbol(i, tint)).map(png) };
    Card { label: c.label, value, sub, tint: tint.map(|[r, g, b]| format!("#{r:02x}{g:02x}{b:02x}")), icon, cover, progress: c.progress, urgent: c.urgent, link: format!("pal://bar/{}", c.key) }
}

/// What a card says large and the line under it, as the strip does (`glanceText` in Glance.tsx).
fn says(count: Option<u64>, title: Option<&str>, tooltip: Option<&str>) -> (String, Option<String>) {
    let tip = tooltip.and_then(|t| t.lines().next()).map(str::trim).filter(|t| !t.is_empty());
    let value = count.map(|n| n.to_string()).or_else(|| title.filter(|t| !t.is_empty()).or(tip).map(str::to_string)).unwrap_or_default();
    let sub = tip.filter(|t| *t != value).map(str::to_string);
    (value, sub)
}

const COVER: u32 = 160;

/// An item's picture: a file on disk at the widget's size, anything else as the bar has it.
fn picture(icon: &serde_json::Value) -> Option<Vec<u8>> {
    let src = icon.get("image")?.as_str()?;
    if src.starts_with('/') {
        return std::fs::read(pal_core::icons::thumbnail(&crate::icon::image_file(src)?, COVER).ok()?).ok();
    }
    glyph::image(icon).map(|i| i.png())
}

fn symbol(icon: &serde_json::Value, tint: Option<[u8; 3]>) -> Option<Vec<u8>> {
    let glyph = icon.as_str().or_else(|| icon.get("glyph")?.as_str())?;
    let mut chars = glyph.chars();
    let (c, None) = (chars.next()?, chars.next()) else { return None };
    glyph::render(c, &glyph::Style { color: Some(tint.unwrap_or([0x8a, 0x8a, 0x94])), ..Default::default() }).map(|i| i.png())
}

/// A manifest tile's colour: a brand name (`BRAND_HEX` in icons.ts) or `#rrggbb`; none for one near black, which would not show.
fn brand(name: &str) -> Option<[u8; 3]> {
    let hex = match name {
        "red" => "#e5484d",
        "orange" => "#ec6a2c",
        "amber" => "#d98c0a",
        "green" => "#2e9e5f",
        "teal" => "#139c8f",
        "cyan" => "#0e8fbe",
        "blue" => "#2f74e0",
        "indigo" => "#5854d6",
        "violet" => "#8a4fd0",
        "pink" => "#d23f9c",
        "slate" => "#5f6b7c",
        other => other,
    };
    let n = hex.strip_prefix('#').filter(|h| h.len() == 6).and_then(|h| u32::from_str_radix(h, 16).ok())?;
    let rgb = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
    rgb.iter().any(|&c| c > 70).then_some(rgb)
}

// ---- what a tile or an icon on the home screen runs --------------------------

/// Who a `run` is to the core: a remote page, so what belongs to a device goes back to it.
const RUNNER: &str = "remote:tile:main";

/// `POST /__pal/run`, a `pal://` link that acts, from a tile or an icon the
/// person put on their phone: run with nothing asked, as a pick on the
/// remote page is. Answers what the phone does with it: `say` a line,
/// `copy` a text, `open` addresses, or go to `link` when it needs the panel.
pub async fn run(app: &AppHandle, link: &str) -> Response {
    match crate::deeplink::run_for_device(app, link, RUNNER).await {
        Ok(r) => axum::Json(answer(link, &r)).into_response(),
        Err(e) => (StatusCode::UNPROCESSABLE_ENTITY, axum::Json(serde_json::json!({ "say": e }))).into_response(),
    }
}

fn answer(link: &str, r: &serde_json::Value) -> serde_json::Value {
    let client = &r["client"];
    let copy = client["copy"].as_str().or_else(|| client["copy"]["text"].as_str());
    let toast = [r["toast"]["title"].as_str(), r["toast"]["message"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(": ");
    let say = client["hud"].as_str().map(str::to_string).or((!toast.is_empty()).then_some(toast)).or(client["large_type"].as_str().map(str::to_string));
    let mut out = serde_json::json!({ "say": say, "copy": copy, "open": client["open"] });
    if ["push", "show", "view", "form"].iter().any(|k| r.get(*k).is_some()) {
        let push = &r["push"];
        let from: Vec<&str> = link.split("://").nth(1).unwrap_or_default().split(['/', '?']).collect();
        out["link"] = match (push["extension"].as_str(), push["palette"].as_str(), from.as_slice()) {
            (Some(e), Some(p), _) if push["args"].is_null() => format!("pal://open/{e}/{p}").into(),
            (_, _, ["run", e, p, ..]) => format!("pal://open/{e}/{p}").into(),
            (_, _, ["bar", e, i, ..]) => format!("pal://bar/{e}/{i}").into(),
            _ => serde_json::Value::Null,
        };
    }
    out
}

/// How long the items keep rendering for a widget that asked with no page open.
pub const DRAW_FOR: std::time::Duration = std::time::Duration::from_secs(20);
/// What the items get to render in before the first answer.
pub const DRAW_IN: std::time::Duration = std::time::Duration::from_millis(1800);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_says_its_count_then_its_title_then_its_tooltip() {
        assert_eq!(says(Some(3), Some("Mail"), Some("3 unread\nmore")), ("3".into(), Some("3 unread".into())));
        assert_eq!(says(None, Some("6°"), None), ("6°".into(), None));
        assert_eq!(says(None, None, Some("Nothing on")), ("Nothing on".into(), None));
    }

    #[test]
    fn a_run_answers_what_the_phone_does_with_it() {
        let v = answer("pal://run/a/b/c", &serde_json::json!({ "client": { "copy": { "text": "x" }, "hud": "Done" } }));
        assert_eq!((v["say"].as_str(), v["copy"].as_str()), (Some("Done"), Some("x")));
        assert_eq!(answer("pal://run/a/b/c", &serde_json::json!({ "toast": { "title": "No", "message": "why" } }))["say"], "No: why");
        assert_eq!(answer("pal://run/a/b/c?args=1", &serde_json::json!({ "form": {} }))["link"], "pal://open/a/b");
        assert_eq!(answer("pal://run/a/b/c", &serde_json::json!({ "push": { "extension": "d", "palette": "e" } }))["link"], "pal://open/d/e");
        assert_eq!(answer("pal://bar/a/i?action=x", &serde_json::json!({ "view": {} }))["link"], "pal://bar/a/i");
    }

    #[test]
    fn a_colour_is_a_brand_or_a_hex_that_shows() {
        assert_eq!(brand("blue"), Some([0x2f, 0x74, 0xe0]));
        assert_eq!(brand("#1ed760"), Some([0x1e, 0xd7, 0x60]));
        assert_eq!(brand("ink"), None);
        assert_eq!(brand("#101010"), None);
    }

    #[test]
    fn a_fingerprint_is_of_the_certificate_not_its_text() {
        assert_eq!(fingerprint("-----BEGIN CERTIFICATE-----\nYWJj\n-----END CERTIFICATE-----\n").as_deref(), Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
        assert_eq!(fingerprint("nothing"), None);
    }
}
