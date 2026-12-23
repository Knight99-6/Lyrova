// 无缝淡变 + 弱网重试纯逻辑测试：斜坡曲线、下一首判定、
// 预载时机、重试退避、MediaError/取链错误分类。
// 跑法：node scripts/test-crossfade.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/crossfade.ts',
  'src/lib/playbackError.ts',
  '--outDir', path.join(os.tmpdir(), 'crossfade-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const {
  normalizeCrossfadeSeconds, crossfadeGains, nextAutoIndex,
  shouldPreload, fadeDurationSeconds, effectiveFadeSeconds, retryDelayMs,
  shouldRetryPlayback, MAX_PLAYBACK_RETRIES, PRELOAD_LEAD_SECONDS,
  bufferingStalled, BUFFERING_STALL_MS,
} = await import(pathToFileURL(path.join(os.tmpdir(), 'crossfade-out', 'crossfade.js')).href);
const { mediaErrorKind, isRetryableMediaError, isRetryablePlaybackError } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'crossfade-out', 'playbackError.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

// 设置归一化：默认关，非法按关，过大封顶。
check(normalizeCrossfadeSeconds(undefined) === 0, '未设置默认 0 关');
check(normalizeCrossfadeSeconds('0') === 0, '字符串 0 关');
check(normalizeCrossfadeSeconds('5') === 5, '字符串 5 秒');
check(normalizeCrossfadeSeconds(3) === 3, '数字 3 秒');
check(normalizeCrossfadeSeconds('-2') === 0, '负数按关');
check(normalizeCrossfadeSeconds('abc') === 0, '非法字符串按关');
check(normalizeCrossfadeSeconds('999') === 20, '过大封顶 20 秒');

// 等功率斜坡：端点、功率守恒、越界钳制。
check(near(crossfadeGains(0).out, 1) && near(crossfadeGains(0).inn, 0), '斜坡起点旧 1 新 0');
check(near(crossfadeGains(1).out, 0) && near(crossfadeGains(1).inn, 1), '斜坡终点旧 0 新 1');
for (const p of [0.25, 0.5, 0.75]) {
  const g = crossfadeGains(p);
  check(near(g.out ** 2 + g.inn ** 2, 1), `斜坡 ${p} 功率守恒`);
}
check(crossfadeGains(0.5).out > 0.7 && crossfadeGains(0.5).inn > 0.7, '中点两路都约 0.707 不凹陷');
check(near(crossfadeGains(-1).out, 1) && near(crossfadeGains(2).inn, 1), '斜坡进度越界钳制');
check(near(crossfadeGains(NaN).out, 1), '斜坡 NaN 按起点');

// 下一首判定：顺序/列表循环/单曲循环/随机抽定/单首队列。
const seq = (over) => nextAutoIndex({ queueLength: 5, index: 2, repeat: 'off', shuffle: false, ...over });
check(seq({}) === 3, '顺序下一首');
check(seq({ index: 4 }) === null, '顺序最后一首 repeat=off 无下一首');
check(seq({ index: 4, repeat: 'all' }) === 0, '列表循环最后一首回第一首');
check(seq({ repeat: 'one' }) === null, '单曲循环不自淡变');
check(seq({ queueLength: 1, index: 0, repeat: 'all' }) === null, '单首队列不自淡变');
check(seq({ queueLength: 0, index: -1 }) === null, '空队列无下一首');
check(seq({ shuffle: true, random: () => 0 }) === 0, '随机抽定注入值');
check(seq({ shuffle: true, random: () => 0.99 }) === 4, '随机抽到末首');
{
  // 先抽到当前首（2/5=0.4）再抽到 0：重抽避开当前首。
  const draws = [0.4, 0];
  check(seq({ shuffle: true, random: () => draws.shift() }) === 0, '随机抽到当前首重抽');
  check(seq({ shuffle: true, random: () => 0.4 }) === 3, '随机退化序列顺移一首不死循环');
}

