// 高潮段估算纯逻辑测试：重复副歌块/单句 hook/无重复不标。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/climax.ts',
  '--outDir', path.join(os.tmpdir(), 'climax-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { estimateClimaxSegments, climaxTitle, nextClimaxStart } = await import(pathToFileURL(path.join(os.tmpdir(), 'climax-out', 'climax.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}
const line = (startSec, text, durSec = 4) => ({
  start: startSec * 1000, end: (startSec + durSec) * 1000, text,
});

// 主歌 A + 副歌 4 行 + 主歌 B + 副歌再现 + 副歌三现。
const chorus = ['这是副歌第一句', '这是副歌第二句', '这是副歌第三句', '这是副歌第四句'];
const song = [
  line(0, '主歌第一句啊'), line(5, '主歌第二句啊'), line(10, '主歌第三句啊'),
  ...chorus.map((t, i) => line(40 + i * 5, t)),
  line(70, '第二段主歌一'), line(75, '第二段主歌二'), line(80, '第二段主歌三'),
  ...chorus.map((t, i) => line(110 + i * 5, t)),
  ...chorus.map((t, i) => line(160 + i * 5, t)),
];
const segs = estimateClimaxSegments(song, 200);
check(segs.length === 3, `副歌三现标三段，得到 ${segs.length}`);
check(segs[0].start === 40 && segs[0].end === 59, '第一段 40–59 秒');
check(segs[1].start === 110 && segs[2].start === 160, '后两段位置对');
// 标点/空格差异不影响重复判定。
const punct = song.map((l, i) => (i === 10 ? { ...l, text: '这是副歌第一句！' } : l));
check(estimateClimaxSegments(punct, 200).length === 3, '标点差异仍认重复');

// 无重复：不标。
const plain = Array.from({ length: 20 }, (_, i) => line(i * 10, `完全不同的一句${i}号歌词`));
check(estimateClimaxSegments(plain, 220).length === 0, '无重复段不显示标记');
// 无歌词/时长未知：不标不报错。
check(estimateClimaxSegments(null, 200).length === 0, '无歌词不标');
check(estimateClimaxSegments(song, 0).length === 0, '时长未知不标');
check(estimateClimaxSegments([], 200).length === 0, '空歌词不标');
// 紧挨着重复（间隔 <15 秒）不算副歌复现。
const adjacent = [
  ...chorus.map((t, i) => line(i * 2, t, 2)),
  ...chorus.map((t, i) => line(8 + i * 2, t, 2)),
  line(60, '后面完全不同的一句'), line(70, '再后面也不同一句'),
];
check(estimateClimaxSegments(adjacent, 120).length === 0, '紧挨重复不标');
// 单句 hook 重复 3 次：标三处。
const hookSong = [
  line(0, '开头主歌一句'), line(10, '我就是那句 hook 歌词'), line(30, '中间主歌一句'),
  line(50, '我就是那句 hook 歌词'), line(80, '桥段完全不同一句'),
  line(110, '我就是那句 hook 歌词'), line(140, '结尾主歌一句啊'),
];
const hookSegs = estimateClimaxSegments(hookSong, 160);
check(hookSegs.length === 3 && hookSegs[0].start === 10, '单句 hook 三现标记');
// 整首循环同一段覆盖过高：不标。
const loop = Array.from({ length: 12 }, (_, i) => chorus[i % 4]).map((t, i) => line(i * 16, t, 15));
check(estimateClimaxSegments(loop, 200).length === 0, '覆盖过高不可信不标');

check(climaxTitle(segs, (s) => `${s}s`).includes('高潮段（歌词重复估算）'), '提示明说估算');

// 高潮段一键跳（队列第 1 批）：下一段/段内跳再下一段/绕回/无段。
check(nextClimaxStart(segs, 0)?.start === 40, '从头跳第一段高潮');
check(nextClimaxStart(segs, 45)?.start === 110, '正在高潮段内跳再下一段');
check(nextClimaxStart(segs, 40)?.start === 110, '刚跳到段首连点不原地重跳');
const wrapped = nextClimaxStart(segs, 190);
check(wrapped?.start === 40 && wrapped?.wrapped === true, '过了最后一段绕回第一段并标记');
check(nextClimaxStart(segs, 0)?.wrapped === false, '正常下一段不标绕回');
check(nextClimaxStart([], 10) === null, '无高潮段返回 null');

// 接线断言：播放栏+全屏共用 ProgressBar，标记不吃点击。
const pb = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const bar = readFileSync('src/components/ProgressBar.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');
check(pb.includes('<ProgressBar') && fs.includes('<ProgressBar'), '播放栏+全屏进度条都带高潮标记');
check(bar.includes('estimateClimaxSegments') && bar.includes('climax-mark'), '标记走估算逻辑');
check(css.includes('.climax-mark') && css.includes('pointer-events: none'), '标记层不挡 seek');
check(bar.includes("currentTime >= s.start"), '播到高潮段内标记变亮');
check(fs.includes('nextClimaxStart') && fs.includes('高潮 ⏭'), '全屏高潮一键跳按钮接线');
check(fs.includes('没估算出高潮段'), '估算不出时明说');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-climax OK');
