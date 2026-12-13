// 首页分段/刷新反馈 + 柔和按钮/自定义主色断言。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc','src/lib/appTheme.ts', '--outDir', path.join(os.tmpdir(), 'home-theme-out'),
  '--module', 'esnext', '--target', 'es2020', '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig'],
  { stdio: 'inherit' });
const { dominantColor, softButtonVars, aiThemeVars, APP_THEMES, normalizeAppTheme } = await import(pathToFileURL(path.join(os.tmpdir(), 'home-theme-out', 'appTheme.js')).href);
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } };
// 红色像素主色
const px = new Uint8ClampedArray(48 * 48 * 4);
for (let i = 0; i < px.length; i += 4) { px[i] = 220; px[i + 1] = 60; px[i + 2] = 80; px[i + 3] = 255; }
const dom = dominantColor(px);
check(dom && dom[0] > 180 && dom[1] < 100, '主色提取红');
check(dominantColor(new Uint8ClampedArray(400)) === null, '无饱和像素回 null');
const vars = softButtonVars(dom);
check(vars['--btn-bg'] && vars['--btn-fg'] === '#ffffff', '柔和按钮变量生成');
check(Object.keys(softButtonVars(null)).length === 0, 'null 主色不设变量');
const views = readFileSync('src/components/Views.tsx', 'utf8');
check(views.includes('homePart') && views.includes('lyrova-home-cache'), '首页分段+本地缓存');
check(views.includes('已刷新') && views.includes('spin-icon'), '刷新反馈+转圈');
check(views.includes('lastHomePlaylistEntryAt') && views.includes("part === 'playlists' && rotatePlaylists"), '进主页推荐歌单后台换下一批（2分钟内返回不换）');
check(!views.includes("if (loading) return"), '不再整页 loading 白等');
const css = readFileSync('src/index.css', 'utf8');
check(css.includes('--btn-bg:#7d8fd0') && css.includes('--btn-bg:#f2a9c4') && css.includes('--btn-bg:#8fae9b') && css.includes('--btn-bg:#e8e8ea'), '四主题柔和按钮色 107-110');
const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('dominantColor') && app.includes('sampleBgColor'), '自定义取背景主色');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fs.includes('uploadFullscreenBg') && fs.includes('fs-custom-bg'), '全屏背景上传+渲染');
check(fs.includes('透明度滑杆') && fs.includes('装饰仍叠'), '背景与透明度/装饰关系说明');
check(views.includes('全屏歌词背景'), '设置页全屏背景入口');
check(APP_THEMES.some((x) => x.value === 'ai-cover') && normalizeAppTheme('ai-cover') === 'ai-cover', 'AI主题在主题菜单');
const ai = aiThemeVars(dom);
check(ai['--ai-bg1'] && ai['--ai-accent'] && ai['--btn-bg'], 'AI主题封面取色生成整套配色');
check(Object.keys(aiThemeVars(null)).length === 0, 'AI主题无封面不设变量');
check(app.includes('aiThemeVars') && app.includes("appTheme !== 'ai-cover'"), 'AI主题切歌跟随封面');
check(views.includes('LocalMusicView') && views.includes('webkitdirectory'), '本地导入文件/文件夹');
check(views.includes('ModsLanSection') && views.includes('局域网同步'), '模组+局域网设置区块');
check(app.includes('lanCommands') && app.includes('lanPushState'), '局域网状态推送+命令执行');
const login = readFileSync('src/components/LoginModal.tsx', 'utf8');
check(login.includes('login131') && login.includes('选择登录方式') && login.includes('凭据只存本机'), '登录页131版式');
check(css.includes('.login131-side') && css.includes('var(--btn-bg'), '登录页颜色随主题变量');
check(login.includes('netease') && login.includes('QQ音乐') && login.includes('platformQR'), '三平台同时登录入口');
check(css.includes('.app > .main { grid-column: 2; grid-row: 2; overflow-y: auto; overflow-anchor: none; padding: 24px 28px 16px; background: transparent; scrollbar-width: none; }'), '主页无黑框底、滚动栏隐藏');
check(css.includes('.app > .main::-webkit-scrollbar { width: 0;'), '主页 WebKit 滚动栏隐藏');
if (failures) process.exit(1);
console.log('test-home-theme ok');
