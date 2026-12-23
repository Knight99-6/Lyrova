// Lyrova Tauri 主进程：
//  - 启动时拉起 Go sidecar（127.0.0.1 随机端口），退出时关闭；
//  - 前端通过 get_sidecar_port 命令拿到端口，再调 sidecar 的 HTTP 接口；
//  - 主进程本身不直连酷狗，所有音源请求都走 sidecar。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs,
    path::PathBuf,
    process::{Child, Command, Stdio},
    str::FromStr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod apple_companion;
#[cfg(windows)]
mod smtc;
#[cfg(windows)]
mod thumbbar;

/// 真退出应用（免责声明不同意时用）：主窗口关闭默认隐藏到托盘，
/// 不能拿关窗当退出。exit 触发 RunEvent::Exit 关 sidecar。
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 任务栏缩略图中间按钮图标随播放状态切换（非 Windows 空操作）。
#[tauri::command]
fn set_thumbbar_playing(playing: bool) {
    #[cfg(windows)]
    thumbbar::set_playing(playing);
    #[cfg(not(windows))]
    let _ = playing;
}

/// 任务栏显示歌曲歌手（2026-12-16 captain 要）：任务栏按钮
/// 文字与悬停缩略图标题取主窗口标题，托盘悬停提示一并同步
/// 同一串（「歌名 - 歌手 · Lyrova」，拼法见前端 taskbarTitle）。
/// 空标题回退 Lyrova，不让任务栏变空白。
#[tauri::command]
fn set_taskbar_title(app: tauri::AppHandle, title: String) {
    let title = if title.trim().is_empty() {
        "Lyrova".to_string()
    } else {
        title
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&title);
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(&title));
    }
}

/// 系统媒体控件 SMTC 同步（队列第 3 批）：标题/歌手/专辑/
/// 封面/播放状态/进度推给 Windows 锁屏与音量浮层。
/// 锁屏不开放自定义歌词，能做的就是把这些信息做齐
/// （见 smtc.rs 头注）。非 Windows 空操作。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn set_smtc_state(
    title: String,
    artist: String,
    album: String,
    cover_url: String,
    playing: bool,
    duration_sec: f64,
    position_sec: f64,
) {
    #[cfg(windows)]
    smtc::set_state(
        &title,
        &artist,
        &album,
        &cover_url,
        playing,
        duration_sec,
        position_sec,
    );
    #[cfg(not(windows))]
    let _ = (title, artist, album, cover_url, playing, duration_sec, position_sec);
}

/// 固定外链（设置页字体下载/官方模组页 + 登录弹窗各平台官方注册/登录页）：
/// 只放行这些固定地址，用系统默认浏览器打开。
/// 不开放任意 URL，避免前端被注入时拿主进程当跳板打开别的东西。
#[tauri::command]
fn open_font_download(url: String) -> Result<(), String> {
    const ALLOWED: [&str; 18] = [
        "https://fonts.google.com/",
        "https://github.com/adobe-fonts/source-han-sans",
        "https://github.com/adobe-fonts/source-han-serif",
        "https://www.kugou.com/",
        "https://music.163.com/",
        "https://y.qq.com/",
        "https://www.bilibili.com/",
        "https://qishui.douyin.com/",
        "https://www.kuwo.cn/",
        "https://bodian.kuwo.cn/",
        "https://developer.spotify.com/dashboard",
        "https://developer.apple.com/account/resources/authkeys/list",
        "https://music.apple.com/",
        "https://open.spotify.com/",
        "https://accounts.spotify.com/authorize",
        // YT Music 注册页 + 自备 Google 客户端的控制台
        // （漏放行曾报打开浏览器失败，captain 真机实报）。
        "https://music.youtube.com/",
        "https://console.cloud.google.com/",
        // 设置页模组区「打开官方模组页」按钮。
        "https://github.com/Knight99-6/Lyrova/tree/main/mods",
    ];
    if !ALLOWED.contains(&url.as_str()) && !url.starts_with("https://accounts.spotify.com/authorize?") {
        return Err("不允许打开这个链接".to_string());
    }
    #[cfg(windows)]
    {
        // 不能经 cmd /C start 打开：URL 里的 & 会被 cmd 当命令
        // 分隔符，Spotify 授权链接只剩 client_id、丢掉
        // response_type 等参数（captain 真机实报）。ShellExecuteW
        // 把完整 URL 作为一个参数交给系统默认浏览器，不经 shell。
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let verb: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = url.encode_utf16().chain([0]).collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(verb.as_ptr()),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        // ShellExecuteW 返回值 >32 才算成功，<=32 是错误码。
        if result.0 as isize <= 32 {
            return Err(format!("打开浏览器失败：错误码 {}", result.0 as isize));
        }
    }
    #[cfg(target_os = "macos")]
    Command::new("open")
        .arg(&url)
        .spawn()
        .map_err(|e| format!("打开浏览器失败：{e}"))?;
    #[cfg(all(not(windows), not(target_os = "macos")))]
    Command::new("xdg-open")
        .arg(&url)
        .spawn()
        .map_err(|e| format!("打开浏览器失败：{e}"))?;
    Ok(())
}


/// 选下载目录（captain 追加）：弹系统文件夹选择框，用户点选
/// 即可，不用粘贴路径。取消返回 None；非 Windows 如实报错。
/// 对话框是模态的，放阻塞线程跑，不堵 async 运行时/主线程。
#[tauri::command]
async fn pick_download_dir() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(pick_folder_windows)
            .await
            .map_err(|e| format!("打开文件夹选择框失败：{e}"))?
    }
    #[cfg(not(windows))]
    {
        Err("当前系统不支持选文件夹".to_string())
    }
}

#[cfg(windows)]
fn pick_folder_windows() -> Result<Option<String>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS,
        SIGDN_FILESYSPATH,
    };
    unsafe {
        // 本线程没初始化过 COM 才需要配对 Uninitialize；
        // S_FALSE（已初始化）也不能多 Uninitialize 一次。
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let need_uninit = hr.is_ok();
        let result = (|| {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("打开文件夹选择框失败：{e}"))?;
            dialog
                .SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)
                .map_err(|e| format!("打开文件夹选择框失败：{e}"))?;
            let title: Vec<u16> = "选择下载目录\0".encode_utf16().collect();
            let _ = dialog.SetTitle(PCWSTR(title.as_ptr()));
            match dialog.Show(None) {
                Ok(()) => {}
                // 用户点取消/关窗：HRESULT_FROM_WIN32(ERROR_CANCELLED)。
                Err(e) if e.code().0 as u32 == 0x8007_04C7 => return Ok(None),
                Err(e) => return Err(format!("打开文件夹选择框失败：{e}")),
            }
            let item = dialog
                .GetResult()
                .map_err(|e| format!("读取所选文件夹失败：{e}"))?;
            let name = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|e| format!("读取所选文件夹失败：{e}"))?;
            let path = name.to_string().unwrap_or_default();
            CoTaskMemFree(Some(name.0 as *const core::ffi::c_void));
            if path.is_empty() {
                return Err("读取所选文件夹失败：路径为空".to_string());
            }
            Ok(Some(path))
        })();
        if need_uninit {
            CoUninitialize();
        }
        result
    }
}

struct SidecarState {
    port: Mutex<Option<u16>>,
    child: Mutex<Option<Child>>,
}

/// 桌面歌词窗的位置（逻辑坐标）：拖动时节流写盘，
/// 退出时再 flush 一次，避免最后几百毫秒的拖动丢位置。
struct DesktopLyricState {
    pos: Mutex<Option<(f64, f64)>>,
    last_write: Mutex<Option<Instant>>,
    // 锁定=鼠标穿透。前端设置表是真相源，启动时经命令同步进来；
    // 建窗/显示时按此应用，托盘解锁也改这里。
    locked: Mutex<bool>,
    // 当前版式（前端设置表是真相源，歌词窗经命令同步进来）。
    // 横/竖位置分开存文件：竖排窄高靠右、横排 900 宽贴底，
    // 共用一个位置切版式必出屏或跳位。
    variant: Mutex<String>,
}

/// 迷你播放器窗的位置（逻辑坐标）：与桌面歌词窗同理，
/// 拖动时节流写盘，退出时再 flush 一次。
/// 强制置顶（captain 要选项）：迷你+桌面歌词覆盖所有窗口。
/// 默认开=现有 always-on-top；开时后台线程定时重申
/// HWND_TOPMOST，尽量压过全屏应用（独占全屏仍可能盖过，
/// Windows 机制，无解）；关则两窗 set_always_on_top(false)
/// 回普通层级。前端设置表是真相源，启动经命令同步。
struct ForceTopmostState {
    enabled: Mutex<bool>,
    reassert_started: Mutex<bool>,
}

struct MiniPlayerState {
    pos: Mutex<Option<(f64, f64)>>,
    // 迷你窗尺寸（逻辑坐标）：captain 拉伸改大小后记住，
    // 下次启用迷你还是这个尺寸。
    size: Mutex<Option<(f64, f64)>>,
    last_write: Mutex<Option<Instant>>,
}

#[tauri::command]
fn get_sidecar_port(state: State<'_, SidecarState>) -> Result<u16, String> {
    state
        .port
        .lock()
        .map_err(|e| format!("锁失败: {e}"))?
        .ok_or_else(|| "sidecar 未启动".to_string())
}

fn sidecar_binary_name() -> &'static str {
    if cfg!(windows) {
        "sidecar.exe"
    } else {
        "sidecar"
    }
}

/// sidecar 二进制查找顺序：
///  1. 打包后：exe 同目录的 sidecar（Windows 安装包里一起带上）
///  2. 直接跑 target/release/lyrova.exe：exe 上级目录的
///     src-tauri/binaries/sidecar-<triple>.exe，或项目根目录 sidecar/sidecar
///  3. 开发时：项目根目录 sidecar/sidecar（cargo tauri dev 从项目根目录跑）
///  4. 环境变量 LYROVA_SIDECAR_BIN 指定的路径
fn find_sidecar() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("LYROVA_SIDECAR_BIN") {
        let p = PathBuf::from(p);
        if p.exists() {
            return Some(p);
        }
    }
    let name = sidecar_binary_name();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join(name);
            if p.exists() {
                return Some(p);
            }
            // target/release/lyrova.exe -> src-tauri/binaries/sidecar-<triple>.exe
            let tripled = if cfg!(windows) {
                "sidecar-x86_64-pc-windows-msvc.exe"
            } else {
                "sidecar-x86_64-unknown-linux-gnu"
            };
            let p = dir.join("../../binaries").join(tripled);
            if p.exists() {
                return Some(p);
            }
            // target/release/lyrova.exe -> <project>/sidecar/sidecar(.exe)
            let p = dir.join("../../../sidecar").join(name);
            if p.exists() {
                return Some(p);
            }
        }
    }
    for cand in [
        PathBuf::from("sidecar").join(name),
        PathBuf::from("../sidecar").join(name),
        PathBuf::from("src-tauri/../sidecar").join(name),
    ] {
        if cand.exists() {
            return Some(cand);
        }
    }
    None
}

