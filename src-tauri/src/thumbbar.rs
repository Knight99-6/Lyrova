// Windows 任务栏缩略图工具栏（captain 追加）：鼠标悬停任务栏
// 图标出缩略图时，底部带上一首/播放暂停/下一首三按钮。
// ITaskbarList3::ThumbBarAddButtons 加按钮，WM_COMMAND +
// THBN_CLICKED 收点击，复用 player-control 事件通道。
// 时机坑（captain 实报任务栏按钮点不动）：微软要求收到
// TaskbarButtonCreated 后才能调 ITaskbarList3，而子类化装在
// setup，任务栏按钮若已创建、那条消息已发过就永远等不到，
// 所以 install 后还要延迟重试补加；Explorer 重启收到消息时
// 清标记重加；所有失败落 %TEMP% 日志。
// 探活坑（2026-12-12 23:37 captain 实报按钮没了，knight
// 日志实证）：上一版 ensure_added 先 UpdateButtons 探活、
// 成功才标记 ADDED，探活失败才 Add。结果 23:35:31 日志只有
// message filter allow + install + "verified (UpdateButtons
// ok)"，AddButtons 一次没调——UpdateButtons 在工具栏从未
// 加过时也返回 S_OK（无操作），探活是假阳性，Add 永远
// 轮不到，按钮就没了。上一版单次 Add 时按钮是可见的（只是
// 点击被 UIPI 拦）。所以必须先 Add、Add 成功才标记；启动期
// 重试无条件再 Add 几次兜底首次 Add 被丢弃（已加上时重复
// Add 只会失败、无副作用），不能凭 Update 成功判断已加。
// UIPI 坑（2026-12-12 knight 日志实证）：部署重启走
// LyrovaTest 计划任务 Highest，Lyrova 是管理员权限进程，
// Explorer（普通权限）发的 TaskbarButtonCreated 和点击
// WM_COMMAND(THBN_CLICKED) 全被 UIPI 拦下——日志只有
// install+AddButtons ok，消息和点击一次没到。必须
// ChangeWindowMessageFilterEx 放行这两条消息；captain 平时
// 双击普通权限启动放行也无害。
// 图标自绘 32x32 白色字形 HICON，不依赖外部资源文件。
// 同一子类化还处理 WM_GETMINMAXINFO：无框主窗最大化按
// 工作区铺满（任务栏隐藏时工作区等于全屏），见 wnd_proc。
#![cfg(windows)]

use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::OnceLock;

use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateBitmap, CreateDIBSection, DeleteObject, GetMonitorInfoW, MonitorFromWindow, BITMAPINFO,
    BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HDC, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::{
    ITaskbarList3, TaskbarList, THBF_ENABLED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THBN_CLICKED,
    THUMBBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, ChangeWindowMessageFilterEx, CreateIconIndirect, DestroyIcon, GetWindowRect,
    IsZoomed, RegisterWindowMessageW, SetWindowLongPtrW, GWLP_WNDPROC, HICON, ICONINFO,
    MINMAXINFO, MSGFLT_ALLOW, NCCALCSIZE_PARAMS, WM_COMMAND, WM_GETMINMAXINFO, WM_NCCALCSIZE,
    WNDPROC,
};

const ID_PREV: u32 = 1;
const ID_TOGGLE: u32 = 2;
const ID_NEXT: u32 = 3;

static OLD_PROC: AtomicIsize = AtomicIsize::new(0);
static TASKBAR_MSG: AtomicU32 = AtomicU32::new(0);
static PLAYING: AtomicBool = AtomicBool::new(false);
static MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
/// 按钮是否已成功加进任务栏（AddButtons 只能成功一次，
/// 成功后只能 UpdateButtons；Explorer 重启清掉重加）。
static ADDED: AtomicBool = AtomicBool::new(false);

/// 诊断日志：同迷你窗先例落 %TEMP%，按钮加不上/点不动有据可查。
fn thumb_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-thumbbar.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

fn tip(text: &str) -> [u16; 260] {
    let mut buf = [0u16; 260];
    for (i, c) in text.encode_utf16().take(259).enumerate() {
        buf[i] = c;
    }
    buf
}

