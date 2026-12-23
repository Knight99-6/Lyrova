//! Lyrova Spotify 原生播放 helper。
//! stdin 一行 JSON: {"access_token","client_id","track_id",
//! "bitrate","proxy_url"?}
//! stdout 一行 JSON: {"cdn_url","key_hex","format"} 或 {"error"}。
//! stderr 阶段诊断（不含令牌），sidecar 记日志定位真因。
//! 令牌只经 stdin，不进 argv/日志。需 Premium；一部分新
//! Premium 账号平台不发音频密钥，error 里如实带 audio key。
//!
//! 真机教训（2026-12-23）：helper 非零退出且 stdout/stderr
//! 全空，只剩 exit status 1，无从定位。修法：panic hook 写
//! stderr、run 放 tokio::spawn 捕获 panic 转 {error}、每阶段
//! eprintln 诊断、stdout 显式 flush。另 knight 走 Clash 系统
//! 代理，helper 直连 AP 大概率不通，sidecar 把系统代理经
//! proxy_url 传进来走 HTTP CONNECT 隧道。

use std::io::{Read, Write};

use librespot_core::{
    authentication::Credentials, cdn_url::CdnUrl, config::SessionConfig, session::Session,
    SpotifyId, SpotifyUri,
};
use librespot_metadata::audio::{AudioFileFormat, AudioItem};
use serde::Deserialize;

#[derive(Deserialize)]
struct Request {
    access_token: String,
    client_id: String,
    track_id: String,
    bitrate: u32,
    #[serde(default)]
    proxy_url: Option<String>,
}

fn diag(stage: &str) {
    eprintln!("[spotify-helper] stage={stage}");
    let _ = std::io::stderr().flush();
}

fn formats_for(bitrate: u32) -> [AudioFileFormat; 7] {
    use AudioFileFormat::*;
    match bitrate {
        96 => [
            OGG_VORBIS_96, MP3_96, OGG_VORBIS_160, MP3_160, MP3_256, OGG_VORBIS_320, MP3_320,
        ],
        160 => [
            OGG_VORBIS_160, MP3_160, OGG_VORBIS_96, MP3_96, MP3_256, OGG_VORBIS_320, MP3_320,
        ],
        _ => [
            OGG_VORBIS_320, MP3_320, MP3_256, OGG_VORBIS_160, MP3_160, OGG_VORBIS_96, MP3_96,
        ],
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

async fn run(req: Request) -> Result<serde_json::Value, String> {
    diag("parse-track");
    let uri = if req.track_id.starts_with("spotify:") {
        SpotifyUri::from_uri(&req.track_id).map_err(|e| e.to_string())?
    } else {
        SpotifyUri::Track {
            id: SpotifyId::from_base62(&req.track_id).map_err(|e| e.to_string())?,
        }
    };
    let track_id: SpotifyId = (&uri).try_into().map_err(|e: librespot_core::Error| e.to_string())?;

    let mut config = SessionConfig::default();
    if !req.client_id.is_empty() {
        config.client_id = req.client_id;
    }
    if let Some(proxy) = req.proxy_url.as_deref().filter(|p| !p.is_empty()) {
        match url::Url::parse(proxy) {
            Ok(u) => {
                diag("proxy-set");
                config.proxy = Some(u);
            }
            Err(e) => diag(&format!("proxy-parse-fail {e}")),
        }
    }
    // Session::new 内部取 Handle::current()，必须在 tokio runtime 内。
    diag("session-new");
    let session = Session::new(config, None);
    diag("connect");
    tokio::time::timeout(
        std::time::Duration::from_secs(20),
        session.connect(Credentials::with_access_token(req.access_token), false),
    )
    .await
    .map_err(|_| "Spotify 会话连接超时".to_string())?
    .map_err(|e| format!("Spotify 会话连接失败: {e}"))?;
    diag("connected");

    diag("get-file");
    let item = AudioItem::get_file(&session, uri.clone())
        .await
        .map_err(|e| format!("Spotify 取音频文件失败: {e}"))?;
    let mut files = item.files;
    diag(&format!("files={}", files.len()));
    let mut key_track_id = track_id;
    if files.is_empty() {
        // 本曲无文件时试 alternatives（同版替代曲目）。
        if let Some(alts) = item.alternatives {
            for alt in alts.0 {
                if let Ok(alt_item) = AudioItem::get_file(&session, alt.clone()).await {
                    if !alt_item.files.is_empty() {
                        files = alt_item.files;
                        if let Ok(id) = SpotifyId::try_from(&alt) {
                            key_track_id = id;
                        }
                        break;
                    }
                }
            }
        }
        diag(&format!("alt-files={}", files.len()));
    }
    let (format, file_id) = formats_for(req.bitrate)
        .iter()
        .find_map(|f| files.get(f).map(|id| (*f, *id)))
        .ok_or_else(|| "这首歌没有可播的音频文件（可能无版权/地区限制）".to_string())?;

    diag("audio-key");
    let key = session
        .audio_key()
        .request(key_track_id, file_id)
        .await
        .map_err(|e| format!("audio key unavailable: {e}"))?;
    diag("cdn-resolve");
    let cdn = CdnUrl::new(file_id)
        .resolve_audio(&session)
        .await
        .map_err(|e| format!("Spotify 音频地址解析失败: {e}"))?;
    let urls = cdn
        .try_get_urls()
        .map_err(|e| format!("Spotify 音频地址为空: {e}"))?;
    let url = urls.first().cloned().unwrap_or_default();
    session.shutdown();
    diag("done");
    Ok(serde_json::json!({
        "cdn_url": url,
        "key_hex": hex(&key.0),
        "format": format!("{format:?}"),
    }))
}

fn emit(v: serde_json::Value) {
    println!("{v}");
    let _ = std::io::stdout().flush();
}

#[tokio::main]
async fn main() {
    // panic 先写 stderr 诊断（位置+消息，不含令牌），
    // stdout 的 {error} 由 spawn 的 JoinError 分支补发，
    // 保证任何死法都有一行 JSON + 阶段日志，不再零输出。
    std::panic::set_hook(Box::new(|info| {
        let loc = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_default();
        let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "unknown panic".to_string()
        };
        eprintln!("[spotify-helper] panic at {loc}: {msg}");
        let _ = std::io::stderr().flush();
    }));
    diag("start");
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        emit(serde_json::json!({"error": "读取请求失败"}));
        return;
    }
    let req: Request = match serde_json::from_str(&input) {
        Ok(r) => r,
        Err(_) => {
            emit(serde_json::json!({"error": "请求参数不合法"}));
            return;
        }
    };
    // spawn 隔离 panic：librespot 内部 unwrap 也能转成
    // {error} 回 sidecar，而不是进程非零退出零输出。
    match tokio::spawn(run(req)).await {
        Ok(Ok(v)) => emit(v),
        Ok(Err(e)) => {
            diag(&format!("error {e}"));
            emit(serde_json::json!({"error": e}));
        }
        Err(join_err) => {
            let msg = if join_err.is_panic() {
                let payload = join_err.into_panic();
                if let Some(s) = payload.downcast_ref::<&str>() {
                    s.to_string()
                } else if let Some(s) = payload.downcast_ref::<String>() {
                    s.clone()
                } else {
                    "unknown panic".to_string()
                }
            } else {
                "任务被取消".to_string()
            };
            diag(&format!("panic-caught {msg}"));
            emit(serde_json::json!({
                "error": format!("Spotify 播放组件内部错误: {msg}")
            }));
        }
    }
}