fn spawn_sidecar(app: &tauri::App) -> Result<(), String> {
    let bin = find_sidecar().ok_or_else(|| {
        "找不到 sidecar 二进制：先跑 npm run build:sidecar（或在 Windows 上用 scripts\\build-sidecar.bat）".to_string()
    })?;
    // sidecar 的输出写到临时目录的日志文件，方便在 Windows 上排查
    // 启动失败（之前 stdout/stderr 都丢到 null，什么都看不到）。
    let log_path = std::env::temp_dir().join("lyrova-sidecar.log");
    let log_file = fs::File::create(&log_path).map_err(|e| format!("创建 sidecar 日志失败: {e}"))?;
    let log_err = log_file.try_clone().map_err(|e| format!("创建 sidecar 日志失败: {e}"))?;
    use std::io::Write as _;
    {
        let mut f = &log_file;
        let _ = writeln!(f, "starting sidecar: {}", bin.display());
    }
    let port_file = std::env::temp_dir().join(format!("lyrova-sidecar-{}.port", std::process::id()));
    let _ = fs::remove_file(&port_file);

    // 数据目录：Windows 用 %APPDATA%\Lyrova，sidecar 自己按平台算。
    let mut cmd = Command::new(&bin);
    cmd.args(["--port", "0", "--port-file"])
        .arg(&port_file)
        .stdout(Stdio::from(log_file))
        .stderr(Stdio::from(log_err));
    // Windows：sidecar 是控制台程序，不加这个每次启动都会弹一个黑框。
    // CREATE_NO_WINDOW = 0x08000000，输出已重定向到日志文件，不影响排查。
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let child = cmd.spawn().map_err(|e| format!("启动 sidecar 失败（{}）: {e}", bin.display()))?;
    let pid = child.id();

    // 等 sidecar 把端口写进文件（最多 10 秒）。
    let deadline = Instant::now() + Duration::from_secs(10);
    let port: u16 = loop {
        if let Ok(s) = fs::read_to_string(&port_file) {
            if let Ok(p) = s.trim().parse::<u16>() {
                break p;
            }
        }
        if Instant::now() > deadline {
            return Err(format!("sidecar 启动超时（pid={pid}），端口文件未出现"));
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let _ = fs::remove_file(&port_file);

    {
        use std::io::Write as _;
        if let Ok(mut f) = fs::OpenOptions::new().append(true).open(&log_path) {
            let _ = writeln!(f, "sidecar started: pid={pid} port={port} log={}", log_path.display());
        }
    }
    eprintln!("[tauri] sidecar 已启动：pid={pid} port={port}");
    let state = app.state::<SidecarState>();
    *state.port.lock().map_err(|e| format!("锁失败: {e}"))? = Some(port);
    *state.child.lock().map_err(|e| format!("锁失败: {e}"))? = Some(child);
    Ok(())
}

fn kill_sidecar(app: &tauri::AppHandle) {
    let state = app.state::<SidecarState>();
    let mut child: Option<Child> = None;
    if let Ok(mut guard) = state.child.lock() {
        child = guard.take();
    }
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
        eprintln!("[tauri] sidecar 已关闭");
    }
}

/// 播放控制事件：全局快捷键和托盘菜单共用一条通道，
/// Rust 侧只发动作名，播放逻辑全在前端（src/lib/player.tsx）。
const PLAYER_CONTROL_EVENT: &str = "player-control";

fn emit_player_control(app: &tauri::AppHandle, action: &str) {
    if let Err(e) = app.emit(PLAYER_CONTROL_EVENT, action) {
        eprintln!("[tauri] 发送播放控制事件失败 action={action}: {e}");
    }
}

/// 网页登录窗里允许弹出的新窗口：官方站自身 + QQ/微信/微博
/// 第三方授权域名。酷我等站的第三方登录是 window.open 弹
/// 授权窗，Tauri 运行时默认拒绝新窗口（on_new_window 不设
/// 就静默丢弃），点了毫无反应（captain 2026-12-13 实报酷我
/// QQ/微信/微博登录没用）。about:blank 是先开空窗再由
/// opener 导航到授权页的常见写法，一并放行；其余域名
/// （广告/外链弹窗）仍拒绝，不给登录窗开任意弹窗口子。
fn web_login_popup_allowed(url: &tauri::Url) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    const ALLOWED_SUFFIXES: [&str; 10] = [
        "kuwo.cn",
        "kugou.com",
        "qq.com",
        "weibo.com",
        "weibo.cn",
        "sina.com.cn",
        "163.com",
        "bilibili.com",
        "douyin.com",
        "qishui.com",
    ];
    ALLOWED_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

/// 汽水抖音登录窗必须无痕：普通窗保留上次抖音登录态，
/// 重扫时轮询 2 秒就命中旧 session 并保存关窗，根本没等
/// 新扫码，汽水接口仍报登录失效（captain 2026-12-17 实报
/// 重扫歌单仍没有，knight 日志 round=0 即 marker hit）。
/// 无痕窗每次都是未登录状态，必须真扫码才有 session。
fn web_login_incognito(platform: &str) -> bool {
    platform == "soda"
}

/// 内嵌官方网页登录（酷狗/酷我）：应用内开官方站登录窗，
/// 登录成功后自动抓网页 Cookie 直送本机 sidecar 加密存。
/// 凭据不进前端、不写日志、不进聊天文件。波点官网只有 App
/// 下载页、没有网页登录，走私有接口扫码，不打开下载页冒充登录。
#[tauri::command]
async fn open_platform_web_login(
    app: tauri::AppHandle,
    state: State<'_, SidecarState>,
    platform: String,
) -> Result<(), String> {
    // (窗标签, 官方站, 标题, 登录判定 cookie 名组, sidecar 路径)
    let (label, site, title, markers, path): (&str, &str, &str, &[&[&str]], &str) =
        match platform.as_str() {
            "kugou" => (
                "kugou-login",
                "https://www.kugou.com/",
                "酷狗网页登录（登录后自动合并）",
                &[&["t", "KugooID"]],
                "/api/auth/cookie",
            ),
            "kuwo" => (
                "kuwo-login",
                "https://www.kuwo.cn/",
                "酷我网页登录（登录后自动保存）",
                // 酷我登录标记不止 kw_token/uid：实测字段还有
                // userid/websid/csrf，只认前两个会已登录没反应
                // （captain 实报）。任一出现即抓取，后端再校验。
                &[&["kw_token"], &["uid"], &["userid"], &["websid"], &["csrf"]],
                "/api/platforms/cookie",
            ),
            "qq" => (
                "qq-login",
                "https://y.qq.com/",
                "QQ音乐网页登录（登录后自动保存）",
                &[&["qm_keyst"], &["qqmusic_key"]],
                "/api/platforms/cookie",
            ),
            // 网易云/B站网页登录页签以前只指向扫码
            // （captain 实报），现与酷我/QQ 一样内嵌官方站
            // 登录自动抓 Cookie；标记字段与 sidecar 校验一致。
            "netease" => (
                "netease-login",
                "https://music.163.com/",
                "网易云网页登录（登录后自动保存）",
                &[&["MUSIC_U"]],
                "/api/platforms/cookie",
            ),
            "bilibili" => (
                "bilibili-login",
                "https://www.bilibili.com/",
                "B站网页登录（登录后自动保存）",
                &[&["SESSDATA"]],
                "/api/platforms/cookie",
            ),
            // 汽水改抖音扫码（captain 定）：汽水官网只有下载页、
            // 自有扫码查询首次就限流，改内嵌抖音官网、用抖音
            // App 扫码登录，抓 passport session 存汽水凭据
            // （汽水与抖音同一账号体系）。标记只认真 session
            // 字段，匿名 sid_guard 不算登录。
            "soda" => (
                // 新标签避开旧版普通窗（带旧登录态）残留。
                "douyin-login-fresh",
                "https://www.douyin.com/",
                "抖音扫码登录汽水（用抖音 App 扫码，登录后自动保存）",
                &[&["sessionid"], &["sessionid_ss"], &["sid_tt"]],
                "/api/platforms/cookie",
            ),
            "bodian" => {
                return Err("波点请扫码登录，官网只是 App 下载页".to_string());
            }
            _ => return Err("该平台不支持网页登录".to_string()),
        };
    if platform == "soda" {
        // 旧版普通抖音窗带旧登录态，留着会误导重扫，关掉。
        if let Some(old) = app.get_webview_window("douyin-login") {
            let _ = old.close();
        }
    }
    if let Some(window) = app.get_webview_window(label) {
        // 窗已开着也要继续往下挂轮询：旧版直接返回，上一轮
        // 轮询超时/结束后再点网页登录就永远没人抓 Cookie，
        // 已登录也没反应（captain 实报酷我）。
        let _ = window.show();
        let _ = window.set_focus();
    } else {
    let url: tauri::Url = site.parse().map_err(|e| format!("网址解析失败: {e}"))?;
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
        .title(title)
        .inner_size(1100.0, 760.0)
        .incognito(web_login_incognito(&platform))
        // 第三方登录（QQ/微信/微博）靠 window.open 弹授权窗，
        // 不设这个处理器 Tauri 默认拒绝、点了没反应。Allow 走
        // webview 默认弹窗，与登录窗同 profile/opener 关系，
        // 授权回调与 Cookie 都落回登录窗，轮询抓取照常生效。
        .on_new_window(|url, _features| {
            if web_login_popup_allowed(&url) {
                tauri::webview::NewWindowResponse::Allow
            } else {
                tauri::webview::NewWindowResponse::Deny
            }
        })
        .build()
        .map_err(|e| format!("打开登录窗失败: {e}"))?;
    }
    let port = state
        .port
        .lock()
        .map_err(|e| format!("锁失败: {e}"))?
        .ok_or_else(|| "sidecar 未启动".to_string())?;
    let label = label.to_string();
    let site = site.to_string();
    let markers: Vec<Vec<String>> = markers
        .iter()
        .map(|g| g.iter().map(|n| n.to_string()).collect())
        .collect();
    let path = path.to_string();
    // 独立线程轮询 cookie（Windows 上同步读 cookie 会死锁，
    // 官方文档要求 async/独立线程）。10 分钟超时或关窗即停。
    // 同一登录窗只挂一个轮询线程，重复点不叠加。
    {
        let set = WEB_LOGIN_POLLING.get_or_init(|| Mutex::new(std::collections::HashSet::new()));
        let mut guard = set.lock().map_err(|e| format!("锁失败: {e}"))?;
        if !guard.insert(label.clone()) {
            return Ok(());
        }
    }
    web_login_log(&format!("start platform={platform} site={site}"));
    std::thread::spawn(move || {
        let _poll_guard = PollGuard(label.clone());
        for round in 0..300 {
            std::thread::sleep(Duration::from_secs(2));
            let Some(window) = app.get_webview_window(&label) else {
                web_login_log(&format!("stop platform={platform} window closed"));
                return;
            };
            // 登录 Cookie 可能挂在裸域（kuwo.cn）而非 www，
            // 只查 site 一个地址会漏抓、已登录没反应。站点与
            // 裸域都查、按名合并。
            let mut cookies: Vec<(String, String)> = Vec::new();
            for candidate in web_login_cookie_urls(&site) {
                let Ok(url) = candidate.parse::<tauri::Url>() else { continue };
                match window.cookies_for_url(url) {
                    Ok(list) => {
                        for c in list {
                            if !cookies.iter().any(|(n, _)| n == c.name()) {
                                cookies.push((c.name().to_string(), c.value().to_string()));
                            }
                        }
                    }
                    Err(e) => {
                        if round % 15 == 0 {
                            web_login_log(&format!(
                                "cookies err platform={platform} url={candidate} err={e}"
                            ));
                        }
                    }
                }
            }
            if round % 15 == 0 {
                // 只记 Cookie 名不记值，定位判定字段对不对。
                let names: Vec<&str> = cookies.iter().map(|(n, _)| n.as_str()).collect();
                web_login_log(&format!(
                    "poll platform={platform} round={round} cookie_names={}",
                    names.join(",")
                ));
            }
            let has = |name: &str| {
                cookies.iter().any(|(n, v)| n == name && !v.is_empty())
            };
            // 任一组标记齐全即视为已登录（酷狗要 t+KugooID，酷我任一）。
            if !markers.iter().any(|g| g.iter().all(|n| has(n))) {
                continue;
            }
            let cookie = cookies
                .iter()
                .map(|(n, v)| format!("{n}={v}"))
                .collect::<Vec<_>>()
                .join("; ");
            web_login_log(&format!("marker hit platform={platform} posting cookie"));
            match post_cookie_to_sidecar(port, &path, &platform, &cookie) {
                Ok(()) => {
                    web_login_log(&format!("saved platform={platform}"));
                    let _ = app.emit("platform-web-login", format!("{platform}:ok"));
                    let _ = window.close();
                }
                Err(msg) => {
                    web_login_log(&format!("save failed platform={platform} msg={msg}"));
                    // 如异号拒绝：只回报原因文案，绝不带 cookie。
                    let _ = app.emit("platform-web-login", format!("{platform}:{msg}"));
                }
            }
            return;
        }
        web_login_log(&format!("timeout platform={platform}"));
    });
    Ok(())
}

/// 正在轮询抓 Cookie 的登录窗标签集，防重复点叠加线程。
static WEB_LOGIN_POLLING: std::sync::OnceLock<Mutex<std::collections::HashSet<String>>> =
    std::sync::OnceLock::new();

/// 网页登录轮询防重入标记，线程结束自动摘除。
struct PollGuard(String);
impl Drop for PollGuard {
    fn drop(&mut self) {
        if let Some(set) = WEB_LOGIN_POLLING.get() {
            if let Ok(mut guard) = set.lock() {
                guard.remove(&self.0);
            }
        }
    }
}

/// 登录 Cookie 查询地址：站点本身 + 裸域（去掉 www./music./y.
/// 前缀），登录态常挂裸域，只查 www 会漏。
fn web_login_cookie_urls(site: &str) -> Vec<String> {
    let mut urls = vec![site.to_string()];
    if let Ok(url) = site.parse::<tauri::Url>() {
        if let Some(host) = url.host_str() {
            for prefix in ["www.", "music.", "y."] {
                if let Some(apex) = host.strip_prefix(prefix) {
                    urls.push(format!("https://{apex}/"));
                    break;
                }
            }
        }
    }
    urls
}

/// 网页登录诊断日志 %TEMP%\lyrova-web-login.log：只记平台与
/// Cookie 名，绝不记值。已登录没反应时靠它定位卡在哪一步。
fn web_login_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-web-login.log");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// 把网页 Cookie 直送本机 sidecar（127.0.0.1）。
fn post_cookie_to_sidecar(
    port: u16,
    path: &str,
    platform: &str,
    cookie: &str,
) -> Result<(), String> {
    use std::io::{Read, Write};
    let body = if path == "/api/auth/cookie" {
        serde_json::json!({ "cookie": cookie }).to_string()
    } else {
        serde_json::json!({ "platform": platform, "cookie": cookie }).to_string()
    };
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port))
        .map_err(|_| "连不上本机服务，保存失败".to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|_| "发送保存请求失败".to_string())?;
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    if resp.starts_with("HTTP/1.1 200") || resp.starts_with("HTTP/1.0 200") {
        Ok(())
    } else if resp.contains("account_mismatch") {
        Err("网页登录的是另一个账号，与当前扫码账号不同，已拒绝合并；请先退出登录再登这个账号".to_string())
    } else {
        Err("网页 Cookie 保存失败，请重试或用手动导入".to_string())
    }
}

/// 全局快捷键动作表：(动作名, 说明, 默认组合)。
/// 默认选 Ctrl+Alt+Shift 三修饰组合：全局注册是系统级独占，
/// 先注册的软件拿走按键，Ctrl+Alt+空格/方向/F/L 这类双修饰
/// 组合 OBS 等软件也常用，captain 2026-12-13 实测 OBS 录制
/// 快捷键被抢。三修饰组合很少被占；旧默认组合在文件里会
/// 自动迁移到新默认（自定义绑定不动），也可整组关全局。captain 可在
/// 设置页改绑，绑定存 LYROVA_DATA_DIR/shortcuts.json。
/// 被其他软件占用的组合注册会失败：启动时逐个注册、失败只记日志
/// 降级，不让应用起不来；改绑时注册失败则恢复旧绑定并报错。
/// 每动作双绑定：槽0键盘组合、槽1耳机/键盘媒体键，两组同时生效
/// （captain 2026-12-13 定耳机键盘一起用）。
// 媒体键默认就全局注册、不用录制（前端 keydown 抓不到耳机键，
// captain 2026-12-13 实测没反应）；音量键不默认绑，免得抢系统音量。
const SHORTCUT_ACTIONS: [(&str, &str, &str, Option<&str>); 7] = [
    ("toggle", "播放/暂停", "Ctrl+Alt+Shift+Space", Some("MediaPlayPause")),
    ("next", "下一首", "Ctrl+Alt+Shift+ArrowRight", Some("MediaTrackNext")),
    ("prev", "上一首", "Ctrl+Alt+Shift+ArrowLeft", Some("MediaTrackPrevious")),
    ("volume-up", "音量加", "Ctrl+Alt+Shift+ArrowUp", None),
    ("volume-down", "音量减", "Ctrl+Alt+Shift+ArrowDown", None),
    // 全屏/桌面歌词开关（captain 2026-12-13 问为什么没有）：
    // 无对应媒体键，耳机槽留空可自绑；旧 shortcuts.json 缺这两项
    // 时 bindings_from_json 自动补默认，已占组合则留空不抢键。
    ("fullscreen", "全屏歌词", "Ctrl+Alt+Shift+KeyF", None),
    ("desktop-lyric", "桌面歌词", "Ctrl+Alt+Shift+KeyL", None),
];

fn action_label(action: &str) -> Option<&'static str> {
    SHORTCUT_ACTIONS
        .iter()
        .find(|(a, _, _, _)| *a == action)
        .map(|(_, label, _, _)| *label)
}

/// 一条绑定：动作 + 规范化 accelerator 字符串 + 解析好的 Shortcut。
/// accelerator 规范形如 "Ctrl+Alt+Space"（修饰键序 Ctrl/Alt/Shift/Super，
/// 主键用插件认的键名，与 DOM e.code 一致），存文件和回前端都用它。
#[derive(Clone)]
struct BindingSlot {
    accelerator: String,
    shortcut: Shortcut,
    // 注册失败原因（被其他软件占用等）：界面提示哪组冲突，
    // 不能只记日志 captain 看不见（2026-12-12）。
    conflict: Option<String>,
}

#[derive(Clone)]
struct Binding {
    action: String,
    /// 双槽：[键盘组合, 媒体键]，任一槽可清空（None）。
    slots: [Option<BindingSlot>; 2],
}

/// 回前端的绑定（不带 Shortcut 本体），两槽一一对应，空槽 null。
#[derive(Clone, serde::Serialize)]
struct ShortcutBinding {
    action: String,
    accelerators: Vec<Option<String>>,
    conflicts: Vec<Option<String>>,
}

struct ShortcutBindingsState {
    bindings: Mutex<Vec<Binding>>,
    /// 全局快捷键总开关（默认开）：关掉全部注销，OBS 等软件
    /// 的快捷键立即能用，绑定本身保留、重开恢复注册。
    /// 存 shortcuts.json 的 "_enabled" 字段。
    enabled: Mutex<bool>,
}

fn bindings_to_wire(bindings: &[Binding]) -> Vec<ShortcutBinding> {
    bindings
        .iter()
        .map(|b| ShortcutBinding {
            action: b.action.clone(),
            accelerators: b
                .slots
                .iter()
                .map(|s| s.as_ref().map(|s| s.accelerator.clone()))
                .collect(),
            conflicts: b
                .slots
                .iter()
                .map(|s| s.as_ref().and_then(|s| s.conflict.clone()))
                .collect(),
        })
        .collect()
}

/// 允许绑的主键及规范键名：字母、数字、空格、方向键、F1–F12、
/// 常用符号键。键名与 global-hotkey 的 parse_key 认的名字一致
/// （已对照 0.8.0 源码），也与前端 e.code 一致。
fn key_name(code: Code) -> Option<&'static str> {
    use Code::*;
    Some(match code {
        KeyA => "KeyA",
        KeyB => "KeyB",
        KeyC => "KeyC",
        KeyD => "KeyD",
        KeyE => "KeyE",
        KeyF => "KeyF",
        KeyG => "KeyG",
        KeyH => "KeyH",
        KeyI => "KeyI",
        KeyJ => "KeyJ",
        KeyK => "KeyK",
        KeyL => "KeyL",
        KeyM => "KeyM",
        KeyN => "KeyN",
        KeyO => "KeyO",
        KeyP => "KeyP",
        KeyQ => "KeyQ",
        KeyR => "KeyR",
        KeyS => "KeyS",
        KeyT => "KeyT",
        KeyU => "KeyU",
        KeyV => "KeyV",
        KeyW => "KeyW",
        KeyX => "KeyX",
        KeyY => "KeyY",
        KeyZ => "KeyZ",
        Digit0 => "Digit0",
        Digit1 => "Digit1",
        Digit2 => "Digit2",
        Digit3 => "Digit3",
        Digit4 => "Digit4",
        Digit5 => "Digit5",
        Digit6 => "Digit6",
        Digit7 => "Digit7",
        Digit8 => "Digit8",
        Digit9 => "Digit9",
        Space => "Space",
        ArrowUp => "ArrowUp",
        ArrowDown => "ArrowDown",
        ArrowLeft => "ArrowLeft",
        ArrowRight => "ArrowRight",
        F1 => "F1",
        F2 => "F2",
        F3 => "F3",
        F4 => "F4",
        F5 => "F5",
        F6 => "F6",
        F7 => "F7",
        F8 => "F8",
        F9 => "F9",
        F10 => "F10",
        F11 => "F11",
        F12 => "F12",
        Minus => "Minus",
        Equal => "Equal",
        BracketLeft => "BracketLeft",
        BracketRight => "BracketRight",
        Semicolon => "Semicolon",
        Quote => "Quote",
        Backquote => "Backquote",
        Backslash => "Backslash",
        Comma => "Comma",
        Period => "Period",
        Slash => "Slash",
        // 媒体键：global-hotkey 0.8 解析名与 Windows VK 映射都有
        // （VK_MEDIA_PLAY_PAUSE 等，已对照源码），e.code 同名。
        MediaPlayPause => "MediaPlayPause",
        MediaTrackNext => "MediaTrackNext",
        MediaTrackPrevious => "MediaTrackPrevious",
        AudioVolumeUp => "AudioVolumeUp",
        AudioVolumeDown => "AudioVolumeDown",
        AudioVolumeMute => "AudioVolumeMute",
        _ => return None,
    })
}

/// 可裸绑的主键（不带修饰键）：媒体键和 F1–F12 本来就是专用键，
/// 不会劫持打字；其余普通键仍须带修饰键。
fn bare_allowed(code: Code) -> bool {
    use Code::*;
    matches!(
        code,
        F1 | F2
            | F3
            | F4
            | F5
            | F6
            | F7
            | F8
            | F9
            | F10
            | F11
            | F12
            | MediaPlayPause
            | MediaTrackNext
            | MediaTrackPrevious
            | AudioVolumeUp
            | AudioVolumeDown
            | AudioVolumeMute
    )
}