// 预载时机：剩余 crossfade+提前量内才预载，各开关都拦。
const pre = (over) => shouldPreload({
  crossfadeSeconds: 5, playing: true, loading: false,
  duration: 200, currentTime: 200 - 5 - PRELOAD_LEAD_SECONDS,
  sleepSong: false, hasNext: true, ...over,
});
check(pre({}) === true, '剩余恰为淡变+提前量开始预载');
check(pre({ currentTime: 100 }) === false, '还早不预载');
check(pre({ crossfadeSeconds: 0, currentTime: 199 }) === true, '淡变关也提前缓存下一首');
check(pre({ crossfadeSeconds: 0, currentTime: 200 - 46 }) === false, '剩余超过45秒不预取不抢带宽');
check(pre({ crossfadeSeconds: 0, currentTime: 200 - 45 }) === true, '剩余45秒开始预取');
check(pre({ playing: false }) === false, '暂停不预载');
check(pre({ loading: true }) === false, '加载中不预载');
check(pre({ sleepSong: true }) === false, '睡眠播完当前歌不预载');
check(pre({ hasNext: false }) === false, '无下一首不预载');
check(pre({ duration: 0, currentTime: 0 }) === false, '时长未知不预载');
check(pre({ currentTime: 200 }) === false, '已播完不预载');

// 淡变时长：按剩余缩短，剩余太小硬切。
check(fadeDurationSeconds(5, 30) === 5, '剩余充足按设定淡变');
check(fadeDurationSeconds(5, 2) === 2, 'seek 进淡变窗按剩余缩短');
check(fadeDurationSeconds(5, 0.2) === 0, '剩余太小硬切');
check(fadeDurationSeconds(0, 30) === 0, '淡变关时长 0');
check(effectiveFadeSeconds(5, 200) === 5, '长歌有效淡变按设定');
check(effectiveFadeSeconds(10, 12) === 6, '短歌有效淡变封顶半首');
check(effectiveFadeSeconds(5, 0) === 5, '时长未知按设定');
check(effectiveFadeSeconds(0, 200) === 0, '淡变关有效时长 0');

// 重试退避：1s/2s/4s，限 3 次。
check(retryDelayMs(0) === 1000 && retryDelayMs(1) === 2000 && retryDelayMs(2) === 4000, '退避 1/2/4 秒');
check(retryDelayMs(99) === 8000, '退避封顶 8 秒');
check(MAX_PLAYBACK_RETRIES === 3, '最多重试 3 次');
check(shouldRetryPlayback(0) && shouldRetryPlayback(2) && !shouldRetryPlayback(3), '重试次数判定');

// MediaError 分类：网络/链接失效重试，解码/打断不重试。
check(mediaErrorKind(2) === 'network' && isRetryableMediaError(2), 'NETWORK 可重试');
check(mediaErrorKind(4) === 'unsupported' && isRetryableMediaError(4), '链接失效(unsupported)可重试');
check(mediaErrorKind(3) === 'decode' && !isRetryableMediaError(3), 'DECODE 不重试');
check(mediaErrorKind(1) === 'aborted' && !isRetryableMediaError(1), 'ABORTED 不重试');
check(mediaErrorKind(null) === 'unknown' && !isRetryableMediaError(undefined), '未知错误不重试');

// 取链错误分类：网络/链接失效重试，业务中文/拦截/打断不重试。
check(isRetryablePlaybackError(new TypeError('Failed to fetch')), 'fetch 网络失败可重试');
const notSupported = new Error('The element has no supported sources.');
notSupported.name = 'NotSupportedError';
check(isRetryablePlaybackError(notSupported), 'NotSupportedError 可重试');
const aborted = new Error('The play() request was interrupted by a new load request.');
aborted.name = 'AbortError';
check(!isRetryablePlaybackError(aborted), 'AbortError 不重试');
const notAllowed = new Error("play() failed because the user didn't interact");
notAllowed.name = 'NotAllowedError';
check(!isRetryablePlaybackError(notAllowed), 'NotAllowedError 不重试');
check(!isRetryablePlaybackError(new Error('取链失败：无版权')), 'sidecar 中文业务错误不重试');
check(!isRetryablePlaybackError(null) && !isRetryablePlaybackError('network'), '非错误对象不重试');

// 缓冲看门狗：12 秒无进展判定卡死，进度推进重置计时。
check(BUFFERING_STALL_MS === 12000, '缓冲卡死阈值 12 秒');
check(!bufferingStalled(1000, 1000, 1000 + 11999), '缓冲未满 12 秒不判定');
check(bufferingStalled(1000, 1000, 1000 + 12000), '缓冲满 12 秒无进展判定卡死');
check(!bufferingStalled(1000, 10000, 1000 + 12000), '进度刚推进不判定');
check(bufferingStalled(1000, 10000, 10000 + 12000), '推进后又停 12 秒判定');
check(!bufferingStalled(0, 0, 999999), '未进入缓冲不判定');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
