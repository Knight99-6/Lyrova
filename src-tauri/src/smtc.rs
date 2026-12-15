// Windows 系统媒体控件 SMTC（队列第 3 批，锁屏歌词调研）：
// 锁屏界面不开放给普通应用自定义内容，歌词行塞不进锁屏；
// 系统只显示 SMTC 的标题/歌手/专辑/封面/播放控制。所以
// 把这四样 + 播放状态 + 进度时间线同步给 SMTC，锁屏和
// 音量浮层里信息齐全、按钮能暂停/切歌（经 player-control
// 事件通道回前端，与全局快捷键/托盘/任务栏按钮同一路）。
// 替代看歌词：桌面歌词、多屏歌词。
//
// 桌面应用取 SMTC 必须走 ISystemMediaTransportControlsInterop
// ::GetForWindow(主窗口 HWND)，不能用 UWP 的 GetForCurrentView。
// 首次 set_state 时惰性初始化并注册 ButtonPressed；所有
// 失败落 %TEMP% 日志不 panic，SMTC 坏了不挡播放。
#![cfg(windows)]

use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};

use windows::core::{factory, HSTRING};
use windows::Foundation::{TimeSpan, TypedEventHandler, Uri};
use windows::Media::{
    MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
    SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
    SystemMediaTransportControlsTimelineProperties,
};
use windows::Storage::Streams::RandomAccessStreamReference;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
static CONTROLS: Mutex<Option<SystemMediaTransportControls>> = Mutex::new(None);
/// 上次写入的封面 URL，封面没变不重复 SetThumbnail
/// （每 5 秒进度推送不该反复让系统拉图）。
static LAST_COVER: Mutex<String> = Mutex::new(String::new());
/// 上次写入的标题/歌手/专辑，三样没变不重写 DisplayUpdater。
static LAST_META: Mutex<(String, String, String)> =
    Mutex::new((String::new(), String::new(), String::new()));

fn smtc_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-smtc.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// setup 时记下 AppHandle 与主窗口 HWND（同 thumbbar 先例），
/// SMTC 本体等第一次 set_state 再建，启动不白占系统会话。
pub fn install(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let _ = APP.set(app.clone());
    MAIN_HWND.store(hwnd.0 as isize, Ordering::Relaxed);
}

fn ensure_controls() -> Option<SystemMediaTransportControls> {
    let mut guard = CONTROLS.lock().ok()?;
    if let Some(controls) = guard.as_ref() {
        return Some(controls.clone());
    }
    let hwnd_raw = MAIN_HWND.load(Ordering::Relaxed);
    if hwnd_raw == 0 {
        return None;
    }
    let controls = (|| -> windows::core::Result<SystemMediaTransportControls> {
        let interop = factory::<
            SystemMediaTransportControls,
            ISystemMediaTransportControlsInterop,
        >()?;
        let controls: SystemMediaTransportControls =
            unsafe { interop.GetForWindow(HWND(hwnd_raw as *mut core::ffi::c_void))? };
        controls.SetIsEnabled(true)?;
        controls.SetIsPlayEnabled(true)?;
        controls.SetIsPauseEnabled(true)?;
        controls.SetIsNextEnabled(true)?;
        controls.SetIsPreviousEnabled(true)?;
        controls.ButtonPressed(&TypedEventHandler::<
            SystemMediaTransportControls,
            SystemMediaTransportControlsButtonPressedEventArgs,
        >::new(|_sender, args| {
            if let Some(args) = args.as_ref() {
                if let Ok(button) = args.Button() {
                    let action = if button == SystemMediaTransportControlsButton::Play
                        || button == SystemMediaTransportControlsButton::Pause
                    {
                        Some("toggle")
                    } else if button == SystemMediaTransportControlsButton::Next {
                        Some("next")
                    } else if button == SystemMediaTransportControlsButton::Previous {
                        Some("prev")
                    } else {
                        None
                    };
                    if let (Some(action), Some(app)) = (action, APP.get()) {
                        crate::emit_player_control(app, action);
                    }
                }
            }
            Ok(())
        }))?;
        Ok(controls)
    })();
    match controls {
        Ok(controls) => {
            smtc_log("SMTC initialized");
            *guard = Some(controls.clone());
            Some(controls)
        }
        Err(e) => {
            smtc_log(&format!("SMTC init failed: {e}"));
            None
        }
    }
}

