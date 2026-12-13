// 重启恢复存档格式测试：往返、损坏回退、队列上限、index 钳制。
// 跑法：node scripts/test-playback-state.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/playbackState.ts',
  'src/lib/quality.ts',
  '--outDir', path.join(os.tmpdir(), 'playback-state-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

// tsc + bundler 解析产出无后缀相对 import，Node ESM 认不出，补 .js。
const compiled = path.join(os.tmpdir(), 'playback-state-out', 'playbackState.js');
fs.writeFileSync(compiled, fs.readFileSync(compiled, 'utf8').replace("from './quality'", "from './quality.js'"));

const { serializePlaybackState, parsePlaybackState, PLAYBACK_QUEUE_CAP } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'playback-state-out', 'playbackState.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const song = (id) => ({ id, name: `歌${id}`, artist: '歌手', album: '', duration: 200 });
const raw = serializePlaybackState({ queue: [song('a'), song('b')], index: 1, currentTime: 83.5, quality: 'high' });
const parsed = parsePlaybackState(raw);
check(parsed && parsed.queue.length === 2 && parsed.index === 1, '往返队列与 index');
check(parsed && parsed.currentTime === 83.5 && parsed.quality === 'high', '往返进度与音质');
check(parsePlaybackState(serializePlaybackState({ queue: [song('a')], index: 0, currentTime: 0, quality: 'auto', source: 'fm' })).source === 'fm', '队列来源 FM 往返（重启续拉）');
check(parsed.source === '', '旧存档无来源按空');
check(parsePlaybackState('') === null, '空存档回退');
check(parsePlaybackState('not json') === null, '损坏 JSON 回退');
check(parsePlaybackState('{"queue":[]}') === null, '空队列回退');
check(parsePlaybackState('{"queue":[{"name":"无 id"}]}') === null, '无效歌曲过滤后回退');

const big = serializePlaybackState({
  queue: Array.from({ length: 300 }, (_, i) => song(String(i))),
  index: 299,
  currentTime: -5,
  quality: '',
});
const parsedBig = parsePlaybackState(big);
check(parsedBig && parsedBig.queue.length === PLAYBACK_QUEUE_CAP, '队列上限');
check(parsedBig && parsedBig.index === PLAYBACK_QUEUE_CAP - 1, 'index 钳制到队列内');
check(parsedBig && parsedBig.currentTime === 0 && parsedBig.quality === 'auto', '负进度与空音质兜底');
check(
  parsePlaybackState(JSON.stringify({ queue: [song('a')], index: 0, currentTime: 1, quality: 'low' })).quality === 'standard',
  '旧存档 low 迁移 standard',
);
check(
  parsePlaybackState(JSON.stringify({ queue: [song('a')], index: 0, currentTime: 1, quality: 'higher' })).quality === 'high',
  '旧存档 higher 迁移 high',
);

if (failures > 0) {
  console.error(`${failures} 项失败`);
  process.exit(1);
}
console.log('全部通过');