/// 解析并校验 accelerator：普通键必须带至少一个修饰键（不许裸键，
/// 免得劫持打字）；媒体键和 F1–F12 可裸绑。主键必须在白名单内。
/// 返回规范字符串 + Shortcut。
fn parse_and_validate(accelerator: &str) -> Result<(String, Shortcut), String> {
    let shortcut = Shortcut::from_str(accelerator.trim())
        .map_err(|e| format!("组合格式不合法：{e}"))?;
    let Some(key) = key_name(shortcut.key) else {
        return Err("这个主键不支持，换一个试试".to_string());
    };
    let allowed = Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT | Modifiers::SUPER;
    if shortcut.mods.intersection(allowed).is_empty() && !bare_allowed(shortcut.key) {
        return Err(
            "普通键必须带 Ctrl / Alt / Shift / Win 之一（媒体键和 F1–F12 可单独绑）"
                .to_string(),
        );
    }
    let mut parts: Vec<&str> = Vec::new();
    if shortcut.mods.contains(Modifiers::CONTROL) {
        parts.push("Ctrl");
    }
    if shortcut.mods.contains(Modifiers::ALT) {
        parts.push("Alt");
    }
    if shortcut.mods.contains(Modifiers::SHIFT) {
        parts.push("Shift");
    }
    if shortcut.mods.contains(Modifiers::SUPER) {
        parts.push("Super");
    }
    parts.push(key);
    Ok((parts.join("+"), shortcut))
}

fn make_slot(accel: &str) -> BindingSlot {
    let (accelerator, shortcut) = parse_and_validate(accel).expect("默认快捷键必须合法");
    BindingSlot { accelerator, shortcut, conflict: None }
}

fn default_bindings() -> Vec<Binding> {
    SHORTCUT_ACTIONS
        .iter()
        .map(|(action, _, kb, media)| Binding {
            action: action.to_string(),
            slots: [Some(make_slot(kb)), media.map(make_slot)],
        })
        .collect()
}

/// 从 shortcuts.json 文本组装绑定。
/// 新格式每动作两槽数组 ["Ctrl+Alt+Space","MediaPlayPause"]，空槽 null；
/// 旧格式单字符串自动迁移：原绑定进槽0，另一组默认（键盘/媒体键
/// 互补）进槽1，耳机键盘立即一起能用。文件损坏/项不合法回退默认；
/// 与已占组合重复的槽丢弃（null），不抢别动作的键。
fn bindings_from_json(text: Option<&str>) -> Vec<Binding> {
    let parsed: Option<serde_json::Map<String, serde_json::Value>> = text
        .and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok())
        .and_then(|v| v.as_object().cloned());
    let mut used: Vec<String> = Vec::new();
    // 旧双修饰默认组合自动迁移三修饰新默认（captain OBS 被抢）；
    // 只认这 7 个旧默认原样，captain 自定义的组合不动。
    fn migrate<'a>(accel: &'a str) -> &'a str {
        match accel {
            "Ctrl+Alt+Space" => "Ctrl+Alt+Shift+Space",
            "Ctrl+Alt+ArrowRight" => "Ctrl+Alt+Shift+ArrowRight",
            "Ctrl+Alt+ArrowLeft" => "Ctrl+Alt+Shift+ArrowLeft",
            "Ctrl+Alt+ArrowUp" => "Ctrl+Alt+Shift+ArrowUp",
            "Ctrl+Alt+ArrowDown" => "Ctrl+Alt+Shift+ArrowDown",
            "Ctrl+Alt+KeyF" => "Ctrl+Alt+Shift+KeyF",
            "Ctrl+Alt+KeyL" => "Ctrl+Alt+Shift+KeyL",
            other => other,
        }
    }
    let take = |accel: &str, used: &mut Vec<String>| -> Option<BindingSlot> {
        let (accelerator, shortcut) = parse_and_validate(migrate(accel)).ok()?;
        if used.contains(&accelerator) {
            return None;
        }
        used.push(accelerator.clone());
        Some(BindingSlot { accelerator, shortcut, conflict: None })
    };
    let mut out: Vec<Binding> = Vec::new();
    for (action, _, kb, media) in SHORTCUT_ACTIONS {
        let value = parsed.as_ref().and_then(|m| m.get(action));
        let slots: [Option<BindingSlot>; 2] = match value {
            // 新格式数组：逐槽取，null/不合法/重复的槽留空。
            Some(serde_json::Value::Array(items)) => [
                items.first().and_then(|v| v.as_str()).and_then(|a| take(a, &mut used)),
                items.get(1).and_then(|v| v.as_str()).and_then(|a| take(a, &mut used)),
            ],
            // 旧格式单字符串迁移：槽0 原绑定（不合法回退键盘默认），
            // 槽1 补互补默认（原绑定是媒体键就补键盘，反之补媒体键）。
            Some(serde_json::Value::String(old)) => {
                let slot0 = take(old, &mut used).or_else(|| take(kb, &mut used));
                let complement = if slot0.as_ref().map(|s| s.accelerator.as_str()) == media {
                    Some(kb)
                } else {
                    media
                };
                let slot1 = complement.and_then(|c| take(c, &mut used));
                [slot0, slot1]
            }
            // 缺失/类型不对：双默认（被先占的槽留空）。
            _ => [take(kb, &mut used), media.and_then(|m| take(m, &mut used))],
        };
        out.push(Binding { action: action.to_string(), slots });
    }
    out
}

fn shortcuts_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    data_file_path(app, "shortcuts.json")
}

fn load_bindings(app: &tauri::AppHandle) -> (Vec<Binding>, bool) {
    let text = shortcuts_path(app).and_then(|p| fs::read_to_string(p).ok());
    (bindings_from_json(text.as_deref()), enabled_from_json(text.as_deref()))
}

/// shortcuts.json 的 "_enabled"：缺失/类型不对默认开（旧文件行为不变）。
fn enabled_from_json(text: Option<&str>) -> bool {
    text.and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok())
        .and_then(|v| v.get("_enabled").and_then(|e| e.as_bool()))
        .unwrap_or(true)
}

fn save_bindings(app: &tauri::AppHandle, bindings: &[Binding], enabled: bool) -> Result<(), String> {
    let path = shortcuts_path(app).ok_or_else(|| "找不到数据目录".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {e}"))?;
    }
    let mut map = serde_json::Map::new();
    map.insert("_enabled".to_string(), serde_json::Value::Bool(enabled));
    for b in bindings {
        map.insert(
            b.action.clone(),
            serde_json::Value::Array(
                b.slots
                    .iter()
                    .map(|s| match s {
                        Some(s) => serde_json::Value::String(s.accelerator.clone()),
                        None => serde_json::Value::Null,
                    })
                    .collect(),
            ),
        );
    }
    let text = serde_json::to_string_pretty(&serde_json::Value::Object(map))
        .map_err(|e| format!("序列化绑定失败: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("保存快捷键绑定失败: {e}"))
}

fn register_bindings(app: &tauri::AppHandle, bindings: &[Binding]) -> Vec<Binding> {
    let mut out = bindings.to_vec();
    for b in out.iter_mut() {
        let label = action_label(&b.action).unwrap_or(&b.action);
        for slot in b.slots.iter_mut().flatten() {
            match app.global_shortcut().register(slot.shortcut) {
                Ok(()) => {
                    slot.conflict = None;
                    eprintln!("[tauri] 全局快捷键已注册：{} {}", slot.accelerator, label)
                }
                Err(e) => {
                    slot.conflict = Some(format!("注册失败，可能被其他软件占用：{e}"));
                    eprintln!(
                        "[tauri] 全局快捷键注册失败（可能被其他软件占用，已跳过）：{} {}: {e}",
                        slot.accelerator, label
                    )
                }
            }
        }
    }
    out
}

#[tauri::command]
fn get_shortcuts(state: State<'_, ShortcutBindingsState>) -> Result<Vec<ShortcutBinding>, String> {
    let bindings = state.bindings.lock().map_err(|e| format!("锁失败: {e}"))?;
    Ok(bindings_to_wire(&bindings))
}

#[tauri::command]
fn get_shortcuts_enabled(state: State<'_, ShortcutBindingsState>) -> Result<bool, String> {
    Ok(*state.enabled.lock().map_err(|e| format!("锁失败: {e}"))?)
}

/// 全局快捷键总开关：关=全部注销（含媒体键），OBS 等软件的
/// 快捷键立即释放可用，绑定保留；开=按绑定重新注册，冲突槽
/// 标 ⚠ 与启动降级一致。状态存 shortcuts.json，重启保持。
#[tauri::command]
fn set_shortcuts_enabled(
    app: tauri::AppHandle,
    state: State<'_, ShortcutBindingsState>,
    enabled: bool,
) -> Result<Vec<ShortcutBinding>, String> {
    let snapshot = state.bindings.lock().map_err(|e| format!("锁失败: {e}"))?.clone();
    save_bindings(&app, &snapshot, enabled)?;
    let result = if enabled {
        register_bindings(&app, &snapshot)
    } else {
        for b in &snapshot {
            for slot in b.slots.iter().flatten() {
                if let Err(e) = app.global_shortcut().unregister(slot.shortcut) {
                    eprintln!("[tauri] 总开关关：注销 {} 失败：{e}", slot.accelerator);
                }
            }
        }
        // 兜底清掉不在当前绑定表里的残留注册（改绑/恢复默认
        // 中途失败留下的），保证关了就一个不剩、不抢 OBS。
        if let Err(e) = app.global_shortcut().unregister_all() {
            eprintln!("[tauri] 总开关关：注销全部残留失败：{e}");
        }
        let mut cleared = snapshot.clone();
        for b in cleared.iter_mut() {
            for slot in b.slots.iter_mut().flatten() {
                slot.conflict = None;
            }
        }
        cleared
    };
    *state.enabled.lock().map_err(|e| format!("锁失败: {e}"))? = enabled;
    *state.bindings.lock().map_err(|e| format!("锁失败: {e}"))? = result.clone();
    eprintln!("[tauri] 全局快捷键总开关：{}", if enabled { "开" } else { "关（全部注销）" });
    Ok(bindings_to_wire(&result))
}

/// 改绑一个动作的一个槽（slot 0 键盘组合 / 1 媒体键）：
/// accelerator 为 None 表示清空该槽。先校验（格式/修饰键/应用内
/// 重复，含同动作另一槽），再存文件，然后注销旧组合、注册新组合；
/// 注册失败（被其他软件占用）把文件和注册都恢复成旧绑定并报错，
/// 不留半注册状态；另一槽全程不动。
#[tauri::command]
fn set_shortcut(
    app: tauri::AppHandle,
    state: State<'_, ShortcutBindingsState>,
    action: String,
    slot: usize,
    accelerator: Option<String>,
) -> Result<Vec<ShortcutBinding>, String> {
    if action_label(&action).is_none() {
        return Err(format!("未知动作：{action}"));
    }
    if slot >= 2 {
        return Err(format!("未知绑定槽：{slot}"));
    }
    let new_slot = match accelerator.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(a) => {
            let (canonical, shortcut) = parse_and_validate(a)?;
            Some(BindingSlot { accelerator: canonical, shortcut, conflict: None })
        }
    };
    let snapshot = state
        .bindings
        .lock()
        .map_err(|e| format!("锁失败: {e}"))?
        .clone();
    let current = snapshot
        .iter()
        .find(|b| b.action == action)
        .expect("动作表内的动作必有绑定")
        .slots[slot]
        .clone();
    if current.as_ref().map(|c| &c.accelerator)
        == new_slot.as_ref().map(|n| &n.accelerator)
    {
        return Ok(bindings_to_wire(&snapshot));
    }
    if let Some(new) = &new_slot {
        for b in &snapshot {
            for (i, s) in b.slots.iter().enumerate() {
                if let Some(s) = s {
                    if s.accelerator == new.accelerator && !(b.action == action && i == slot) {
                        return Err(format!(
                            "组合 {} 已被「{}」占用，先给它换一个",
                            new.accelerator,
                            action_label(&b.action).unwrap_or(&b.action)
                        ));
                    }
                }
            }
        }
    }
    let mut updated = snapshot.clone();
    for b in updated.iter_mut() {
        if b.action == action {
            b.slots[slot] = new_slot.clone();
        }
    }
    let enabled = *state.enabled.lock().map_err(|e| format!("锁失败: {e}"))?;
    // 先存文件：存不下就什么都不动，报错即可。
    save_bindings(&app, &updated, enabled)?;
    if !enabled {
        // 总开关关着：只存绑定不注册，不抢 OBS 等软件的键。
        *state.bindings.lock().map_err(|e| format!("锁失败: {e}"))? = updated.clone();
        return Ok(bindings_to_wire(&updated));
    }
    if let Some(old) = &current {
        if let Err(e) = app.global_shortcut().unregister(old.shortcut) {
            eprintln!(
                "[tauri] 注销旧快捷键失败（可能本来就没注册上）：{}: {e}",
                old.accelerator
            );
        }
    }
    let register_result = match &new_slot {
        Some(new) => app.global_shortcut().register(new.shortcut),
        None => Ok(()),
    };
    match register_result {
        Ok(()) => {
            *state.bindings.lock().map_err(|e| format!("锁失败: {e}"))? = updated.clone();
            eprintln!(
                "[tauri] 全局快捷键已改绑：{} 槽{} {} -> {}",
                action_label(&action).unwrap_or(&action),
                slot,
                current.as_ref().map(|c| c.accelerator.as_str()).unwrap_or("（无）"),
                new_slot.as_ref().map(|n| n.accelerator.as_str()).unwrap_or("（无）"),
            );
            Ok(bindings_to_wire(&updated))
        }
        Err(e) => {
            let new_accel = new_slot.as_ref().map(|n| n.accelerator.as_str()).unwrap_or("");
            if let Err(se) = save_bindings(&app, &snapshot, enabled) {
                eprintln!("[tauri] 改绑失败后恢复绑定文件也失败: {se}");
            }
            match &current {
                Some(old) => match app.global_shortcut().register(old.shortcut) {
                    Ok(()) => Err(format!(
                        "组合 {new_accel} 注册失败（可能被其他软件占用）：{e}。已恢复原绑定 {}",
                        old.accelerator
                    )),
                    Err(e2) => Err(format!(
                        "组合 {new_accel} 注册失败（可能被其他软件占用）：{e}；原绑定 {} 也未能恢复注册：{e2}。重启应用可恢复",
                        old.accelerator
                    )),
                },
                None => Err(format!(
                    "组合 {new_accel} 注册失败（可能被其他软件占用）：{e}。该槽保持未绑定"
                )),
            }
        }
    }
}

/// 恢复默认绑定：注销现有全部，注册默认组合（被占用的只记日志
/// 跳过，与启动时降级一致），文件写回默认。
#[tauri::command]
fn reset_shortcuts(
    app: tauri::AppHandle,
    state: State<'_, ShortcutBindingsState>,
) -> Result<Vec<ShortcutBinding>, String> {
    let defaults = default_bindings();
    let enabled = *state.enabled.lock().map_err(|e| format!("锁失败: {e}"))?;
    save_bindings(&app, &defaults, enabled)?;
    let snapshot = state
        .bindings
        .lock()
        .map_err(|e| format!("锁失败: {e}"))?
        .clone();
    for b in &snapshot {
        for slot in b.slots.iter().flatten() {
            if let Err(e) = app.global_shortcut().unregister(slot.shortcut) {
                eprintln!(
                    "[tauri] 注销快捷键失败（可能本来就没注册上）：{}: {e}",
                    slot.accelerator
                );
            }
        }
    }
    // 总开关关着恢复默认也不注册，不突然抢键。
    let registered = if enabled { register_bindings(&app, &defaults) } else { defaults };
    *state.bindings.lock().map_err(|e| format!("锁失败: {e}"))? = registered.clone();
    Ok(bindings_to_wire(&registered))
}

/// 最大化几何（captain 报任务栏隐藏时最大化铺不满）：主窗恒
/// 无框，系统默认 WM_GETMINMAXINFO 按带边框窗口算最大尺寸，
/// 无框窗最大化后四边留一圈边框宽度的缝。改按所在显示器
/// 工作区（rcWork）算：任务栏显示时工作区不含任务栏，
/// 任务栏隐藏/自动隐藏时工作区等于全屏，最大化正好铺满。
/// 返回 (ptMaxPosition, ptMaxSize)；ptMaxPosition 按 Win32
/// 约定是相对所在显示器左上角的偏移。入参为
/// (left, top, right, bottom) 物理像素矩形。
fn maximized_geometry(
    work: (i32, i32, i32, i32),
    monitor: (i32, i32, i32, i32),
) -> ((i32, i32), (i32, i32)) {
    (
        ((work.0 - monitor.0).abs(), (work.1 - monitor.1).abs()),
        ((work.2 - work.0).abs(), (work.3 - work.1).abs()),
    )
}

/// 最大化客户区（captain 报最大化铺不满整屏、问浏览器为何
/// 能铺满还能唤出自动隐藏任务栏）：浏览器走系统标准最大化，
/// 客户区正好等于工作区，任务栏自动隐藏时工作区等于整屏、
/// 底边照样触发任务栏浮出。Lyrova 无框窗底层 Tao 在
/// WM_NCCALCSIZE 里把客户区再钳小一圈（底边留 1px），
/// 最大化后四边露缝。修法同浏览器：最大化时客户区直接
/// 等于工作区（自动隐藏时即整屏），不留缝、底边触发不
/// 受影响（触发靠 shell 监测屏幕边缘，不靠那 1px）。
/// 真全屏歌词时窗口矩形等于整屏而工作区更小（盖住显示中
/// 的任务栏），此时返回 None 不干预，免得把全屏钳回工作区。
/// 入参均为 (left, top, right, bottom) 物理像素矩形，
/// window_rect 为当前窗口矩形。
fn maximized_client_rect(
    work: (i32, i32, i32, i32),
    monitor: (i32, i32, i32, i32),
    window_rect: (i32, i32, i32, i32),
) -> Option<(i32, i32, i32, i32)> {
    if window_rect == monitor && work != monitor {
        return None; // 真全屏：不钳回工作区
    }
    Some(work)
}

/// 部署重启时是否最小化启动：环境变量 LYROVA_START_MINIMIZED
/// 为 1/true 时主窗口进任务栏，不弹到 captain 前台，他自己
/// 从任务栏点开。没设或其它值行为与原来完全一致（正常显示），
/// 双击打开不受影响。部署用法见 README「部署重启：最小化启动」。
fn parse_start_minimized(value: Option<&str>) -> bool {
    matches!(
        value.map(|v| v.trim().to_ascii_lowercase()).as_deref(),
        Some("1") | Some("true")
    )
}

fn start_minimized() -> bool {
    // 环境变量或命令行标记（自降权兜底计划任务拉起时环境变量
    // 传不过去，靠 --lyrova-start-minimized 标记保住不弹前台）。
    parse_start_minimized(std::env::var("LYROVA_START_MINIMIZED").ok().as_deref())
        || has_cli_flag(std::env::args().skip(1), START_MINIMIZED_ARG)
}

/// 主窗首次显示是否已执行（captain 实报快捷方式打开闪一下
/// 消失又出现）：主窗配置 visible=false 隐藏建窗，前端首帧
/// 就绪发 main_window_ready 才显示，透明窗不再先露空白再
/// 冒内容；前端异常没发信号时 setup 的兜底线程到时显示，
/// 不让窗口永远不出来。部署最小化启动不等前端，setup 里
/// 直接 show+minimize 进任务栏。
static MAIN_SHOWN: AtomicBool = AtomicBool::new(false);

fn show_main_window_initial(app: &tauri::AppHandle) {
    if MAIN_SHOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    mark_main_intentional_hide(false);
    if let Some(window) = app.get_webview_window("main") {
        if start_minimized() {
            let _ = window.show();
            let _ = window.minimize();
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// 前端首帧就绪信号（main.tsx 双 rAF 后发）：这时显示主窗，
/// 内容已画好，不闪空白。重复调用无害（MAIN_SHOWN 挡住）。
#[tauri::command]
fn main_window_ready(app: tauri::AppHandle) {
    show_main_window_initial(&app);
}

/// 顶栏三按钮直达命令（captain 2026-12-20 录屏+knight 日志
/// 12:33 实证）：有托盘图标、窗口藏进托盘再恢复后，前端
/// w.toggleMaximize()/w.close() 走 tao 状态机与真实窗口状态
/// 脱节——点最大化落成最小化+隐藏（日志 SIZE minimized+
/// SHOW0、无 SIZE maximized），点 X 六次 close 请求 hide()
/// 都没生效（intentional_hide 连记六次、SHOW0 五秒后才来）。
/// 三按钮改走 Rust 直达 Win32 ShowWindow（thumbbar direct），
/// 状态以 HWND 本身为准；非 Windows 回退 tao 方法。
#[tauri::command]
fn main_window_action(app: tauri::AppHandle, action: String) {
    #[cfg(windows)]
    {
        thumbbar::log(&format!("titlebar action={action}"));
        match action.as_str() {
            "minimize" => thumbbar::minimize_main_direct(),
            "toggle-maximize" => {
                mark_main_intentional_hide(false);
                thumbbar::toggle_maximize_main_direct();
            }
            "close" => {
                mark_main_intentional_hide(true);
                thumbbar::hide_main_direct();
            }
            _ => {}
        }
        let _ = app;
    }
    #[cfg(not(windows))]
    if let Some(window) = app.get_webview_window("main") {
        match action.as_str() {
            "minimize" => { let _ = window.minimize(); }
            "toggle-maximize" => {
                if window.is_maximized().unwrap_or(false) { let _ = window.unmaximize(); }
                else { let _ = window.maximize(); }
            }
            "close" => { let _ = window.hide(); }
            _ => {}
        }
    }
}

/// 单实例判定：已有实例在跑且本次不是部署最小化启动，
/// 本进程就退出并通知旧实例显示窗口。部署最小化启动放行
/// （部署流程先停旧进程再拉新进程，万一旧的还没退干净，
/// 新进程也不能被单实例挡掉导致部署后没窗口）。
fn should_exit_for_existing_instance(exists: bool, start_minimized: bool) -> bool {
    exists && !start_minimized
}

/// 主窗非主动隐藏强制恢复判定（captain 2026-12-20 四症状：
/// 快捷方式出来又最小化再浮现、最大化关闭消失、最小化变成
/// 关闭、X 连点两次）：knight 日志实证无框透明窗最大化时先
/// WM_SHOWWINDOW 隐藏再 zoomed、最小化后也出现隐藏，任务栏
/// 按钮随之销毁，看着像关闭。主动隐藏只有两处（关窗隐藏到
/// 托盘、托盘左键隐藏，调用前打标记）；其余任何隐藏都是
/// 过渡期误藏，强制恢复显示。首次显示前（隐藏建窗等首帧）
/// 不干预，免得空白窗提前露脸。
fn should_force_show_main_window(
    intentional_hide: bool,
    seen_visible: bool,
    visible: bool,
) -> bool {
    seen_visible && !intentional_hide && !visible
}

/// 藏托盘恢复闪一下判定（captain 2026-12-20 录屏+knight
/// 12:48:20 日志）：从 SW_HIDE 恢复后 1.2 秒守卫期内冒出
/// SIZE_MINIMIZED，且真最小化路径（顶栏按钮/SC_MINIMIZE）
/// 已先清守卫——守卫还在就说明这次最小化无来由，取消拉回。
fn should_cancel_spurious_minimize(now_ms: u64, guard_until_ms: u64) -> bool {
    guard_until_ms != 0 && now_ms <= guard_until_ms
}

/// 标记主窗下一次隐藏是主动的（关窗到托盘/托盘左键），
/// thumbbar 子类化的强制恢复不拦它；显示时清标记。
#[cfg(windows)]
fn mark_main_intentional_hide(intentional: bool) {
    thumbbar::set_intentional_hide(intentional);
}

#[cfg(not(windows))]
fn mark_main_intentional_hide(_intentional: bool) {}

/// 单实例（captain 实报快捷方式打开闪、点任务栏不隐藏）：
/// 之前无单实例，关窗隐藏到托盘后点快捷方式会再起一个
/// 进程：两个窗口/两个任务栏按钮分组，点任务栏出预览
/// 选择而不是最小化，新窗出现又被旧窗盖住像闪一下消失。
/// 命名互斥体判重，重复启动广播 LyrovaShowMainWindow 让
/// 旧实例自己 unminimize+show+focus（thumbbar 子类化处理），
/// 本进程直接退出。互斥体句柄故意不关，进程活多久占多久。
#[cfg(windows)]
fn claim_single_instance() -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError, LPARAM, WPARAM},
        System::Threading::CreateMutexW,
        UI::WindowsAndMessaging::{HWND_BROADCAST, PostMessageW, RegisterWindowMessageW},
    };
    let name: Vec<u16> = "Local\\LyrovaSingleInstance\0".encode_utf16().collect();
    let exists = unsafe {
        match CreateMutexW(None, false, PCWSTR(name.as_ptr())) {
            Ok(_handle) => GetLastError() == ERROR_ALREADY_EXISTS,
            Err(_) => false, // 互斥体建不出来不挡启动，退回旧行为
        }
    };
    deelevate_log(&format!(
        "single-instance check exists={exists} start_minimized={}",
        start_minimized()
    ));
    if !should_exit_for_existing_instance(exists, start_minimized()) {
        return true;
    }
    unsafe {
        let msg_name: Vec<u16> = "LyrovaShowMainWindow\0".encode_utf16().collect();
        let msg = RegisterWindowMessageW(PCWSTR(msg_name.as_ptr()));
        if msg != 0 {
            let _ = PostMessageW(Some(HWND_BROADCAST), msg, WPARAM(0), LPARAM(0));
        }
    }
    false
}

fn toggle_main_window(app: &tauri::AppHandle) {
    // 托盘溢出面板里点图标可能连发两次左键 Up（captain
    // 录屏窗口闪现又消失再出现）：400ms 内重复切换只认
    // 第一次，免得 show 后立刻又 hide。每次都落日志对齐。
    static LAST_TRAY_TOGGLE: Mutex<Option<Instant>> = Mutex::new(None);
    {
        let mut last = LAST_TRAY_TOGGLE.lock().unwrap();
        if last.map(|t| t.elapsed() < Duration::from_millis(400)).unwrap_or(false) {
            #[cfg(windows)]
            thumbbar::log("tray toggle debounced");
            return;
        }
        *last = Some(Instant::now());
    }
    #[cfg(windows)]
    {
        // 以 HWND 真实状态判（tao is_visible/is_minimized 在
        // 藏进托盘再恢复后会脱节，见 main_window_action 注）。
        let (iconic, hidden) = thumbbar::main_is_iconic_or_hidden();
        thumbbar::log(&format!("tray toggle iconic={iconic} hidden={hidden}"));
        if iconic || hidden {
            mark_main_intentional_hide(false);
            thumbbar::show_main_direct();
        } else {
            mark_main_intentional_hide(true);
            thumbbar::hide_main_direct();
        }
        let _ = app;
    }
    #[cfg(not(windows))]
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
            mark_main_intentional_hide(false);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            mark_main_intentional_hide(true);
            let _ = window.hide();
        }
    }
}

