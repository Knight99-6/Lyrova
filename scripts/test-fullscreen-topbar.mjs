// 全屏顶栏可自定义收进菜单回归断言（captain 定）。
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const fsx = readFileSync(new URL('../src/components/FullscreenPlayer.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../sidecar/server.go', import.meta.url), 'utf8');

// 默认只留常用，其余进「更多」
assert.ok(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'colors', 'quality']"), '默认顶栏常用项');
assert.ok(fsx.includes('更多 ▾'), '更多菜单入口');
assert.ok(fsx.includes('自定义顶栏（勾选 = 留在顶栏）'), '自定义勾选区');
assert.ok(fsx.includes('恢复默认顶栏'), '恢复默认');
// 19 个按钮全集都在 items 里，一个不丢
for (const id of ['volume','desktopLyric','queue','layout','colors','fontSize','spacing','opacity','decor','bg','pos','window','songMemory','minimize','hideChrome','translation','roma','transSize','quality']) {
  assert.ok(fsx.includes(`id: '${id}'`), `顶栏按钮 ${id} 保留`);
}
// 罗马音「音」按钮在「译」旁，与设置页同一开关（默认关、翻译默认开在 player 状态层）
assert.ok(fsx.includes('setFullscreenLyricRoma(!p.fullscreenLyricRoma)'), '罗马音按钮接开关');
assert.ok(fsx.indexOf("id: 'translation'") < fsx.indexOf("id: 'roma'") && fsx.indexOf("id: 'roma'") < fsx.indexOf("id: 'transSize'"), '音按钮在译与译文字号之间');
// 勾选存设置、重启读回、后端白名单放行
assert.ok(fsx.includes('fullscreen_topbar_pinned'), '勾选存设置键');
assert.ok(fsx.includes('api.saveSettings({ fullscreen_topbar_pinned:'), '保存勾选');
assert.ok(server.includes('"fullscreen_topbar_pinned"'), '后端设置白名单');
// 菜单内子菜单（版式/装饰等）打开时不把「更多」一起关掉
assert.ok((fsx.match(/closeMenus\(true\)/g) || []).length >= 7, '子菜单保留更多菜单');
// 菜单样式
assert.ok(css.includes('.fs-more-menu'), '更多菜单样式');
assert.ok(css.includes('.fs-more-custom'), '勾选网格样式');

console.log('fullscreen topbar tests passed');
