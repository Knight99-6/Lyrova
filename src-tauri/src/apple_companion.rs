//! Apple Music 伴侣窗口（captain 2026-12-23 批准非官方路，
//! 自备密钥官方路并存）：隐藏窗口开官方 music.apple.com，
//! 用户在 Apple 自己的页面登录，凭据只留在伴侣窗独立
//! profile 里，不提取 token、不带出窗口。资料/歌单/歌词/
//! 播放经页面内 MusicKit 白名单操作完成，结果经 nonce
//! 结果槽回传。远程窗不开 Tauri IPC 权限（capabilities
//! windows 清单不含本窗），页面调不了 invoke。
//!
//! 已知风险（待真机验）：隐藏窗口首次起播可能被 Chromium
//! DeferMediaLoad 卡住（页面 hidden 且没放过媒体）。本模块
//! 起播时不弹窗到前台；若真机卡死，下一步经 with_webview
//! 拿 WebView2 controller 钉 IsVisible（窗口仍隐藏）。

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub const APPLE_COMPANION_LABEL: &str = "apple-companion";
const APPLE_COMPANION_URL: &str = "https://music.apple.com/";

static APPLE_NONCE: AtomicU64 = AtomicU64::new(1);

fn apple_host_allowed(url: &tauri::Url) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    const ALLOWED: [&str; 5] = [
        "music.apple.com",
        "account.apple.com",
        "appleid.apple.com",
        "idmsa.apple.com",
        "auth.apple.com",
    ];
    ALLOWED
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")))
}

fn apple_companion_dir(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    if let Ok(dir) = std::env::var("LYROVA_DATA_DIR") {
        if !dir.trim().is_empty() {
            return Some(std::path::PathBuf::from(dir).join("apple-companion"));
        }
    }
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("apple-companion"))
}

/// 建/显示/隐藏伴侣窗。show=true 只在登录时（用户主动点），
/// 平时隐藏常驻供歌单/播放；不抢前台焦点之外的事。
#[tauri::command]
pub async fn apple_companion_open(app: tauri::AppHandle, show: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(APPLE_COMPANION_LABEL) {
        if show {
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            let _ = window.hide();
        }
        return Ok(());
    }
    let url: tauri::Url = APPLE_COMPANION_URL
        .parse()
        .map_err(|e| format!("网址解析失败: {e}"))?;
    let mut builder = WebviewWindowBuilder::new(&app, APPLE_COMPANION_LABEL, WebviewUrl::External(url))
        .title("Apple Music 登录（登录后自动保存，可关掉此窗）")
        .inner_size(1100.0, 760.0)
        .visible(show)
        // 自动播放放行（伴侣窗内 MusicKit 起播无用户手势）；
        // additional_browser_args 会替换 wry 默认参数，默认的
        // disable-features 必须一并写回。参数不同的 webview
        // 必须用独立 data_directory（见下）。
        .additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
             --autoplay-policy=no-user-gesture-required",
        )
        .on_navigation(|url| apple_host_allowed(url))
        .on_new_window(|url, _features| {
            if apple_host_allowed(&url) {
                tauri::webview::NewWindowResponse::Allow
            } else {
                tauri::webview::NewWindowResponse::Deny
            }
        });
    if let Some(dir) = apple_companion_dir(&app) {
        let _ = std::fs::create_dir_all(&dir);
        builder = builder.data_directory(dir);
    }
    builder
        .build()
        .map_err(|e| format!("打开 Apple Music 伴侣窗失败: {e}"))?;
    Ok(())
}

