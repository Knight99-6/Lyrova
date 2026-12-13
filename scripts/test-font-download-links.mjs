// 字体下载链接断言：设置页三个链接与主进程放行表逐字一致，
// 点击走 open_font_download 命令（系统浏览器打开），不开放任意 URL。
import { readFileSync } from 'node:fs';

const views = readFileSync('src/components/Views.tsx', 'utf8');
const main = readFileSync('src-tauri/src/main.rs', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

const urls = [
  'https://fonts.google.com/',
  'https://github.com/adobe-fonts/source-han-sans',
  'https://github.com/adobe-fonts/source-han-serif',
];
for (const u of urls) {
  check(views.includes(`url: '${u}'`), `设置页有链接 ${u}`);
  check(main.includes(`"${u}"`), `主进程放行 ${u}`);
}
check(views.includes("invoke('open_font_download'"), '点击走主进程命令开系统浏览器');
check(main.includes('open_font_download,'), '命令已注册');
check(main.includes('ALLOWED.contains'), '主进程只放行固定链接');
check(views.includes('字体下载'), '设置页有字体下载行');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('font-download-links OK');
