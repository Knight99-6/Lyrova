// React 挂载冒烟测试：在 jsdom 里渲染整个 App，确认能挂载、
// 侧边栏出现、首页能调通 sidecar（真实服务在 127.0.0.1:17890）。
// 跑法：先起 sidecar（scripts/dev.sh 或手动），再 node scripts/smoke-dom.mjs
import { JSDOM } from 'jsdom';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// main.tsx 里 import './index.css'，Node 跑不起来，所以不编译它，
// 改用下面这段内联入口直接渲染 App。
execFileSync('node_modules/.bin/tsc', [
  'src/App.tsx', 'src/vite-env.d.ts', 'src/lib/api.ts', 'src/lib/player.tsx',
  'src/lib/lyrics.ts', 'src/lib/color.ts', 'src/lib/types.ts',
  'src/components/LoginModal.tsx', 'src/components/FullscreenPlayer.tsx',
  'src/components/PlayerBar.tsx', 'src/components/Views.tsx',
  '--outDir', '.smoke-out',
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--jsx', 'react-jsx',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

// tsc + bundler 解析会产出无后缀的相对 import，Node ESM 认不出，
// 这里统一补 .js 后缀。
for (const file of fs.readdirSync('.smoke-out', { recursive: true })) {
  if (typeof file !== 'string' || !file.endsWith('.js')) continue;
  const p = `.smoke-out/${file}`;
  let text = fs.readFileSync(p, 'utf8');
  text = text.replace(/from\s+(['"])(\.[^'"]+)\1/g, (m, q, spec) => {
    if (/\.(js|json|css)$/.test(spec)) return m;
    const base = new URL(spec, `file:///home/hatch/workspace/music-player/.smoke-out/${file}`).pathname;
    if (fs.existsSync(base + '.js')) return `from ${q}${spec}.js${q}`;
    return m;
  });
  fs.writeFileSync(p, text);
}

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:1420/',
  pretendToBeVisual: true,
});
global.window = dom.window;
global.document = dom.window.document;
global.HTMLElement = dom.window.HTMLElement;
global.HTMLAudioElement = dom.window.HTMLAudioElement;
global.HTMLImageElement = dom.window.HTMLImageElement;
global.Image = dom.window.Image;
global.HTMLCanvasElement = dom.window.HTMLCanvasElement;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);
// jsdom 的 HTMLMediaElement 没有 play()，补一个空实现。
dom.window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
dom.window.HTMLMediaElement.prototype.pause = function () {};

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { default: App } = await import(new URL('../.smoke-out/App.js', import.meta.url));
createRoot(document.getElementById('root')).render(React.createElement(App));

// 等 effects 跑完（health/auth/home 三次 sidecar 调用；
// 上游偶尔限流，home 一次可能要 8 秒以上）。
await new Promise((r) => setTimeout(r, 12000));

const html = document.getElementById('root').innerHTML;
const checks = [
  ['Lyrova', html.includes('Lyrova')],
  ['首页导航', html.includes('首页')],
  ['搜索导航', html.includes('搜索')],
  ['我的音乐导航', html.includes('我的音乐')],
  ['设置导航', html.includes('设置')],
  ['播放条空状态', html.includes('还没有播放的歌')],
  ['无 sidecar 断连横幅', !html.includes('连不上本地音源服务')],
];
let fail = 0;
for (const [name, ok] of checks) {
  console.log(ok ? 'ok:' : 'FAIL:', name);
  if (!ok) fail++;
}
// 首页内容：推荐歌单或榜单或热门歌曲至少出现其一（sidecar 实时数据）。
const homeOk = html.includes('推荐歌单') && (html.includes('pl-card') || html.includes('暂无推荐歌单'));
console.log(homeOk ? 'ok: 首页推荐区已渲染' : 'FAIL: 首页推荐区未渲染');
if (!homeOk) fail++;
if (fail > 0) {
  console.error(`${fail} 项失败；当前 HTML 前 2000 字符：\n${html.slice(0, 2000)}`);
  process.exit(1);
}
console.log('DOM 冒烟测试全部通过');
// App 里的健康检查定时器会一直挂着事件循环，成功也要显式退出，
// 否则 node 永远不结束（之前成功时就是这么挂住的）。
process.exit(0);
