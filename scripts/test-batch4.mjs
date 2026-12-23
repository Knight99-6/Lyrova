// 队列第 4 批（最后一批）测试：歌词接龙判分/选题、
// 专注计时状态机、歌曲故事卡名单解析/本地缓存 +
// 各入口接线断言。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const outDir = path.join(os.tmpdir(), 'batch4-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/batch4.ts',
  '--outDir', outDir,
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const b4 = await import(pathToFileURL(path.join(outDir, 'batch4.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// ---- 1 歌词接龙判分 ----
check(b4.normalizeGuess(' 天青色，等 烟雨！ ') === '天青色等烟雨',
  '去标点空格比较');
const exact = b4.scoreRelayGuess('天青色等烟雨', '天青色，等烟雨');
check(exact.correct && exact.exact && exact.points === 20
  && exact.matched === 6 && exact.total === 6, '全对 20 分');
const half = b4.scoreRelayGuess('天青色', '天青色等烟雨');
check(half.correct && !half.exact && half.points === 10 && half.matched === 3,
  '对上一半字数算答对 10 分');
const under = b4.scoreRelayGuess('天青', '天青色等烟雨');
check(!under.correct && under.points === 0, '不到一半算答错 0 分');
const scrambled = b4.scoreRelayGuess('雨烟等色青天', '天青色等烟雨');
check(scrambled.matched < 6 && !scrambled.exact,
  '乱序不算全对（按顺序对字）');
check(b4.scoreRelayGuess('', '天青色').correct === false
  && b4.scoreRelayGuess('天', '').correct === false, '空猜/空答案不算对');
check(b4.RELAY_RULE_TEXT.includes('一半') && b4.RELAY_RULE_TEXT.includes('标点'),
  '规则文案明说一半与标点口径');

// ---- 1b 接龙选题 ----
check(JSON.stringify(b4.pickRelayQuestion(10, 3)) === '{"promptIdx":3,"targetIdx":4}',
  '当前句出题、下一句答案');
check(JSON.stringify(b4.pickRelayQuestion(10, -1)) === '{"promptIdx":0,"targetIdx":1}',
  '还没唱到第一句从头出题');
check(JSON.stringify(b4.pickRelayQuestion(10, 9)) === '{"promptIdx":0,"targetIdx":1}',
  '唱到最后一句绕回开头');
check(JSON.stringify(b4.pickRelayQuestion(10, 3, 4)) === '{"promptIdx":4,"targetIdx":5}',
  '暂停连出题：上一题答案作新题面，不重复');
check(JSON.stringify(b4.pickRelayQuestion(10, 7, 4)) === '{"promptIdx":7,"targetIdx":8}',
  '播放中已唱过上一题以当前句为准');
check(b4.pickRelayQuestion(1, 0) === null && b4.pickRelayQuestion(0, -1) === null,
  '歌词少于两句出不了题');

// ---- 2 专注计时 ----
check(b4.FOCUS_MINUTE_OPTIONS.join(',') === '25,45,60', '番茄钟三档 25/45/60');
const t0 = 1_000_000;
const run = b4.startFocus(25, t0);
check(run.status === 'running' && run.totalMs === 25 * 60000
  && b4.focusRemainingMs(run, t0 + 60000) === 24 * 60000, '开始后剩余递减');
const paused = b4.pauseFocus(run, t0 + 60000);
check(paused.status === 'paused' && paused.remainingMs === 24 * 60000
  && b4.focusRemainingMs(paused, t0 + 9999999) === 24 * 60000, '暂停后剩余冻结');
const resumed = b4.resumeFocus(paused, t0 + 120000);
check(resumed.status === 'running'
  && b4.focusRemainingMs(resumed, t0 + 120000 + 60000) === 23 * 60000, '继续后接着走');
check(b4.tickFocus(run, t0 + 1000) === run, '没到期 tick 不变');
const done = b4.tickFocus(run, t0 + 25 * 60000);
check(done.status === 'done' && done.remainingMs === 0, '到期转 done');
check(b4.pauseFocus(done, t0) === done && b4.resumeFocus(run, t0) === run,
  '状态不对的暂停/继续无操作');
check(b4.startFocus(0, t0).status === 'idle', '0 分钟不开');
check(b4.formatFocusRemaining(25 * 60000) === '25:00'
  && b4.formatFocusRemaining(61000) === '1:01'
  && b4.formatFocusRemaining(0) === '0:00', '剩余格式化 m:ss');

// ---- 3 歌曲故事卡解析 ----
const raw = [
  '[ti:晴天]', '[ar:周杰伦]',
  '[00:00.00]作词：方文山',
  '[00:01.00]作曲：周杰伦',
  '[00:02.00]编曲：林迈可',
  '[00:03.00]专辑：叶惠美',
  '[00:04.00]发行：2003-07-31',
  '[00:10.00]故事的小黄花',
  '[00:14.00]从出生那年就飘着',
].join('\n');
const story = b4.parseSongStory(raw, { album: '不该盖掉名单专辑' });
check(story.lyricist === '方文山' && story.composer === '周杰伦'
  && story.arranger === '林迈可' && story.album === '叶惠美'
  && story.year === '2003', '名单行解析作词/作曲/编曲/专辑/年份');
const both = b4.parseSongStory('[00:00.00]词曲：李荣浩\n[00:01.00]编曲：钱雷', {});
check(both.lyricist === '李荣浩' && both.composer === '李荣浩'
  && both.arranger === '钱雷', '词曲一人同时填作词作曲');
const inline = b4.parseSongStory('作词：甲 作曲：乙 编曲：丙', {});
check(inline.lyricist === '甲' && inline.composer === '乙' && inline.arranger === '丙',
  '一行连排多项逐项切');
const fallback = b4.parseSongStory('[00:10.00]只有正文歌词', {
  album: '已有专辑', extra: { publish_time: '2019-05-01' },
});
check(fallback.album === '已有专辑' && fallback.year === '2019'
  && fallback.lyricist === '' && fallback.composer === '',
  '名单没有时叠已有字段，缺的留空（UI 明说暂无）');
const bodyWord = b4.parseSongStory('[00:10.00]他说词：不算名单', {});
check(bodyWord.lyricist === '', '正文中间出现「词：」不误认名单');
check(b4.storyHasAny(story) && !b4.storyHasAny(b4.EMPTY_STORY), '有无信息判定');

// ---- 3b 故事卡本地缓存 ----
const key = b4.storyCacheKey({ id: 'abc', name: '晴天', artist: '周杰伦' });
check(key === 'id:abc'
  && b4.storyCacheKey({ name: '晴天', artist: '周杰伦' }).includes('晴天'),
  '缓存键优先歌曲 id');
let cache = b4.upsertStoryCache({}, key, story, 1000);
const roundTrip = b4.parseStoryCache(JSON.stringify(cache));
check(roundTrip[key].story.lyricist === '方文山' && roundTrip[key].savedAt === 1000,
  '缓存序列化往返');
check(Object.keys(b4.parseStoryCache('不是json')).length === 0
  && Object.keys(b4.parseStoryCache(null)).length === 0, '坏缓存当空');
for (let i = 0; i < b4.STORY_CACHE_MAX + 5; i++) {
  cache = b4.upsertStoryCache(cache, `k${i}`, story, 2000 + i);
}
check(Object.keys(cache).length === b4.STORY_CACHE_MAX && !cache[key],
  `缓存封顶 ${b4.STORY_CACHE_MAX} 首删最旧`);

// ---- 接线断言 ----
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const bar = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const player = readFileSync('src/lib/player.tsx', 'utf8');
const batch4ui = readFileSync('src/components/Batch4.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');

check(!fsx.includes("id: 'relay'") && !fsx.includes("'relay'")
  && fsx.includes("id: 'focus'") && fsx.includes("id: 'story'"),
  '接龙入口已删（captain 定多余），专注/故事卡入口保留');
check(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'colors', 'subMove', 'quality']"),
  '专注/故事卡默认收进更多，不挤顶栏');
check(fsx.includes('setStoryOpen(true)') && fsx.includes('fs-song-name'),
  '点歌名打开故事卡');
check(batch4ui.includes('退出（不影响播放）') && batch4ui.includes('RELAY_RULE_TEXT')
  && !batch4ui.includes('togglePlay') && !batch4ui.includes('p.seek'),
  '接龙退出不碰播放、面板明说规则');
check(player.includes('startFocusTimer') && player.includes('tickFocus')
  && player.includes('AudioContext') && player.includes('专注计时'),
  '专注状态在 player 上下文，结束提示音');
check(bar.includes('formatFocusRemaining') && bar.includes('FocusMenu')
  && bar.includes('专注计时结束'), '播放栏小字剩余 + 菜单 + 结束提示');
check(batch4ui.includes('FOCUS_MINUTE_OPTIONS') && batch4ui.includes('pauseFocusTimer')
  && batch4ui.includes('cancelFocusTimer'), '专注菜单三档/暂停/取消');
check(batch4ui.includes('STORY_CACHE_KEY') && batch4ui.includes('localStorage')
  && batch4ui.includes('暂无') && batch4ui.includes('api.lyric'),
  '故事卡查歌词名单 + 本地缓存 + 缺字段明说暂无');
check(fsx.includes("p.focus.status === 'done'"), '全屏内专注结束提示');

check(batch4ui.includes('story-vinyl') && batch4ui.includes('story-grid')
  && batch4ui.includes('专辑 · 年份'),
  '故事卡 533 黑胶头 + 资料卡片');
assert.strictEqual(failures, 0, `${failures} 项失败`);
console.log('batch4 全部通过');
