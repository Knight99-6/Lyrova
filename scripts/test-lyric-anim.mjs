// 歌词动画样式纯逻辑测试（点亮/升起/波浪/模糊/填充）。
// 跑法：node scripts/test-lyric-anim.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/lyricAnim.ts',
  '--outDir', path.join(os.tmpdir(), 'lyric-anim-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });

const m = await import(pathToFileURL(path.join(os.tmpdir(), 'lyric-anim-out', 'lyricAnim.js')).href);
let failures = 0;
const check = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } };

check(m.LYRIC_ANIM_STYLES.length === 5, '动画五种');
check(m.LYRIC_ANIM_DEFAULT === 'light', '默认点亮');
check(m.normalizeLyricAnim('rise') === 'rise', '升起可选');
check(m.normalizeLyricAnim('bogus') === 'light', '非法回点亮');
check(m.normalizeLyricAnim(undefined) === 'light', '缺失回点亮');

const chars = m.lyricAnimChars([{ start: 0, end: 1000, text: 'ab c' }]);
check(chars.length === 3 && chars[0].text === 'ab' && chars[1].text === ' ', '英文整词不拆字母保留空格');
check(chars[0].start === 0 && chars[0].end === 500, '英文词时间按字母合并');
check(m.lyricAnimCurrentIndex(chars, -1) === -1, '未唱当前字 -1');
check(m.lyricAnimCurrentIndex(chars, 300) === 0, '当前词下标');
check(m.lyricAnimCurrentIndex(chars, 9999) === 2, '唱完当前末词');
const zhChars = m.lyricAnimChars([{ start: 0, end: 1000, text: '海浪' }]);
check(zhChars.length === 2 && zhChars[1].start === 500, '中文仍逐字');

const riseMid = m.lyricAnimCharState('rise', 500, 0, 1000, 0, 0);
check(riseMid.translateYEm < -0.2 && riseMid.scale > 1.1, '升起中段上跳放大');
const riseDone = m.lyricAnimCharState('rise', 2000, 0, 1000, 0, 0);
check(riseDone.translateYEm === 0 && riseDone.phase === 'sung', '升起唱完落回');
const waveA = m.lyricAnimCharState('wave', 0, 0, 1000, 0, 0);
const waveB = m.lyricAnimCharState('wave', 0, 0, 1000, 2, 0);
check(Math.abs(waveA.translateYEm) <= 0.13 && waveA.translateYEm !== waveB.translateYEm, '波浪相位错开幅度封顶');
const blurCur = m.lyricAnimCharState('blur', 500, 0, 1000, 0, 0);
const blurFar = m.lyricAnimCharState('blur', 500, 5000, 6000, 5, 0);
check(blurCur.blurEm === 0 && blurCur.scale > 1, '模糊当前字清晰放大');
check(blurFar.blurEm > 0 && blurFar.opacity < blurCur.opacity, '模糊远字模糊压暗');
const fillMid = m.lyricAnimCharState('fill', 500, 0, 1000, 0, 0);
check(fillMid.fill === 0.5 && fillMid.phase === 'current', '填充比例一半');
check(m.lyricAnimCharColor(fillMid, '#fff', '#00f') === '#00f', '当前字高亮色');
check(m.lyricAnimCharColor(riseDone, '#fff', '#00f') === '#fff', '已唱正文色');

// 接线断言：设置可选、桌面推送带 anim、全屏 SmoothLine 逐字、
// 星河/雨落并入星芒/双行背景且星河无连线、双行倒影在位、旧角标画法未改。
const read = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
check(read('src/components/Views.tsx').includes('歌词动画'), '设置页歌词动画可选');
check(read('src/lib/player.tsx').includes('lyric_anim_style'), '动画设置存取');
check(read('src/components/FullscreenPlayer.tsx').includes('lyricAnimCharState'), '全屏逐字动画');
const dl = read('src/components/DesktopLyric.tsx');
check(dl.includes('DlRainGalaxy variant="galaxy"') && dl.includes('DlRainGalaxy variant="rain"'), '星芒星河双行雨落背景层');
check(dl.includes('dl-double-reflect') && dl.includes('reflectHiRowRefs'), '双行倒影双层同裁切');
check(!dl.includes('星座连线') && !dl.includes('lineTo(st'), '星河无连线');
check(dl.includes('BadgeSnow') && dl.includes('drawFlake'), '旧雪花角标画法保留未改');
check(read('sidecar/server.go').includes('"lyric_anim_style"'), 'sidecar 设置白名单');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('全部通过');
