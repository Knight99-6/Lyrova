// 全屏顶栏可自定义收进菜单回归断言（captain 定）。
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const fsx = readFileSync(new URL('../src/components/FullscreenPlayer.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../sidecar/server.go', import.meta.url), 'utf8');

// 默认只留常用，其余进「更多」
assert.ok(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'colors', 'subMove', 'quality']"), '默认顶栏常用项');
assert.ok(fsx.includes('更多 ▾'), '更多菜单入口');
assert.ok(fsx.includes('自定义顶栏'), '自定义顶栏二级展开');
assert.ok(fsx.includes('勾选 = 留在顶栏'), '自定义勾选说明');
// 分组版更多菜单（521）：歌词/画面/工具三组，31 项全覆盖不重不漏
assert.ok(fsx.includes('FS_MORE_GROUPS'), '更多菜单分组表');
for (const t of ['歌词', '画面', '工具']) assert.ok(fsx.includes(`title: '${t}'`), `分组 ${t}`);
{
  const ids = [...fsx.matchAll(/title: '(?:歌词|画面|工具)', ids: \[([^\]]+)\]/g)]
    .flatMap((m) => [...m[1].matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1]));
  const all = fsx.match(/FS_TOPBAR_IDS = \[([^\]]+)\]/)[1];
  const allIds = [...all.matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1]);
  assert.equal(ids.length, 31, '分组共 31 项（接龙/导出视频入口已删，移动译文进顶栏）');
  assert.equal(ids.length, allIds.length, '分组项数=顶栏全集');
  assert.ok(!allIds.includes('relay') && !ids.includes('relay'), '接龙入口已删');
  assert.ok(!allIds.includes('export') && !ids.includes('export'), '导出视频入口已删');
  assert.deepEqual([...ids].sort(), [...allIds].sort(), '分组全覆盖不重不漏');
}
assert.ok(fsx.includes('恢复默认顶栏'), '恢复默认');
// 按钮全集都在 items 里，一个不丢（含氛围预设）
for (const id of ['volume','desktopLyric','queue','layout','preset','colors','fontSize','spacing','opacity','decor','bg','pos','window','songMemory','minimize','hideChrome','translation','roma','transSize','subMove','quality']) {
  assert.ok(fsx.includes(`id: '${id}'`), `顶栏按钮 ${id} 保留`);
}
// 罗马音「音」按钮在「译」旁，与设置页同一开关（默认关、翻译默认开在 player 状态层）
assert.ok(fsx.includes('setFullscreenLyricRoma(!p.fullscreenLyricRoma)'), '罗马音按钮接开关');
assert.ok(fsx.indexOf("id: 'translation'") < fsx.indexOf("id: 'roma'") && fsx.indexOf("id: 'roma'") < fsx.indexOf("id: 'transSize'"), '音按钮在译与译文字号之间');
// 勾选存设置、重启读回、后端白名单放行
assert.ok(fsx.includes('fullscreen_topbar_pinned'), '勾选存设置键');
assert.ok(fsx.includes('api.saveSettings({ fullscreen_topbar_pinned:'), '保存勾选');
assert.ok(server.includes('"fullscreen_topbar_pinned"'), '后端设置白名单');
assert.ok(fsx.includes("id: 'subMove'") && fsx.includes('移动译文') && fsx.includes('toggleSubMoveMode'), '移动译文按钮在顶栏工具栏');
assert.ok(fsx.includes('fullscreen_sub_move_pinned_v1'), '老用户顶栏一次性补移动译文标记');
assert.ok(server.includes('"fullscreen_sub_move_pinned_v1"'), '补顶栏标记后端白名单');
assert.ok(server.includes('strings.HasPrefix(k, "fullscreen_sub_offset_")'), '附属行偏移按版式键后端放行');
// 移动译文框按文字宽收缩、手柄在框内（captain 实报框满屏宽手柄贴边被裁）
assert.ok(css.includes('.fs-sub-wrap.fs-sub-move { display: inline-block; position: relative; z-index: 6; max-width: calc(100vw - 48px); padding: 2px 34px 2px 12px;'), '移动框收缩贴字');
assert.ok(css.includes('.fs-sub-drag { position: absolute; right: 6px;'), '手柄在框内右侧');
assert.ok(!css.includes('right: -30px'), '手柄不再挂框外');
assert.ok(css.includes('pointer-events: auto; }'), '新版式附属行容器里也能拖');
// 菜单内子菜单（版式/装饰等）打开时不把「更多」一起关掉
assert.ok((fsx.match(/closeMenus\(true\)/g) || []).length >= 7, '子菜单保留更多菜单');
// 菜单样式
assert.ok(css.includes('.fs-more-menu'), '更多菜单样式');
assert.ok(css.includes('.fs-more-custom'), '勾选网格样式');
assert.ok(css.includes('.fs-more-grid'), '分组网格样式');
assert.ok(css.includes('.fs-more-group-title'), '分组标题样式');
// 子菜单在更多菜单内整行展开不裁切，歌词区避开顶栏
assert.ok(css.includes('.fs-more-menu .fs-layout-menu {')
  && css.includes('position: static; width: 100%'), '子菜单菜单内展开');
assert.ok(css.includes('grid-column: 1 / -1'), '子菜单整行');
assert.ok(css.includes('overflow-x: hidden'), '更多菜单横向不溢出');
assert.ok(css.includes('padding: 84px 40px 84px'), '歌词区内容避开悬浮顶栏（场景全幅）');

console.log('fullscreen topbar tests passed');