/// 白名单操作 JS：只认固定 op，参数以 JSON 注入，不拼用户
/// 字符串进代码。结果写 window.__lyrovaApple[nonce]（JSON 串），
/// Rust 侧轮询 eval_with_callback 读取。
fn apple_op_script(op: &str, payload_json: &str, nonce: u64) -> Result<String, String> {
    const OPS: [&str; 12] = [
        "status",
        "profile",
        "playlists",
        "playlistTracks",
        "search",
        "lyrics",
        "play",
        "pause",
        "resume",
        "seek",
        "volume",
        "playbackStatus",
    ];
    if !OPS.contains(&op) {
        return Err(format!("Apple 操作不合法: {op}"));
    }
    // payload 必须是合法 JSON 对象，防注入。
    let payload: serde_json::Value =
        serde_json::from_str(payload_json).map_err(|_| "Apple 操作参数不合法".to_string())?;
    if !payload.is_object() {
        return Err("Apple 操作参数不合法".to_string());
    }
    let payload = payload.to_string();
    Ok(format!(
        r#"(function() {{
  window.__lyrovaApple = window.__lyrovaApple || {{}};
  var nonce = {nonce};
  (async function() {{
    var P = {payload};
    function done(v) {{ window.__lyrovaApple[nonce] = JSON.stringify(v); }}
    try {{
      // 伴侣窗多为隐藏重开，页面/MusicKit 初始化可能远慢于
      // 建窗后的固定等待；等就绪再执行，避免重同步每轮都
      // 静默撞上未加载（captain 真机 Apple 资料一直为空）。
      for (var waitTry = 0; waitTry < 80; waitTry++) {{
        if (window.MusicKit && MusicKit.getInstance) break;
        await new Promise(function(r) {{ setTimeout(r, 250); }});
      }}
      if (!window.MusicKit || !MusicKit.getInstance) {{
        done({{ error: "MusicKit 还没加载好，稍后再试" }}); return;
      }}
      var mk = MusicKit.getInstance();
      async function api(path, query, method, body) {{
        var fetchOptions = {{ method: method || "GET" }};
        if (body) fetchOptions.body = JSON.stringify(body);
        var r;
        if (mk.api && mk.api.v3 && mk.api.v3.music) {{
          r = await mk.api.v3.music(path, query || {{}}, {{ fetchOptions: fetchOptions }});
        }} else if (mk.api && mk.api.music) {{
          r = await mk.api.music(path, query || {{}}, fetchOptions);
        }} else {{
          throw new Error("MusicKit API 不可用");
        }}
        var payload = (r && r.data) ? r.data : r;
        return payload;
      }}
      function artwork(u, size) {{
        if (!u) return "";
        return u.replace("{{w}}", size).replace("{{h}}", size).replace("{{f}}", "jpg");
      }}
      function songOf(item) {{
        var a = item.attributes || {{}};
        var catalogId = (a.playParams && a.playParams.catalogId) ||
          (String(item.id).indexOf("i.") === 0 ? "" : item.id);
        return {{
          id: item.id, name: a.name || "", artist: a.artistName || "",
          album: a.albumName || "",
          duration: Math.round((a.durationInMillis || 0) / 1000),
          source: "apple", cover: artwork(a.artwork && a.artwork.url, 512),
          extra: catalogId ? {{ catalog_id: String(catalogId) }} : {{}}
        }};
      }}
      var op = "{op}";
      if (op === "status") {{
        var storefront = mk.storefrontId || "";
        var authorized = !!mk.isAuthorized;
        if (!authorized) {{
          try {{
            var sf = await api("v1/me/storefront", {{}});
            if (sf && sf.data && sf.data[0]) {{
              storefront = sf.data[0].id || storefront;
              authorized = true;
            }}
          }} catch (e) {{ /* 401/403 = 未登录 */ }}
        }}
        done({{
          authorized: authorized, storefront: storefront,
          previewOnly: !!mk.previewOnly,
          hasSubscription: !!(mk.hasMusicSubscription && mk.hasMusicSubscription())
        }});
      }} else if (op === "profile") {{
        var name = "", avatar = "", storefront2 = mk.storefrontId || "";
        var diag = {{ authorized: !!mk.isAuthorized, storefront: "", social: "", account: "" }};
        try {{
          var sf2 = await api("v1/me/storefront", {{}});
          if (sf2 && sf2.data && sf2.data[0]) storefront2 = sf2.data[0].id || storefront2;
          diag.storefront = storefront2 || "empty";
          if (storefront2) diag.authorized = true;
        }} catch (e) {{ diag.storefront = "err:" + String(e && e.message ? e.message : e).slice(0, 120); }}
        try {{
          var sp = await api("v1/me/social-profile", {{}});
          var attr = sp && sp.data && sp.data[0] && sp.data[0].attributes;
          diag.social = "data=" + ((sp && sp.data && sp.data.length) || 0) +
            " keys=" + (attr ? Object.keys(attr).join(",") : "");
          if (attr) {{
            name = attr.name || attr.handle || "";
            avatar = artwork(attr.artwork && attr.artwork.url, 256);
          }}
        }} catch (e) {{
          diag.social = "err:" + String(e && e.message ? e.message : e).slice(0, 160);
        }}
        if (!name || !avatar) {{
          // 账号没建 Apple Music 社交资料时 social-profile
          // 为空；再试账号接口的明确资料字段，只认名字/头像
          // 语义字段，不拿邮箱、ID 或订阅信息冒充昵称头像。
          try {{
            var ac = await api("v1/me/account", {{ meta: "subscription" }});
            var aattr = ac && ac.data && ac.data[0] && ac.data[0].attributes;
            diag.account = "data=" + ((ac && ac.data && ac.data.length) || 0) +
              " keys=" + (aattr ? Object.keys(aattr).join(",") : "") +
              " metaKeys=" + (ac && ac.meta ? Object.keys(ac.meta).join(",") : "");
            if (aattr) {{
              if (!name) name = aattr.name || aattr.handle || aattr.displayName || "";
              if (!avatar) avatar = artwork(
                (aattr.artwork && aattr.artwork.url) || aattr.avatarUrl ||
                aattr.profilePictureUrl || "", 256);
            }}
          }} catch (e) {{
            diag.account = "err:" + String(e && e.message ? e.message : e).slice(0, 160);
          }}
        }}
        done({{ name: name, avatar: avatar, storefront: storefront2,
          diag: JSON.stringify(diag) }});
      }} else if (op === "playlists") {{
        var pls = [], offset = 0;
        for (var page = 0; page < 20; page++) {{
          var r1 = await api("v1/me/library/playlists",
            {{ limit: 100, offset: offset, extend: "tags" }});
          var items = (r1 && r1.data) || [];
          for (var i = 0; i < items.length; i++) {{
            var at = items[i].attributes || {{}};
            pls.push({{
              id: items[i].id, name: at.name || "",
              cover: artwork(at.artwork && at.artwork.url, 512),
              source: "apple", track_count: 0
            }});
          }}
          if (!r1 || !r1.next || items.length === 0) break;
          var m = /offset=(\\d+)/.exec(r1.next);
          offset = m ? parseInt(m[1], 10) : offset + items.length;
        }}
        done({{ playlists: pls }});
      }} else if (op === "playlistTracks") {{
        var songs = [], offset2 = 0;
        for (var page2 = 0; page2 < 20; page2++) {{
          var r2 = await api("v1/me/library/playlists/" + encodeURIComponent(P.id) + "/tracks",
            {{ limit: 100, offset: offset2, include: "catalog" }});
          var items2 = (r2 && r2.data) || [];
          for (var j = 0; j < items2.length; j++) songs.push(songOf(items2[j]));
          if (!r2 || !r2.next || items2.length === 0) break;
          var m2 = /offset=(\\d+)/.exec(r2.next);
          offset2 = m2 ? parseInt(m2[1], 10) : offset2 + items2.length;
        }}
        done({{ songs: songs }});
      }} else if (op === "search") {{
        var store = P.storefront || mk.storefrontId || "cn";
        var r3 = await api("v1/catalog/" + store + "/search",
          {{ term: P.term || "", types: "songs", limit: 20, offset: 0 }});
        var found = (r3 && r3.results && r3.results.songs && r3.results.songs.data) || [];
        done({{ songs: found.map(songOf) }});
      }} else if (op === "lyrics") {{
        var store2 = P.storefront || mk.storefrontId || "cn";
        var r4 = await api("v1/catalog/" + store2 + "/songs/" +
          encodeURIComponent(P.catalogId) + "/syllable-lyrics", {{}});
        var ttml = r4 && r4.data && r4.data[0] && r4.data[0].attributes &&
          r4.data[0].attributes.ttml;
        done({{ ttml: ttml || "" }});
      }} else if (op === "play") {{
        if (P.storefront && mk.storefrontId !== P.storefront) {{
          try {{ mk.storefrontId = P.storefront; }} catch (e) {{}}
        }}
        try {{ mk.setShuffleMode(0); mk.setRepeatMode(0); }} catch (e) {{}}
        if (typeof P.volume === "number") {{ try {{ mk.volume = P.volume; }} catch (e) {{}} }}
        await mk.setQueue({{ song: String(P.catalogId), startPlaying: false,
          startTime: P.startTime || 0 }});
        var playPromise = mk.play();
        if (playPromise && playPromise.catch) playPromise.catch(function() {{}});
        done({{ ok: true }});
      }} else if (op === "pause") {{
        mk.pause(); done({{ ok: true }});
      }} else if (op === "resume") {{
        var rp = mk.play();
        if (rp && rp.catch) rp.catch(function() {{}});
        done({{ ok: true }});
      }} else if (op === "seek") {{
        await mk.seekToTime(P.time || 0); done({{ ok: true }});
      }} else if (op === "volume") {{
        mk.volume = Math.max(0, Math.min(1, P.volume || 0)); done({{ ok: true }});
      }} else if (op === "playbackStatus") {{
        var item = mk.nowPlayingItem;
        var catalogId2 = "";
        if (item) {{
          catalogId2 = (item.attributes && item.attributes.playParams &&
            item.attributes.playParams.catalogId) || item.id || "";
        }}
        done({{
          isPlaying: !!mk.isPlaying,
          currentTime: mk.currentPlaybackTime || 0,
          duration: item && item.attributes ?
            (item.attributes.durationInMillis || 0) / 1000 : 0,
          catalogId: String(catalogId2 || ""),
          playbackState: mk.playbackState
        }});
      }}
    }} catch (e) {{
      done({{ error: String(e && e.message ? e.message : e) }});
    }}
  }})();
}})()"#
    ))
}