fn time_span(sec: f64) -> TimeSpan {
    let clamped = if sec.is_finite() && sec > 0.0 { sec } else { 0.0 };
    TimeSpan {
        Duration: (clamped * 10_000_000.0) as i64,
    }
}

/// 前端 set_smtc_state 命令入口：标题/歌手/专辑/封面/
/// 播放状态/时间线一次同步。没歌（title 空）置 Stopped，
/// 不留上一首的残影在锁屏上。
pub fn set_state(
    title: &str,
    artist: &str,
    album: &str,
    cover_url: &str,
    playing: bool,
    duration_sec: f64,
    position_sec: f64,
) {
    let Some(controls) = ensure_controls() else { return };
    let result = (|| -> windows::core::Result<()> {
        if title.is_empty() {
            controls.SetPlaybackStatus(MediaPlaybackStatus::Stopped)?;
            return Ok(());
        }
        let meta = (title.to_string(), artist.to_string(), album.to_string());
        let cover_changed = {
            let mut last = LAST_COVER.lock().unwrap_or_else(|e| e.into_inner());
            if *last != cover_url {
                *last = cover_url.to_string();
                true
            } else {
                false
            }
        };
        let meta_changed = {
            let mut last = LAST_META.lock().unwrap_or_else(|e| e.into_inner());
            if *last != meta {
                *last = meta;
                true
            } else {
                false
            }
        };
        if meta_changed || cover_changed {
            let updater = controls.DisplayUpdater()?;
            updater.SetType(MediaPlaybackType::Music)?;
            let music = updater.MusicProperties()?;
            music.SetTitle(&HSTRING::from(title))?;
            music.SetArtist(&HSTRING::from(artist))?;
            music.SetAlbumTitle(&HSTRING::from(album))?;
            if cover_changed {
                if cover_url.is_empty() {
                    // 无封面清掉缩略图，不留上一首的图。
                    let _ = updater.SetThumbnail(None::<&RandomAccessStreamReference>);
                } else if let Ok(uri) = Uri::CreateUri(&HSTRING::from(cover_url)) {
                    // 封面是本机 sidecar 的 http 地址，系统拉不到
                    // 就只是没图，标题歌手照常，不报错挡播放。
                    match RandomAccessStreamReference::CreateFromUri(&uri) {
                        Ok(stream) => {
                            let _ = updater.SetThumbnail(&stream);
                        }
                        Err(e) => smtc_log(&format!("SMTC thumbnail failed: {e}")),
                    }
                }
            }
            updater.Update()?;
        }
        controls.SetPlaybackStatus(if playing {
            MediaPlaybackStatus::Playing
        } else {
            MediaPlaybackStatus::Paused
        })?;
        if duration_sec > 0.0 {
            let timeline = SystemMediaTransportControlsTimelineProperties::new()?;
            timeline.SetStartTime(time_span(0.0))?;
            timeline.SetEndTime(time_span(duration_sec))?;
            timeline.SetPosition(time_span(position_sec.min(duration_sec)))?;
            controls.UpdateTimelineProperties(&timeline)?;
        }
        Ok(())
    })();
    if let Err(e) = result {
        smtc_log(&format!("SMTC set_state failed: {e}"));
        // 会话可能已失效（Explorer 重启等），清掉下次重建。
        if let Ok(mut guard) = CONTROLS.lock() {
            *guard = None;
        }
        if let Ok(mut last) = LAST_META.lock() {
            *last = (String::new(), String::new(), String::new());
        }
        if let Ok(mut last) = LAST_COVER.lock() {
            last.clear();
        }
    }
}
