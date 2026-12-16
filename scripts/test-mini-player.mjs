// 迷你播放器断言：拖动属性 + 边缘自动缩进。
// 拖动：裸 data-tauri-drag-region 只认直接点中的元素本身、
// 不继承子元素（Tauri 2 行为）。曾只有卡片/封面/歌名区带
// 属性，歌名、歌手、主区、控制行、进度行这些占窗口大半
// 面积的子元素拖不动，captain 实报「动不了」。每个非交互
// 元素都必须自己带属性；按钮/滑杆不带（点了要触发点击/
// 拖杆，不是拖窗）；capability 必须含 mini 窗与
// allow-start-dragging，缺任一拖动静默失效。
// 边缘缩进：贴边判定/展开/缩进几何纯逻辑实测 + 接线断言
// （鼠标移开才缩、点箭头唤回、隐藏不缩、缩进位置不落盘）。
// 改版（captain 2026-12-13）：360 加速球式贴边——拖到边缘
// 吸附藏进只露箭头一截、碰露边/点箭头展开、移开再藏、
// 不贴边不藏；边缘自由拉伸、尺寸落盘下次启用恢复。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/miniEdge.ts',
  '--outDir', path.join(os.tmpdir(), 'mini-edge-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const {
  detectMiniEdge, miniEdgeHome, miniEdgeTucked,
  MINI_EDGE_THRESHOLD, MINI_EDGE_PEEK,
} = await import(pathToFileURL(path.join(os.tmpdir(), 'mini-edge-out', 'miniEdge.js')).href);