/// 系统托盘：关窗口只是隐藏到托盘继续播，退出走托盘菜单的「退出」。
/// 播放控制复用全局快捷键的 player-control 事件通道。
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "播放/暂停", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "prev", "上一首", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "下一首", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    // 桌面歌词锁定后鼠标穿透、点不着，必须留解锁路径防锁死：
    // 托盘这一项 + 设置页开关，任一处能解。没锁时点了无害。
    let unlock_lyric = MenuItem::with_id(app, "unlock-lyric", "解锁桌面歌词", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&show, &toggle, &prev, &next, &unlock_lyric, &sep, &quit],
    )?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Lyrova")
        .menu(&menu)
        // 左键留给显示/隐藏窗口，菜单走右键（Windows 惯例）。
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                mark_main_intentional_hide(false);
                #[cfg(windows)]
                thumbbar::show_main_direct();
                #[cfg(not(windows))]
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "toggle" | "prev" | "next" => emit_player_control(app, event.id().as_ref()),
            "unlock-lyric" => {
                // 解穿透并通知主窗口同步锁定状态与设置表。
                let _ = apply_desktop_lyric_lock(app, false);
                let _ = app.emit_to("main", "desktop-lyric-unlocked", ());
            }
            // 真退出：exit 触发 RunEvent::Exit，现有的 kill_sidecar
            // 在那里关 sidecar，这条路径不要绕开。
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    // 句柄必须留着：drop 掉托盘图标会被移除，存进 app 状态里保活。
    app.manage(tray);
    Ok(())
}

const DESKTOP_LYRIC_LABEL: &str = "desktop-lyric";
const DESKTOP_LYRIC_W: f64 = 900.0;
const DESKTOP_LYRIC_H: f64 = 118.0;
// 竖排窗尺寸：双列+左侧工具条+角标余量宽 228、高 560 起步，
// 前端按字号/字数再 setSize 精确调整。建窗/切版式时
// Rust 直接给对尺寸，不只靠前端 setSize——之前建窗恒
// 900×90，竖排内容挤在横窗里只剩一个字（captain 截图）。
const DESKTOP_LYRIC_VW: f64 = 228.0;
const DESKTOP_LYRIC_VH: f64 = 560.0;

/// 数据目录下的文件：优先 LYROVA_DATA_DIR（captain 数据在 D 盘），
/// 没设才用系统应用配置目录。桌面歌词位置、快捷键绑定都放这里。
fn data_file_path(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("LYROVA_DATA_DIR") {
        if !dir.trim().is_empty() {
            return Some(PathBuf::from(dir).join(name));
        }
    }
    app.path().app_config_dir().ok().map(|d| d.join(name))
}

fn desktop_lyric_pos_path(app: &tauri::AppHandle, vertical: bool) -> Option<PathBuf> {
    // 横/竖位置分开存：竖排窄高靠右、横排 900 宽贴底，
    // 共用位置切版式必出屏或跳位。
    data_file_path(
        app,
        if vertical {
            "desktop-lyric-pos-vertical.json"
        } else {
            "desktop-lyric-pos.json"
        },
    )
}

fn desktop_lyric_is_vertical(app: &tauri::AppHandle) -> bool {
    app.try_state::<DesktopLyricState>()
        .and_then(|state| state.variant.lock().ok().map(|v| v.as_str() == "vertical" || v.starts_with("v-")))
        .unwrap_or(false)
}

fn load_desktop_lyric_pos(app: &tauri::AppHandle, vertical: bool) -> Option<(f64, f64)> {
    let path = desktop_lyric_pos_path(app, vertical)?;
    let text = fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some((v.get("x")?.as_f64()?, v.get("y")?.as_f64()?))
}

fn save_desktop_lyric_pos(app: &tauri::AppHandle, vertical: bool, x: f64, y: f64) {
    let Some(path) = desktop_lyric_pos_path(app, vertical) else { return };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&path, format!("{{\"x\":{x},\"y\":{y}}}"));
}

/// 默认位置：横排主屏幕底部居中离底边 90px 躲任务栏；
/// 竖排靠右居中（窄高窗贴右边缘，离边 24px）。
fn default_desktop_lyric_pos(app: &tauri::AppHandle, vertical: bool) -> Option<(f64, f64)> {
    let monitor = app.primary_monitor().ok()??;
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let origin = monitor.position();
    let lw = size.width as f64 / scale;
    let lh = size.height as f64 / scale;
    let ox = origin.x as f64 / scale;
    let oy = origin.y as f64 / scale;
    if vertical {
        // 竖排窗 228×560（前端按字号/字数 setSize 后再钳制）。
        Some((ox + lw - DESKTOP_LYRIC_VW - 24.0, oy + (lh - DESKTOP_LYRIC_VH) / 2.0))
    } else {
        Some((
            ox + (lw - DESKTOP_LYRIC_W) / 2.0,
            oy + lh - DESKTOP_LYRIC_H - 90.0,
        ))
    }
}

/// 桌面歌词诊断日志：与 sidecar 日志同在 %TEMP%（lyrova-sidecar.log
/// 旁边），建窗/显示结果都落盘。之前建窗失败被前端 catch{} 吞掉、
/// Rust 侧无日志，captain 开了没显现无从查起（2026-12-11）。
fn desktop_lyric_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-desktop-lyric.log");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// 显示歌词窗并校验真的可见：show() 成功但 is_visible 为假
/// 就再 set_focus 兜底（只在不可见时抢这一次焦点），仍不可见
/// 返回错误让前端报错，不再静默装成功。
fn show_desktop_lyric(window: &tauri::WebviewWindow) -> Result<(), String> {
    let _ = window.set_always_on_top(force_topmost_enabled(window.app_handle()));
    window
        .show()
        .map_err(|e| format!("显示桌面歌词窗失败: {e}"))?;
    let visible = window.is_visible().unwrap_or(false);
    desktop_lyric_log(&format!(
        "show: is_visible={visible} outer_position={:?} inner_size={:?}",
        window.outer_position().ok(),
        window.inner_size().ok()
    ));
    if !visible {
        let _ = window.set_focus();
        let visible = window.is_visible().unwrap_or(false);
        desktop_lyric_log(&format!("show fallback set_focus: is_visible={visible}"));
        if !visible {
            return Err("桌面歌词窗已创建但显示不出来（is_visible=false）".to_string());
        }
    }
    Ok(())
}

fn create_desktop_lyric(app: &tauri::AppHandle) -> Result<(), String> {
    let vertical = desktop_lyric_is_vertical(app);
    let pos = load_desktop_lyric_pos(app, vertical)
        .or_else(|| default_desktop_lyric_pos(app, vertical));
    desktop_lyric_log(&format!("create: pos={pos:?}"));
    let mut builder = WebviewWindowBuilder::new(
        app,
        DESKTOP_LYRIC_LABEL,
        WebviewUrl::App("lyric.html".into()),
    )
    .title("桌面歌词")
    .inner_size(
        if vertical { DESKTOP_LYRIC_VW } else { DESKTOP_LYRIC_W },
        if vertical { DESKTOP_LYRIC_VH } else { DESKTOP_LYRIC_H },
    )
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    // 显示时不抢焦点：正在打字/游戏时开歌词不该把焦点抢走。
    .focused(false);
    // 位置在建窗时就给好、窗口直接可见：之前 visible(false)
    // 建好再 set_position+show，captain 实测窗没显现且无报错；
    // 改走最直白的路径，位置也不闪。
    if let Some((x, y)) = pos {
        builder = builder.position(x, y);
    }
    desktop_lyric_log("create: calling build()");
    let window = builder.build().map_err(|e| {
        desktop_lyric_log(&format!("create failed: {e}"));
        format!("创建桌面歌词窗失败: {e}")
    })?;
    if let Some((x, y)) = pos {
        if let Some(state) = app.try_state::<DesktopLyricState>() {
            if let Ok(mut stored) = state.pos.lock() {
                *stored = Some((x, y));
            }
        }
    }
    desktop_lyric_log("create ok");
    show_desktop_lyric(&window)
}

