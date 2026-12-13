// 我的歌单断言（2026-12-13 captain 实报歌单不对/原歌单没导入）：
// 仅网页登录后端如实报错不拿推荐歌单冒充，前端分页拉全不只第一页。
import { readFileSync } from 'node:fs';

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

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('user-playlists OK');
