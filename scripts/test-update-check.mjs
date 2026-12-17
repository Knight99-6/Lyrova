// 检查更新纯逻辑测试：版本比较、Release 解析、同版覆盖
// 安装包检测、自动检查开关与每日限频、失败明说。
// 403 修复：先走 sidecar 抓发布页（不吃 GitHub API 限流），
// sidecar 拿不到才回退 API，API 限流明说恢复时间；基线
// 格式换家（旧无前缀/api:/sha256:）不误报覆盖。
// 跑法：node scripts/test-update-check.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/updateCheck.ts',
  '--outDir', path.join(os.tmpdir(), 'update-check-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
  // updateCheck 动态引 api.ts（sidecarBase），api.ts 用 import.meta.env
  '--types', 'vite/client',
], { stdio: 'inherit' });

const {
  AUTO_UPDATE_KEY, CURRENT_VERSION, UPDATE_API_URL, UPDATE_STATE_KEY,
  autoUpdateEnabled, checkForUpdate, compareVersion, parseRelease,
  parseSidecarUpdate, shouldAutoCheck,
} = await import(pathToFileURL(path.join(os.tmpdir(), 'update-check-out', 'updateCheck.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.log('FAIL', msg); }
}

check(UPDATE_API_URL === 'https://api.github.com/repos/Knight99-6/Lyrova/releases/latest', 'API兜底从GitHub Release查');
check(compareVersion('0.2.0', '0.1.0') > 0 && compareVersion('v0.1.0', '0.1.0') === 0 && compareVersion('0.1.0', '0.2.0') < 0, '版本比较');

const release = (tag, stamp, size) => ({
  tag_name: tag, html_url: 'https://github.com/Knight99-6/Lyrova/releases/tag/' + tag,
  assets: [{ name: 'Lyrova_0.1.0_x64-setup.exe', browser_download_url: 'https://example.invalid/setup.exe', updated_at: stamp, size }],
});
const info = parseRelease(release('v0.1.0', '2026-12-17T00:00:00Z', 100));
check(info.version === '0.1.0' && info.downloadUrl.endsWith('setup.exe') && info.assetStamp === 'api:2026-12-17T00:00:00Z|100', 'Release解析取exe');
check(parseRelease(null) === null && parseRelease({}) === null, '坏数据不崩');

const sidecarInfo = parseSidecarUpdate({ ok: true, data: {
  version: '0.2.0', page_url: 'https://github.com/Knight99-6/Lyrova/releases/tag/v0.2.0',
  download_url: 'https://example.invalid/setup.exe', asset_stamp: 'sha256:abc',
} });
check(sidecarInfo.version === '0.2.0' && sidecarInfo.assetStamp === 'sha256:abc', 'sidecar信封解析');
check(parseSidecarUpdate(null) === null && parseSidecarUpdate({ ok: false }) === null, 'sidecar坏数据不崩');

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
const base = async () => 'http://127.0.0.1:17890';
// sidecar 通：只打 sidecar，API 一律 599 证明没走 API
const sidecarFetch = (version, stamp) => async (url) => url.includes('/api/update-check')
  ? { ok: true, status: 200, json: async () => ({ ok: true, data: {
      version, page_url: 'https://github.com/Knight99-6/Lyrova/releases/tag/v' + version,
      download_url: 'https://example.invalid/setup.exe', asset_stamp: stamp } }) }
  : { ok: false, status: 599, json: async () => ({}) };
// sidecar 不通：回退 API
const apiFetch = (json, ok = true, status = 200, headers = undefined) => async (url) => url.includes('api.github.com')
  ? { ok, status, headers, json: async () => json }
  : { ok: false, status: 502, json: async () => ({}) };

// sidecar 路：首次同版只记基线不误报
let st = mem();
let r = await checkForUpdate(sidecarFetch(CURRENT_VERSION, 'sha256:aaa'), st, 1000, base);
check(r.kind === 'latest', 'sidecar首次同版不误报');
// 同版安装包 sha256 变了：报覆盖更新
r = await checkForUpdate(sidecarFetch(CURRENT_VERSION, 'sha256:bbb'), st, 2000, base);
check(r.kind === 'update' && r.reason === 'repacked', 'sidecar同版覆盖报更新');
// 新版号：报更新
r = await checkForUpdate(sidecarFetch('9.9.9', 'sha256:ccc'), mem(), 3000, base);
check(r.kind === 'update' && r.reason === 'version', 'sidecar新版号报更新');
// 旧版无前缀基线切到 sha256 基线：只重置不误报
st = mem();
st.setItem(UPDATE_STATE_KEY, JSON.stringify({ lastCheckAt: 0, assetStamp: '2026-12-17T00:00:00Z|100' }));
r = await checkForUpdate(sidecarFetch(CURRENT_VERSION, 'sha256:aaa'), st, 4000, base);
check(r.kind === 'latest', '基线格式换家不误报覆盖');

// API 兜底路：sidecar 不通时照样查得到
st = mem();
r = await checkForUpdate(apiFetch(release('v' + CURRENT_VERSION, 't1', 100)), st, 5000, base);
check(r.kind === 'latest', 'API兜底首次同版不误报');
r = await checkForUpdate(apiFetch(release('v' + CURRENT_VERSION, 't2', 200)), st, 6000, base);
check(r.kind === 'update' && r.reason === 'repacked', 'API兜底同版覆盖报更新');

// 失败明说：断网、API 限流带恢复时间
r = await checkForUpdate(async () => { throw new Error('net'); }, mem(), 7000, base);
check(r.kind === 'error' && r.message.includes('连不上'), '断网明说');
const resetHeaders = { get: (k) => (k === 'x-ratelimit-reset' ? String(Math.floor(Date.now() / 1000) + 1800) : null) };
r = await checkForUpdate(apiFetch({}, false, 403, resetHeaders), mem(), 8000, base);
check(r.kind === 'error' && r.message.includes('限流') && r.message.includes('403') && r.message.includes('恢复'), 'API限流明说恢复时间');
r = await checkForUpdate(apiFetch({}, false, 500), mem(), 9000, base);
check(r.kind === 'error' && r.message.includes('500'), 'GitHub其他错误明说');

// 自动检查：默认开、关了不查、每天最多一次
st = mem();
check(autoUpdateEnabled(st) && shouldAutoCheck(st, 10_000 + 25 * 3600_000), '自动检查默认开');
st.setItem(AUTO_UPDATE_KEY, 'off');
check(!shouldAutoCheck(st, 10_000 + 25 * 3600_000), '关了不自动查');
st = mem();
st.setItem(UPDATE_STATE_KEY, JSON.stringify({ lastCheckAt: 10_000, assetStamp: 'x' }));
check(!shouldAutoCheck(st, 10_000 + 3600_000), '一天内不重复查');
check(shouldAutoCheck(st, 10_000 + 25 * 3600_000), '隔天再查');

// 接线断言
const views = readFileSync('src/components/Views.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
const conf = readFileSync('src-tauri/tauri.conf.json', 'utf8');
const updateCheckSrc = readFileSync('src/lib/updateCheck.ts', 'utf8');
const sidecarUpdate = readFileSync('sidecar/update_check.go', 'utf8');
const serverGo = readFileSync('sidecar/server.go', 'utf8');
check(views.includes('检查更新') && views.includes('自动检查更新') && views.includes('下载新版安装包'), '设置页按钮开关下载');
check(app.includes('shouldAutoCheck') && app.includes('有新版'), '启动自动查横幅提示');
check(conf.includes('https://api.github.com'), 'CSP放行GitHub API');
check(updateCheckSrc.includes('/api/update-check'), '前端先走sidecar查更新');
check(sidecarUpdate.includes('expanded_assets') && sidecarUpdate.includes('releases/latest'), 'sidecar抓发布页不走API');
check(serverGo.includes('"/api/update-check"'), 'sidecar路由注册');

console.log(failures ? `${failures} FAIL` : 'update-check OK');
process.exit(failures ? 1 : 0);