/// 自绘字形图标：kind = prev/play/pause/next，白字透明底。
fn glyph_icon(kind: &str) -> Option<HICON> {
    const S: i32 = 32;
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: S,
        biHeight: -S, // top-down
        biPlanes: 1,
        biBitCount: 32,
        ..Default::default()
    };
    let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
    let color: HBITMAP = unsafe {
        CreateDIBSection(None::<HDC>, &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?
    };
    if bits.is_null() {
        unsafe { let _ = DeleteObject(color.into()); }
        return None;
    }
    let px = unsafe { std::slice::from_raw_parts_mut(bits as *mut u32, (S * S) as usize) };
    let mut set = |x: i32, y: i32| {
        if (0..S).contains(&x) && (0..S).contains(&y) {
            px[(y * S + x) as usize] = 0xFFFF_FFFF; // BGRA 白不透明
        }
    };
    let bar = |set: &mut dyn FnMut(i32, i32), x0: i32, x1: i32| {
        for x in x0..x1 {
            for y in 8..24 {
                set(x, y);
            }
        }
    };
    // 三角形：x 从尖到到宽，y 半高随 x 线性。
    let tri = |set: &mut dyn FnMut(i32, i32), tip_x: i32, base_x: i32| {
        let (lo, hi) = if tip_x < base_x { (tip_x, base_x) } else { (base_x, tip_x) };
        for x in lo..=hi {
            let f = (x - tip_x).abs() as f32 / (base_x - tip_x).abs() as f32;
            let half = (f * 8.0) as i32;
            for y in (16 - half)..=(16 + half) {
                set(x, y);
            }
        }
    };
    match kind {
        "prev" => { bar(&mut set, 6, 10); tri(&mut set, 13, 27); }
        "next" => { bar(&mut set, 22, 26); tri(&mut set, 19, 5); }
        "pause" => { bar(&mut set, 9, 14); bar(&mut set, 18, 23); }
        _ => tri(&mut set, 25, 10), // play
    }
    let zeros = [0u8; 32 * 4];
    let mask = unsafe { CreateBitmap(S, S, 1, 1, Some(zeros.as_ptr() as *const _)) };
    let info = ICONINFO {
        fIcon: true.into(),
        xHotspot: 0,
        yHotspot: 0,
        hbmMask: mask,
        hbmColor: color,
    };
    let icon = unsafe { CreateIconIndirect(&info).ok() };
    unsafe {
        let _ = DeleteObject(mask.into());
        let _ = DeleteObject(color.into());
    }
    icon
}

fn buttons() -> Vec<THUMBBUTTON> {
    let playing = PLAYING.load(Ordering::Relaxed);
    let mk = |id: u32, kind: &str, text: &str| THUMBBUTTON {
        dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
        iId: id,
        iBitmap: 0,
        hIcon: glyph_icon(kind).unwrap_or_default(),
        szTip: tip(text),
        dwFlags: THBF_ENABLED,
    };
    vec![
        mk(ID_PREV, "prev", "上一首"),
        mk(ID_TOGGLE, if playing { "pause" } else { "play" }, if playing { "暂停" } else { "播放" }),
        mk(ID_NEXT, "next", "下一首"),
    ]
}

/// 调一次 ITaskbarList3（update=false 加按钮/true 更新图标），
/// 返回是否成功；失败原因落日志，不再静默吞掉。quiet=true
/// 是探活式 Update（按钮还没加上时失败是预期，不刷日志）。
fn apply(update: bool) -> bool {
    apply_quiet(update, false)
}

