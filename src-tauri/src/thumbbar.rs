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

use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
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
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
use windows::Win32::UI::WindowsAndMessaging::{
    CallWindowProcW, ChangeWindowMessageFilterEx, CreateIconIndirect, DestroyIcon,
    GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible, IsZoomed, RegisterWindowMessageW,
    PostMessageW, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWLP_WNDPROC,
    GWL_EXSTYLE,
    GWL_STYLE, HICON, ICONINFO, MINMAXINFO, MSGFLT_ALLOW, NCCALCSIZE_PARAMS, SC_MAXIMIZE,
    SC_MINIMIZE, SC_RESTORE, SIZE_MINIMIZED, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_MAXIMIZE, SW_MINIMIZE, SW_RESTORE,
    SW_SHOW, WM_ACTIVATE, WM_COMMAND, WM_GETMINMAXINFO, WM_NCCALCSIZE, WM_SHOWWINDOW, WM_SIZE,
    WM_SYSCOMMAND, WNDPROC, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
    WS_SYSMENU,
};

const ID_PREV: u32 = 1;
const ID_TOGGLE: u32 = 2;
const ID_NEXT: u32 = 3;

static OLD_PROC: AtomicIsize = AtomicIsize::new(0);
static TASKBAR_MSG: AtomicU32 = AtomicU32::new(0);
/// 单实例重复启动广播的显示消息（main.rs claim_single_instance）。
static SHOW_MSG: AtomicU32 = AtomicU32::new(0);
static PLAYING: AtomicBool = AtomicBool::new(false);
static MAIN_HWND: AtomicIsize = AtomicIsize::new(0);
/// 按钮是否已成功加进任务栏（AddButtons 只能成功一次，
/// 成功后只能 UpdateButtons；Explorer 重启清掉重加）。
static ADDED: AtomicBool = AtomicBool::new(false);
/// 主窗主动隐藏标记（关窗到托盘/托盘左键，main.rs 调用前
/// 设置）：强制恢复只拦过渡期误藏，不拦主动隐藏。
static INTENTIONAL_HIDE: AtomicBool = AtomicBool::new(false);
/// 主窗是否显示过：隐藏建窗等首帧期间不强制恢复。
static SEEN_VISIBLE: AtomicBool = AtomicBool::new(false);
/// 藏进托盘恢复闪一下守卫（captain 2026-12-20 录屏+knight
/// 12:48:20 日志实证）：窗口 SW_HIDE 藏着时点任务栏/托盘
/// 恢复，先 SHOWWINDOW=1 显示、紧接着无 SC_MINIMIZE 无顶栏
/// 最小化就 SIZE_MINIMIZED 缩下去、约半秒后又 SIZE 正常
/// 浮现，12:47:49/12:48:02/12:48:20 三次同型；从最小化
/// 恢复则直接 SIZE 正常不闪。恢复后 1.2 秒内冒出的无来由
/// 最小化立即取消拉回；真最小化（顶栏按钮/SC_MINIMIZE）
/// 先清守卫，不受影响。
static UNHIDE_GUARD_UNTIL_MS: AtomicU64 = AtomicU64::new(0);
static WAS_HIDDEN: AtomicBool = AtomicBool::new(false);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn set_intentional_hide(intentional: bool) {
    INTENTIONAL_HIDE.store(intentional, Ordering::SeqCst);
    thumb_log(&format!("intentional_hide={intentional}"));
}

/// 主窗直达 Win32 操作（captain 2026-12-20 录屏+knight 日志
/// 12:33 实证）：窗口藏进托盘再恢复后，tao 的 hide/show/
/// toggleMaximize 状态与真实 WS_VISIBLE/WS_MINIMIZE 脱节——
/// 点最大化落成最小化+隐藏、点 X 六次 close 请求 hide() 都
/// 没生效。顶栏/托盘/关窗一律绕开 tao 状态机，直接对 HWND
/// ShowWindow，状态以窗口本身为准。每步落日志可对齐录屏。
pub fn main_hwnd() -> Option<HWND> {
    let raw = MAIN_HWND.load(Ordering::Relaxed);
    if raw == 0 { None } else { Some(HWND(raw as *mut core::ffi::c_void)) }
}

pub fn log(msg: &str) { thumb_log(msg); }

