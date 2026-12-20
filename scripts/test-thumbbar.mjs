// 任务栏缩略图按钮断言：微软要求收到 TaskbarButtonCreated
// 后才能调 ITaskbarList3，setup 里立刻加太早（返回成功也
// 可能被丢弃）、消息又可能在子类化前已错过；且部署重启是
// 管理员权限进程，Explorer 的 TaskbarButtonCreated 与点击
// WM_COMMAND 被 UIPI 拦（2026-12-12 knight 日志实证：只有
// install+AddButtons ok，消息/点击一次没到）。修复形态：
// ChangeWindowMessageFilterEx 放行两条消息、install 后延迟
// 重试、收到消息清标记重加、失败落日志不静默、重复
// install 不递归。
// 探活假阳性（2026-12-12 23:37 captain 实报按钮没了）：
// 上一版先 UpdateButtons 探活成功才标记、失败才 Add，但
// Update 在工具栏从未加过时也返回 S_OK，knight 日志只有
// verified、Add 一次没调，按钮没了。必须先 Add 成功才
// 标记，启动期重试无条件补 Add 兜底首次被丢弃。
import { readFileSync } from 'node:fs';

const rs = readFileSync('src-tauri/src/thumbbar.rs', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(rs.includes('static ADDED: AtomicBool'), '有 ADDED 成功标记');
check(rs.includes('fn ensure_added()'), 'ensure_added 统一加按钮入口');
check(rs.includes('ADDED.swap(true'), 'Add 成功才标记');
check(rs.includes('ADDED.store(false'), 'TaskbarButtonCreated 清标记重加');
check(rs.includes('std::thread::spawn'), 'install 后延迟重试兜底错过的消息');
check(rs.includes('lyrova-thumbbar.log'), '失败落 %TEMP% 日志不静默');
check(!rs.includes('let _ = list.ThumbBarAddButtons'), 'AddButtons 结果不再静默吞');
check(!rs.includes('let _ = list.ThumbBarUpdateButtons'), 'UpdateButtons 结果不再静默吞');
check(rs.includes('CoInitializeEx'), '重试/命令线程补 COM 初始化');
check(rs.includes('OLD_PROC.load(Ordering::Relaxed) != 0'), '重复 install 不重复子类化');
check(rs.includes('ChangeWindowMessageFilterEx'), 'UIPI 放行 Explorer 消息（管理员权限进程）');
check(rs.includes('MSGFLT_ALLOW'), '消息过滤 MSGFLT_ALLOW');
check(rs.includes('[msg, WM_COMMAND, show_msg]'), 'TaskbarButtonCreated/WM_COMMAND/单实例显示消息都放行');
check(rs.includes('fn add_attempt()'), 'add_attempt 真调 AddButtons');
check(rs.includes('apply_quiet(false, ADDED.load'), '先 Add、不是先 Update 探活');
check(!rs.includes('awaiting verify') && !rs.includes('verified (UpdateButtons ok)'),
  '不再拿 Update 成功当已加证据（探活假阳性）');
check((rs.match(/add_attempt\(\)/g) || []).length >= 4,
  'install/重试/消息重加/补加都走 add_attempt');
check(rs.includes('THBN_CLICKED'), '点击走 WM_COMMAND+THBN_CLICKED');
check(rs.includes('emit_player_control'), '点击复用 player-control 通道');

check(rs.includes('force SW_SHOW'), '最大化后隐藏强制恢复显示（录屏实证）');
check(rs.includes('IsWindowVisible'), '恢复显示前判可见性');
if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('thumbbar OK');