fn apply_quiet(update: bool, quiet: bool) -> bool {
    let raw = MAIN_HWND.load(Ordering::Relaxed);
    if raw == 0 {
        return false;
    }
    let hwnd = HWND(raw as *mut core::ffi::c_void);
    let btns = buttons();
    let ok = unsafe {
        // 重试线程/命令线程可能没初始化 COM，先补上（已初始化
        // 返回 S_FALSE 也要配平 CoUninitialize；模式冲突则不配平）。
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let paired = hr.is_ok();
        let result = CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
            .and_then(|list| {
                list.HrInit()?;
                if update {
                    list.ThumbBarUpdateButtons(hwnd, &btns)
                } else {
                    list.ThumbBarAddButtons(hwnd, &btns)
                }
            });
        if paired {
            CoUninitialize();
        }
        match result {
            Ok(()) => true,
            Err(e) => {
                if !quiet {
                    thumb_log(&format!(
                        "{} failed: {e}",
                        if update { "ThumbBarUpdateButtons" } else { "ThumbBarAddButtons" }
                    ));
                }
                false
            }
        }
    };
    for b in &btns {
        if !b.hIcon.is_invalid() {
            unsafe { let _ = DestroyIcon(b.hIcon); }
        }
    }
    ok
}

/// 真正调一次 ThumbBarAddButtons：成功才标记 ADDED 并
/// Update 同步当前播放图标。绝不能先 UpdateButtons 探活——
/// 工具栏从未加过时它也返回 S_OK，探活成功就永远不 Add，
/// 按钮直接没了（2026-12-12 23:35 knight 日志实证）。
/// 已加上时重复 Add 只会失败、无副作用，失败日志在已标记
/// 时静默，避免启动期重试刷屏。
fn add_attempt() {
    if apply_quiet(false, ADDED.load(Ordering::Relaxed)) {
        if !ADDED.swap(true, Ordering::Relaxed) {
            thumb_log("ThumbBarAddButtons ok");
        }
        apply_quiet(true, true);
    }
}

/// 确保按钮真在任务栏上：没标记就 Add 一次。
fn ensure_added() {
    if !ADDED.load(Ordering::Relaxed) {
        add_attempt();
    }
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg == WM_COMMAND && ((wparam.0 >> 16) & 0xFFFF) as u32 == THBN_CLICKED {
        let action = match (wparam.0 & 0xFFFF) as u32 {
            ID_PREV => Some("prev"),
            ID_TOGGLE => Some("toggle"),
            ID_NEXT => Some("next"),
            _ => None,
        };
        if let (Some(action), Some(app)) = (action, APP.get()) {
            thumb_log(&format!("click action={action}"));
            crate::emit_player_control(app, action);
        }
        return LRESULT(0);
    }
    if msg != 0 && msg == TASKBAR_MSG.load(Ordering::Relaxed) {
        // 任务栏按钮（重新）创建：首次显示或 Explorer 重启，
        // 旧按钮已随旧任务栏没了，清标记重加。
        thumb_log("TaskbarButtonCreated");
        ADDED.store(false, Ordering::Relaxed);
        // 消息到了说明任务栏按钮已存在：立刻 Add 重加。
        add_attempt();
    }
    let old = OLD_PROC.load(Ordering::Relaxed);
    let prev: WNDPROC = std::mem::transmute(old);
    let result = CallWindowProcW(prev, hwnd, msg, wparam, lparam);
    if msg == WM_NCCALCSIZE && wparam.0 != 0 && lparam.0 != 0 {
        // 最大化铺满（captain 报铺不满整屏）：先让 Tao 算完，
        // 再按浏览器标准几何把客户区改成工作区整幅——任务栏
        // 自动隐藏时工作区等于整屏正好铺满、底边仍可唤出
        // 任务栏；任务栏显示时不盖任务栏。只在最大化时动，
        // 拖拽/贴边分屏/还原尺寸/最小化都不经过这里；真全屏
        // 歌词由 maximized_client_rect 判 None 不干预。
        unsafe {
            if IsZoomed(hwnd).as_bool() {
                let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                let mut info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                let mut win = RECT::default();
                if GetMonitorInfoW(monitor, &mut info).as_bool()
                    && GetWindowRect(hwnd, &mut win).is_ok()
                {
                    let tup = |r: RECT| (r.left, r.top, r.right, r.bottom);
                    if let Some((l, t, r, b)) = crate::maximized_client_rect(
                        tup(info.rcWork),
                        tup(info.rcMonitor),
                        tup(win),
                    ) {
                        let params = &mut *(lparam.0 as *mut NCCALCSIZE_PARAMS);
                        params.rgrc[0] = RECT {
                            left: l,
                            top: t,
                            right: r,
                            bottom: b,
                        };
                    }
                }
            }
        }
    }
    if msg == WM_GETMINMAXINFO && lparam.0 != 0 {
        // 无框主窗最大化铺满工作区（captain 报任务栏隐藏时
        // 铺不满）：先让原窗口过程填最小尺寸等字段，再把最大
        // 位置/尺寸改成所在显示器工作区——任务栏隐藏时工作区
        // 等于全屏正好铺满，任务栏显示时不盖任务栏。只改
        // ptMaxPosition/ptMaxSize，不动 ptMaxTrackSize，免得
        // 真全屏歌词被工作区尺寸钳住铺不满整屏。
        unsafe {
            let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(monitor, &mut info).as_bool() {
                let work = info.rcWork;
                let mon = info.rcMonitor;
                let (pos, size) = crate::maximized_geometry(
                    (work.left, work.top, work.right, work.bottom),
                    (mon.left, mon.top, mon.right, mon.bottom),
                );
                let mmi = &mut *(lparam.0 as *mut MINMAXINFO);
                mmi.ptMaxPosition.x = pos.0;
                mmi.ptMaxPosition.y = pos.1;
                mmi.ptMaxSize.x = size.0;
                mmi.ptMaxSize.y = size.1;
            }
        }
    }
    result
}

