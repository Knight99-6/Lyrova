// 主窗顶栏融入主题断言：无框配置+自绘透明顶栏+恒无框重申。
import { readFileSync } from 'node:fs';
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } };
const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
check(conf.app.windows[0].decorations === false, '主窗 decorations=false 无系统黑标题栏');
// captain 实报窗口三症状：快捷方式打开闪、最大化消失、任务栏点不隐藏。
check(conf.app.windows[0].visible === false, '主窗隐藏建窗，首帧就绪才显示不闪空白');
check(conf.app.windows[0].minimizable === true && conf.app.windows[0].maximizable === true, '主窗可最小化/最大化显式开启');
const mainTsx = readFileSync('src/main.tsx', 'utf8');
check(mainTsx.includes("invoke('main_window_ready')"), '前端首帧发 main_window_ready');
const mainRs = readFileSync('src-tauri/src/main.rs', 'utf8');
check(mainRs.includes('claim_single_instance') && mainRs.includes('LyrovaShowMainWindow'), '单实例互斥体+重复启动通知旧实例显示');
check(mainRs.includes('show_main_window_initial') && mainRs.includes('from_secs(4)'), '主窗首次显示+4秒兜底');
const thumbRs = readFileSync('src-tauri/src/thumbbar.rs', 'utf8');
check(thumbRs.includes('DWMWA_TRANSITIONS_FORCEDISABLED') && thumbRs.includes('let disabled: i32 = 0;') && thumbRs.includes('dwm transitions enabled ok'), '恢复 DWM 过渡动画，最大化/最小化平滑不瞬间消失');
check(thumbRs.includes('WS_MINIMIZEBOX') && thumbRs.includes('SC_MINIMIZE'), '最小化样式位补回+SC_MINIMIZE兜底');
const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8'));
check(caps.permissions.includes('core:window:allow-toggle-maximize'), '最大化权限');
check(caps.permissions.includes('core:window:allow-close'), '关闭权限');
const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('function TitleBar()') && app.includes('data-tauri-drag-region'), '自绘顶栏可拖');
check(app.includes("press('minimize')") && app.includes("press('toggle-maximize')") && app.includes("press('close')") && app.includes('main_window_action'), '三按钮走 Rust 直达命令不经前端窗口 API（托盘恢复后 tao 状态脱节）');
// captain 四症状：X 连点两次、按钮双击冒泡顶栏最大化搅乱状态。
check(app.includes('onMouseDown') && app.includes('e.detail === 0'), '三按钮按下即生效，键盘 click 兜底不重复触发');
check(app.includes('e.target === e.currentTarget'), '顶栏双击最大化只认顶栏本身，按钮双击不冒泡');
// 非主动隐藏强制恢复：最大化/最小化过渡误藏不许任务栏按钮消失。
check(mainRs.includes('should_force_show_main_window') && mainRs.includes('mark_main_intentional_hide(true)'), '主动隐藏打标记+非主动隐藏强制恢复判定');
check(thumbRs.includes('hidden unintentionally, force SW_SHOW') && thumbRs.includes('SWP_SHOWWINDOW'), '子类化强制恢复误藏，最小化只补任务栏按钮不拉起');
// captain 2026-12-20 录屏+knight 12:33 日志：有托盘图标、藏进托盘恢复后
// 最大化落成最小化+隐藏、X 六次 close 请求 hide 没生效、托盘点开闪现消失。
check(mainRs.includes('fn main_window_action') && thumbRs.includes('toggle_maximize_main_direct') && thumbRs.includes('hide_main_direct') && thumbRs.includes('show_main_direct'), '顶栏/托盘/关窗直达 Win32 ShowWindow');
check(thumbRs.includes('if msg == WM_SIZE {') && !thumbRs.includes('msg == WM_SIZE || (msg == WM_SHOWWINDOW'), '误藏恢复只在 WM_SIZE 落定判，不抢 SHOWWINDOW=0 打断最大化过渡');
check(!thumbRs.includes('SEEN_VISIBLE.store(true, Ordering::SeqCst);\n        INTENTIONAL_HIDE.store(false'), 'SHOWWINDOW=1 不清主动隐藏标记，X 不被强制恢复拉回');
check(mainRs.includes('tray toggle debounced') && mainRs.includes('main_is_iconic_or_hidden'), '托盘左键防连发双切换+以 HWND 真实状态判');
// captain 2026-12-20 录屏+knight 12:48:20 日志：藏托盘恢复先显示
// 再无来由最小化缩下去又浮现（闪一下），三次同型；最大化/X 已正常。
check(thumbRs.includes('SC_RESTORE while hidden, direct show transitions on') && !thumbRs.includes('show_main_direct_delayed'), '隐藏状态 SC_RESTORE 直达显示且动画开着，不再关动画压闪');
check(!thumbRs.includes('unhide from tray, transitions off before show') && !thumbRs.includes('set_dwm_transitions_disabled(hwnd, true)'), '不再关 DWM 过渡动画压闪（captain 20:03 录屏动画全没了）');
check(thumbRs.includes('fn post_syscommand') && thumbRs.includes('post_syscommand(hwnd, SC_MAXIMIZE)') && thumbRs.includes('post_syscommand(hwnd, SC_MINIMIZE)') && thumbRs.includes('post_syscommand(hwnd, SC_RESTORE)'), '顶栏/托盘动作投递 WM_SYSCOMMAND 走系统路径，DWM 过渡动画回来不瞬间到位');
check(thumbRs.includes('minimize clears tray toolwindow, taskbar button kept') && thumbRs.includes('external restore, tray toolwindow cleared'), '最小化保留任务栏按钮：最小化前/外部恢复时摘藏托盘 TOOLWINDOW，只有藏托盘才删按钮');
// captain 2026-12-20 20:21 实报 92a8989 后最大化用不了；knight 日志 SC_MAXIMIZE 到了窗口但无 WM_SIZE zoomed，tao 原过程吞最大化命令（最小化同样靠兜底）。
check(thumbRs.includes('SC_MAXIMIZE fallback ShowWindow') && thumbRs.includes('ShowWindow(hwnd, SW_MAXIMIZE)') && thumbRs.includes('SC_RESTORE fallback ShowWindow'), 'SC_MAXIMIZE/SC_RESTORE 原过程处理完状态没翻转就窗口线程内 ShowWindow 兜底，最大化能用且动画路径保留');
check(thumbRs.includes('spurious minimize after unhide, cancel SW_RESTORE') && mainRs.includes('should_cancel_spurious_minimize'), '恢复守卫期内无来由最小化取消拉回');
check(thumbRs.includes('UNHIDE_GUARD_UNTIL_MS.store(0') && thumbRs.includes('fn minimize_main_direct'), '真最小化先清守卫不受影响');
// captain 2026-12-20 19:47 录屏+日志：三修仍闪，换思路关窗改最小化不隐藏。
check(thumbRs.includes('direct tray minimize toolwindow (no SW_HIDE)') && thumbRs.includes('WS_EX_TOOLWINDOW') && thumbRs.includes('set_tray_toolwindow(hwnd, true)') && thumbRs.includes('set_tray_toolwindow(hwnd, false)'), '藏托盘改 TOOLWINDOW 删任务栏按钮+最小化，恢复摘 TOOLWINDOW 走最小化恢复不闪');
check((app.match(/♪ Lyrova/g) || []).length === 1 && app.includes('className="sidebar-brand"') && !app.includes('titlebar-name'), '240 品牌名只留侧栏顶部一处，顶栏不重复');
const css = readFileSync('src/index.css', 'utf8');
check(css.includes('.titlebar {') && css.includes('background: transparent'), '顶栏透明融入主题');
// captain 2026-12-20 19:53 纠正：hover 不亮只在托盘恢复后，正常打开没问题，背景诊断撤回、hover 加深 CSS 已还原。真根因是 Windows 直达恢复只 SetForegroundWindow 不给 WebView 焦点。
check(thumbRs.includes('fn focus_main_webview') && thumbRs.includes('focus main webview after direct show') && (thumbRs.match(/focus_main_webview/g)||[]).length>=3, '托盘/任务栏/单实例直达恢复后补 WebView 焦点，hover 鼠标跟踪恢复');
check(!css.includes('rgba(120,138,210,.45)') && !css.includes('brightness(1.16)'), 'hover 加深 CSS 已撤回，不改 captain 没批准的外观');
check(css.includes('grid-template-rows: 38px 1fr auto'), '顶栏占一行不挤内容');
check(css.includes('.titlebar { grid-column: 2 / -1; grid-row: 1;'), '240 顶栏只占主区域那段');
check(css.includes('.sidebar { grid-column: 1; grid-row: 1 / 3;'), '240 侧栏上延盖住左上角');
check(css.includes('linear-gradient(90deg, rgba(23,25,38,.72), rgba(23,25,38,.34) 72%, rgba(23,25,38,0))') && css.includes('border-right: none'), '240 侧栏左深右淡渐变到透明、无硬边框');
check(!/\.sidebar \{[^}]*backdrop-filter/.test(css) && !/data-theme[^}]*\.sidebar \{[^}]*backdrop-filter/.test(css), '240 侧栏无毛玻璃矩形边（渐变过渡不露框）');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(!player.includes('applyDecorations(!v)') && !player.includes('applyDecorations(true)'), '退出歌词页不再恢复边框');
if (failures) process.exit(1);
console.log('test-titlebar ok');