/// 托盘恢复后 hover 全界面不亮修（captain 2026-12-20
/// 19:53 纠正：不那样打开 hover 没问题，只托盘恢复后
/// 不亮，背景诊断撤回）。对比两条路径：正常打开
/// show_main_window_initial 走 window.show()+set_focus()，
/// 非 Windows 托盘恢复也 unminimize+show+set_focus；
/// Windows 托盘/菜单/单实例/任务栏 SC_RESTORE 恢复全走
/// show_main_direct，只 ShowWindow+SetForegroundWindow
/// 激活顶层窗，从不给 WebView 子窗焦点。子类化不吞
/// WM_MOUSEMOVE/WM_NCMOUSEMOVE（wnd_proc 只处理命令/
/// 显隐/尺寸，其余 CallWindowProcW 原样转发）。窗口藏进
/// 托盘后 WebView2 子窗焦点丢失、鼠标跟踪状态卡死，
/// 恢复后点击能到、hover 不亮；补 set_focus 把焦点还给
/// WebView，和正常打开对齐。每次落日志，真机对齐验证。
fn focus_main_webview() {
    if let Some(app) = APP.get() {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_focus();
            thumb_log("focus main webview after direct show");
        }
    }
}

/// 藏进托盘改最小化不隐藏（captain 2026-12-20 19:47 录屏+
/// knight 日志实证三修仍闪）：SW_HIDE 藏着恢复时显示后约
/// 430ms 无来由 SIZE_MINIMIZED 缩下去、守卫取消再浮现，
/// 显示前同步关 DWM 过渡动画也压不住那一帧（19:47:06
/// SC_RESTORE→SHOW1→+433ms SIZE_MINIMIZED→cancel）。
/// 从最小化恢复日志实证不闪。换思路根除隐藏恢复：关窗/
/// 托盘隐藏改加 WS_EX_TOOLWINDOW 删任务栏按钮（Alt-Tab
/// 也不出现）再 SW_MINIMIZE，恢复走最小化恢复那条路；
/// 代价任务栏无按钮时靠托盘图标/快捷方式恢复（同现在）。
fn set_tray_toolwindow(hwnd: HWND, tray: bool) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next = if tray {
            (ex | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize)
        } else {
            (ex & !(WS_EX_TOOLWINDOW.0 as isize)) | WS_EX_APPWINDOW.0 as isize
        };
        if next != ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

fn has_tray_toolwindow(hwnd: HWND) -> bool {
    unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW.0 as isize != 0 }
}

/// 过渡动画全没了修（captain 2026-12-20 20:03 录屏：恢复/
/// 最大化/还原/最小化/关闭全瞬间到位）。knight 日志实证
/// 不是三修关动画没恢复：480d4b1 进程 19:58:33 启动时
/// dwm transitions enabled ok，其后无 transitions off 记录，
/// DWM 属性一直开着。真因是顶栏/托盘动作改直达后全走
/// 跨线程 ShowWindow(SW_MAXIMIZE/SW_MINIMIZE/SW_RESTORE)，
/// 不经系统 WM_SYSCOMMAND 默认处理，DWM 缩放过渡不触发。
/// 改投递 WM_SYSCOMMAND 到窗口自己的消息队列，走
/// DefWindowProc 系统路径：动画回来，状态仍以 HWND 为准，
/// 不经 tao 状态机（12:33 脱节根因不回来）。藏托盘恢复是
/// 最小化恢复（日志实证不闪），动画与不闪可兼得。
fn post_syscommand(hwnd: HWND, cmd: u32) {
    unsafe {
        let _ = PostMessageW(Some(hwnd), WM_SYSCOMMAND, WPARAM(cmd as usize), LPARAM(0));
    }
}

fn focus_main_webview_delayed() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(450));
        focus_main_webview();
    });
}

pub fn hide_main_direct() {
    if let Some(hwnd) = main_hwnd() {
        // 先走系统最小化动画，动画落定后再加 TOOLWINDOW
        // 删任务栏按钮藏进托盘；动画期间用户恢复（主动隐藏
        // 标记被清）就不删按钮。
        thumb_log("direct tray minimize toolwindow (no SW_HIDE)");
        post_syscommand(hwnd, SC_MINIMIZE);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(450));
            if let Some(hwnd) = main_hwnd() {
                if unsafe { IsIconic(hwnd).as_bool() }
                    && INTENTIONAL_HIDE.load(Ordering::SeqCst)
                {
                    set_tray_toolwindow(hwnd, true);
                    thumb_log("tray toolwindow applied after minimize animation");
                }
            }
        });
    }
}

fn set_dwm_transitions_disabled(hwnd: HWND, disabled: bool) {
    let value: i32 = if disabled { 1 } else { 0 };
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            std::ptr::from_ref(&value).cast(),
            std::mem::size_of::<i32>() as u32,
        );
    }
}