/// 应用锁定状态：记进 Rust 状态，歌词窗存在就立刻设穿透。
/// 窗还没建时只记状态，建窗/显示后由 set_desktop_lyric 补应用
/// （重启恢复锁定：启动即穿透，设置页/托盘能解，不锁死）。
fn apply_desktop_lyric_lock(app: &tauri::AppHandle, locked: bool) -> Result<(), String> {
    if let Some(state) = app.try_state::<DesktopLyricState>() {
        if let Ok(mut guard) = state.locked.lock() {
            *guard = locked;
        }
    }
    let result = match app.get_webview_window(DESKTOP_LYRIC_LABEL) {
        Some(window) => window
            .set_ignore_cursor_events(locked)
            .map_err(|e| format!("设置桌面歌词穿透失败: {e}")),
        None => Ok(()),
    };
    desktop_lyric_log(&format!(
        "lock: locked={locked} ok={}",
        result.is_ok()
    ));
    result
}

/// 主窗边框开关：进全屏歌词页去标题栏白条、退出恢复。
/// 前端 JS setDecorations 失败被吞且退真全屏后系统恢复边框，
/// captain 截图顶部白条还在；改 Rust 命令执行+读回+落日志。
/// 已是目标状态就跳过：前端每次焦点回来/进出歌词页都重申，
/// set_decorations 同值本是 no-op，但 set_shadow 无条件重置
/// 无框拖拽缩放区并 SendMessage，夹在首次点击的按下与抬起
/// 之间会把 click 吞掉（captain 实报进出窗口后上下首首次
/// 点击失灵）。系统真把边框恢复了 is_decorated 读回为 true，
/// 照样走下面把边框和阴影一起去掉。
#[tauri::command]
async fn set_main_decorations(app: tauri::AppHandle, decorated: bool) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    if window.is_decorated().ok() == Some(decorated) {
        return Ok(());
    }
    let result = window
        .set_decorations(decorated)
        .map_err(|e| format!("设置主窗边框失败: {e}"));
    let _ = window.set_shadow(decorated);
    desktop_lyric_log(&format!(
        "main decorations: decorated={decorated} ok={} readback={:?} fullscreen={:?}",
        result.is_ok(),
        window.is_decorated().ok(),
        window.is_fullscreen().ok()
    ));
    result
}

/// 单次原子定位主窗（位置+尺寸一并 SetWindowPos）：窗口/全屏
/// 切换不再逐帧 resize 整窗重排（captain 实报还是卡），前端
/// 一次到位后用 GPU transform 做视觉扩缩。
#[tauri::command]
async fn set_main_window_rect(app: tauri::AppHandle, x: i32, y: i32, width: i32, height: i32) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or_else(|| "主窗口不存在".to_string())?;
    #[cfg(windows)]
    {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER}};
        let hwnd = window.hwnd().map_err(|e| format!("取主窗句柄失败: {e}"))?;
        unsafe {
            SetWindowPos(HWND(hwnd.0 as *mut core::ffi::c_void), None, x, y, width.max(1), height.max(1), SWP_NOZORDER | SWP_NOACTIVATE)
                .map_err(|e| format!("SetWindowPos 失败: {e}"))?;
        }
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        window.set_size(tauri::PhysicalSize::new(width.max(1) as u32, height.max(1) as u32)).map_err(|e| e.to_string())
    }
}

fn force_topmost_enabled(app: &tauri::AppHandle) -> bool {
    app.try_state::<ForceTopmostState>()
        .and_then(|s| s.enabled.lock().ok().map(|g| *g))
        .unwrap_or(true)
}

/// Win32 强化置顶：SetWindowPos HWND_TOPMOST + NOACTIVATE，
/// 不抢焦点、不动位置尺寸。独占全屏（DirectX exclusive）
/// 仍可能盖过，属 Windows 机制，只能尽量。
fn reassert_topmost(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::HWND,
            UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            },
        };
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                let _ = SetWindowPos(
                    HWND(hwnd.0 as *mut core::ffi::c_void),
                    Some(HWND_TOPMOST),
                    0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }
    #[cfg(not(windows))]
    let _ = window;
}

/// 按当前开关应用到迷你+桌面歌词两窗（不存在的跳过，
/// 建窗/显示时再补应用）。
fn apply_force_topmost(app: &tauri::AppHandle) {
    let enabled = force_topmost_enabled(app);
    for label in [DESKTOP_LYRIC_LABEL, MINI_LABEL] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_always_on_top(enabled);
            if enabled && window.is_visible().unwrap_or(false) {
                reassert_topmost(&window);
            }
        }
    }
}

/// 定时重申置顶线程：只起一次，开关关时空转跳过。
/// 全屏应用切入常把 topmost 窗压下去，800ms 重申拉回来；
/// 不抢焦点（NOACTIVATE），对游戏输入无影响。
fn ensure_topmost_reassert(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<ForceTopmostState>() else { return };
    let Ok(mut started) = state.reassert_started.lock() else { return };
    if *started {
        return;
    }
    *started = true;
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(800));
        if force_topmost_enabled(&handle) {
            apply_force_topmost(&handle);
        }
    });
}

/// 前端开关强制置顶。async 理由同 set_desktop_lyric。
#[tauri::command]
async fn set_force_topmost(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    if let Some(state) = app.try_state::<ForceTopmostState>() {
        if let Ok(mut guard) = state.enabled.lock() {
            *guard = enabled;
        }
    }
    desktop_lyric_log(&format!("force_topmost: enabled={enabled}"));
    apply_force_topmost(&app);
    if enabled {
        ensure_topmost_reassert(&app);
    }
    Ok(())
}

/// 前端开关桌面歌词锁定。async 命令，理由同 set_desktop_lyric：
/// 窗口操作不在主线程同步执行，免得重蹈建窗死锁。
#[tauri::command]
async fn set_desktop_lyric_locked(app: tauri::AppHandle, locked: bool) -> Result<(), String> {
    apply_desktop_lyric_lock(&app, locked)
}

/// 歌词窗版式切换：记下当前版式，窗存在就挪到该朝向记住的
/// 位置（横/竖分开存，没有就用该朝向默认位置）。窗尺寸由
/// 歌词窗前端随后 setSize 并钳制在显示器内。async 理由同上。
#[tauri::command]
async fn set_desktop_lyric_variant(app: tauri::AppHandle, variant: String) -> Result<(), String> {
    let vertical = variant == "vertical" || variant.starts_with("v-");
    if let Some(state) = app.try_state::<DesktopLyricState>() {
        if let Ok(mut guard) = state.variant.lock() {
            *guard = variant.clone();
        }
    }
    desktop_lyric_log(&format!("variant: {variant}"));
    if let Some(window) = app.get_webview_window(DESKTOP_LYRIC_LABEL) {
        // 先给对朝向的窗尺寸再挪位置：只挪位置不改尺寸时，
        // 竖排内容挤在 900×90 横窗里只剩顶部一个字、工具条
        // 还横着（captain 截图）。前端随后按字号/字数精调。
        let (w, h) = if vertical {
            (DESKTOP_LYRIC_VW, DESKTOP_LYRIC_VH)
        } else {
            (DESKTOP_LYRIC_W, DESKTOP_LYRIC_H)
        };
        let _ = window.set_size(tauri::LogicalSize::new(w, h));
        if let Some((x, y)) = load_desktop_lyric_pos(&app, vertical)
            .or_else(|| default_desktop_lyric_pos(&app, vertical))
        {
            let _ = window.set_position(tauri::LogicalPosition::new(x, y));
            if let Some(state) = app.try_state::<DesktopLyricState>() {
                if let Ok(mut stored) = state.pos.lock() {
                    *stored = Some((x, y));
                }
            }
        }
    }
    Ok(())
}

/// 前端开关桌面歌词。关只是隐藏（窗口留着，再开不用重建，
/// 位置也还在）；应用退出时窗口随进程一起关。
///
/// 必须是 async 命令：Tauri 2 在 Windows 上，同步命令在主线程
/// 执行，里面调 WebviewWindowBuilder::build() 会死锁——建
/// WebView2 要主线程消息循环，主线程却被 build() 堵住等它
/// 完成。captain 2026-12-11 实测：日志停在 create: pos=…
/// 后再无下文，invoke 挂住、按钮点不动。async 命令在线程池
/// 执行，build() 内部派回主线程建窗并等待，主线程空闲能处理。
/// 关窗的 hide() 同理走这个 async 命令，不在主线程堵。
#[tauri::command]
async fn set_desktop_lyric(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    desktop_lyric_log(&format!("set_desktop_lyric enabled={enabled} (async)"));
    let result = if enabled {
        match app.get_webview_window(DESKTOP_LYRIC_LABEL) {
            Some(window) => show_desktop_lyric(&window),
            None => create_desktop_lyric(&app),
        }
    } else if let Some(window) = app.get_webview_window(DESKTOP_LYRIC_LABEL) {
        let r = window.hide().map_err(|e| e.to_string());
        desktop_lyric_log(&format!("hide: ok={}", r.is_ok()));
        r
    } else {
        Ok(())
    };
    if let Err(e) = &result {
        desktop_lyric_log(&format!("set_desktop_lyric failed: {e}"));
    }
    if enabled && result.is_ok() {
        apply_force_topmost(&app);
        if force_topmost_enabled(&app) {
            ensure_topmost_reassert(&app);
        }
    }
    // 显示成功后补应用锁定状态（重启恢复锁定时启动即穿透）。
    if enabled && result.is_ok() {
        let locked = app
            .try_state::<DesktopLyricState>()
            .and_then(|state| state.locked.lock().ok().map(|g| *g))
            .unwrap_or(false);
        if locked {
            let _ = apply_desktop_lyric_lock(&app, true);
        }
    }
    result
}

const MINI_LABEL: &str = "mini";
const MINI_W: f64 = 360.0;
const MINI_H: f64 = 120.0;
// 自由拉伸的尺寸范围：太小按钮/歌名挤不下，太大就不迷你了。
const MINI_MIN_W: f64 = 280.0;
const MINI_MIN_H: f64 = 96.0;
const MINI_MAX_W: f64 = 720.0;
const MINI_MAX_H: f64 = 320.0;

fn clamp_mini_size(w: f64, h: f64) -> (f64, f64) {
    (
        w.clamp(MINI_MIN_W, MINI_MAX_W),
        h.clamp(MINI_MIN_H, MINI_MAX_H),
    )
}

fn mini_pos_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    data_file_path(app, "mini-pos.json")
}

/// 解析 mini-pos.json：位置与尺寸同文件。旧文件只有 x/y
/// （无尺寸）照常读，尺寸缺省回默认；尺寸越界钳制。
fn parse_mini_geometry(
    text: &str,
) -> (Option<(f64, f64)>, Option<(f64, f64)>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return (None, None);
    };
    let pos = match (v.get("x").and_then(|n| n.as_f64()), v.get("y").and_then(|n| n.as_f64())) {
        (Some(x), Some(y)) => Some((x, y)),
        _ => None,
    };
    let size = match (v.get("w").and_then(|n| n.as_f64()), v.get("h").and_then(|n| n.as_f64())) {
        (Some(w), Some(h)) => Some(clamp_mini_size(w, h)),
        _ => None,
    };
    (pos, size)
}

fn load_mini_geometry(
    app: &tauri::AppHandle,
) -> (Option<(f64, f64)>, Option<(f64, f64)>) {
    let Some(path) = mini_pos_path(app) else {
        return (None, None);
    };
    let Ok(text) = fs::read_to_string(path) else {
        return (None, None);
    };
    parse_mini_geometry(&text)
}

/// 窗口中心是否在显示器内（物理坐标）。边缘缩进时窗口
/// 大半滑出屏幕、中心在屏外，这种位置不记：记了下次
/// 打开就只剩一条边、甚至换了分辨率整窗找不回来。
/// 只记展开位置，缩进/滑出动画途中的位置同样不记。
fn mini_center_on_monitor(
    pos: (i32, i32),
    size: (u32, u32),
    monitor_pos: (i32, i32),
    monitor_size: (u32, u32),
) -> bool {
    let cx = pos.0 + size.0 as i32 / 2;
    let cy = pos.1 + size.1 as i32 / 2;
    cx >= monitor_pos.0
        && cx < monitor_pos.0 + monitor_size.0 as i32
        && cy >= monitor_pos.1
        && cy < monitor_pos.1 + monitor_size.1 as i32
}

/// 位置与尺寸合并写盘：只给其一时另一项保留文件里旧值，
/// 拖动记位置不冲掉记住的尺寸、拉伸记尺寸不冲掉位置。
fn save_mini_geometry(
    app: &tauri::AppHandle,
    pos: Option<(f64, f64)>,
    size: Option<(f64, f64)>,
) {
    let Some(path) = mini_pos_path(app) else { return };
    let (old_pos, old_size) = load_mini_geometry(app);
    let pos = pos.or(old_pos);
    let size = size.map(|(w, h)| clamp_mini_size(w, h)).or(old_size);
    let mut obj = serde_json::Map::new();
    if let Some((x, y)) = pos {
        obj.insert("x".into(), serde_json::json!(x));
        obj.insert("y".into(), serde_json::json!(y));
    }
    if let Some((w, h)) = size {
        obj.insert("w".into(), serde_json::json!(w));
        obj.insert("h".into(), serde_json::json!(h));
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(&path, serde_json::Value::Object(obj).to_string());
}

fn mini_should_write(state: &MiniPlayerState) -> bool {
    match state.last_write.lock() {
        Ok(mut last) => {
            let due = last
                .map(|t| t.elapsed() >= Duration::from_millis(300))
                .unwrap_or(true);
            if due {
                *last = Some(Instant::now());
            }
            due
        }
        Err(_) => false,
    }
}

/// 默认位置：主屏幕右下角，离右边缘 24px、离底边 90px
/// 躲任务栏（同桌面歌词横排的底边余量）。
fn default_mini_pos(app: &tauri::AppHandle, win_size: (f64, f64)) -> Option<(f64, f64)> {
    let monitor = app.primary_monitor().ok()??;
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let origin = monitor.position();
    let lw = size.width as f64 / scale;
    let lh = size.height as f64 / scale;
    let ox = origin.x as f64 / scale;
    let oy = origin.y as f64 / scale;
    Some((ox + lw - win_size.0 - 24.0, oy + lh - win_size.1 - 90.0))
}

/// 迷你播放器诊断日志：与桌面歌词日志同在 %TEMP%，
/// 建窗/显示结果都落盘，显现不出来时有据可查。
fn mini_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-mini-player.log");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// 显示迷你窗并校验真的可见，兜底逻辑同 show_desktop_lyric：
/// show() 后 is_visible 为假就 set_focus 兜一次，仍不可见
/// 返回错误让前端报错，不静默装成功。
fn show_mini_player(window: &tauri::WebviewWindow) -> Result<(), String> {
    let _ = window.set_always_on_top(force_topmost_enabled(window.app_handle()));
    window
        .show()
        .map_err(|e| format!("显示迷你播放器窗失败: {e}"))?;
    let visible = window.is_visible().unwrap_or(false);
    mini_log(&format!(
        "show: is_visible={visible} outer_position={:?} inner_size={:?}",
        window.outer_position().ok(),
        window.inner_size().ok()
    ));
    if !visible {
        let _ = window.set_focus();
        let visible = window.is_visible().unwrap_or(false);
        mini_log(&format!("show fallback set_focus: is_visible={visible}"));
        if !visible {
            return Err("迷你播放器窗已创建但显示不出来（is_visible=false）".to_string());
        }
    }
    Ok(())
}

fn create_mini_player(app: &tauri::AppHandle) -> Result<(), String> {
    let (saved_pos, saved_size) = load_mini_geometry(app);
    let size = saved_size.unwrap_or((MINI_W, MINI_H));
    let pos = saved_pos.or_else(|| default_mini_pos(app, size));
    mini_log(&format!("create: pos={pos:?} size={size:?}"));
    let mut builder = WebviewWindowBuilder::new(app, MINI_LABEL, WebviewUrl::App("mini.html".into()))
        .title("迷你播放器")
        .inner_size(size.0, size.1)
        .min_inner_size(MINI_MIN_W, MINI_MIN_H)
        .max_inner_size(MINI_MAX_W, MINI_MAX_H)
        .decorations(false)
        // 透明窗让卡片圆角外透桌面；阴影关掉，免得透明窗
        // 在 Windows 上拖一个矩形阴影（同桌面歌词窗）。
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        // 边缘自由拉伸改大小（前端把手 startResizeDragging）。
        .resizable(true)
        .shadow(false)
        // 显示时不抢焦点：正在打字/游戏时开迷你窗不该抢走。
        .focused(false);
    // 位置建窗时给好、窗口直接可见，同桌面歌词窗的直白路径。
    if let Some((x, y)) = pos {
        builder = builder.position(x, y);
    }
    mini_log("create: calling build()");
    let window = builder.build().map_err(|e| {
        mini_log(&format!("create failed: {e}"));
        format!("创建迷你播放器窗失败: {e}")
    })?;
    if let Some(state) = app.try_state::<MiniPlayerState>() {
        if let Some((x, y)) = pos {
            if let Ok(mut stored) = state.pos.lock() {
                *stored = Some((x, y));
            }
        }
        if let Ok(mut stored) = state.size.lock() {
            *stored = Some(size);
        }
    }
    mini_log("create ok");
    show_mini_player(&window)
}

/// 前端开关迷你播放器。关只是隐藏（窗口留着，再开不用重建，
/// 位置也还在）；应用退出时窗口随进程一起关。迷你窗自己的
/// 关闭按钮也走这个命令隐藏（先 emit mini-control "close"
/// 通知主窗口同步开关状态）；Alt+F4 走 on_window_event 的
/// CloseRequested，隐藏后 emit "mini-closed"。
///
/// 必须是 async 命令，理由同 set_desktop_lyric：同步命令在
/// 主线程调 WebviewWindowBuilder::build() 会与 WebView2
/// 建窗死锁。
#[tauri::command]
async fn set_mini_player(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    mini_log(&format!("set_mini_player enabled={enabled} (async)"));
    let result = if enabled {
        match app.get_webview_window(MINI_LABEL) {
            Some(window) => show_mini_player(&window),
            None => create_mini_player(&app),
        }
    } else if let Some(window) = app.get_webview_window(MINI_LABEL) {
        let r = window.hide().map_err(|e| e.to_string());
        mini_log(&format!("hide: ok={}", r.is_ok()));
        r
    } else {
        Ok(())
    };
    if let Err(e) = &result {
        mini_log(&format!("set_mini_player failed: {e}"));
    }
    if enabled && result.is_ok() {
        apply_force_topmost(&app);
        if force_topmost_enabled(&app) {
            ensure_topmost_reassert(&app);
        }
    }
    result
}


const MULTI_LYRIC_LABEL: &str = "multi-lyric";

/// 多屏选屏纯逻辑（与前端 pickMonitorIndex 同口径）：
/// selected >= 0 且存在就用它；否则第一块非主屏；
/// 没有非主屏用第一块；一块都没有回 None。
fn pick_monitor_index(primary_flags: &[bool], selected: i64) -> Option<usize> {
    if primary_flags.is_empty() {
        return None;
    }
    if selected >= 0 && (selected as usize) < primary_flags.len() {
        return Some(selected as usize);
    }
    if let Some(i) = primary_flags.iter().position(|primary| !primary) {
        return Some(i);
    }
    Some(0)
}

fn multi_lyric_log(msg: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("lyrova-multi-lyric.log");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// 显示器列表（设置页选屏用）：序号/名称/物理分辨率/位置/
/// 是否主屏。序号与 set_multi_lyric 的 monitor_index 对应，
/// 都是 available_monitors 的顺序；插拔后重新列。
#[tauri::command]
async fn list_monitors(app: tauri::AppHandle) -> Result<Vec<serde_json::Value>, String> {
    let monitors = app
        .available_monitors()
        .map_err(|e| format!("读取显示器列表失败: {e}"))?;
    let primary = app.primary_monitor().ok().flatten();
    let primary_pos = primary.as_ref().map(|m| (m.position().x, m.position().y));
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(i, m)| {
            serde_json::json!({
                "index": i,
                "name": m.name().cloned().unwrap_or_default(),
                "width": m.size().width,
                "height": m.size().height,
                "x": m.position().x,
                "y": m.position().y,
                "primary": primary_pos == Some((m.position().x, m.position().y)),
            })
        })
        .collect())
}

