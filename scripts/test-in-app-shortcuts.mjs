// 应用内快捷键判断测试：输入框放行、修饰键放行、普通情况拦截。
// 跑法：node scripts/test-in-app-shortcuts.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/inAppShortcuts.ts',
  '--outDir', path.join(os.tmpdir(), 'in-app-shortcuts-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { inAppActionForKey, nextSingleDecor, pickRandomLayoutId, pickRandomDecorSet } = await import(pathToFileURL(path.join(os.tmpdir(), 'in-app-shortcuts-out', 'inAppShortcuts.js')).href);
import { readFileSync } from 'node:fs';

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const ev = (code, mods = {}) => ({
  code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  metaKey: !!mods.meta,
  shiftKey: !!mods.shift,
});
const body = { tagName: 'BODY', isContentEditable: false };

// 普通情况拦截
check(inAppActionForKey(ev('Space'), body) === 'toggle', '空格=播放/暂停');
check(inAppActionForKey(ev('ArrowRight'), body) === 'next', '右=下一首');
check(inAppActionForKey(ev('ArrowLeft'), body) === 'prev', '左=上一首');
check(inAppActionForKey(ev('ArrowUp'), body) === 'volume-up', '上=音量加');
check(inAppActionForKey(ev('ArrowDown'), body) === 'volume-down', '下=音量减');
check(inAppActionForKey(ev('Space'), null) === 'toggle', '无目标也拦截');
check(inAppActionForKey(ev('Space'), { tagName: 'BUTTON' }) === 'toggle', '焦点在按钮上空格仍是播放/暂停（调用方 preventDefault 防误激活）');

// 其他键放行
check(inAppActionForKey(ev('KeyA'), body) === null, '字母键放行');
check(inAppActionForKey(ev('Enter'), body) === null, 'Enter 放行');

// 打字时放行
for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) {
  check(inAppActionForKey(ev('Space'), { tagName }) === null, `${tagName} 里空格放行`);
  check(inAppActionForKey(ev('ArrowLeft'), { tagName }) === null, `${tagName} 里方向键放行`);
}
check(
  inAppActionForKey(ev('Space'), { tagName: 'DIV', isContentEditable: true }) === null,
  'contentEditable 里空格放行',
);

// 修饰键放行（不跟全局/系统组合打架）
check(inAppActionForKey(ev('Space', { ctrl: 1 }), body) === null, 'Ctrl+空格放行');
check(inAppActionForKey(ev('ArrowRight', { alt: 1 }), body) === null, 'Alt+右放行');
check(inAppActionForKey(ev('ArrowUp', { meta: 1 }), body) === null, 'Win+上放行');

// 全屏版式轮换与装饰轮换
check(inAppActionForKey(ev('KeyL'), body) === 'layout-next', 'L=下一版式');
check(inAppActionForKey(ev('KeyL', { shift: 1 }), body) === 'layout-prev', 'Shift+L=上一版式');
check(inAppActionForKey(ev('KeyD', { shift: 1 }), body) === 'decor-next', 'Shift+D=轮换装饰');
check(inAppActionForKey(ev('KeyD'), body) === null, '裸 D 放行不抢打字');
check(inAppActionForKey(ev('KeyD', { shift: 1, ctrl: 1 }), body) === null, 'Ctrl+Shift+D 放行不跟全局组合打架');
check(inAppActionForKey(ev('KeyD', { shift: 1, alt: 1 }), body) === null, 'Alt+Shift+D 放行');
check(inAppActionForKey(ev('KeyD', { shift: 1 }), { tagName: 'INPUT' }) === null, '输入框里 Shift+D 放行');
check(inAppActionForKey(ev('Space', { shift: 1 }), body) === 'toggle', 'Shift+空格照常播放/暂停');