/// 执行白名单操作并等结果（最长 25 秒）。伴侣窗没开先隐藏建窗。
#[tauri::command]
pub async fn apple_companion_eval(
    app: tauri::AppHandle,
    op: String,
    payload: String,
) -> Result<String, String> {
    if app.get_webview_window(APPLE_COMPANION_LABEL).is_none() {
        apple_companion_open(app.clone(), false).await?;
        // 首次建窗页面要加载 MusicKit，等一等再 eval。
        let _ = tauri::async_runtime::spawn_blocking(|| {
            std::thread::sleep(Duration::from_millis(2500))
        })
        .await;
    }
    let window = app
        .get_webview_window(APPLE_COMPANION_LABEL)
        .ok_or_else(|| "Apple Music 伴侣窗没打开".to_string())?;
    // 当前页必须是 Apple 官方域，导航走了就拒绝 eval。
    if let Ok(url) = window.url() {
        if !apple_host_allowed(&url) {
            return Err("Apple Music 伴侣窗不在官方页面，请重新打开登录".to_string());
        }
    }
    let nonce = APPLE_NONCE.fetch_add(1, Ordering::SeqCst);
    let script = apple_op_script(&op, &payload, nonce)?;
    window
        .eval(script)
        .map_err(|e| format!("Apple Music 操作下发失败: {e}"))?;
    let read_script = format!(
        "window.__lyrovaApple && window.__lyrovaApple[{nonce}] || ''"
    );
    for _ in 0..125 {
        let _ = tauri::async_runtime::spawn_blocking(|| {
            std::thread::sleep(Duration::from_millis(200))
        })
        .await;
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let read = read_script.clone();
        if window
            .eval_with_callback(read, move |result| {
                let _ = tx.send(result);
            })
            .is_err()
        {
            continue;
        }
        if let Ok(raw) = rx.recv_timeout(Duration::from_millis(500)) {
            // eval 结果序列化为 JSON 字符串：先解一层。
            let value: serde_json::Value =
                serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null);
            let text = value.as_str().unwrap_or("").to_string();
            if !text.is_empty() {
                // 清结果槽，防迟到回包串扰。
                let _ = window.eval(format!(
                    "if (window.__lyrovaApple) delete window.__lyrovaApple[{nonce}]"
                ));
                return Ok(text);
            }
        }
    }
    Err("Apple Music 操作超时（伴侣窗可能还没登录或网络慢）".to_string())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn op_whitelist_and_payload_guard() {
        assert!(apple_op_script("status", "{}", 1).is_ok());
        assert!(apple_op_script("evil", "{}", 1).is_err());
        assert!(apple_op_script("status", "[]", 1).is_err());
        assert!(apple_op_script("status", "not json", 1).is_err());
        let script = apple_op_script("search", r#"{"term":"a\";alert(1);//"}"#, 7).unwrap();
        // 参数以 JSON 字面量注入，引号被转义，不成代码。
        assert!(script.contains("alert(1)"));
        assert!(!script.contains("a\";alert"));
    }

    #[test]
    fn host_allowlist() {
        let ok: tauri::Url = "https://music.apple.com/cn".parse().unwrap();
        let bad: tauri::Url = "https://evil.com/".parse().unwrap();
        let sub: tauri::Url = "https://idmsa.apple.com/login".parse().unwrap();
        assert!(apple_host_allowed(&ok));
        assert!(apple_host_allowed(&sub));
        assert!(!apple_host_allowed(&bad));
    }
}