/// 把多屏窗挪到目标显示器并真全屏：先退全屏再挪位置/尺寸
/// （全屏状态下挪窗在 Windows 上不生效），显示后再进全屏，
/// 全屏落在窗口当前所在的那块屏上。
fn show_multi_lyric(
    window: &tauri::WebviewWindow,
    monitor: &tauri::Monitor,
) -> Result<(), String> {
    let scale = monitor.scale_factor();
    let (x, y) = (
        monitor.position().x as f64 / scale,
        monitor.position().y as f64 / scale,
    );
    let (w, h) = (
        monitor.size().width as f64 / scale,
        monitor.size().height as f64 / scale,
    );
    let _ = window.set_fullscreen(false);
    window
        .set_position(tauri::LogicalPosition::new(x, y))
        .map_err(|e| format!("移动多屏歌词窗失败: {e}"))?;
    let _ = window.set_size(tauri::LogicalSize::new(w, h));
    window
        .show()
        .map_err(|e| format!("显示多屏歌词窗失败: {e}"))?;
    window
        .set_fullscreen(true)
        .map_err(|e| format!("多屏歌词窗全屏失败: {e}"))?;
    // 拿焦点：建窗 focused(false) 且 show 不抢焦点时，Esc
    // 按键进不了本窗（captain 实测双击/Esc 都不退出）。
    // 用户主动打开多屏歌词，焦点给它，Esc/双击/× 都能关；
    // 要操作主窗口点回去即可。
    let _ = window.set_focus();
    let visible = window.is_visible().unwrap_or(false);
    multi_lyric_log(&format!(
        "show: monitor=({x},{y},{w}x{h}) is_visible={visible} fullscreen={:?}",
        window.is_fullscreen().ok()
    ));
    if !visible {
        return Err("多屏歌词窗已创建但显示不出来（is_visible=false）".to_string());
    }
    Ok(())
}

fn create_multi_lyric(
    app: &tauri::AppHandle,
    monitor: &tauri::Monitor,
) -> Result<(), String> {
    let scale = monitor.scale_factor();
    let (x, y) = (
        monitor.position().x as f64 / scale,
        monitor.position().y as f64 / scale,
    );
    let (w, h) = (
        monitor.size().width as f64 / scale,
        monitor.size().height as f64 / scale,
    );
    multi_lyric_log(&format!("create: pos=({x},{y}) size=({w}x{h})"));
    let window = WebviewWindowBuilder::new(
        app,
        MULTI_LYRIC_LABEL,
        WebviewUrl::App("multi.html".into()),
    )
    .title("多屏歌词")
    .inner_size(w, h)
    .position(x, y)
    .decorations(false)
    .transparent(false)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    // 不抢焦点：主窗口照常操作，第二块屏只显示。
    .focused(false)
    .build()
    .map_err(|e| {
        multi_lyric_log(&format!("create failed: {e}"));
        format!("创建多屏歌词窗失败: {e}")
    })?;
    multi_lyric_log("create ok");
    show_multi_lyric(&window, monitor)
}

/// 前端开关多屏歌词（第 2 批）：monitor_index -1 自动选
/// 第一块非主屏（没有就主屏）。关只是退全屏+隐藏，窗口
/// 留着再开不用重建；Alt+F4/Esc/双击关闭同步开关状态。
/// 必须是 async 命令，理由同 set_desktop_lyric（同步建窗
/// 在 Windows 上与 WebView2 死锁）。
#[tauri::command]
async fn set_multi_lyric(
    app: tauri::AppHandle,
    enabled: bool,
    monitor_index: i64,
) -> Result<(), String> {
    multi_lyric_log(&format!(
        "set_multi_lyric enabled={enabled} monitor_index={monitor_index} (async)"
    ));
    let result = if enabled {
        let monitors = app
            .available_monitors()
            .map_err(|e| format!("读取显示器列表失败: {e}"))?;
        let primary = app.primary_monitor().ok().flatten();
        let primary_pos = primary.as_ref().map(|m| (m.position().x, m.position().y));
        let flags: Vec<bool> = monitors
            .iter()
            .map(|m| primary_pos == Some((m.position().x, m.position().y)))
            .collect();
        match pick_monitor_index(&flags, monitor_index) {
            Some(i) => match app.get_webview_window(MULTI_LYRIC_LABEL) {
                Some(window) => show_multi_lyric(&window, &monitors[i]),
                None => create_multi_lyric(&app, &monitors[i]),
            },
            None => Err("没有检测到显示器，多屏歌词开不了".to_string()),
        }
    } else if let Some(window) = app.get_webview_window(MULTI_LYRIC_LABEL) {
        let _ = window.set_fullscreen(false);
        let r = window.hide().map_err(|e| e.to_string());
        multi_lyric_log(&format!("hide: ok={}", r.is_ok()));
        r
    } else {
        Ok(())
    };
    if let Err(e) = &result {
        multi_lyric_log(&format!("set_multi_lyric failed: {e}"));
    }
    result
}

/// 是否需要自降权：进程以管理员（高完整性）运行时，普通权限
/// 软件（如 OBS）的键盘钩子收不到 Lyrova 前台时的按键，OBS
/// 录制快捷键按了没反应，关全局快捷键总开关也救不了——不是
/// 组合被注册抢走，是 UIPI 拦截。captain 2026-12-13 实测：
/// Lyrova 经部署计划任务（Highest）启动为高完整性 0x3000，
/// OBS 中完整性 0x2000，OBS 的 Ctrl+Alt+F9 不在 Lyrova
/// 绑定里、总开关已关仍用不了。部署重启/右键管理员启动都会
/// 中招，所以启动时自检：管理员就借 Explorer 令牌以普通
/// 权限重开自己再退出（先启用 SeImpersonatePrivilege，旧版
/// 没启用静默失败两批部署、进程一直管理员，2026-12-13 晚
/// OBS 抢键复发查出）；令牌路径失败走兜底一次性 Limited
/// 计划任务普通权限拉起；每步结果落盘 deelevate.log。
/// LYROVA_ALLOW_ELEVATED=1 可关掉自降权；重开的子进程带
/// LYROVA_DEELEVATED=1 或 --lyrova-deelevated 防死循环。
/// 部署验收须实读进程完整性 0x2000/elev=0，不能只看 health。
fn should_deelevate(elevated: bool, already_deelevated: bool, allow_elevated: bool) -> bool {
    elevated && !already_deelevated && !allow_elevated
}

/// Windows 命令行参数引用（CreateProcessWithTokenW 用）。
fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(backslashes));
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

/// 自降权重开子进程的命令行标记：环境变量在计划任务兜底路径
/// 传不过去，标记走命令行。--lyrova-deelevated 防死循环，
/// --lyrova-start-minimized 保住部署最小化启动不弹前台。
const DEELEVATED_ARG: &str = "--lyrova-deelevated";
const START_MINIMIZED_ARG: &str = "--lyrova-start-minimized";

fn has_cli_flag(args: impl IntoIterator<Item = String>, flag: &str) -> bool {
    args.into_iter().any(|a| a == flag)
}

/// 兜底一次性计划任务的 /TR 动作串：exe 路径加引号，带降权
/// 标记，按需带最小化标记，原参数透传（标记本身去重不重复带）。
#[allow(dead_code)]
fn deelevate_task_action(exe: &str, minimized: bool, orig_args: &[String]) -> String {
    let mut action = format!("\"{exe}\" {DEELEVATED_ARG}");
    if minimized {
        action.push(' ');
        action.push_str(START_MINIMIZED_ARG);
    }
    for arg in orig_args {
        if arg != DEELEVATED_ARG && arg != START_MINIMIZED_ARG {
            action.push(' ');
            action.push_str(&quote_windows_arg(arg));
        }
    }
    action
}

/// 解析 tasklist /FO CSV /NH 输出里的 pid 列（第二列）。
#[allow(dead_code)]
fn parse_tasklist_pids(csv: &str) -> Vec<u32> {
    csv.lines()
        .filter_map(|line| {
            let mut fields = line.split(',');
            let _name = fields.next()?;
            fields
                .next()?
                .trim()
                .trim_matches('"')
                .parse::<u32>()
                .ok()
        })
        .collect()
}

/// 自降权诊断日志落盘：GUI 程序 eprintln 没人看得见，之前
/// 自降权静默失败两批部署都以为在（2026-12-13 OBS 抢键
/// 复发才查出进程一直管理员）。每步失败记错误码到数据目录
/// deelevate.log（没设 LYROVA_DATA_DIR 落 %TEMP%），下次
/// 出问题直接读日志，不瞎猜。
fn deelevate_log_path(data_dir: Option<&str>, temp_dir: &std::path::Path) -> PathBuf {
    match data_dir {
        Some(dir) if !dir.trim().is_empty() => PathBuf::from(dir).join("deelevate.log"),
        _ => temp_dir.join("lyrova-deelevate.log"),
    }
}

#[allow(dead_code)]
fn deelevate_log(msg: &str) {
    use std::io::Write;
    let path = deelevate_log_path(
        std::env::var("LYROVA_DATA_DIR").ok().as_deref(),
        &std::env::temp_dir(),
    );
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] pid={} {msg}", std::process::id());
    }
    eprintln!("[tauri] {msg}");
}

/// 启用当前令牌里的指定特权。CreateProcessWithTokenW 要求
/// 调用方启用 SeImpersonatePrivilege（管理员令牌里有但默认
/// 禁用，旧代码没启用是最可疑的静默失败点）；顺带启用
/// SeDebugPrivilege 保证能打开 Explorer 进程/令牌。
/// 返回每步结果串记日志，AdjustTokenPrivileges 返回成功但
/// 特权不在令牌里时 GetLastError=1300（NOT_ALL_ASSIGNED），
/// 必须查。
#[cfg(windows)]
unsafe fn enable_privilege(name: &str) -> String {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, LUID};
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let mut token = HANDLE::default();
    if let Err(e) = OpenProcessToken(
        GetCurrentProcess(),
        TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
        &mut token,
    ) {
        return format!("enable {name}: OpenProcessToken 失败 {e}");
    }
    let name_w: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut luid = LUID::default();
    let looked = LookupPrivilegeValueW(PCWSTR::null(), PCWSTR(name_w.as_ptr()), &mut luid);
    if let Err(e) = looked {
        let _ = CloseHandle(token);
        return format!("enable {name}: LookupPrivilegeValueW 失败 {e}");
    }
    let privileges = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES {
            Luid: luid,
            Attributes: SE_PRIVILEGE_ENABLED,
        }],
    };
    let adjusted = AdjustTokenPrivileges(token, false, Some(&privileges), 0, None, None);
    let last = GetLastError().0;
    let _ = CloseHandle(token);
    match adjusted {
        Ok(()) if last == 0 => format!("enable {name}: ok"),
        Ok(()) => format!("enable {name}: Adjust 成功但 GetLastError={last}（1300=特权不在令牌里）"),
        Err(e) => format!("enable {name}: AdjustTokenPrivileges 失败 {e}"),
    }
}

