// 队列第 2 批测试：多屏选屏、全屏滚轮、歌词微调、
// 版式收藏/最近、合唱分色、字体预览 + 各入口接线断言。
// 版式注册表可删可改：删版式只删注册项，歌曲记忆/收藏/
// 最近里的已删 id 必须自动回退/剔除，这里一并核对。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const outDir = path.join(os.tmpdir(), 'batch2-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/batch2.ts', 'src/lib/fullscreenLayout.ts', 'src/lib/lyrics.ts',
  'src/lib/songMemory.ts', 'src/lib/desktopLyricStyle.ts', 'src/lib/quality.ts',
  '--outDir', outDir,
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const batch2 = await import(pathToFileURL(path.join(outDir, 'batch2.js')).href);
const { parseLyric } = await import(pathToFileURL(path.join(outDir, 'lyrics.js')).href);
const { normalizeSongMemory, songMemoryFromSettings } =
  await import(pathToFileURL(path.join(outDir, 'songMemory.js')).href);
const { FS_LAYOUTS, normalizeFsLayout, FS_DEFAULT_LAYOUT } =
  await import(pathToFileURL(path.join(outDir, 'fullscreenLayout.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// ---- 1 多屏选屏 ----
const mons = [
  { index: 0, name: 'A', width: 1920, height: 1080, x: 0, y: 0, primary: true },
  { index: 1, name: 'B', width: 2560, height: 1440, x: 1920, y: 0, primary: false },
];
check(batch2.pickMonitorIndex(mons, -1) === 1, '自动选屏优先非主屏');
check(batch2.pickMonitorIndex(mons, 0) === 0, '手动选主屏用选定');
check(batch2.pickMonitorIndex(mons, 9) === 1, '选定屏不存在回自动');
check(batch2.pickMonitorIndex([mons[0]], -1) === 0, '单屏用主屏');
check(batch2.pickMonitorIndex([], -1) === -1, '无屏回 -1');
check(batch2.normalizeMultiMonitorIndex('2') === 2
  && batch2.normalizeMultiMonitorIndex('-1') === -1
  && batch2.normalizeMultiMonitorIndex('x') === -1, '选屏序号归一化');

// ---- 2 全屏滚轮 ----
check(batch2.normalizeFsWheelAction(undefined) === 'off', '滚轮默认关（现有行为不变）');
check(batch2.normalizeFsWheelAction('line') === 'line'
  && batch2.normalizeFsWheelAction('volume') === 'volume'
  && batch2.normalizeFsWheelAction('nope') === 'off', '滚轮动作归一化');
const lines = [{ start: 1000 }, { start: 5000 }, { start: 9000 }];
check(batch2.wheelLineSeekTargetSec(lines, 5500, 0, 100) === 9, '下滚跳下一句');
check(batch2.wheelLineSeekTargetSec(lines, 5500, 0, -100) === 1, '上滚跳上一句');
check(batch2.wheelLineSeekTargetSec(lines, 500, 0, 100) === 1, '没唱到第一句下滚到第一句');
check(batch2.wheelLineSeekTargetSec(lines, 500, 0, -100) === null, '没唱到第一句上滚不动作');
check(batch2.wheelLineSeekTargetSec(lines, 9500, 0, 100) === null, '最后一句下滚不动作');
check(batch2.wheelLineSeekTargetSec(lines, 4800, 300, 100) === 8.7,
  '切句判句含偏移、seek 扣偏移');
check(batch2.wheelLineSeekTargetSec([], 0, 0, 100) === null, '无歌词不动作');

// ---- 3 歌词微调 ----
check(batch2.normalizeLyricTimeOffsetMs(undefined) === 0, '偏移默认 0');
check(batch2.normalizeLyricTimeOffsetMs(250) === 300, '偏移按 0.1 秒步进取整');
check(batch2.normalizeLyricTimeOffsetMs(99999) === 2000
  && batch2.normalizeLyricTimeOffsetMs(-99999) === -2000, '偏移钳制 ±2 秒');
check(batch2.stepLyricTimeOffsetMs(0, 1) === 100
  && batch2.stepLyricTimeOffsetMs(2000, 1) === 2000
  && batch2.stepLyricTimeOffsetMs(-2000, -1) === -2000, '偏移步进封顶');
check(batch2.formatLyricTimeOffsetMs(300) === '+0.3s'
  && batch2.formatLyricTimeOffsetMs(-200) === '-0.2s'
  && batch2.formatLyricTimeOffsetMs(0) === '0.0s', '偏移显示格式');
check(batch2.effectiveLyricTimeMs(1000, 300) === 1300, '有效歌词时间含偏移');
check(normalizeSongMemory({ lyricTimeOffsetMs: 500 }).lyricTimeOffsetMs === 500,
  '偏移进歌曲记忆');
check(normalizeSongMemory({}).lyricTimeOffsetMs === 0, '旧记忆无偏移回 0');
check(songMemoryFromSettings({ lyric_time_offset_ms: '-400' }).lyricTimeOffsetMs === -400,
  '全局偏移拼装');

// ---- 4 版式收藏/最近 + 删版式回退 ----
check(normalizeFsLayout('deleted-layout') === FS_DEFAULT_LAYOUT,
  '歌曲记忆存已删版式自动回退默认');
check(normalizeSongMemory({ layout: 'deleted-layout' }).layout === FS_DEFAULT_LAYOUT,
  '歌曲记忆归一化删版式回退');
const fav = batch2.normalizeLayoutIdList('vinyl,deleted-layout,minimal,vinyl');
check(JSON.stringify(fav) === '["vinyl","minimal"]', '收藏剔除已删版式并去重');
check(JSON.stringify(batch2.toggleLayoutFavorite(fav, 'vinyl')) === '["minimal"]',
  '取消收藏');
check(JSON.stringify(batch2.toggleLayoutFavorite(fav, 'scatter'))
  === '["vinyl","minimal","scatter"]', '新增收藏');
let recent = [];
for (const id of ['vinyl', 'minimal', 'vinyl', 'scatter', 'karaoke', 'bigline', 'vertical', 'wordsea']) {
  recent = batch2.touchLayoutRecent(recent, id);
}
check(recent.length === 6 && recent[0] === 'wordsea' && !recent.includes('minimal'),
  '最近使用排前去重封顶 6');
const ordered = batch2.orderedFsLayouts(['minimal'], ['vinyl', 'minimal']);
check(ordered[0].id === 'minimal' && ordered[1].id === 'vinyl'
  && ordered.length === FS_LAYOUTS.length
  && new Set(ordered.map((l) => l.id)).size === FS_LAYOUTS.length,
  '菜单顺序收藏>最近>注册表且不重不漏');
check(batch2.serializeLayoutIdList(['vinyl', 'deleted-layout']) === 'vinyl',
  '收藏序列化剔除已删版式');

// ---- 5 合唱分色 + 声部标记解析 ----
const parsed = parseLyric([
  '[00:01.00]男：第一句[00:04.00]',
  '[00:04.00]女：第二句[00:07.00]',
  '[00:07.00]合：[00:08.00]',
  '[00:08.00]一起唱[00:11.00]',
  '[00:11.00]没标记[00:14.00]',
].join('\n'));
check(parsed.lines.length === 4, '独立声部标记行不显示');
check(parsed.lines[0].voice === 'male' && parsed.lines[0].text === '第一句',
  '男声标记记声部剥正文');
check(parsed.lines[1].voice === 'female', '女声标记记声部');
check(parsed.lines[2].voice === 'chorus' && parsed.lines[2].text === '一起唱',
  '独立合唱标记记给下一行');
check(parsed.lines[3].voice === undefined, '没标记无声部');
check(batch2.duetVoiceSlot(0, 'male') === 0
  && batch2.duetVoiceSlot(1, 'female') === 1
  && batch2.duetVoiceSlot(2, 'chorus') === 2, '声部槽位按标记');
check(batch2.duetVoiceSlot(0) === 0 && batch2.duetVoiceSlot(1) === 1
  && batch2.duetVoiceSlot(2) === 0, '没标记按行交替');
const accent = '#2e7eff';
check(batch2.duetLineColor(0, 'male', accent) === accent, 'A 声部用高亮色');
check(batch2.duetLineColor(1, 'female', accent) !== accent, 'B 声部对照色分得开');
check(batch2.duetLineColor(2, 'chorus', accent)
  === batch2.mixHexColors(accent, batch2.duetOtherColor(accent)), '合唱两色混合');
check(batch2.duetOtherColor('#ffffff') === '#ff6b9d', '白色高亮 B 色给明确粉色');
check(batch2.duetOtherColor('nope') === '#ff6b9d', '非法色回退粉色不崩');

// ---- 6 字体预览 ----
check(batch2.FONT_PREVIEW_SAMPLE.includes('歌词预览'), '字体预览样字');

// ---- 接线断言 ----
const player = readFileSync('src/lib/player.tsx', 'utf8');
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const rust = readFileSync('src-tauri/src/main.rs', 'utf8');
const caps = readFileSync('src-tauri/capabilities/default.json', 'utf8');
const vite = readFileSync('vite.config.ts', 'utf8');
const multi = readFileSync('src/components/MultiLyric.tsx', 'utf8');
const css = readFileSync('src/index.css', 'utf8');

// 1 多屏：Rust 建窗/选屏/全屏/关闭同步，前端开关+选屏，
// 复用 desktop-lyric-update 推送。
check(rust.includes('async fn set_multi_lyric') && rust.includes('async fn list_monitors'),
  'Rust 多屏命令 async');
check(rust.includes('available_monitors') && rust.includes('pick_monitor_index')
  && rust.includes('set_fullscreen(true)') && rust.includes('"multi.html"'),
  'Rust 选屏+全屏+multi 入口');
check(rust.includes('multi-lyric-closed') && player.includes('multi-lyric-closed'),
  '多屏关闭同步开关');
check(player.includes("invoke('set_multi_lyric'") && player.includes('multi_lyric_monitor'),
  '前端多屏开关+选屏存设置');
check(player.includes('if (!desktopLyric && !multiLyric) return;')
  && multi.includes("'desktop-lyric-update'"), '多屏复用桌面歌词推送通道');
check(views.includes('多屏歌词') && views.includes('list_monitors')
  && views.includes('自动（第二块屏）'), '设置页多屏开关+选屏');
check(caps.includes('"multi-lyric"') && vite.includes("multi: resolve(__dirname, 'multi.html')"),
  '多屏窗权限+构建入口');
check(caps.includes('"core:window:allow-hide"')
  && caps.includes('"core:window:allow-show"')
  && caps.includes('"core:window:allow-set-focus"'),
  '多屏窗 hide/show/set-focus 权限齐全（缺 hide 双击/Esc 关不掉）');
check(multi.includes('multi-lyric-close') && multi.includes('win.close()')
  && rust.includes('window.set_focus()'),
  '多屏窗右上角关闭按钮+hide 失败退 close+Rust 显示时拿焦点');

// 2 滚轮：默认关不挂监听，菜单不劫持。
check(fsx.includes("wheelAction === 'off'") && fsx.includes('wheelLineSeekTargetSec')
  && fsx.includes('volumeAfterWheel'), '全屏滚轮切句/音量接线');
check(fsx.includes("closest('.fs-layout-menu, .fs-queue-panel, .volume-control"),
  '滚轮不劫持菜单/队列/音量控件');
check(views.includes('滚轮动作') && views.includes('FS_WHEEL_ACTIONS'), '设置页滚轮动作');

// 3 微调：顶栏步进、记歌曲记忆、桌面推送含偏移。
check(fsx.includes("id: 'lyricOffset'") && fsx.includes('stepLyricTimeOffsetMs')
  && fsx.includes('formatLyricTimeOffsetMs'), '全屏顶栏微调步进');
check(player.includes('recordCovered({ lyricTimeOffsetMs: next }'),
  '微调记歌曲记忆分流');
check(player.includes('effectiveLyricTimeMs(') && fsx.includes('effectiveLyricTimeMs(p.getMediaTimeMs()'),
  '全屏/桌面/多屏偏移同一口径');

// 4 收藏/最近：菜单星标+排前，手动切版式记最近。
check(fsx.includes('orderedFsLayouts(p.layoutFavorites, p.layoutRecent)')
  && fsx.includes('fs-layout-star') && fsx.includes('toggleLayoutFavorite'),
  '版式菜单收藏星标+排前');
check(player.includes('touchLayoutRecent') && player.includes('fullscreen_layout_recent')
  && player.includes('fullscreen_layout_favorites'), '收藏/最近存设置');
check(css.includes('.fs-layout-star'), '星标样式');

// 5 合唱：默认关，顶栏+设置开关，分色接各版式。
check(player.includes("st.fullscreen_duet === '1'"), '合唱默认关');
check(fsx.includes("id: 'duet'") && views.includes('合唱模式'), '合唱开关入口');
check(fsx.includes('paletteFor(') && fsx.includes('duetColorOf('), '合唱分色接全屏版式');

// 6 字体预览：下拉旁样字随选中字体渲染。
check(views.includes('lyric-font-preview') && views.includes('FONT_PREVIEW_SAMPLE')
  && views.includes('dlFontFamily(value)'), '字体下拉旁实时预览');
check(css.includes('.lyric-font-preview'), '字体预览样式');

// 默认顶栏不变，新项进更多菜单可勾选钉顶栏。
check(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'colors', 'subMove', 'quality']"),
  '默认顶栏不变');

assert.equal(failures, 0, `${failures} 项失败`);
console.log('test-batch2 OK');