const mini = readFileSync('src/components/MiniPlayer.tsx', 'utf8');
const miniCss = readFileSync('src/mini.css', 'utf8');
const mainRs = readFileSync('src-tauri/src/main.rs', 'utf8');
const caps = readFileSync('src-tauri/capabilities/default.json', 'utf8');
const player = readFileSync('src/lib/player.tsx', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 非交互元素：class 出现处同一标签内必须带拖动属性。
// mini-card 的 className 是模板串（带缩进状态类），单独断言。
for (const cls of [
  'mini-cover', 'mini-main', 'mini-meta',
  'mini-title', 'mini-artist', 'mini-controls', 'mini-volume',
  'mini-progress', 'mini-corner',
]) {
  const re = new RegExp(`className="${cls}"[^>]*data-tauri-drag-region`);
  check(re.test(mini), `${cls} 带 data-tauri-drag-region`);
}
check(
  /className=\{`mini-card[\s\S]{0,200}?data-tauri-drag-region/.test(mini),
  'mini-card 带 data-tauri-drag-region',
);
// 两处时间文本同样可拖。
check(
  (mini.match(/className="mini-time" data-tauri-drag-region/g) || []).length === 2,
  '两处 mini-time 都带 data-tauri-drag-region',
);
// 按钮与滑杆不带拖动属性（否则点按/拖杆会变成拖窗）。
check(!/<button[^>]*data-tauri-drag-region/.test(mini), '按钮不带拖动属性');
check(!/<input[^>]*data-tauri-drag-region/.test(mini), '滑杆不带拖动属性');
// 权限：mini 窗在 capability 名单内 + start-dragging 放行。
check(caps.includes('"mini"'), 'capability windows 含 mini');
check(caps.includes('core:window:allow-start-dragging'), 'allow-start-dragging 权限');
// 缩进滑动要的权限：改位置/查位置/查显示器都已放行。
for (const perm of [
  'core:window:allow-set-position',
  'core:window:allow-outer-position',
  'core:window:allow-current-monitor',
]) {
  check(caps.includes(perm), `${perm} 权限`);
}

// ---- 边缘缩进几何（1920×1080 显示器、360×120 迷你窗）----
const mon = { x: 0, y: 0, width: 1920, height: 1080 };
const win = (x, y) => ({ x, y, width: 360, height: 120 });

// 贴四边（阈值内）都判定，离边远不判定。
check(detectMiniEdge(win(0, 400), mon) === 'left', '贴左判定');
check(detectMiniEdge(win(MINI_EDGE_THRESHOLD, 400), mon) === 'left', '左阈值内判定');
check(detectMiniEdge(win(MINI_EDGE_THRESHOLD + 1, 400), mon) === null, '左阈值外不判定');
check(detectMiniEdge(win(1920 - 360, 400), mon) === 'right', '贴右判定');
check(detectMiniEdge(win(700, 0), mon) === 'top', '贴上判定');
check(detectMiniEdge(win(700, 1080 - 120), mon) === 'bottom', '贴下判定');
check(detectMiniEdge(win(700, 400), mon) === null, '屏幕中间不判定');
// 贴角取距离最近的一边。
check(detectMiniEdge(win(2, 8), mon) === 'left', '贴左上角取最近边');
check(detectMiniEdge(win(8, 2), mon) === 'top', '贴上左角取最近边');
// 副屏原点为负同样判定。
const mon2 = { x: -1920, y: 0, width: 1920, height: 1080 };
check(detectMiniEdge(win(-1920, 400), mon2) === 'left', '副屏贴左判定');

// 展开位置：贴边侧吸附齐平，另一轴钳制在显示器内。
check(
  JSON.stringify(miniEdgeHome('left', win(10, 400), mon)) === '{"x":0,"y":400}',
  '左展开吸附齐平',
);
check(
  JSON.stringify(miniEdgeHome('right', win(1550, 400), mon)) === '{"x":1560,"y":400}',
  '右展开吸附齐平',
);
check(
  JSON.stringify(miniEdgeHome('top', win(-50, 5), mon)) === '{"x":0,"y":0}',
  '上展开另一轴钳制',
);
check(
  JSON.stringify(miniEdgeHome('bottom', win(700, 950), mon)) === '{"x":700,"y":960}',
  '下展开吸附齐平',
);

// 缩进位置：只留 PEEK px 在屏内。
const tuckedLeft = miniEdgeTucked('left', { x: 0, y: 400 }, win(0, 400));
check(MINI_EDGE_PEEK <= 12, '露边一小截不占屏幕');
check(tuckedLeft.x + 360 === MINI_EDGE_PEEK && tuckedLeft.y === 400, '左缩进只留边');
const tuckedRight = miniEdgeTucked('right', { x: 1560, y: 400 }, win(1560, 400));
check(tuckedRight.x === 1920 - MINI_EDGE_PEEK, '右缩进只留边');
const tuckedTop = miniEdgeTucked('top', { x: 700, y: 0 }, win(700, 0));
check(tuckedTop.y + 120 === MINI_EDGE_PEEK, '上缩进只留边');
const tuckedBottom = miniEdgeTucked('bottom', { x: 700, y: 960 }, win(700, 960));
check(tuckedBottom.y === 1080 - MINI_EDGE_PEEK, '下缩进只留边');

// ---- 接线断言 ----
// 鼠标进出驱动：吸附后移开计时再藏；碰露边/点箭头展开。
check(mini.includes('onMouseEnter={onMouseEnter}'), '卡片挂 onMouseEnter');
check(mini.includes('onMouseLeave={onMouseLeave}'), '卡片挂 onMouseLeave');
check(mini.includes('detectMiniEdge(rect, mon)'), '轮询判定贴边');
check(mini.includes('miniEdgeTucked(dock.edge, dock.home, dock)'), '藏进边缘目标位置');
check(mini.includes('onClick={expandFromTuck}'), '箭头点击唤回');
check(mini.includes('animateToRef.current?.(tucked.home)'), '唤回展开位置');
const enterBody = mini.slice(mini.indexOf('const onMouseEnter'), mini.indexOf('const startResize'));
check(enterBody.includes('if (tuckedRef.current) expandFromTuck()'), '鼠标碰露边展开');
check(mini.includes('dockRef.current = null'), '拖离边缘解除吸附不藏');
check(mini.includes('tuckTimerRef.current = window.setTimeout'), '移开自动再藏计时');
check(mini.includes('mini-edge-arrow'), '箭头按钮渲染');
// 自由拉伸：八方向把手 + 原生 resize 拖动 + 权限。
check(mini.includes('startResizeDragging'), '边缘拉伸走 startResizeDragging');
for (const dir of ['North', 'South', 'West', 'East', 'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast']) {
  check(mini.includes(`'${dir}'`), `${dir} 拉伸方向`);
}
check(caps.includes('core:window:allow-start-resize-dragging'), 'allow-start-resize-dragging 权限');
check(caps.includes('core:window:allow-inner-size'), 'allow-inner-size 权限（几何用实际尺寸）');
check(mini.includes('win.innerSize()'), '缩进几何用实际窗口尺寸');
// 尺寸持久化：Rust 可拉伸 + 尺寸范围 + Resized 落盘 + 建窗恢复。
check(mainRs.includes('.resizable(true)'), 'Rust 迷你窗可拉伸');
check(mainRs.includes('min_inner_size(MINI_MIN_W, MINI_MIN_H)'), 'Rust 最小尺寸');
check(mainRs.includes('max_inner_size(MINI_MAX_W, MINI_MAX_H)'), 'Rust 最大尺寸');
check(mainRs.includes('WindowEvent::Resized'), 'Rust Resized 记尺寸');
check(mainRs.includes('parse_mini_geometry'), 'Rust 尺寸解析/旧文件兼容');
check(mainRs.includes('save_mini_geometry'), 'Rust 位置尺寸合并落盘');
// 隐藏/刚打开不缩：visibility 宽限 + document.hidden 跳过。
check(mini.includes('document.hidden'), '隐藏时不缩进');
check(mini.includes('TUCK_GRACE_MS'), '打开宽限期');
// 露边箭头四边样式齐全。
for (const edge of ['left', 'right', 'top', 'bottom']) {
  check(miniCss.includes(`.mini-tucked-${edge} .mini-edge-arrow`), `${edge} 箭头样式`);
}
// 拉伸把手样式与光标齐全。
for (const dir of ['north', 'south', 'west', 'east', 'northwest', 'northeast', 'southwest', 'southeast']) {
  check(miniCss.includes(`.mini-resize-${dir}`), `${dir} 拉伸把手样式`);
}
// 主题色跟随（captain 实报迷你一直粉）：独立窗拿不到主界面
// CSS 变量，主窗须推当前 --app-accent 计算值（含自定义/AI
// 取色），小窗注入 --mini-accent，CSS 不得再写死粉色。
check(player.includes("getPropertyValue('--app-accent')") && player.includes('APP_THEME_ACCENTS[appTheme]'), '主窗推当前主题色计算值、取不到按主题回退');
check(mini.includes('accent?: string') && mini.includes("'--mini-accent': accent"), '迷你窗接收并注入主题色');
check(miniCss.includes('var(--mini-accent') && !miniCss.includes('#e88bb0') && !miniCss.includes('rgba(232,139,176'), '迷你 CSS 跟主题变量不写死粉色');
// Rust：缩进位置（中心出屏）不落盘，下次打开是整窗。
check(mainRs.includes('mini_center_on_monitor'), 'Rust 缩进位置不记');

// 桌面歌词锁定/解锁双入口（captain 2026-12-16 要，后纠正
// 加在播放栏不是播放列表面板）：播放栏与迷你窗都能锁/解锁，
// 都走主窗 setDesktopLyricLocked 同一状态（鼠标穿透、
// 设置页/托盘解锁一致），迷你状态随 mini-update 同步。
const playerBar = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const queuePanel = readFileSync('src/components/QueuePanel.tsx', 'utf8');
check(playerBar.includes('pb-desktop-lock') && playerBar.includes('p.setDesktopLyricLocked(!p.desktopLyricLocked)'), '播放栏有桌面歌词锁定/解锁按钮');
const fullscreen = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fullscreen.includes('fs-desktop-lock') && fullscreen.includes('p.setDesktopLyricLocked(!p.desktopLyricLocked)'), '全屏顶栏有桌面歌词锁定/解锁按钮（captain 补充）');
check(!queuePanel.includes('pb-queue-lock') && !queuePanel.includes('setDesktopLyricLocked'), '播放列表面板无锁定开关（captain 纠正撤掉）');
check(mini.includes('desktopLyricLocked?: boolean') && mini.includes("control('toggle-desktop-lyric-lock')"), '迷你窗有桌面歌词锁定/解锁按钮并回发动作');
check(player.includes('desktopLyricLocked: desktopLyricLockedRef.current'), '主窗 mini-update 推锁定态同步迷你窗');
check(player.includes("action === 'toggle-desktop-lyric-lock'") && player.includes('setDesktopLyricLocked(!desktopLyricLockedRef.current)'), '主窗处理迷你锁定动作走同一入口');
// 锁按钮锁定态不用高亮（captain 2026-12-16 定）：三处统一
// 不加 active/mini-lock-active 高亮底色，只靠锁梁开合区分。
check(!playerBar.includes("pb-desktop-lock${") && !fullscreen.includes("fs-desktop-lock${") && !mini.includes('mini-lock-active') && !miniCss.includes('.mini-lock-active'), '锁按钮三处锁定态无高亮底色');
// 迷你桌面歌词开关（captain 2026-12-16 问迷你的开关呢）：
// 「词」按钮回发 toggle-desktop-lyric，主窗走 setDesktopLyric
// 同一入口（存设置/pending 防重入），开/关态随 mini-update 同步。
check(mini.includes('desktopLyric?: boolean') && mini.includes("control('toggle-desktop-lyric')"), '迷你窗有桌面歌词开关按钮并回发动作');
check(player.includes('desktopLyric: desktopLyricRef.current'), '主窗 mini-update 推桌面歌词开/关态同步迷你窗');
check(player.includes("action === 'toggle-desktop-lyric'") && player.includes('setDesktopLyric(!desktopLyricRef.current)'), '主窗处理迷你开关动作走同一入口');

// 强制覆盖所有窗口选项（captain 2026-12-16 问独占全屏能不能
// 覆盖、要选项）：设置页开关默认开=现有置顶行为，Rust 定时
// 重申 HWND_TOPMOST，关则两窗回普通层级，存设置重启恢复。
const views = readFileSync('src/components/Views.tsx', 'utf8');
check(views.includes('强制覆盖所有窗口') && views.includes('p.setForceTopmost(!p.forceTopmost)'), '设置页有强制覆盖开关');
check(player.includes("invoke('set_force_topmost'") && player.includes("force_topmost: on ? '1' : '0'") && player.includes("st.force_topmost === '0'"), '前端同步 Rust 并存设置、启动恢复');
check(mainRs.includes('HWND_TOPMOST') && mainRs.includes('SWP_NOACTIVATE') && mainRs.includes('ensure_topmost_reassert') && mainRs.includes('set_force_topmost,'), 'Rust Win32 强化置顶+定时重申+命令注册');
check(mainRs.includes('set_always_on_top(force_topmost_enabled'), '显示两窗按开关置顶不写死 true');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('mini-player OK');
