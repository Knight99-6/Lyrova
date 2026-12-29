// 氛围预设纯逻辑测试。
// 跑法：node scripts/test-fs-presets.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/fsPresets.ts',
  '--outDir', path.join(os.tmpdir(), 'fs-presets-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const out = path.join(os.tmpdir(), 'fs-presets-out');
const presets = await import(pathToFileURL(path.join(out, 'fsPresets.js')).href);
const fsl = await import(pathToFileURL(path.join(out, 'fullscreenLayout.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 内置四套齐全且不可与自建撞 id。
check(presets.FS_BUILTIN_PRESETS.length === 5, '内置预设五套（透视两版对应预设，星团/暮光已删）');
check(presets.FS_BUILTIN_PRESETS.map((p) => p.name).join(',') === '雨夜,深空掠影,潮汐星尘,樱花季,素心', '内置预设名');
check(presets.FS_BUILTIN_PRESETS.filter((p) => ['deepspace','tidedust'].includes(p.layout)).length === 2, '透视两版各有对应预设');
check(presets.normalizeFsPreset({ id: 'old-4', name: '旧暮光', layout: 'twilightrise' })?.layout === 'minimal', '自建预设引用已删暮光旋升回退默认素心如简');
check(presets.normalizeFsPreset({ id: 'old-1', name: '旧星河', layout: 'starriver' })?.layout === 'minimal', '自建预设引用已删星河落字回退默认');
check(presets.normalizeFsPreset({ id: 'old-3', name: '旧星团', layout: 'starcluster' })?.layout === 'minimal', '自建预设引用已删星团环绕回退默认素心如简');
check(presets.normalizeFsPreset({ id: 'old-2', name: '旧侧倾', layout: 'tilt' })?.layout === 'minimal', '自建预设引用已删侧倾时光回退默认素心如简');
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

check(readFileSync('src/components/DesktopLyric.tsx','utf8').includes("control('global-mode')"), '桌面工具条全局模式开关');
check(readFileSync('src/components/Views.tsx','utf8').includes('重复跳过'), '歌单导入去重提示');

// 接线断言：菜单入口、预览图、设置白名单、海报落盘端点。
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fsx.includes('LayoutPreview'), '版式菜单带预览图');
check(fsx.includes('氛围预设') && fsx.includes('applyFullscreenPreset'), '预设菜单接线');
check(!fsx.includes('导出视频'), '导出视频入口已删（captain 定直接录屏）');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('fullscreen_presets'), '预设存设置');
const server = readFileSync('sidecar/server.go', 'utf8');
check(server.includes('/api/export-file') && !server.includes('/api/export-video'), '海报落盘路由保留、视频路由已删');
check(server.includes('"fullscreen_presets"') && server.includes('"fullscreen_decor_density"')
  && !server.includes('"fullscreen_watermark"'), '设置白名单含预设/密度、巨字水印已删（captain 定）');
check(!fsx.includes('巨字水印') && !player.includes('fullscreenWatermark'), '巨字水印按钮入口与设置已删（captain 定）');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('fs-presets 测试全过');