/// 兜底：借 Explorer 令牌重开失败时，建一次性 Limited 计划
/// 任务以普通权限拉起自己。任务主体当前用户、/RL LIMITED
/// 不提权、/IT 只在交互会话跑（窗口在 captain 桌面）；
/// schtasks/tasklist 都是控制台程序，必须 CREATE_NO_WINDOW
/// 不弹黑窗到前台。拉起后等新 pid 出现才算成功，超时删
/// 任务返回 false 保持管理员运行（应用还能用，不把 captain
/// 晾在没进程状态）。任务用完即删，删失败下次 /F 覆盖，
/// ONCE 时间已过不会自己再触发。
#[cfg(windows)]
fn deelevate_via_scheduled_task(exe: &std::path::Path, minimized: bool) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const TASK_NAME: &str = "LyrovaDeelevateOnce";

    let run_hidden = |args: &[&str]| -> Result<std::process::Output, std::io::Error> {
        Command::new("schtasks")
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
    };
    let image = exe
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "lyrova.exe".to_string());
    let pids_before: Vec<u32> = Command::new("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {image}"), "/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| parse_tasklist_pids(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default();

    let orig_args: Vec<String> = std::env::args().skip(1).collect();
    let action = deelevate_task_action(&exe.to_string_lossy(), minimized, &orig_args);
    let created = run_hidden(&[
        "/Create", "/TN", TASK_NAME, "/TR", &action, "/SC", "ONCE", "/ST", "00:00", "/RL",
        "LIMITED", "/IT", "/F",
    ]);
    match &created {
        Ok(o) if o.status.success() => deelevate_log("兜底计划任务已建（Limited）"),
        Ok(o) => {
            deelevate_log(&format!(
                "兜底计划任务建失败 status={} stderr={}",
                o.status,
                String::from_utf8_lossy(&o.stderr).trim()
            ));
            return false;
        }
        Err(e) => {
            deelevate_log(&format!("兜底计划任务建失败：schtasks 跑不起来 {e}"));
            return false;
        }
    }
    let ran = run_hidden(&["/Run", "/TN", TASK_NAME]);
    match &ran {
        Ok(o) if o.status.success() => deelevate_log("兜底计划任务已触发，等新进程"),
        Ok(o) => {
            deelevate_log(&format!(
                "兜底计划任务触发失败 status={} stderr={}",
                o.status,
                String::from_utf8_lossy(&o.stderr).trim()
            ));
            let _ = run_hidden(&["/Delete", "/TN", TASK_NAME, "/F"]);
            return false;
        }
        Err(e) => {
            deelevate_log(&format!("兜底计划任务触发失败：schtasks 跑不起来 {e}"));
            let _ = run_hidden(&["/Delete", "/TN", TASK_NAME, "/F"]);
            return false;
        }
    }
    // 等新 pid 出现（最多约 5 秒），出现才退出本进程。
    let own = std::process::id();
    let mut new_pid = None;
    for _ in 0..25 {
        std::thread::sleep(Duration::from_millis(200));
        let pids: Vec<u32> = Command::new("tasklist")
            .args(["/FI", &format!("IMAGENAME eq {image}"), "/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| parse_tasklist_pids(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();
        new_pid = pids
            .into_iter()
            .find(|pid| *pid != own && !pids_before.contains(pid));
        if new_pid.is_some() {
            break;
        }
    }
    let _ = run_hidden(&["/Delete", "/TN", TASK_NAME, "/F"]);
    match new_pid {
        Some(pid) => {
            deelevate_log(&format!("兜底计划任务普通权限重开成功 pid={pid}"));
            true
        }
        None => {
            deelevate_log("兜底计划任务触发后 5 秒没等到新进程，保持管理员运行");
            false
        }
    }
}

#[cfg(windows)]
fn deelevate_if_elevated() -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{
        DuplicateTokenEx, GetTokenInformation, SecurityImpersonation, TokenElevation,
        TokenPrimary, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{
        CreateProcessWithTokenW, GetCurrentProcess, OpenProcess, OpenProcessToken,
        CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
        STARTUPINFOW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId};

    let already = std::env::var("LYROVA_DEELEVATED").map(|v| v == "1").unwrap_or(false)
        || has_cli_flag(std::env::args().skip(1), DEELEVATED_ARG);
    let allow = std::env::var("LYROVA_ALLOW_ELEVATED").map(|v| v == "1").unwrap_or(false);
    unsafe {
        // 当前进程是否管理员（TokenElevation）。
        let mut token = HANDLE::default();
        if let Err(e) = OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) {
            deelevate_log(&format!("自降权检查失败：OpenProcessToken(自身) {e}"));
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut returned = 0u32;
        let info = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut core::ffi::c_void),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut returned,
        );
        let _ = CloseHandle(token);
        if let Err(e) = info {
            deelevate_log(&format!("自降权检查失败：GetTokenInformation {e}"));
            return false;
        }
        let elevated = elevation.TokenIsElevated != 0;
        if already {
            // 降权重开的子进程落一条确认：elevated 应为 false，
            // 部署验收读日志+进程完整性，不再只看 health。
            deelevate_log(&format!("自降权子进程启动 elevated={elevated}"));
            return false;
        }
        if allow && elevated {
            deelevate_log("LYROVA_ALLOW_ELEVATED=1，管理员启动不自降权");
            return false;
        }
        if !should_deelevate(elevated, already, allow) {
            return false;
        }
        deelevate_log("管理员启动，开始自降权（借 Explorer 令牌重开）");
        // CreateProcessWithTokenW 要求启用 SeImpersonatePrivilege，
        // 旧代码没启用、失败只 eprintln，静默失败两批部署。
        deelevate_log(&enable_privilege("SeImpersonatePrivilege"));
        deelevate_log(&enable_privilege("SeDebugPrivilege"));
        let exe = match std::env::current_exe() {
            Ok(p) => p,
            Err(e) => {
                deelevate_log(&format!("自降权失败：找不到自身路径 {e}，保持管理员运行"));
                return false;
            }
        };
        // 令牌路径任一步失败都走兜底 Limited 计划任务，不再
        // 直接放弃保持管理员（OBS 抢键就是这么复发的）。
        let fallback = |reason: String| -> bool {
            deelevate_log(&format!("{reason}，改走兜底计划任务"));
            deelevate_via_scheduled_task(&exe, start_minimized())
        };
        // Explorer 是桌面普通权限进程，借它的令牌重开自己。
        let shell = GetShellWindow();
        if shell.is_invalid() {
            return fallback("自降权失败：找不到 Explorer 窗口".to_string());
        }
        let mut explorer_pid = 0u32;
        GetWindowThreadProcessId(shell, Some(&mut explorer_pid));
        if explorer_pid == 0 {
            return fallback("自降权失败：拿不到 Explorer 进程".to_string());
        }
        let explorer = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, explorer_pid) {
            Ok(h) => h,
            Err(e) => {
                return fallback(format!("自降权失败：打开 Explorer 失败 {e}"));
            }
        };
        let mut explorer_token = HANDLE::default();
        let opened = OpenProcessToken(
            explorer,
            TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY,
            &mut explorer_token,
        );
        let _ = CloseHandle(explorer);
        if let Err(e) = opened {
            return fallback(format!("自降权失败：打开 Explorer 令牌失败 {e}"));
        }
        let mut primary = HANDLE::default();
        let duplicated = DuplicateTokenEx(
            explorer_token,
            TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY,
            None,
            SecurityImpersonation,
            TokenPrimary,
            &mut primary,
        );
        let _ = CloseHandle(explorer_token);
        if let Err(e) = duplicated {
            return fallback(format!("自降权失败：复制令牌失败 {e}"));
        }
        // 环境块：原样带过去（含 LYROVA_START_MINIMIZED 最小化
        // 启动、LYROVA_DATA_DIR），加防循环标记。须按名排序。
        let mut vars: Vec<(String, String)> = std::env::vars()
            .filter(|(k, _)| k != "LYROVA_DEELEVATED")
            .collect();
        vars.push(("LYROVA_DEELEVATED".to_string(), "1".to_string()));
        vars.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
        let mut env_block: Vec<u16> = Vec::new();
        for (k, v) in &vars {
            env_block.extend(format!("{k}={v}").encode_utf16());
            env_block.push(0);
        }
        env_block.push(0);
        let mut cmdline: Vec<u16> = quote_windows_arg(&exe.to_string_lossy())
            .encode_utf16()
            .collect();
        for arg in std::env::args().skip(1) {
            cmdline.push(' ' as u16);
            cmdline.extend(quote_windows_arg(&arg).encode_utf16());
        }
        cmdline.push(0);
        let exe_w: Vec<u16> = exe.as_os_str().encode_wide().chain([0]).collect();
        let cwd = std::env::current_dir().unwrap_or_else(|_| exe.parent().unwrap().to_path_buf());
        let cwd_w: Vec<u16> = cwd.as_os_str().encode_wide().chain([0]).collect();
        let startup = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32,
            ..Default::default()
        };
        let mut process = PROCESS_INFORMATION::default();
        let created = CreateProcessWithTokenW(
            primary,
            Default::default(),
            PCWSTR(exe_w.as_ptr()),
            Some(PWSTR(cmdline.as_mut_ptr())),
            CREATE_UNICODE_ENVIRONMENT,
            Some(env_block.as_ptr() as *const core::ffi::c_void),
            PCWSTR(cwd_w.as_ptr()),
            &startup,
            &mut process,
        );
        let _ = CloseHandle(primary);
        match created {
            Ok(()) => {
                deelevate_log(&format!(
                    "借 Explorer 令牌普通权限重开成功 pid={}，OBS 等软件快捷键不受 UIPI 拦截",
                    process.dwProcessId
                ));
                let _ = CloseHandle(process.hProcess);
                let _ = CloseHandle(process.hThread);
                true
            }
            Err(e) => fallback(format!("自降权失败：CreateProcessWithTokenW 重开失败 {e}")),
        }
    }
}

