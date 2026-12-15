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

// 一键下载安装开源字体：目录直链、魔数校验、fetch 转 File、
// 失败明说（HTTP/非字体/连不上），不静默假装成功。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/customFonts.ts', 'src/lib/api.ts', 'src/vite-env.d.ts',
  '--outDir', path.join(os.tmpdir(), 'custom-fonts-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });

const { OPEN_FONT_DOWNLOADS, downloadOpenFont, isFontMagic } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'custom-fonts-out', 'customFonts.js')).href);

check(OPEN_FONT_DOWNLOADS.length === 3, '一键安装三款开源字体');
check(OPEN_FONT_DOWNLOADS.some((f) => f.label === '霞鹜文楷' && f.url.includes('raw.githubusercontent.com/lxgw/LxgwWenKai')), '霞鹜文楷官方直链');
check(OPEN_FONT_DOWNLOADS.some((f) => f.label === '思源黑体' && f.filename === 'SourceHanSansSC-Regular.otf'), '思源黑体单文件');
check(OPEN_FONT_DOWNLOADS.some((f) => f.label === '思源宋体' && f.filename === 'SourceHanSerifSC-Regular.otf'), '思源宋体单文件');
check(OPEN_FONT_DOWNLOADS.every((f) => f.url.startsWith('https://raw.githubusercontent.com/')), '直链走带 CORS 的 raw 域名');
check(views.includes('downloadOpenFont') && views.includes('importCustomFont(file)'), '下载后走现有 importCustomFont 导入注册');
check(views.includes('下载安装'), '设置页有一键下载安装按钮');

check(isFontMagic(new Uint8Array([0x00, 0x01, 0x00, 0x00])), 'TTF 魔数');
check(isFontMagic(new TextEncoder().encode('OTTO')), 'OTF 魔数');
check(isFontMagic(new TextEncoder().encode('wOF2')), 'WOFF2 魔数');
check(!isFontMagic(new TextEncoder().encode('<htm')), 'HTML 错误页不是字体');
check(!isFontMagic(new Uint8Array([0x00, 0x01])), '过短不是字体');

const entry = OPEN_FONT_DOWNLOADS[0];
const ttfBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00, 1, 2, 3, 4]);
const okFile = await downloadOpenFont(entry, async () => new Response(ttfBytes, { status: 200 }));
check(okFile.name === entry.filename && okFile.size === ttfBytes.length, '下载成功转 File 且文件名正确');

let httpErr = '';
try { await downloadOpenFont(entry, async () => new Response('nope', { status: 404 })); } catch (e) { httpErr = e.message; }
check(httpErr.includes('HTTP 404'), 'HTTP 失败明说状态码');

let htmlErr = '';
try { await downloadOpenFont(entry, async () => new Response('<html>err</html>', { status: 200 })); } catch (e) { htmlErr = e.message; }
check(htmlErr.includes('不是字体文件'), '拿到错误页明说不是字体');

let netErr = '';
try { await downloadOpenFont(entry, async () => { throw new TypeError('Failed to fetch'); }); } catch (e) { netErr = e.message; }
check(netErr.includes('手动导入'), '连不上/CORS 拦截明说并给手动导入兜底');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('open-font-download OK');
