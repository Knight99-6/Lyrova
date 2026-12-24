// 平滑切换断言（captain 批准预览）：页面 260ms 淡入上移、
// 全屏版式 360ms 交叉淡化、窗口 DWM 过渡恢复、减少动画全停。
import { readFileSync } from 'node:fs';
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } };
const css = readFileSync('src/index.css', 'utf8');
check(css.includes('.page-transition { animation: page-transition-in .26s ease backwards; }'), '页面切换 260ms（backwards 不留 transform 偏弹窗）');
check(css.includes('transform: translateY(10px)'), '页面淡入上移 10px');
check(css.includes('.fs-layout-enter') && css.includes('animation: fs-layout-enter-in .36s ease both'), '版式新 body 360ms 淡入');
check(css.includes('.fs-layout-leaving') && css.includes('animation: fs-layout-leaving-out .36s ease both'), '版式旧背景 360ms 淡出交叉淡化');
check(css.includes('@media (prefers-reduced-motion: reduce)') && css.includes('.page-transition, .fs-layout-enter, .fs-layout-leaving, .fullscreen.fs-window-fading { animation: none; }'), '减少动画时平滑切换全停');
const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('key={viewKey} className="page-transition"'), '普通页面按 viewKey 触发切换动画');
check((app.match(/className="page-transition"/g) || []).length === 3, '搜索/FM 常驻页同样有切换动画不重挂');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fs.includes('key={layout} className="fs-layout-enter"'), '版式 body 按 layout 触发淡入');
check(fs.includes('fs-layout-leaving') && fs.includes('setTimeout(() => setLeavingBg(null), 380)'), '旧背景淡出后清理');
check(fs.includes('!p.reduceMotion && prevBgRef.current'), '减少动画时不做版式淡化');
const thumb = readFileSync('src-tauri/src/thumbbar.rs', 'utf8');
check(thumb.includes('let disabled: i32 = 0;'), '窗口 DWM 过渡动画恢复平滑最大化最小化');
// 无边框铺满式全屏（captain 批准预览）：不走真全屏 hide/show
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(!player.includes('win.setFullscreen('), '主窗不再走真全屏 setFullscreen 瞬间消失');
check(player.includes('currentMonitor()') && player.includes('monitor.position.x'), '铺当前屏整屏多屏只铺当前屏');
check(player.includes('savedWinRectRef.current = { rect: from, maximized:'), '进全屏记住位置大小退出缩回');
check(player.includes('setAlwaysOnTop(true)') && player.includes('setAlwaysOnTop(false)'), '全屏置顶盖任务栏退出恢复');
check(player.includes('reduceMotionRef.current ? 0 : FS_WINDOW_ANIM_MS'), '减少动画时扩屏直接到位');
const wf = readFileSync('src/lib/windowFullscreen.ts', 'utf8');
check(wf.includes('FS_WINDOW_ANIM_MS = 440'), '扩屏动画 440ms');
check(wf.includes('c * (c * 6 - 15) + 10'), '扩屏 smootherstep 加速度连续');
check(wf.includes('fsEaseInOut') && wf.includes('fsLerpRect'), '扩屏缓动插值');
check(css.includes('.fullscreen.fs-window-fading { animation: fs-window-fading-in .44s cubic-bezier(.22,1,.36,1) both; }'), '全屏切换内容同步落定');
check(css.includes('from { opacity: .98;') && !css.includes('from { opacity: .35; }'), '切换不掉透明度透黑底');
check(css.includes('rgba(8,10,18,.55) 0%') && css.includes('rgba(8,10,18,.18) 50%') && css.includes('rgba(8,10,18,.68) 100%'), '上下遮罩多段平滑无硬边');
check(player.includes('钉回最大化矩形'), '最大化进全屏不先缩');
check(player.includes('set_main_window_rect') && player.includes('fsFlipTransform(from, to)'), '单次原子定位加FLIP不逐帧resize');
check(!player.includes('requestAnimationFrame(step)'), '不再逐帧发resize');
const mainRs = readFileSync('src-tauri/src/main.rs', 'utf8');
check(mainRs.includes('SetWindowPos(HWND(hwnd.0') && mainRs.includes('set_main_window_rect,'), 'Rust单次SetWindowPos原子定位');
check(fs.includes('closeMenus(); p.toggleWindowFullscreen()'), '点窗口切换先关更多菜单');
check(!css.includes('transform: scale(1.004)'), '切换内容不再跳缩放');
check(fs.includes('winFsFading'), '全屏切换触发淡入');
const caps = readFileSync('src-tauri/capabilities/default.json', 'utf8');
for (const p of ['allow-outer-size', 'allow-set-always-on-top', 'allow-unmaximize', 'allow-maximize']) {
  check(caps.includes(p), `权限 ${p}`);
}
if (failures) process.exit(1);
console.log('test-smooth-transition ok');