/// 藏托盘/最小化恢复：摘 TOOLWINDOW 补回任务栏按钮，
/// 确保 DWM 过渡动画开着，投递 SC_RESTORE 走系统最小化
/// 恢复动画（日志实证不闪，不再关动画压闪）。旧版 SW_HIDE
/// 隐藏状态（非最小化）才直达 SW_SHOW 拉回。
pub fn show_main_direct() {
    if let Some(hwnd) = main_hwnd() {
        set_tray_toolwindow(hwnd, false);
        set_dwm_transitions_disabled(hwnd, false);
        thumb_log("direct SC_RESTORE show, transitions on");
        unsafe {
            if IsIconic(hwnd).as_bool() {
                post_syscommand(hwnd, SC_RESTORE);
            } else if !IsWindowVisible(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_SHOW);
            }
            let _ = SetForegroundWindow(hwnd);
        }
        focus_main_webview_delayed();
    }
}

pub fn minimize_main_direct() {
    // 真最小化先清恢复守卫，免得被当无来由最小化取消。
    UNHIDE_GUARD_UNTIL_MS.store(0, Ordering::SeqCst);
    if let Some(hwnd) = main_hwnd() {
        // 最小化必须保留任务栏按钮（captain 2026-12-20
        // 20:05 实报点最小化任务栏按钮没了）：外部恢复
        // （任务栏/Alt-Tab）不经 show_main_direct，藏托盘的
        // TOOLWINDOW 没摘掉，随后最小化就没按钮。最小化前
        // 先摘 TOOLWINDOW，只有藏托盘才删按钮。
        if has_tray_toolwindow(hwnd) {
            set_tray_toolwindow(hwnd, false);
            thumb_log("minimize clears tray toolwindow, taskbar button kept");
        }
        thumb_log("direct SC_MINIMIZE");
        post_syscommand(hwnd, SC_MINIMIZE);
    }
}

pub fn toggle_maximize_main_direct() {
    if let Some(hwnd) = main_hwnd() {
        set_tray_toolwindow(hwnd, false);
        set_dwm_transitions_disabled(hwnd, false);
        unsafe {
            if IsZoomed(hwnd).as_bool() {
                thumb_log("direct SC_RESTORE (unmaximize)");
                post_syscommand(hwnd, SC_RESTORE);
            } else {
                thumb_log("direct SC_MAXIMIZE");
                if IsIconic(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
                    post_syscommand(hwnd, SC_RESTORE);
                }
                post_syscommand(hwnd, SC_MAXIMIZE);
            }
            let _ = SetForegroundWindow(hwnd);
        }
        focus_main_webview_delayed();
    }
}

pub fn main_is_iconic_or_hidden() -> (bool, bool) {
    match main_hwnd() {
        Some(hwnd) => unsafe { (IsIconic(hwnd).as_bool(), !IsWindowVisible(hwnd).as_bool()) },
        None => (false, false),
    }
}

