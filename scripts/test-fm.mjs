// 私人 FM 无限连播纯逻辑测试：去重窗口（旧歌可循环回来）、
// 重试退避、兜底循环批次 + 接线断言（来源存档/常驻续拉）。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/fm.ts',
  '--outDir', path.join(os.tmpdir(), 'fm-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { FM_REFILL_REMAINING, FM_RECENT_EXCLUDE, FM_HISTORY_KEEP, FM_SEEN_KEEP, FM_FETCH_BATCHES, FM_TARGET_FRESH, FM_MODES, fmSongKeys, mergeFmSeen, parseFmSeen, pickFmFallback, selectFmFresh, fmRetryDelayMs, recycleFmBatch } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'fm-out', 'fm.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}
const song = (id, name = id, artist = '歌手') => ({ id, name, artist });
const ids = (list) => list.map((s) => s.id).join(',');

// 队列 30 首、播到第 25 首（index 24），剩余 5。
const queue = Array.from({ length: 30 }, (_, i) => song(`s${i}`));
check(FM_REFILL_REMAINING === 4 && FM_HISTORY_KEEP === 20, '续拉阈值与历史保留定版');
// 接口回：最早的 s0（可循环）、最近播过的 s20（挡）、
// 当前 s24（挡）、待播 s27（挡）、全新 n1、批内重复 n1。
const fresh = selectFmFresh([song('s0'), song('s20'), song('s24'), song('s27'), song('n1'), song('n1')], queue, 24);
check(ids(fresh) === 's0,n1', `旧歌可循环、最近/当前/待播挡住、批内去重: ${ids(fresh)}`);
// 最近窗口边界：index-FM_RECENT_EXCLUDE 之前放行，之内挡住。
const edge = selectFmFresh([song(`s${24 - FM_RECENT_EXCLUDE - 1}`), song(`s${24 - FM_RECENT_EXCLUDE}`)], queue, 24);
check(ids(edge) === `s${24 - FM_RECENT_EXCLUDE - 1}`, '最近窗口边界');
// 队列还短时全部挡住（首批重复返回不重复入队）。
check(selectFmFresh(queue.slice(0, 5), queue.slice(0, 5), 0).length === 0, '短队列重复全挡');
// 空 id 不入队。
check(selectFmFresh([{ id: '' }, song('n2')], queue, 24).length === 1, '空 id 过滤');

// 扩池定版：四批轮换模式、目标 24 首、已播记忆 300 键。
check(FM_FETCH_BATCHES === 4 && FM_TARGET_FRESH === 24 && FM_SEEN_KEEP === 300
  && FM_MODES.join(',') === 'normal,small,peak,normal', '扩池批次/目标/记忆定版');
// 已播记忆挡旧歌：s0 在记忆里就不再循环回来。
const seen0 = mergeFmSeen([], [song('s0')]);
check(ids(selectFmFresh([song('s0'), song('n9')], queue, 24, seen0)) === 'n9', '已播记忆挡旧歌');
// 同歌换 hash（异版）靠歌名|歌手挡；同名不同歌手放行。
const seenA = mergeFmSeen([], [song('h1', '晴天', '周杰伦')]);
check(selectFmFresh([song('h2', '晴 天', '周杰伦')], [], 0, seenA).length === 0, '同歌异 hash 挡住');
check(selectFmFresh([song('h3', '晴天', '别人')], [], 0, seenA).length === 1, '同名不同歌手放行');
check(fmSongKeys(song('h1', '晴天', '周杰伦')).length === 2, '双键');
// 记忆合并：重记挪队尾、超 cap 裁最旧。
const merged = mergeFmSeen(['id:a', 'id:b'], [song('a')], 3);
check(merged.join(',') === 'id:b,id:a,na:a|歌手', `记忆重记挪尾: ${merged}`);
check(mergeFmSeen(Array.from({ length: 400 }, (_, i) => `id:x${i}`), []).length === 300, '记忆裁到 300');
// 存档解析坏数据回空。
check(parseFmSeen('坏的').length === 0 && parseFmSeen('["id:a",1]').join(',') === 'id:a', '记忆存档解析');
// 回炉挑最久没播：seen 里越靠前越久，当前/待播仍挡。
const seenAge = mergeFmSeen([], [song('old'), song('mid'), song('new')]);
check(ids(pickFmFallback([song('new'), song('old'), song('mid')], [], 0, seenAge)) === 'old,mid,new', '回炉最久没播优先');
check(pickFmFallback([song('s24'), song('s27')], queue, 24, seenAge).length === 0, '回炉仍挡当前待播');

// 重试退避 5/10/20/30 封顶，负数按 0。
check(fmRetryDelayMs(0) === 5000 && fmRetryDelayMs(1) === 10000
  && fmRetryDelayMs(2) === 20000 && fmRetryDelayMs(3) === 30000
  && fmRetryDelayMs(99) === 30000 && fmRetryDelayMs(-1) === 5000, '重试退避封顶');

// 兜底循环：最早一批、排除当前、最多 5 首。
check(ids(recycleFmBatch(queue, 29)) === 's0,s1,s2,s3,s4', '兜底循环最早一批');
check(ids(recycleFmBatch(queue.slice(0, 3), 2)) === 's0,s1', '兜底排除当前歌');
check(recycleFmBatch([song('only')], 0).length === 0, '只有一首不兜底打转');

// 接线断言：来源标记/存档/常驻挂载/重试与兜底都在。
const views = readFileSync('src/components/Views.tsx', 'utf8');
check(views.includes("p.queueSource === 'fm'"), 'FM 活跃按队列来源判定');
check((views.match(/source: 'fm'/g) || []).length >= 4, 'FM 入口都带 source');
check(views.includes('scheduleRetry') && views.includes('fmRetryDelayMs'), '续拉失败退避重试');
check(views.includes('recycleFmBatch') && views.includes("p.sleep.mode !== 'off'"), '播到尾兜底循环且尊重睡眠定时');
check(views.includes('appendQueue(fresh, FM_HISTORY_KEEP)'), '续拉入队裁历史');
check(views.includes('fetchFmExpanded') && views.includes('FM_MODES[i % FM_MODES.length]')
  && views.includes("i === 0 && !curSeed ? 'login' : 'play'"), '扩池多批轮换模式首批 login');
check(views.includes('FM_SEEN_STORAGE_KEY') && views.includes('parseFmSeen') && views.includes('rememberFm'), '已播记忆持久化接线');
check(views.includes('pickFmFallback(returned'), '拉不到全新歌最久没播回炉');
check(!views.includes('stalledForRef'), '旧的只等下一首 stall 逻辑已删');
const app = readFileSync('src/App.tsx', 'utf8');
check(app.includes('<FmView go={go} active='), 'FM 常驻挂载重启也能续拉');
check(!app.includes('fmVisited'), '不再等访问过才挂载');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('SET_QUEUE_SOURCE') && player.includes('saved.source'), '队列来源恢复');
check(player.includes('source: s.queueSource'), '队列来源存档');
const playback = readFileSync('src/lib/playbackState.ts', 'utf8');
check(playback.includes('source?: string'), '存档格式带来源字段');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-fm OK');
