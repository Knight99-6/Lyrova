// 官方模组断言：仓库根 mods/ 三个官方模组结构与 mod.json 合法，
// CSS 选择器类名在真实界面样式里存在，纯 CSS 模组不带 JS，
// 设置页官方模组按钮与主进程外链放行表逐字一致，MODS.md 安全说明齐全。
import { existsSync, readFileSync, readdirSync } from 'node:fs';

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

const indexCss = readFileSync('src/index.css', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const main = readFileSync('src-tauri/src/main.rs', 'utf8');
const modsDoc = readFileSync('MODS.md', 'utf8');

const official = [
  { id: 'example-glow', js: true },
  { id: 'larger-ui-text', js: false },
  { id: 'fullscreen-topbar-autohide', js: false },
];

for (const { id, js } of official) {
  const dir = `mods/${id}`;
  check(existsSync(`${dir}/mod.json`), `${id} 有 mod.json`);
  check(existsSync(`${dir}/mod.css`), `${id} 有 mod.css`);
  check(existsSync(`${dir}/mod.js`) === js, js ? `${id} 有 mod.js` : `${id} 纯 CSS 不带 mod.js`);
  const meta = JSON.parse(readFileSync(`${dir}/mod.json`, 'utf8'));
  check(typeof meta.name === 'string' && meta.name.length > 0, `${id} mod.json name 非空`);
  check(typeof meta.version === 'string' && meta.version.length > 0, `${id} mod.json version 非空`);
  check(typeof meta.description === 'string' && meta.description.length > 0, `${id} mod.json description 非空`);
  check(modsDoc.includes(id), `MODS.md 列了 ${id}`);

  // CSS 里用到的每个类名都必须在真实界面样式 src/index.css 里存在，
  // 防止选择器写错类名静默不生效。
  const css = readFileSync(`${dir}/mod.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const classes = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
  check(classes.size > 0, `${id} mod.css 有类选择器`);
  for (const cls of classes) {
    check(indexCss.includes(`.${cls}`), `${id} 选择器 .${cls} 是真实类名`);
  }
}

// 隐藏顶栏模组只动全屏顶栏，不许藏窗口三按钮所在的 .titlebar。
const autohide = readFileSync('mods/fullscreen-topbar-autohide/mod.css', 'utf8');
check(autohide.includes('.fullscreen .fs-top'), '顶栏自动隐藏作用于全屏顶栏 .fs-top');
check(!/\.titlebar\b/.test(autohide.replace(/\/\*[\s\S]*?\*\//g, '')), '顶栏自动隐藏不动窗口 .titlebar');
check(autohide.includes(':hover') && autohide.includes(':focus-within'), '顶栏悬停/聚焦可恢复显示');

// 示例模组 JS 只显示角标：不联网、不 eval。
const glowJs = readFileSync('mods/example-glow/mod.js', 'utf8');
check(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|\beval\s*\(/.test(glowJs), '歌词柔光 JS 不联网不 eval');

// mods/ 下不该混进未列明的模组文件夹（README 除外）。
const entries = readdirSync('mods', { withFileTypes: true })
  .filter((e) => e.isDirectory()).map((e) => e.name).sort();
check(JSON.stringify(entries) === JSON.stringify(official.map((m) => m.id).sort()),
  `mods/ 只有三个官方模组文件夹，实际 ${entries.join(',')}`);

// 设置页按钮与主进程放行表逐字一致，走现有安全外链函数。
const url = 'https://github.com/Knight99-6/Lyrova/tree/main/mods';
check(views.includes(`'${url}'`), '设置页有官方模组 GitHub 链接');
check(main.includes(`"${url}"`), '主进程放行官方模组链接');
check(views.includes('打开官方模组页（GitHub）'), '设置页有打开官方模组页按钮');
check(views.includes("invoke('open_font_download', { url })"), '官方模组链接走现有安全外链函数');
check(views.includes('只装可信来源'), '设置页模组区有可信来源提醒');

// MODS.md 格式与安全说明齐全。
for (const phrase of ['mod.json', 'mod.css', 'mod.js', '数据目录', 'mods/',
  '以本机权限运行', '只装可信来源', '默认禁用']) {
  check(modsDoc.includes(phrase), `MODS.md 写了「${phrase}」`);
}

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('official-mods OK');
