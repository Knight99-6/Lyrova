// 不感兴趣黑名单纯逻辑测试：记录/过滤/歌手降序与封禁/往返。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/disliked.ts', 'src/lib/types.ts', 'src/lib/desktopLyricStyle.ts',
  '--outDir', path.join(os.tmpdir(), 'disliked-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { emptyDisliked, addDislike, filterRecommended, filterDislikedSongs, parseDisliked, serializeDisliked, isDislikedSong } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'disliked-out', 'disliked.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}
const song = (id, artist) => ({ id, artist });

let store = emptyDisliked();
store = addDislike(store, song('a1', '歌手甲'));
check(isDislikedSong(store, song('a1', '歌手甲')), '标过的歌记下');
check(store.artists['歌手甲'] === 1, '歌手次数 1');
// 同一首重复点不重复计歌手。
store = addDislike(store, song('a1', '歌手甲'));
check(store.artists['歌手甲'] === 1 && store.songs.length === 1, '重复点不重复计');

const list = [song('a2', '歌手甲'), song('b1', '歌手乙'), song('a1', '歌手甲'), song('c1', '歌手丙')];
const filtered = filterRecommended(list, store);
check(filtered.map((s) => s.id).join(',') === 'b1,c1,a2', '标过的歌过滤、同歌手 1 次降队尾');

// 同歌手标第二首 -> 该歌手全过滤。
store = addDislike(store, song('a2', '歌手甲'));
check(store.artists['歌手甲'] === 2, '歌手次数 2');
check(filterRecommended(list, store).map((s) => s.id).join(',') === 'b1,c1', '同歌手 2 次全过滤');
// 歌手名大小写/空格归一。
let store2 = addDislike(emptyDisliked(), song('x1', '  Adele '));
store2 = addDislike(store2, song('x2', 'adele'));
check(filterRecommended([song('x3', 'ADELE'), song('y1', '别人')], store2).length === 1, '歌手名归一封禁');
// 空黑名单原样返回；无歌手只记歌。
check(filterRecommended(list, emptyDisliked()) === list, '空黑名单不过滤');
const noArtist = addDislike(emptyDisliked(), song('n1', ''));
check(noArtist.songs.length === 1 && Object.keys(noArtist.artists).length === 0, '无歌手只记歌');
// 序列化往返 + 脏数据回空。
const round = parseDisliked(serializeDisliked(store));
check(round.songs.join(',') === store.songs.join(',') && round.artists['歌手甲'] === 2, '存取往返');
check(parseDisliked('not json').songs.length === 0, '脏 JSON 回空');
check(parseDisliked(undefined).songs.length === 0, '缺失回空');
check(parseDisliked('{"songs":[1,"ok"],"artists":{"甲":"x"}}').songs.join(',') === 'ok', '脏字段过滤');

// 显式浏览列表只过滤标过的这首，不连带歌手（captain 定
// 都加上：搜索/歌单/收藏等点不感兴趣只消失这首，同歌手
// 其他歌照常显示，数据不删）。
const exactStore = addDislike(addDislike(emptyDisliked(), song('a1', '歌手甲')), song('a2', '歌手甲'));
check(filterDislikedSongs(list, exactStore).map((x) => x.id).join(',') === 'b1,c1',
  '显式列表过滤标过的歌');
const oneStore = addDislike(emptyDisliked(), song('a1', '歌手甲'));
check(filterDislikedSongs(list, oneStore).map((x) => x.id).join(',') === 'a2,b1,c1',
  '显式列表不连带同歌手其他歌');
check(filterDislikedSongs(list, emptyDisliked()) === list, '空黑名单显式列表不过滤');

// 接线断言：所有歌曲行默认按钮、各列表过滤、队列面板、
// FM garbage 上报保留、续拉过滤、移出队列跳过当前、
// 设置白名单。
const views = readFileSync('src/components/Views.tsx', 'utf8');
check((views.match(/onDislike/g) || []).length >= 4, '每日/FM/首页热门都有不感兴趣入口');
check(views.includes('else { markDisliked(song); p.removeFromQueue(song.id); }'),
  'SongRow 默认不感兴趣：记黑名单+移出队列（所有歌曲行都有按钮）');
check(!views.includes('{onDislike && ('), '不感兴趣按钮不再只在传 onDislike 时出现');
check((views.match(/filterDislikedSongs/g) || []).length >= 9,
  '搜索/歌单专辑榜单/歌手/收藏/历史/已缓存/本地音乐/本地歌单都过滤标过的歌');
check(views.includes('const visible = filterRecommended(songs, disliked);'),
  '相似歌曲按推荐过滤');
const queuePanel = readFileSync('src/components/QueuePanel.tsx', 'utf8');
check(queuePanel.includes('pb-queue-dislike') && queuePanel.includes('markDisliked(s)')
  && queuePanel.includes('p.removeFromQueue(s.id)'),
  '播放列表面板每首都有不感兴趣（播放栏+全屏共用）');
const storeSrc = readFileSync('src/lib/dislikedStore.ts', 'utf8');
check(storeSrc.includes('disliked_songs: serializeDisliked'), '黑名单存设置表（共享 store）');
check(views.includes('不感兴趣：移除'), '按钮文案不感兴趣');
check(queuePanel.includes('AddToPlaylistButton') && queuePanel.includes('DownloadButton')
  && queuePanel.includes('toggleFavorite'),
  '播放列表每首有歌曲行功能按钮（加歌单/下载/收藏）');
check(views.includes('只存在这台电脑，不同步到任何平台账号'), '本地歌单提示改准确');
check(views.includes("fmBody('garbage'"), 'FM 当前歌走酷狗 garbage 上报');
check(views.includes('selectFmByStyle(list') && views.includes('filterRecommended(') && views.includes('getDislikedCache()'), 'FM 续拉/换歌过滤黑名单');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('removeFromQueue'), '移出队列/跳过当前在 player');
const server = readFileSync('sidecar/server.go', 'utf8');
check(server.includes('"disliked_songs"'), 'sidecar 白名单放行黑名单键');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-disliked OK');
