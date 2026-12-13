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

const { inAppActionForKey } = await import(pathToFileURL(path.join(os.tmpdir(), 'in-app-shortcuts-out', 'inAppShortcuts.js')).href);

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

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
