// 氛围预设 + 导出歌词视频纯逻辑测试。
// 跑法：node scripts/test-fs-presets-export.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/fsPresets.ts', 'src/lib/exportVideo.ts',
  '--outDir', path.join(os.tmpdir(), 'fs-presets-export-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const out = path.join(os.tmpdir(), 'fs-presets-export-out');
const presets = await import(pathToFileURL(path.join(out, 'fsPresets.js')).href);
const fsl = await import(pathToFileURL(path.join(out, 'fullscreenLayout.js')).href);
const exp = await import(pathToFileURL(path.join(out, 'exportVideo.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 内置四套齐全且不可与自建撞 id。
check(presets.FS_BUILTIN_PRESETS.length === 7, '内置预设七套（透视四版对应预设）');
check(presets.FS_BUILTIN_PRESETS.map((p) => p.name).join(',') === '雨夜,深空掠影,星团环绕,暮光旋升,潮汐星尘,樱花季,素心', '内置预设名');
check(presets.FS_BUILTIN_PRESETS.filter((p) => ['deepspace','starcluster','twilightrise','tidedust'].includes(p.layout)).length === 4, '透视四版各有对应预设');
check(presets.normalizeFsPreset({ id: 'old-1', name: '旧星河', layout: 'starriver' })?.layout === 'minimal', '自建预设引用已删星河落字回退默认');
check(presets.FS_BUILTIN_PRESETS.every((p) => p.builtin), '内置标记');
// 预设双色恒版式定版（captain 2026-12-15 定）：内置/自建/旧存档都纠正。
check(presets.FS_BUILTIN_PRESETS.every((p) => p.body === fsl.FS_LAYOUT_DEFAULT_COLORS[p.layout].body
  && p.highlight === fsl.FS_LAYOUT_DEFAULT_COLORS[p.layout].highlight
  && !p.bodyCustom && !p.highlightCustom), '内置预设双色=版式定版');
const oldCustom = presets.normalizeFsPreset({ id: 'old-2', name: '旧自定义色', layout: 'rainpoem', body: '#112233', highlight: '#445566', bodyCustom: true, highlightCustom: true });
check(oldCustom.body === fsl.FS_LAYOUT_DEFAULT_COLORS.rainpoem.body
  && oldCustom.highlight === fsl.FS_LAYOUT_DEFAULT_COLORS.rainpoem.highlight
  && !oldCustom.bodyCustom && !oldCustom.highlightCustom, '旧自建预设自定义双色纠正回定版');
const plain = presets.FS_BUILTIN_PRESETS.find((p) => p.name === '素心');
check(plain.decor.length === 0 && plain.bg === 'transparent' && plain.opacity === 0, '素心=无装饰透桌面');

// 自建预设归一化：JSON 串、非法字段回退、撞内置 id 丢弃。
const list = presets.normalizeFsPresets(JSON.stringify([
  { id: 'preset-rain-night', name: '冒充内置', layout: 'minimal' },
  { id: 'mine-1', name: '我的', layout: 'nope', decor: 'snow,aurora', bg: 'weird', opacity: 999, body: 'red' },
  { id: '', name: '没 id' },
  { name: '没 id2' },
]));
check(list.length === 1 && list[0].id === 'mine-1', '撞内置/缺 id 丢弃');
check(list[0].layout === 'minimal', '非法版式回默认素心如简');
check(list[0].decor.join(',') === 'snow', '装饰归一化剔 aurora');
check(list[0].bg === 'default' && list[0].opacity === 100, '背景类型/透明度钳制');
check(/^#[0-9a-f]{6}$/.test(list[0].body), '非法颜色回版式定版');
check(presets.normalizeFsPresets('not json').length === 0, '坏 JSON 回空');
check(presets.normalizeFsPresets(undefined).length === 0, '缺失回空');
check(JSON.parse(presets.serializeFsPresets(list)).length === 1, '序列化可回读');

// 当前状态拼预设：背景类型判定。
const cur = presets.fsPresetFromCurrent('x', '测试', {
  layout: 'rainpoem', decor: ['rain'], bgEnabled: true, opacity: 80,
  body: '#112233', highlight: '#445566', bodyCustom: true, highlightCustom: false,
});
check(cur.bg === 'custom' && cur.opacity === 80, '自定义背景预设');
check(cur.body === fsl.FS_LAYOUT_DEFAULT_COLORS.rainpoem.body && !cur.bodyCustom, '保存当前为预设不带自定义双色');
const cur2 = presets.fsPresetFromCurrent('y', '测试2', {
  layout: 'minimal', decor: [], bgEnabled: false, opacity: 0,
  body: '#ffffff', highlight: '#4da3ff', bodyCustom: false, highlightCustom: false,
});
check(cur2.bg === 'transparent' && cur2.opacity === 0, '透桌面预设');

// 导出尺寸/编码/文件名/降级说明。
check(exp.exportVideoSize('landscape').width === 1280 && exp.exportVideoSize('landscape').height === 720, '横屏 1280x720');
check(exp.exportVideoSize('portrait').width === 720 && exp.exportVideoSize('portrait').height === 1280, '竖屏 720x1280');
check(exp.pickExportMime(() => true).includes('mp4'), '优先 mp4');
check(exp.pickExportMime((m) => m.includes('webm')).includes('webm'), 'mp4 不支持退 webm');
check(exp.pickExportMime(() => false) === '', '都不支持回空如实报错');
check(exp.exportExtForMime('video/mp4') === 'mp4' && exp.exportExtForMime('video/webm') === 'webm', '扩展名跟编码');
check(exp.exportVideoFilename('歌手/甲', '歌:名', 'webm') === '歌手 甲 - 歌 名 歌词视频.webm', '文件名清洗非法字符');
check(exp.exportLayoutNote('rainpoem').includes('当前版式'), '新版式按原样重绘说明');
check(exp.exportLayoutNote('vinyl').includes('当前版式'), '旧版式导出真绘制不降级');
for (const id of ['ambience','bigline','petals','vinyl','vertical','karaoke','minimal','wordsea','lightriver','bubble','tilt','tiltmirror','scatter','starletter','rainpoem','fallflower','neonblinds','prism','shadowduet']) check(exp.exportLayoutNote(id).includes('当前版式'), `版式${id}导出真绘制不降级`);
for (const id of ['deepspace','starcluster','twilightrise','tidedust']) check(exp.exportLayoutNote(id).includes('当前版式'), `透视${id}导出真绘制不降级`);
check(readFileSync('src/lib/exportVideo.ts','utf8').includes('drawPerspectiveScene'), '导出走透视共用真绘制');
check(readFileSync('src/lib/exportVideo.ts','utf8').includes('new DecorRenderer(opts.decor, opts.decorScale)'), '导出带装饰真版共用绘制');
check(readFileSync('src/lib/exportVideo.ts','utf8').includes('drawExportOldLayout'), '导出旧十三版真绘制接线');
check(readFileSync('src/lib/exportVideo.ts','utf8').includes('drawExportNewLayout'), '导出新六版真绘制接线');
check(!readFileSync('src/lib/exportVideo.ts','utf8').includes('bgOpacity: p.fullscreenOpacity'), '导出不再把透桌面透明度当图片 alpha');

// 导出选片段：15/30 秒两档 + 从高潮段开始录的计划口径。
check(exp.EXPORT_DURATIONS.join(',') === '15,30', '导出时长 15/30 秒两档');
const segs = [{ start: 60, end: 85 }, { start: 140, end: 165 }];
const before = exp.planClimaxExportClip(segs, 10, 240, 15);
check(before.startSec === 60 && before.durationSec === 15 && !before.wrapped, '高潮前录下一段段首 15 秒');
const inside = exp.planClimaxExportClip(segs, 72, 240, 30);
check(inside.startSec === 60 && inside.durationSec === 30 && inside.note.includes('段首'), '正在高潮里回段首录 30 秒不录半截');
const after = exp.planClimaxExportClip(segs, 200, 240, 15);
check(after.startSec === 60 && after.wrapped && after.note.includes('绕回'), '高潮全在身后绕回第一段并明说');
const tail = exp.planClimaxExportClip([{ start: 60, end: 80 }, { start: 220, end: 238 }], 100, 240, 30);
check(tail.startSec === 220 && tail.durationSec === 20 && tail.note.includes('只够录 20 秒'), '高潮靠后凑不满缩短并明说不提前起点');
check(exp.planClimaxExportClip([], 10, 240, 15) === null, '估算不出高潮回 null 界面明说不录');
check(exp.planClimaxExportClip([{ start: 238, end: 240 }], 10, 240, 15) === null, '高潮离结尾太近回 null 不录碎片');
check(exp.planClimaxExportClip([{ start: 140, end: 165 }, { start: 60, end: 85 }], 10, 240, 15).startSec === 60, '高潮段表乱序也能选对');
check(readFileSync('src/components/DesktopLyric.tsx','utf8').includes("control('global-mode')"), '桌面工具条全局模式开关');
check(readFileSync('src/components/Views.tsx','utf8').includes('重复跳过'), '歌单导入去重提示');

// 接线断言：菜单入口、预览图、录制进度、设置白名单、落盘端点。
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fsx.includes('LayoutPreview'), '版式菜单带预览图');
check(fsx.includes('氛围预设') && fsx.includes('applyFullscreenPreset'), '预设菜单接线');
check(fsx.includes('导出视频') && fsx.includes('recordLyricVideo'), '导出菜单接线');
check(fsx.includes('fs-export-progress'), '录制进度浮层');
check(fsx.includes('从高潮段开始') && fsx.includes('planClimaxExportClip')
  && fsx.includes('estimateClimaxSegments'), '导出从高潮段开始接线（复用 climax 估算）');
check(fsx.includes('没估算出可录的高潮段') && fsx.includes('播放位置 3 秒内没跟上'), '高潮导出失败明说不冒充');
check(fsx.includes('EXPORT_DURATIONS'), '导出菜单 15/30 秒走同一档位表');
check(!fsx.includes('先播放歌曲再导出') && fsx.includes('正在自动播放，播起来就开始录') && fsx.includes('自动播放没播起来'), '暂停时导出自动续播不静默拒绝');
check(fsx.includes('fs-export-msg'), '导出结果提示单独一行不埋小字');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('fullscreen_presets'), '预设存设置');
check(player.includes('getExportAudioStream'), '音频抓流出口');
const server = readFileSync('sidecar/server.go', 'utf8');
check(server.includes('/api/export-video'), '导出落盘路由');
check(server.includes('"fullscreen_presets"') && server.includes('"fullscreen_decor_density"')
  && server.includes('"fullscreen_watermark"'), '设置白名单含预设/密度/水印');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('fs-presets-export 测试全过');