/// setup 时安装：子类化主窗口收点击 + 加三按钮。失败静默
/// （缩略图按钮是锦上添花，不能拖垮启动）。
pub fn install(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    // 只装一次：重复子类化会把 OLD_PROC 指回自己、无限递归。
    if OLD_PROC.load(Ordering::Relaxed) != 0 {
        return;
    }
    let Ok(hwnd) = window.hwnd() else { return };
    let _ = APP.set(app.clone());
    MAIN_HWND.store(hwnd.0 as isize, Ordering::Relaxed);
    unsafe {
        let name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
        let msg = RegisterWindowMessageW(PCWSTR(name.as_ptr()));
        TASKBAR_MSG.store(msg, Ordering::Relaxed);
        // UIPI 放行：部署重启是管理员权限进程，Explorer 普通
        // 权限发的 TaskbarButtonCreated 与点击 WM_COMMAND
        // 默认全被拦（knight 日志实证消息/点击一次没到）。
        for m in [msg, WM_COMMAND] {
            match ChangeWindowMessageFilterEx(hwnd, m, MSGFLT_ALLOW, None) {
                Ok(()) => thumb_log(&format!("message filter allow {m:#x} ok")),
                Err(e) => thumb_log(&format!("message filter allow {m:#x} failed: {e}")),
            }
        }
        let old = SetWindowLongPtrW(hwnd, GWLP_WNDPROC, wnd_proc as usize as isize);
        OLD_PROC.store(old, Ordering::Relaxed);
    }
    thumb_log("install");
    // 任务栏按钮可能已创建（消息已错过）也可能还没（首次 Add
    // 可能被丢弃）：先 Add 一次，启动期再无条件补 Add 几次
    // 兜底——已真加上时重复 Add 只失败、无副作用；不能一
    // 标记就停重试，更不能拿 Update 成功当已加的证据。
    add_attempt();
    std::thread::spawn(|| {
        for delay_ms in [300u64, 700, 1000, 2000, 4000, 8000, 15000] {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            add_attempt();
        }
        if !ADDED.load(Ordering::Relaxed) {
            thumb_log("ThumbBar buttons still not added after retries");
        }
    });
}

/// 前端播放状态变化时同步中间按钮图标（播放↔暂停）。
pub fn set_playing(playing: bool) {
    if PLAYING.swap(playing, Ordering::Relaxed) != playing {
        // 还没加上时先补加（图标已是最新状态）；已加上走
        // Update，Update 真失败说明工具栏没了，清标记补加。
        if ADDED.load(Ordering::Relaxed) {
            if !apply(true) {
                ADDED.store(false, Ordering::Relaxed);
                add_attempt();
            }
        } else {
            ensure_added();
        }
    }
}