// 装饰轮换序列：素心→单装饰逐个→回素心；多选从第一个重轮
const decorIds = ['ripple', 'snow', 'firefly'];
check(nextSingleDecor([], decorIds).join() === 'ripple', '素心 Shift+D 到第一个装饰');
check(nextSingleDecor(['ripple'], decorIds).join() === 'snow', '单装饰轮到下一个');
check(nextSingleDecor(['firefly'], decorIds).length === 0, '最后一个轮回素心');
check(nextSingleDecor(['snow', 'firefly'], decorIds).join() === 'ripple', '多选叠加按 Shift+D 切单装饰从第一个');
check(nextSingleDecor(['aurora'], decorIds).join() === 'ripple', '未知装饰回第一个不卡死');
check(nextSingleDecor([], []).length === 0, '空装饰表回素心');

// 版式随机抽取：排除当前/上一首，保证换样子；全排除回退全池
const layoutIds = ['a', 'b', 'c', 'd'];
check(pickRandomLayoutId(layoutIds, 'a', () => 0) === 'b', '随机抽取排除当前版式');
check(pickRandomLayoutId(layoutIds, ['a', 'b'], () => 0.99) === 'd', '随机抽取排除多个');
check(pickRandomLayoutId(layoutIds, layoutIds, () => 0) === 'a', '全被排除回退全池不卡死');
check(pickRandomLayoutId([], 'a', () => 0) === null, '空版式池回 null');
check(pickRandomLayoutId(layoutIds, 'x', () => 1) === 'd', 'rand=1 钳到最后一个不越界');

// 装饰随机抽组：一个/多个可选，不重复、避开整组、池子不够不卡死
const decorPool = ['ripple', 'snow', 'firefly', 'sakura', 'galaxy'];
const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
check(pickRandomDecorSet(decorPool, 'single', [], () => 0).length === 1, '装饰随机一个只抽 1 个');
const multiPick = pickRandomDecorSet(decorPool, 'multi', [], seq([0.9, 0.1, 0.5, 0.3, 0.7, 0.2]));
check(multiPick.length === 3 && new Set(multiPick).size === 3, '装饰随机多个抽 2–3 个不重复');
check(pickRandomDecorSet(decorPool, 'multi', [], seq([0, 0.1, 0.5, 0.3, 0.7])).length === 2, '装饰随机多个下限 2 个');
check(pickRandomDecorSet(['snow'], 'multi', [], () => 0).join() === 'snow', '池子只剩 1 个时多个档抽满池子不卡死');
check(pickRandomDecorSet([], 'multi', [], () => 0).length === 0, '空装饰池回空集');
const avoidPick = pickRandomDecorSet(decorPool, 'single', [['galaxy']], seq([0.99, 0.99, 0.99, 0.99, 0, 0, 0, 0]));
check(avoidPick.join() !== 'galaxy', '装饰随机避开当前整组保证换样子');
check(pickRandomDecorSet(decorPool, 'multi', [], () => 1).length >= 2, 'rand=1 不越界');

// 接线：全屏组件本地拦截 Shift+D、装饰菜单提示、版式随机开关
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fsx.includes("'decor-next'") && fsx.includes('nextSingleDecor'), '全屏 Shift+D 装饰轮换接线');
check(fsx.includes('Shift+D 轮换单装饰/素心'), '装饰菜单 Shift+D 提示');
check(fsx.includes('版式随机') && fsx.includes('pickRandomLayoutId'), '版式随机开关接线');
check(!fsx.includes('setFullscreenLayout(picked)'), '随机抽取不走 setFullscreenLayout（不写歌曲记忆）');
check(fsx.includes('装饰随机') && fsx.includes('随机一个') && fsx.includes('随机多个') && fsx.includes('pickRandomDecorSet'), '装饰随机一个/多个开关接线');
check(fsx.includes('decor={effectiveDecor}'), '全屏装饰层用随机覆盖组显示');
check(!fsx.includes('setFullscreenDecor(picked)'), '装饰随机抽取不走 setFullscreenDecor（不写歌曲记忆）');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