fn main() {
    // 管理员启动自降权（见 should_deelevate）：普通权限重开成功
    // 就退出本进程，不让高完整性窗口挡 OBS 等软件的快捷键。
    #[cfg(windows)]
    if deelevate_if_elevated() {
        return;
    }
    // 单实例在自降权之后判：管理员父进程先降权重开退出，
    // 普通权限子进程才占互斥体，不会父子互判重复。
    #[cfg(windows)]
    if !claim_single_instance() {
        return;
    }
    // Windows：窗口隐藏到托盘后，WebView2 可能把页面当后台标签
    // 节流甚至暂停媒体（Chromium 的省电策略）。关掉这三个节流开关，
    // 让隐藏时音频继续播。用户自己设过这个环境变量就不覆盖。
    // 这只是缓解，隐藏后是否真能持续出声待 Windows 真机验证。
    #[cfg(windows)]
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding",
        );
    }
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    // 只认按下：按住不放会连发 Pressed，音量连调是想要的，
                    // 播放/暂停连发会抖——但连发间隔由系统按键重复决定，
                    // 真机上若抖再加防抖，先记为待验证。
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    // 按当前绑定表查动作（改绑后立即生效，不用重启）。
                    let action = app.try_state::<ShortcutBindingsState>().and_then(|state| {
                        state.bindings.lock().ok().and_then(|bindings| {
                            bindings.iter().find_map(|b| {
                                b.slots
                                    .iter()
                                    .flatten()
                                    .any(|s| &s.shortcut == shortcut)
                                    .then(|| b.action.clone())
                            })
                        })
                    });
                    if let Some(action) = action {
                        emit_player_control(app, &action);
                    }
                })
                .build(),
        )
        .manage(SidecarState {
            port: Mutex::new(None),
            child: Mutex::new(None),
        })
        .manage(DesktopLyricState {
            pos: Mutex::new(None),
            last_write: Mutex::new(None),
            locked: Mutex::new(false),
            variant: Mutex::new("minimal".to_string()),
        })
        .manage(ForceTopmostState {
            enabled: Mutex::new(true),
            reassert_started: Mutex::new(false),
        })
        .manage(MiniPlayerState {
            pos: Mutex::new(None),
            size: Mutex::new(None),
            last_write: Mutex::new(None),
        })
        // 先放默认绑定占位，setup 里读 shortcuts.json 覆盖后注册；
        // 注册前不会有快捷键事件，handler 查表不会查到占位值。
        .manage(ShortcutBindingsState {
            bindings: Mutex::new(default_bindings()),
            enabled: Mutex::new(true),
        })
        .setup(|app| {
            // 部署重启最小化启动（LYROVA_START_MINIMIZED=1）：setup
            // 在事件循环跑起来之前执行，先把主窗口最小化进任务栏，
            // 不弹到 captain 前台。只是最小化不是 hide 进托盘：
            // 任务栏有按钮，他自己点开；sidecar/托盘/快捷键照常起，
            // 桌面歌词开关恢复不受影响（歌词窗本就在桌面上）。
            if start_minimized() {
                // 隐藏建窗后 show+minimize 同步执行，窗口不
                // 先露脸再消失，直接进任务栏。
                show_main_window_initial(app.handle());
            } else {
                // 正常启动等前端首帧 main_window_ready 显示；
                // 兜底线程防前端异常时窗口永远不出来。
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(4));
                    show_main_window_initial(&handle);
                });
            }
            spawn_sidecar(app)?;
            let (bindings, shortcuts_enabled) = load_bindings(app.handle());
            let registered = if shortcuts_enabled {
                register_bindings(app.handle(), &bindings)
            } else {
                bindings
            };
            if let Ok(mut guard) = app.state::<ShortcutBindingsState>().bindings.lock() {
                *guard = registered;
            }
            if let Ok(mut guard) = app.state::<ShortcutBindingsState>().enabled.lock() {
                *guard = shortcuts_enabled;
            }
            build_tray(app)?;
            // 任务栏缩略图工具栏：上一首/播放暂停/下一首。
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                thumbbar::install(app.handle(), &window);
                // SMTC 记主窗口句柄，首次推状态时惰性建会话。
                smtc::install(app.handle(), &window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 主窗口点关闭：隐藏到托盘继续播放，不退出。
            // 只拦主窗口，桌面歌词窗的关闭单独处理（见下）。
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    // 先 prevent 再直达 SW_HIDE：tao hide() 在藏进
                    // 托盘恢复后多次没生效（12:33 日志六次 close
                    // 请求、SHOW0 五秒后才来），直达不经 tao 状态。
                    api.prevent_close();
                    mark_main_intentional_hide(true);
                    #[cfg(windows)]
                    thumbbar::hide_main_direct();
                    #[cfg(not(windows))]
                    let _ = window.hide();
                }
            }
            if window.label() == DESKTOP_LYRIC_LABEL {
                match event {
                    // 拖动记位置：Moved 事件很密，节流到 300ms 写一次盘；
                    // 最终位置在退出时 flush，不丢。
                    tauri::WindowEvent::Moved(pos) => {
                        let app = window.app_handle();
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let (x, y) = (pos.x as f64 / scale, pos.y as f64 / scale);
                        if let Some(state) = app.try_state::<DesktopLyricState>() {
                            if let Ok(mut stored) = state.pos.lock() {
                                *stored = Some((x, y));
                            }
                            let should_write = match state.last_write.lock() {
                                Ok(mut last) => {
                                    let due = last
                                        .map(|t| t.elapsed() >= Duration::from_millis(300))
                                        .unwrap_or(true);
                                    if due {
                                        *last = Some(Instant::now());
                                    }
                                    due
                                }
                                Err(_) => false,
                            };
                            if should_write {
                                save_desktop_lyric_pos(app, desktop_lyric_is_vertical(app), x, y);
                            }
                        }
                    }
                    // 歌词窗被关（Alt+F4 等）：隐藏并通知主窗口同步开关状态，
                    // 不销毁，下次打开位置还在。
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        let _ = window.hide();
                        api.prevent_close();
                        let _ = window
                            .app_handle()
                            .emit_to("main", "desktop-lyric-closed", ());
                    }
                    _ => {}
                }
            }
            if window.label() == MULTI_LYRIC_LABEL {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let _ = window.set_fullscreen(false);
                    let _ = window.hide();
                    api.prevent_close();
                    let _ = window
                        .app_handle()
                        .emit_to("main", "multi-lyric-closed", ());
                }
            }
            if window.label() == MINI_LABEL {
                match event {
                    // 拖动记位置：节流 300ms 写盘，最终位置退出时 flush。
                    // 边缘缩进中（中心滑出显示器）不记，只记展开位置，
                    // 下次打开是整窗而不是一条边。
                    tauri::WindowEvent::Moved(pos) => {
                        let app = window.app_handle();
                        let on_monitor = match (window.current_monitor(), window.outer_size()) {
                            (Ok(Some(monitor)), Ok(size)) => mini_center_on_monitor(
                                (pos.x, pos.y),
                                (size.width, size.height),
                                (monitor.position().x, monitor.position().y),
                                (monitor.size().width, monitor.size().height),
                            ),
                            _ => false,
                        };
                        if !on_monitor {
                            return;
                        }
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let (x, y) = (pos.x as f64 / scale, pos.y as f64 / scale);
                        if let Some(state) = app.try_state::<MiniPlayerState>() {
                            if let Ok(mut stored) = state.pos.lock() {
                                *stored = Some((x, y));
                            }
                            if mini_should_write(&state) {
                                save_mini_geometry(app, Some((x, y)), None);
                            }
                        }
                    }
                    // 拉伸记尺寸：逻辑尺寸钳制后节流写盘，退出时
                    // flush；下次启用迷你还是这个尺寸。
                    tauri::WindowEvent::Resized(size) => {
                        let app = window.app_handle();
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let logical = clamp_mini_size(
                            size.width as f64 / scale,
                            size.height as f64 / scale,
                        );
                        if let Some(state) = app.try_state::<MiniPlayerState>() {
                            if let Ok(mut stored) = state.size.lock() {
                                *stored = Some(logical);
                            }
                            if mini_should_write(&state) {
                                save_mini_geometry(app, None, Some(logical));
                            }
                        }
                    }
                    // 迷你窗被关（Alt+F4 等）：隐藏并通知主窗口
                    // 同步开关状态，不销毁，下次打开位置还在。
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        let _ = window.hide();
                        api.prevent_close();
                        let _ = window.app_handle().emit_to("main", "mini-closed", ());
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            main_window_ready,
            main_window_action,
            get_sidecar_port,
            set_main_decorations,
            set_main_window_rect,
            set_desktop_lyric,
            set_desktop_lyric_locked,
            set_force_topmost,
            set_desktop_lyric_variant,
            set_mini_player,
            list_monitors,
            set_multi_lyric,
            get_shortcuts,
            get_shortcuts_enabled,
            set_shortcuts_enabled,
            set_shortcut,
            reset_shortcuts,
            set_thumbbar_playing,
            set_taskbar_title,
            set_smtc_state,
            open_font_download,
            open_platform_web_login,
            apple_companion::apple_companion_open,
            apple_companion::apple_companion_eval,
            pick_download_dir,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("Tauri 应用构建失败");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // 桌面歌词位置最后 flush 一次（拖动节流可能还没写盘）。
            if let Some(state) = app_handle.try_state::<DesktopLyricState>() {
                if let Ok(pos) = state.pos.lock() {
                    if let Some((x, y)) = *pos {
                        save_desktop_lyric_pos(app_handle, desktop_lyric_is_vertical(app_handle), x, y);
                    }
                }
            }
            // 迷你播放器位置与尺寸同样最后 flush 一次。
            if let Some(state) = app_handle.try_state::<MiniPlayerState>() {
                let pos = state.pos.lock().ok().and_then(|p| *p);
                let size = state.size.lock().ok().and_then(|p| *p);
                if pos.is_some() || size.is_some() {
                    save_mini_geometry(app_handle, pos, size);
                }
            }
            kill_sidecar(app_handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_canonicalizes() {
        // 大小写、修饰键顺序、别名都规范成同一形。
        assert_eq!(
            parse_and_validate("alt+ctrl+space").unwrap().0,
            "Ctrl+Alt+Space"
        );
        assert_eq!(
            parse_and_validate("CONTROL+SHIFT+KeyA").unwrap().0,
            "Ctrl+Shift+KeyA"
        );
        assert_eq!(parse_and_validate("Super+F5").unwrap().0, "Super+F5");
        assert_eq!(
            parse_and_validate("Ctrl+Alt+ArrowRight").unwrap().0,
            "Ctrl+Alt+ArrowRight"
        );
        assert_eq!(parse_and_validate("Alt+Digit3").unwrap().0, "Alt+Digit3");
        assert_eq!(parse_and_validate("Ctrl+Minus").unwrap().0, "Ctrl+Minus");
    }

    #[test]
    fn validate_bare_media_and_fkeys() {
        // 媒体键和 F1–F12 可裸绑。
        for accel in [
            "MediaPlayPause",
            "MediaTrackNext",
            "MediaTrackPrevious",
            "AudioVolumeUp",
            "AudioVolumeDown",
            "AudioVolumeMute",
            "F1",
            "F5",
            "F12",
        ] {
            assert_eq!(parse_and_validate(accel).unwrap().0, accel);
        }
        // 媒体键带修饰键也行。
        assert_eq!(
            parse_and_validate("Ctrl+MediaPlayPause").unwrap().0,
            "Ctrl+MediaPlayPause"
        );
        // 单修饰键也行，不必像默认那样两个。
        assert_eq!(parse_and_validate("Alt+Space").unwrap().0, "Alt+Space");
    }

    #[test]
    fn validate_rejects_bare_and_unsupported() {
        // 普通键裸绑拒绝（免得劫持打字）。
        assert!(parse_and_validate("Space").is_err());
        assert!(parse_and_validate("KeyA").is_err());
        assert!(parse_and_validate("Digit1").is_err());
        assert!(parse_and_validate("ArrowRight").is_err());
        assert!(parse_and_validate("Minus").is_err());
        // 白名单外主键拒绝（带修饰键也拒绝）。
        assert!(parse_and_validate("Ctrl+Enter").is_err());
        assert!(parse_and_validate("Ctrl+Tab").is_err());
        assert!(parse_and_validate("Ctrl+Escape").is_err());
        assert!(parse_and_validate("Ctrl+F13").is_err());
        // 格式不合法拒绝。
        assert!(parse_and_validate("Ctrl+Alt").is_err());
        assert!(parse_and_validate("Ctrl+KeyA+KeyB").is_err());
        assert!(parse_and_validate("").is_err());
        assert!(parse_and_validate("Ctrl+NoSuchKey").is_err());
    }

    #[test]
    fn bindings_fallback_to_defaults() {
        let accels = |bs: &[Binding]| -> Vec<Vec<Option<String>>> {
            bs.iter()
                .map(|b| {
                    b.slots
                        .iter()
                        .map(|s| s.as_ref().map(|s| s.accelerator.clone()))
                        .collect()
                })
                .collect()
        };
        let defaults = accels(&default_bindings());
        // 默认双绑定：键盘组合 + 耳机媒体键（音量键不默认绑）。
        assert_eq!(defaults[0], vec![Some("Ctrl+Alt+Shift+Space".into()), Some("MediaPlayPause".into())]);
        assert_eq!(defaults[1][1].as_deref(), Some("MediaTrackNext"));
        assert_eq!(defaults[2][1].as_deref(), Some("MediaTrackPrevious"));
        assert_eq!(defaults[3][1], None);
        assert_eq!(defaults[4][1], None);
        // 全屏/桌面歌词默认键盘组合，耳机槽留空。
        assert_eq!(defaults[5], vec![Some("Ctrl+Alt+Shift+KeyF".into()), None]);
        assert_eq!(defaults[6], vec![Some("Ctrl+Alt+Shift+KeyL".into()), None]);
        let got = |text: Option<&str>| accels(&bindings_from_json(text));
        // 旧文件缺这两项自动补默认；组合已被别动作占则留空不抢。
        let v = got(Some(r#"{"toggle":["Ctrl+Alt+KeyF",null]}"#));
        assert_eq!(v[5], vec![None, None]);
        assert_eq!(v[6], defaults[6]);
        // 文件不存在 / 损坏 / 不是对象：全默认。
        assert_eq!(got(None), defaults);
        assert_eq!(got(Some("not json{{")), defaults);
        assert_eq!(got(Some("[1,2]")), defaults);
        assert_eq!(got(Some("{}")), defaults);
        // 旧单字符串迁移：原绑定槽0 + 互补默认槽1。
        let v = got(Some(r#"{"toggle":"Ctrl+Shift+KeyP"}"#));
        assert_eq!(v[0], vec![Some("Ctrl+Shift+KeyP".into()), Some("MediaPlayPause".into())]);
        // 旧绑定本身是媒体键：补键盘默认，耳机键盘一起用。
        let v = got(Some(r#"{"toggle":"MediaPlayPause"}"#));
        assert_eq!(v[0], vec![Some("MediaPlayPause".into()), Some("Ctrl+Alt+Shift+Space".into())]);
        // 旧单项不合法回退键盘默认 + 媒体默认；类型不对同理。
        let v = got(Some(r#"{"next":"Space","prev":123}"#));
        assert_eq!(v[1], defaults[1]);
        assert_eq!(v[2], defaults[2]);
        // 新数组格式：逐槽取，null 保持清空不回填默认。
        let v = got(Some(r#"{"toggle":["Ctrl+Shift+KeyP",null]}"#));
        assert_eq!(v[0], vec![Some("Ctrl+Shift+KeyP".into()), None]);
        // 重复组合后出现的槽丢弃，不抢别动作的键。
        let v = got(Some(
            r#"{"toggle":["Ctrl+Shift+KeyP","MediaPlayPause"],"next":["Ctrl+Shift+KeyP","MediaPlayPause"]}"#,
        ));
        assert_eq!(v[1], vec![None, None]);
        // 旧双修饰默认迁移三修饰新默认，自定义组合不动。
        let v = got(Some(r#"{"toggle":["Ctrl+Alt+Space","MediaPlayPause"],"fullscreen":["Ctrl+Alt+KeyF",null],"next":["Ctrl+Alt+KeyN",null]}"#));
        assert_eq!(v[0][0].as_deref(), Some("Ctrl+Alt+Shift+Space"));
        assert_eq!(v[5][0].as_deref(), Some("Ctrl+Alt+Shift+KeyF"));
        assert_eq!(v[1][0].as_deref(), Some("Ctrl+Alt+KeyN"));
        // 总开关：缺失默认开，false 关，类型不对默认开。
        assert!(enabled_from_json(None));
        assert!(enabled_from_json(Some("{}")));
        assert!(!enabled_from_json(Some(r#"{"_enabled":false}"#)));
        assert!(enabled_from_json(Some(r#"{"_enabled":"no"}"#)));
    }

    #[test]
    fn deelevate_decision_and_quoting() {
        // 管理员启动才自降权；已降权子进程/显式允许管理员不降。
        assert!(should_deelevate(true, false, false));
        assert!(!should_deelevate(false, false, false));
        assert!(!should_deelevate(true, true, false));
        assert!(!should_deelevate(true, false, true));
        assert_eq!(quote_windows_arg(r"D:\Lyrova\lyrova.exe"), r"D:\Lyrova\lyrova.exe");
        assert_eq!(quote_windows_arg(r"D:\My Lyrova\lyrova.exe"), r#""D:\My Lyrova\lyrova.exe""#);
        assert_eq!(quote_windows_arg("a\"b"), r#""a\"b""#);
        assert_eq!(quote_windows_arg(r"C:\dir\"), r"C:\dir\");
        assert_eq!(quote_windows_arg(""), r#""""#);
        // 命令行标记识别（计划任务兜底传参）。
        assert!(has_cli_flag(
            vec![DEELEVATED_ARG.to_string()],
            DEELEVATED_ARG
        ));
        assert!(!has_cli_flag(vec!["--other".to_string()], DEELEVATED_ARG));
        // 兜底计划任务动作串：exe 引号、降权标记、最小化标记、
        // 原参数透传且标记去重、带空格参数引用。
        assert_eq!(
            deelevate_task_action(r"D:\Lyrova\lyrova.exe", true, &[]),
            r#""D:\Lyrova\lyrova.exe" --lyrova-deelevated --lyrova-start-minimized"#
        );
        assert_eq!(
            deelevate_task_action(
                r"D:\My Lyrova\lyrova.exe",
                false,
                &[
                    DEELEVATED_ARG.to_string(),
                    START_MINIMIZED_ARG.to_string(),
                    "a b".to_string()
                ]
            ),
            r#""D:\My Lyrova\lyrova.exe" --lyrova-deelevated "a b""#
        );
        // tasklist CSV pid 解析：正常行、无进程提示行、空输出。
        assert_eq!(
            parse_tasklist_pids(
                "\"lyrova.exe\",\"29904\",\"Console\",\"1\",\"123,456 K\"\r\n\"lyrova.exe\",\"31000\",\"Console\",\"1\",\"98,765 K\"\r\n"
            ),
            vec![29904, 31000]
        );
        assert!(parse_tasklist_pids("INFO: No tasks are running.\r\n").is_empty());
        assert!(parse_tasklist_pids("").is_empty());
        // 日志路径：数据目录优先，空/未设落临时目录。
        let temp = std::path::Path::new("/tmp");
        assert_eq!(
            deelevate_log_path(Some(r"D:\Lyrova\data"), temp),
            PathBuf::from(r"D:\Lyrova\data").join("deelevate.log")
        );
        assert_eq!(
            deelevate_log_path(Some("  "), temp),
            temp.join("lyrova-deelevate.log")
        );
        assert_eq!(
            deelevate_log_path(None, temp),
            temp.join("lyrova-deelevate.log")
        );
    }

    #[test]
    fn web_login_popup_allowlist() {
        // 酷我第三方登录授权窗：官方站 + QQ/微信/微博域名放行，
        // about:blank（先开空窗再导航）放行。
        for url in [
            "about:blank",
            "https://www.kuwo.cn/",
            "https://passport.kuwo.cn/login",
            "https://graph.qq.com/oauth2.0/authorize",
            "https://open.weixin.qq.com/connect/qrconnect",
            "https://api.weibo.com/oauth2/authorize",
            "https://www.kugou.com/",
            "https://y.qq.com/",
            "https://music.163.com/",
            "https://passport.bilibili.com/login",
            "https://qishui.douyin.com/",
        ] {
            assert!(web_login_popup_allowed(&url.parse().unwrap()), "{url}");
        }
        // 广告/仿冒域名不放行：后缀必须整段对齐。
        for url in [
            "https://evil.example.com/",
            "https://evilkuwo.cn/",
            "https://kuwo.cn.evil.example.com/",
            "https://qq.com.evil.example.com/",
            "file:///etc/passwd",
        ] {
            assert!(!web_login_popup_allowed(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn soda_web_login_is_incognito() {
        // 汽水重扫被旧抖音登录态短路（round=0 命中旧
        // session），必须无痕真扫码；其他平台保持原样。
        assert!(web_login_incognito("soda"));
        for p in ["kugou", "kuwo", "qq", "netease", "bilibili"] {
            assert!(!web_login_incognito(p), "{p}");
        }
    }

    #[test]
    fn maximized_geometry_uses_work_area() {
        // 任务栏隐藏：工作区等于全屏，最大化铺满整屏。
        assert_eq!(
            maximized_geometry((0, 0, 1920, 1080), (0, 0, 1920, 1080)),
            ((0, 0), (1920, 1080))
        );
        // 任务栏在底部显示：工作区高少任务栏，不盖任务栏。
        assert_eq!(
            maximized_geometry((0, 0, 1920, 1040), (0, 0, 1920, 1080)),
            ((0, 0), (1920, 1040))
        );
        // 任务栏在左侧：位置偏移等于任务栏宽。
        assert_eq!(
            maximized_geometry((48, 0, 1920, 1080), (0, 0, 1920, 1080)),
            ((48, 0), (1872, 1080))
        );
        // 副屏原点为负：位置相对该屏左上角，不串到主屏坐标。
        assert_eq!(
            maximized_geometry((-1920, 0, 0, 1040), (-1920, 0, 0, 1080)),
            ((0, 0), (1920, 1040))
        );
    }

    #[test]
    fn maximized_client_rect_matches_browser() {
        // 任务栏自动隐藏：工作区等于整屏，客户区铺满整屏。
        assert_eq!(
            maximized_client_rect(
                (0, 0, 1920, 1080),
                (0, 0, 1920, 1080),
                (0, 0, 1920, 1080)
            ),
            Some((0, 0, 1920, 1080))
        );
        // 任务栏底部显示：客户区等于工作区，不盖任务栏。
        assert_eq!(
            maximized_client_rect(
                (0, 0, 1920, 1040),
                (0, 0, 1920, 1080),
                (0, 0, 1920, 1040)
            ),
            Some((0, 0, 1920, 1040))
        );
        // 真全屏歌词盖住显示中的任务栏：不干预、不钳回。
        assert_eq!(
            maximized_client_rect(
                (0, 0, 1920, 1040),
                (0, 0, 1920, 1080),
                (0, 0, 1920, 1080)
            ),
            None
        );
        // 副屏负原点：客户区用该屏工作区坐标。
        assert_eq!(
            maximized_client_rect(
                (-1920, 0, 0, 1080),
                (-1920, 0, 0, 1080),
                (-1920, 0, 0, 1080)
            ),
            Some((-1920, 0, 0, 1080))
        );
    }

    #[test]
    fn mini_tucked_position_not_saved() {
        // 1920×1080 显示器、360×120 迷你窗。
        let mon_pos = (0, 0);
        let mon_size = (1920, 1080);
        let size = (360, 120);
        // 展开贴右下：中心在屏内，记位置。
        assert!(mini_center_on_monitor((1560, 960), size, mon_pos, mon_size));
        // 缩进右侧只留 14px：中心滑出屏外，不记。
        assert!(!mini_center_on_monitor((1906, 960), size, mon_pos, mon_size));
        // 缩进左侧只留 14px：同理不记。
        assert!(!mini_center_on_monitor((-346, 960), size, mon_pos, mon_size));
        // 缩进顶部只留 14px：不记。
        assert!(!mini_center_on_monitor((780, -106), size, mon_pos, mon_size));
        // 副屏（原点为负）展开位置照常记。
        assert!(mini_center_on_monitor((-1560, 960), size, (-1920, 0), mon_size));
    }

    #[test]
    fn mini_geometry_parse_and_clamp() {
        // 旧文件只有位置：尺寸缺省，不丢位置。
        let (pos, size) = parse_mini_geometry(r#"{"x":10.0,"y":20.0}"#);
        assert_eq!(pos, Some((10.0, 20.0)));
        assert_eq!(size, None);
        // 新文件位置+尺寸都读。
        let (pos, size) = parse_mini_geometry(r#"{"x":1.0,"y":2.0,"w":480.0,"h":160.0}"#);
        assert_eq!(pos, Some((1.0, 2.0)));
        assert_eq!(size, Some((480.0, 160.0)));
        // 越界尺寸钳制到拉伸范围。
        let (_, size) = parse_mini_geometry(r#"{"w":9999.0,"h":10.0}"#);
        assert_eq!(size, Some((MINI_MAX_W, MINI_MIN_H)));
        assert_eq!(parse_mini_geometry("not json"), (None, None));
    }

    #[test]
    #[test]
    fn multi_monitor_pick() {
        // 自动：优先非主屏；选定存在用选定；选定失效回自动；
        // 单屏用主屏；无屏回 None。
        assert_eq!(pick_monitor_index(&[true, false, false], -1), Some(1));
        assert_eq!(pick_monitor_index(&[false, true], -1), Some(0));
        assert_eq!(pick_monitor_index(&[true, false], 0), Some(0));
        assert_eq!(pick_monitor_index(&[true, false], 5), Some(1));
        assert_eq!(pick_monitor_index(&[true], -1), Some(0));
        assert_eq!(pick_monitor_index(&[], -1), None);
    }

    fn start_minimized_env_parsing() {
        // 只有 1/true（不分大小写、容忍空白）才最小化启动；
        // 没设或其它值正常显示，双击打开不受影响。
        assert!(parse_start_minimized(Some("1")));
        assert!(parse_start_minimized(Some("true")));
        assert!(parse_start_minimized(Some(" TRUE ")));
        assert!(!parse_start_minimized(None));
        assert!(!parse_start_minimized(Some("")));
        assert!(!parse_start_minimized(Some("0")));
        assert!(!parse_start_minimized(Some("false")));
        assert!(!parse_start_minimized(Some("yes")));
    }

    #[test]
    fn single_instance_decision() {
        // 已有实例+普通启动：新进程退出并通知旧实例显示；
        // 部署最小化启动放行；无实例照常启动。
        assert!(should_exit_for_existing_instance(true, false));
        assert!(!should_exit_for_existing_instance(true, true));
        assert!(!should_exit_for_existing_instance(false, false));
        assert!(!should_exit_for_existing_instance(false, true));
    }

    #[test]
    fn force_show_main_window_decision() {
        // 过渡期误藏（已显示过、非主动、不可见）：强制恢复。
        assert!(should_force_show_main_window(false, true, false));
        // 主动隐藏到托盘：不拉回。
        assert!(!should_force_show_main_window(true, true, false));
        // 隐藏建窗等首帧：不提前露脸。
        assert!(!should_force_show_main_window(false, false, false));
        // 本来可见：不动。
        assert!(!should_force_show_main_window(false, true, true));
    }

    #[test]
    fn cancel_spurious_minimize_decision() {
        // 藏托盘恢复守卫期内无来由最小化：取消拉回。
        assert!(should_cancel_spurious_minimize(1000, 2200));
        // 守卫已清（真最小化先清）：不取消。
        assert!(!should_cancel_spurious_minimize(1000, 0));
        // 守卫过期后正常最小化：不取消。
        assert!(!should_cancel_spurious_minimize(3000, 2200));
    }
}