/// 诊断日志：同迷你窗先例落 %TEMP%，按钮加不上/点不动有据可查。
fn thumb_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-thumbbar.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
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
    if msg != 0 && msg == SHOW_MSG.load(Ordering::Relaxed) {
        // 单实例：重复点快捷方式的新进程广播此消息，旧实例
        // 自己恢复显示（隐藏到托盘/最小化都拉回来），不新
        // 起窗口闪一下。
        thumb_log("single-instance show");
        INTENTIONAL_HIDE.store(false, Ordering::SeqCst);
        show_main_direct();
        return LRESULT(0);
    }
    // 窗口三症状诊断日志（2026-12-20 captain 实报部署后全没好，
    // knight 日志只有 TaskbarButtonCreated 反复出现、无
    // SC_MINIMIZE/single-instance 记录）：系统命令/激活/显隐/
    // 尺寸变化全落盘，下次能分清消息没到、到了没生效还是
    // 窗口被别处隐藏。量不大，只记这四类。
    if matches!(msg, WM_SYSCOMMAND | WM_ACTIVATE | WM_SHOWWINDOW | WM_SIZE) {
        thumb_log(&format!(
            "winmsg msg={msg:#x} wparam={:#x} lparam={:#x} iconic={} zoomed={}",
            wparam.0,
            lparam.0,
            unsafe { IsIconic(hwnd).as_bool() },
            unsafe { IsZoomed(hwnd).as_bool() }
        ));
    }
    if msg == WM_SYSCOMMAND
        && (wparam.0 & 0xFFF0) == SC_RESTORE as usize
        && unsafe { !IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() }
    {
        // 藏进托盘（SW_HIDE）状态收到任务栏 SC_RESTORE：
        // 交给系统默认处理会出现显示→无来由最小化→再浮现
        // 的闪一下（12:48:20 日志实证）。改直达显示并吞掉，
        // 不走那条恢复路径；从最小化恢复（iconic）不拦，
        // 保留系统平滑动画。
        thumb_log("SC_RESTORE while hidden, direct show transitions on");
        INTENTIONAL_HIDE.store(false, Ordering::SeqCst);
        show_main_direct();
        return LRESULT(0);
    }
    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_MINIMIZE as usize {
        // 真最小化（任务栏点击）先清恢复守卫。
        UNHIDE_GUARD_UNTIL_MS.store(0, Ordering::SeqCst);
    }
    let old = OLD_PROC.load(Ordering::Relaxed);
    let prev: WNDPROC = std::mem::transmute(old);
    let result = CallWindowProcW(prev, hwnd, msg, wparam, lparam);
    if msg == WM_ACTIVATE && (wparam.0 & 0xFFFF) != 0 {
        // 外部恢复（任务栏/Alt-Tab/Explorer 激活）不经
        // show_main_direct：藏托盘的 TOOLWINDOW 还挂着的话
        // 摘掉补回任务栏按钮，免得随后最小化按钮没了
        // （captain 2026-12-20 20:05 实报，knight 日志
        // 20:03:07 恢复无 tray toggle 记录、TOOLWINDOW 残留）。
        unsafe {
            if !IsIconic(hwnd).as_bool() && has_tray_toolwindow(hwnd) {
                set_tray_toolwindow(hwnd, false);
                INTENTIONAL_HIDE.store(false, Ordering::SeqCst);
                thumb_log("external restore, tray toolwindow cleared taskbar button back");
            }
        }
    }
    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_MINIMIZE as usize {
        // 点任务栏图标隐藏走 SC_MINIMIZE（captain 实报点了
        // 不隐藏）：原窗口过程处理完若还没最小化，兜底真
        // 最小化一次并落日志，下次有据可查消息到没到。
        unsafe {
            if !IsIconic(hwnd).as_bool() {
                thumb_log("SC_MINIMIZE fallback ShowWindow");
                let _ = ShowWindow(hwnd, SW_MINIMIZE);
            }
        }
    }
    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_MAXIMIZE as usize {
        // 最大化用不了修（captain 2026-12-20 20:21 实报，
        // knight 20:15 后日志实证）：投递的 SC_MAXIMIZE
        // 到了窗口（winmsg 0x112 wparam=0xf030 多次），但
        // 原窗口过程（tao）处理完没有 WM_SIZE zoomed、
        // 窗口纹丝不动——tao 吞了最大化系统命令（最小化
        // 同样每次靠上面的兜底才生效）。同最小化兜底：
        // 还没最大化就在窗口自己线程里 ShowWindow 最大化，
        // 不跨线程、DWM 过渡动画路径保留。
        unsafe {
            if !IsZoomed(hwnd).as_bool() {
                thumb_log("SC_MAXIMIZE fallback ShowWindow");
                let _ = ShowWindow(hwnd, SW_MAXIMIZE);
            }
        }
    }
    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_RESTORE as usize {
        // 还原同理兜底：最大化状态点还原、或最小化状态
        // 恢复，原过程处理完状态没翻转就 ShowWindow 拉回。
        // 正常翻转了不进这里，不打断系统动画。
        unsafe {
            if IsZoomed(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                thumb_log("SC_RESTORE fallback ShowWindow");
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
        }
    }
    if msg == WM_SHOWWINDOW && wparam.0 == 0 {
        WAS_HIDDEN.store(true, Ordering::SeqCst);
    }
    if msg == WM_SHOWWINDOW && wparam.0 != 0 {
        SEEN_VISIBLE.store(true, Ordering::SeqCst);
        if WAS_HIDDEN.swap(false, Ordering::SeqCst) {
            // 从藏进托盘恢复：开 1.2 秒守卫，期间无来由
            // 最小化取消拉回（见 UNHIDE_GUARD_UNTIL_MS 注）。
            UNHIDE_GUARD_UNTIL_MS.store(now_ms() + 1200, Ordering::SeqCst);
        }
        // 不在这里清主动隐藏标记（captain 录屏 X 连点多次）：
        // 关窗/最小化过渡中会先冒一次 SHOWWINDOW=1 再隐藏，
        // 清了标记随后强制恢复就把窗口拉回来、X 像没关。
        // 标记只由明确的显示路径清（托盘/菜单/单实例/任务栏
        // SC_RESTORE/SC_MAXIMIZE，见下）。
    }
    if msg == WM_SYSCOMMAND
        && matches!(wparam.0 & 0xFFF0, x if x == SC_RESTORE as usize || x == SC_MAXIMIZE as usize)
    {
        INTENTIONAL_HIDE.store(false, Ordering::SeqCst);
    }
    // 只在 WM_SIZE 落定后判误藏，不在 SHOWWINDOW=0 当下抢
    // 恢复：最大化过渡先隐藏再 zoomed，抢 SW_SHOW 会打断
    // 过渡、最大化落成最小化/隐藏（12:33 日志实证点最大化
    // 后 SIZE minimized+SHOW0、无 SIZE maximized）。
    if msg == WM_SIZE && wparam.0 == SIZE_MINIMIZED as usize {
        // 藏托盘恢复后无来由最小化（闪一下的缩下去那步）：
        // 守卫期内且没走真最小化路径，立即拉回取消。
        if crate::should_cancel_spurious_minimize(
            now_ms(),
            UNHIDE_GUARD_UNTIL_MS.load(Ordering::SeqCst),
        ) {
            UNHIDE_GUARD_UNTIL_MS.store(0, Ordering::SeqCst);
            thumb_log("spurious minimize after unhide, cancel SW_RESTORE");
            unsafe {
                let _ = ShowWindow(hwnd, SW_RESTORE);
                let _ = ShowWindow(hwnd, SW_SHOW);
                let _ = SetForegroundWindow(hwnd);
            }
            focus_main_webview();
        }
    }
    if msg == WM_SIZE {
        // 非主动隐藏强制恢复（captain 2026-12-20 四症状，
        // knight 日志实证）：最大化时先 WM_SHOWWINDOW 隐藏再
        // zoomed、最小化后也隐藏，任务栏按钮销毁看着像关闭；
        // 快捷方式/任务栏恢复时隐藏与显示交替像先最小化再
        // 浮现。主动隐藏只有两处且打了标记（关窗到托盘、
        // 托盘左键）；其余隐藏一律恢复：最小化状态只补回
        // WS_VISIBLE 让任务栏按钮常驻、不把窗口拉起来，
        // 其它状态直接 SW_SHOW 并刷新框架重绘。
        unsafe {
            let visible = IsWindowVisible(hwnd).as_bool();
            if crate::should_force_show_main_window(
                INTENTIONAL_HIDE.load(Ordering::SeqCst),
                SEEN_VISIBLE.load(Ordering::SeqCst),
                visible,
            ) {
                if IsIconic(hwnd).as_bool() {
                    thumb_log("hidden while minimized, force SWP_SHOWWINDOW keep iconic");
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                } else {
                    thumb_log("hidden unintentionally, force SW_SHOW");
                    let _ = ShowWindow(hwnd, SW_SHOW);
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
            }
        }
    }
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
        let show_name: Vec<u16> = "LyrovaShowMainWindow\0".encode_utf16().collect();
        let show_msg = RegisterWindowMessageW(PCWSTR(show_name.as_ptr()));
        SHOW_MSG.store(show_msg, Ordering::Relaxed);
        // 窗口切换平滑（2026-12-20 captain 定）：此前为修
        // 「最大化消失」关了 DWM 过渡动画，knight 日志实证
        // 最大化/最小化/任务栏消息全到且生效（zoomed/iconic
        // 正常翻转、窗口不 cloaked），关动画只剩瞬间消失/
        // 出现像闪。恢复系统过渡动画：最大化/最小化/任务栏
        // 点击都有平滑缩放。显式写 0，不靠默认。
        let disabled: i32 = 0;
        match DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            std::ptr::from_ref(&disabled).cast(),
            std::mem::size_of::<i32>() as u32,
        ) {
            Ok(()) => thumb_log("dwm transitions enabled ok"),
            Err(e) => thumb_log(&format!("dwm transitions enable failed: {e}")),
        }
        // 任务栏点击最小化/最大化靠 WS_MINIMIZEBOX 等样式位：
        // Tao 建窗本就带，但运行时去边框重写样式可能剥掉，
        // 缺了就补回并刷新框架（只补缺失，不动其它样式）。
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let want = (WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU).0 as isize;
        if style & want != want {
            SetWindowLongPtrW(hwnd, GWL_STYLE, style | want);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            thumb_log("window style min/max/sysmenu reasserted");
        }
        // UIPI 放行：部署重启是管理员权限进程，Explorer 普通
        // 权限发的 TaskbarButtonCreated 与点击 WM_COMMAND
        // 默认全被拦（knight 日志实证消息/点击一次没到）。
        for m in [msg, WM_COMMAND, show_msg] {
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
