// 我的歌单断言（2026-12-13 captain 实报歌单不对/原歌单没导入）：
// 仅网页登录后端如实报错不拿推荐歌单冒充，前端分页拉全不只第一页。
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const views = readFileSync('src/components/Views.tsx', 'utf8');
const kugou = readFileSync('sidecar/kugou.go', 'utf8');

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(kugou.includes('user playlists blocked'), '缺 App 三件套时拦截并记日志');
check(kugou.includes('公开接口返回的是推荐歌单'), '报错写明公开接口是推荐歌单不是你的');
check(views.includes('api.userPlaylists(page, 50)'), '我的歌单分页拉取 50/页');
check(views.includes('r.playlists.length < 50'), '拉到短页才停，不只第一页');
check(views.includes('扫码补登录'), '仅网页登录时有扫码补登录入口');
const api = readFileSync('src/lib/api.ts', 'utf8');
const server = readFileSync('sidecar/server.go', 'utf8');
const cache = readFileSync('sidecar/cache.go', 'utf8');
check(api.includes('/api/platforms/playlists'), '前端有其他平台歌单接口');
check(views.includes('PLATFORM_PLAYLIST_SECTIONS'), '我的音乐有其他平台歌单区');
check(views.includes('platform: sec.platform'), '平台歌单打开带平台参数');
const multi = readFileSync('sidecar/multi.go', 'utf8');
check(server.includes('resolveAcrossPlatforms') && multi.includes('resolvePlatformSong'),
  '全平台竞速取链（不搞酷狗/来源优先，有版权权益优先音质次之）');
check(cache.includes('cacheDownloadDelay'), '缓存下载延迟让路播放流');
check(!kugou.includes('resolveViaTracker(ctxTracker'), 'tracker 死路已砍');
// 歌单封面全坏（2026-12-13 captain 截图）：封面代理白名单
// 只放酷狗，网易云/QQ 图床被 403 成破图；空封面歌单补首歌封面。
check(server.includes('music.126.net') && server.includes('gtimg.cn'), '封面白名单放行网易云/QQ图床');
check(server.includes('fillEmptyPlaylistCovers'), '空封面歌单拿首歌封面补');
check(views.includes('onError={() => setSrc(\'\')}'), '封面加载失败回退占位不显破图');

// 导入合并（第 2 项）+ 补播失败原因面板（第 6 项）接线。
const localPlaylist = readFileSync('sidecar/local_playlist.go', 'utf8');
check(localPlaylist.includes('json:"target_id"') && localPlaylist.includes('"merged": merged'),
  'sidecar 导入支持 target_id 合并并回 merged');
check(api.includes('targetId?: string | number') && api.includes('target_id: targetId'),
  'api.importLocalPlaylist 带 targetId 合并参数');
const fallbackReport = readFileSync('sidecar/fallback_report.go', 'utf8');
check(server.includes('/api/fallback/last') && fallbackReport.includes('not_logged_in'),
  'sidecar 记录最近补播报告且未登录明说');
const errorBanner = readFileSync('src/components/ErrorBanner.tsx', 'utf8');
check(errorBanner.includes('lastFallbackReport') && errorBanner.includes('category_label'),
  'ErrorBanner 展示各平台补播失败原因');

// api.ts 纯逻辑：报告防串歌 + 导入合并请求体带 target_id。
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/api.ts', 'src/vite-env.d.ts',
  '--outDir', path.join(os.tmpdir(), 'api-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const apiMod = await import(pathToFileURL(path.join(os.tmpdir(), 'api-out', 'api.js')).href);
const now = Date.now();
const rep = {
  song_id: 's1', ok: false, at: Math.floor(now / 1000),
  attempts: [{ platform: 'qq', platform_name: 'QQ音乐', kind: 'search', ok: false, category: 'version_mismatch', category_label: '版本不符（没找到同版）', reason: 'QQ音乐没找到同版歌曲' }],
};
check(apiMod.fallbackReportMatches(rep, 's1', now) === true, '当前歌失败报告展示');
check(apiMod.fallbackReportMatches(rep, 'other', now) === false, '别首歌报告不串');
check(apiMod.fallbackReportMatches({ ...rep, ok: true }, 's1', now) === false, '成功报告不展示');
check(apiMod.fallbackReportMatches({ ...rep, at: Math.floor(now / 1000) - 3600 }, 's1', now) === false, '过期报告不展示');
let lastBody = null;
globalThis.fetch = async (url, init) => {
  lastBody = JSON.parse(init.body);
  return {
    ok: true, status: 200,
    text: async () => JSON.stringify({ ok: true, data: { ok: true, id: 7, name: '合集', added: 1, duplicates: 2, skipped: 0, total: 3, merged: true, target_id: 7 } }),
  };
};
const merged = await apiMod.api.importLocalPlaylist('qq', '123', 'QQ歌单', '7');
check(lastBody.target_id === '7' && merged.merged === true && merged.duplicates === 2,
  '合并导入请求带 target_id 且回计数');
await apiMod.api.importLocalPlaylist('qq', '123', 'QQ歌单');
check(!('target_id' in lastBody), '不带 targetId 不发 target_id（新建原路）');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('user-playlists OK');
