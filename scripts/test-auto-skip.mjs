// 播放失败自动下一首纯逻辑测试：顺序/列表循环/单曲循环/
// 随机选歌、失败名单不跳回、全失败与连败封顶停、
// 自动播放拦截不跳。player.tsx 接线靠源码断言兜底。
// 跑法：node scripts/test-auto-skip.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/autoSkip.ts',
  'src/lib/playbackError.ts',
  '--outDir', path.join(os.tmpdir(), 'auto-skip-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const {
  AUTO_SKIP_DELAY_MS, MAX_CONSECUTIVE_FAILURES,
  autoSkipExhausted, nextAutoSkipIndex, songFailureKey,
} = await import(pathToFileURL(path.join(os.tmpdir(), 'auto-skip-out', 'autoSkip.js')).href);
const { isAutoSkippablePlaybackError } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'auto-skip-out', 'playbackError.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const keys = ['a', 'b', 'c', 'd', 'e'];
const pick = (over) => nextAutoSkipIndex({
  queueKeys: keys, index: 1, repeat: 'off', shuffle: false,
  failedKeys: new Set(['b']), ...over,
});

check(AUTO_SKIP_DELAY_MS === 1000, '失败停 1 秒看清原因再跳');
check(songFailureKey({ id: 'x', source: 'netease' }) !== songFailureKey({ id: 'x' }),
  '同 id 不同来源失败名单分开');
check(pick({}) === 2, '顺序失败跳下一首');
check(pick({ failedKeys: new Set(['b', 'c']) }) === 3, '下一首也失败过继续往后找');
check(pick({ index: 4, failedKeys: new Set(['e']) }) === null, '顺序最后一首失败停');
check(pick({ index: 4, repeat: 'all', failedKeys: new Set(['e']) }) === 0,
  '列表循环绕回队首');
check(pick({ index: 4, repeat: 'all', failedKeys: new Set(['e', 'a', 'b']) }) === 2,
  '列表循环绕回跳过失败名单');
check(pick({ repeat: 'one' }) === 2, '单曲循环失败不重播自己往后走');
check(pick({ index: 4, repeat: 'one', failedKeys: new Set(['e']) }) === null,
  '单曲循环队尾失败停不绕');
check(pick({ queueKeys: ['a'], index: 0, failedKeys: new Set(['a']) }) === null,
  '单首队列失败停');
check(pick({ queueKeys: [], index: -1, failedKeys: new Set() }) === null, '空队列停');

// 全失败：名单覆盖全队列（含列表循环/随机）一律停，不死循环。
check(pick({ repeat: 'all', failedKeys: new Set(keys) }) === null, '全失败列表循环也停');
check(pick({ shuffle: true, failedKeys: new Set(keys) }) === null, '全失败随机也停');
check(autoSkipExhausted(5, 5) && !autoSkipExhausted(5, 4), '全失败判定');

// 连败封顶：超长队列/FM 续拉全坏时 20 首停。
const big = Array.from({ length: 100 }, (_, i) => `k${i}`);
const failed20 = new Set(big.slice(0, MAX_CONSECUTIVE_FAILURES));
check(MAX_CONSECUTIVE_FAILURES === 20, '连败封顶 20 首');
check(nextAutoSkipIndex({
  queueKeys: big, index: 19, repeat: 'all', shuffle: false, failedKeys: failed20,
}) === null, '连败 20 首停不再 churn');
check(autoSkipExhausted(100, 20), '连败封顶判定');

// 随机：只抽没失败过且不是当前首的。
check(pick({ shuffle: true, random: () => 0 }) === 0, '随机抽候选首个');
check(pick({ shuffle: true, failedKeys: new Set(['b', 'a', 'c', 'd']), random: () => 0 }) === 4,
  '随机只剩一首没失败过就抽它');
check(pick({ shuffle: true, failedKeys: new Set(['a', 'c', 'd', 'e']) }) === null,
  '随机其余全失败停不跳回当前');

// 错误分类：无版权/网络跳，自动播放拦截与打断不跳。
check(isAutoSkippablePlaybackError(new Error('取链失败：无版权')), '无版权自动跳');
check(isAutoSkippablePlaybackError(new TypeError('Failed to fetch')), '网络失败自动跳');
const notAllowed = new Error("play() failed because the user didn't interact");
notAllowed.name = 'NotAllowedError';
check(!isAutoSkippablePlaybackError(notAllowed), '自动播放拦截不跳（跳哪首都会被拦）');
const aborted = new Error('interrupted by a new load request');
aborted.name = 'AbortError';
check(!isAutoSkippablePlaybackError(aborted), 'AbortError 不跳');

// player.tsx 接线：最终失败三出口都走统一处理，手动动作清名单。
const player = readFileSync('src/lib/player.tsx', 'utf8').replace(/\r\n/g, '\n'); // Windows CRLF
check(player.includes('handleFinalPlaybackFailure(song, playbackErrorMessage(e, resolvedPlatform), e)'),
  '取链最终失败走自动跳');
check(player.includes('handleFinalPlaybackFailure(song, playbackErrorMessage(result.error'),
  '弱网重试用完走自动跳');
check(player.includes('handleFinalPlaybackFailure(\n            s.current,'),
  '音频 error 事件走自动跳');
check(player.includes("opts?.autoSkip === false"), '切音质失败不自动跳');
check(player.includes("sleepRef.current.mode === 'song'"), '睡眠播完当前歌不自动跳');
check(player.includes('if (!opts?.autoSkip) resetAutoSkipStreak();'),
  '手动切歌清失败名单、自动跳保留');
check(player.includes('deck.currentTime >= 10 && failedKeysRef.current.size > 0'),
  '正常播过 10 秒清失败名单');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
