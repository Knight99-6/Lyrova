// 歌曲记忆纯逻辑测试：归一化、全局拼装、非法回默认。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/songMemory.ts', 'src/lib/fullscreenLayout.ts', 'src/lib/desktopLyricStyle.ts', 'src/lib/quality.ts',
  '--outDir', path.join(os.tmpdir(), 'song-memory-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { normalizeSongMemory, songMemoryFromSettings, SONG_MEMORY_DEFAULT, withDefaultLayoutDecor, withoutSharedImageBg, perSongMemoryActive, globalConfigToSettings } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'song-memory-out', 'songMemory.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

const cfg = normalizeSongMemory({
  layout: 'vertical', decor: 'galaxy', opacity: 0, lyricX: 40, lyricY: -20,
  dlColor: '#FFFFFF', dlHighlightColor: '#4DA3FF', dlColorCustom: true, dlHighlightCustom: true,
  dlLetterSpacing: -6, fsColor: '#69db7c', fsHighlightColor: '#ff6b6b', fsColorCustom: true,
  fsHighlightCustom: false, fsLetterSpacing: 12, dlTranslation: false, fsTranslation: true,
  fsBgEnabled: true, fsBgType: 'video', fsBgName: 'a.mp4', fsBgFile: 'fullscreen-background-ABC123',
  quality: 'high', volume: 0.5, dlVariant: 'v-ice', fsFontScale: 130,
});
check(cfg.layout === 'vertical' && JSON.stringify(cfg.decor) === '["galaxy"]' && cfg.opacity === 0, '版式/装饰/透明度保留');
check(cfg.lyricX === 40 && cfg.lyricY === -20, '歌词位置保留');
check(cfg.dlColor === '#ffffff' && cfg.dlColorCustom === true, '桌面白色自定义保留');
check(cfg.fsColor === '#69db7c' && cfg.fsLetterSpacing === 12 && cfg.dlLetterSpacing === -6, '全屏/桌面双色字距分开记');
check(cfg.dlTranslation === false && cfg.fsTranslation === true, '翻译开关分开记');
check(cfg.fsBgEnabled && cfg.fsBgFile === 'fullscreen-background-ABC123', '全屏背景选择进记忆');
check(cfg.dlHighlightColor === '#4da3ff' && cfg.dlHighlightCustom === true, '桌面蓝色自定义保留');
check(cfg.quality === 'high', '音质保留');
check(!('volume' in cfg), '音量全局不进歌曲记忆（旧记录 volume 丢弃）');
check(cfg.dlVariant === 'v-ice', '桌面歌词样式保留');
check(cfg.fsFontScale === 130, '全屏字号缩放进歌曲记忆');
check(normalizeSongMemory({ fsFontScale: 999 }).fsFontScale === 160, '歌曲记忆字号缩放钳制');
check(normalizeSongMemory(null).fsFontScale === 100, '旧记录无字号缩放回 100 定版');

const bad = normalizeSongMemory({ layout: 'nope', decor: 'x', opacity: 999, volume: 5, quality: 'low', dlVariant: 'flow', color: 'red' });
check(bad.layout === SONG_MEMORY_DEFAULT.layout, '非法版式回默认');
check(normalizeSongMemory({ layout: 'starriver' }).layout === 'minimal', '歌曲记忆引用已删星河落字回退默认不白屏');
check(normalizeSongMemory({ layout: 'tilt' }).layout === 'minimal', '歌曲记忆引用已删侧倾时光回退默认素心如简不白屏');
check(normalizeSongMemory({ layout: 'deepspace' }).layout === 'deepspace', '歌曲记忆透视版式保留');
check(SONG_MEMORY_DEFAULT.layout === 'minimal' && SONG_MEMORY_DEFAULT.decor.length === 0, '默认素心如简+素心装饰');
const nd = withDefaultLayoutDecor(cfg);
check(nd.layout === 'minimal' && nd.decor.length === 0 && nd.opacity === cfg.opacity, '无记忆新歌回默认版式装饰、其余照全局');
// captain 实报：全局存粉色自定义时换到无记忆新歌，版式默认
// 却粉，桌面歌词同样情况。无记忆新歌全屏与桌面都须清
// 自定义标记套默认（正文白、高亮版式/样式定版色）；
// 桌面样式本身不换（cfg 为冰晶凝霜，高亮冰蓝）。
const pinkGlobal = normalizeSongMemory({ ...cfg, fsColor: '#ff6b9d', fsHighlightColor: '#ff2e7e', fsColorCustom: true, fsHighlightCustom: true, dlColor: '#ff6b9d', dlHighlightColor: '#ff2e7e', dlColorCustom: true, dlHighlightCustom: true });
const ndPink = withDefaultLayoutDecor(pinkGlobal);
check(ndPink.fsColor === '#ffffff' && ndPink.fsHighlightColor === '#eef1f6'
  && !ndPink.fsColorCustom && !ndPink.fsHighlightCustom, '无记忆新歌清全局粉色自定义、套版式定版双色');
check(ndPink.dlVariant === 'v-ice' && ndPink.dlColor === '#ffffff' && ndPink.dlHighlightColor === '#74c0fc'
  && !ndPink.dlColorCustom && !ndPink.dlHighlightCustom, '无记忆新歌桌面清粉色、正文白高亮样式色、样式不换');
check(withDefaultLayoutDecor(normalizeSongMemory({ lyricTimeOffsetMs: 800 })).lyricTimeOffsetMs === 0,
  '歌词偏移按歌记：无记忆新歌偏移归零不带上一首');
// captain 2026-12-16 实报每首歌背景同一张：无记忆新歌清背景四字段。
check(!nd.fsBgEnabled && nd.fsBgType === '' && nd.fsBgName === '' && nd.fsBgFile === '',
  '无记忆新歌清全屏背景不继承全局/上一首');
// 已记旧快照烘进的共用图片背景（fsBgFile 空）按歌套用时清掉，
// 专属文件图片保留，全局拼装不走清理照常保留。
const sharedImg = normalizeSongMemory({ fsBgEnabled: true, fsBgType: 'image', fsBgName: 'x.png', fsBgFile: '' });
const cleanedShared = withoutSharedImageBg(sharedImg);
check(!cleanedShared.fsBgEnabled && cleanedShared.fsBgType === '' && cleanedShared.fsBgFile === '',
  '已记共用图片背景清掉不串歌');
const ownImg = normalizeSongMemory({ fsBgEnabled: true, fsBgType: 'image', fsBgName: 'x.png', fsBgFile: 'fullscreen-background-ABC123' });
check(withoutSharedImageBg(ownImg).fsBgFile === 'fullscreen-background-ABC123'
  && withoutSharedImageBg(ownImg).fsBgEnabled, '按歌专属图片背景保留');
check(normalizeSongMemory({ lyricTimeOffsetMs: 800 }).lyricTimeOffsetMs === 800,
  '已记歌曲偏移保留');
check(Array.isArray(bad.decor) && bad.decor.length === 0, '非法装饰回素心空集');
check(bad.opacity === 100 && !('volume' in bad), '透明度钳制、音量不进记忆');
check(bad.quality === 'standard', '旧假档位迁移');
check(bad.dlVariant === 'minimal', '已删桌面样式迁移极简');
check(bad.dlColor === '#ffffff' && bad.dlColorCustom === false, '非法颜色回默认白未自定义');
const legacy = normalizeSongMemory({ color: '#ffc9c9', highlightColor: '#ff6b6b', colorCustom: true, letterSpacing: 20, dlVariant: 'v-moon-random', decor: 'aurora' });
check(legacy.dlColor === '#ffc9c9' && legacy.fsColor === '#ffc9c9' && legacy.dlLetterSpacing === 20 && legacy.fsLetterSpacing === 20, '旧共享快照迁移两套');
check(legacy.dlVariant === 'v-moon' && legacy.decor.length === 0, '月亮随机/极光幕旧记忆迁移');
check(normalizeSongMemory({ dlVariant: 'galaxy' }).dlVariant === 'neon', '歌曲记忆星河迁移星芒合并版');
check(normalizeSongMemory({ dlVariant: 'rain' }).dlVariant === 'double', '歌曲记忆雨落迁移双行合并版');
check(JSON.stringify(normalizeSongMemory({ decor: 'snow' }).decor) === '["snow"]', '歌曲记忆旧单选装饰迁移多选');
check(JSON.stringify(normalizeSongMemory({ decor: ['firefly', 'snow'] }).decor) === '["snow","firefly"]', '歌曲记忆多选装饰保留');
check(normalizeSongMemory(null).quality === 'auto', '空记录回默认');

const g = songMemoryFromSettings({
  fullscreen_layout: 'scatter', fullscreen_decor: 'snow', fullscreen_opacity: '0',
  fullscreen_lyric_x: '20', fullscreen_lyric_y: '0',
  desktop_lyric_color: '#ffffff', desktop_lyric_highlight_color: '#4da3ff',
  desktop_lyric_color_custom: '1', desktop_lyric_highlight_custom: '0',
  desktop_lyric_letter_spacing: '20', fullscreen_lyric_color: '#69db7c',
  fullscreen_lyric_letter_spacing: '-5', fullscreen_bg_enabled: '1',
  fullscreen_bg_type: 'image', fullscreen_bg_name: 'x.png',
  quality: 'lossless', desktop_lyric_style: 'neon', fullscreen_lyric_font_scale: '80',
});
check(g.layout === 'scatter' && JSON.stringify(g.decor) === '["snow"]' && g.opacity === 0, '全局拼装版式/装饰旧单选迁移/透明');
check(g.dlColorCustom === true && g.dlHighlightCustom === false, '全局自定义标记拼装');
check(g.fsColor === '#69db7c' && g.fsLetterSpacing === -5 && g.dlLetterSpacing === 20, '全局两套分开拼装');
check(g.fsBgEnabled && g.fsBgName === 'x.png', '全局背景选择拼装');
check(g.quality === 'lossless' && g.dlVariant === 'neon', '全局音质/样式拼装');
check(g.fsFontScale === 80, '全局字号缩放拼装');

// 全局模式（captain 2026-12-15 定）：开全局歌曲记忆不生效。
check(perSongMemoryActive(true, false) === true, '歌曲记忆开+全局关=按歌');
check(perSongMemoryActive(true, true) === false, '全局开=不被歌曲记忆覆盖');
check(perSongMemoryActive(false, false) === false && perSongMemoryActive(false, true) === false, '记忆关恒不按歌');
// 全局落盘往返：当前选定整套写设置表、读回不变（含背景文件）。
const rt = songMemoryFromSettings(globalConfigToSettings(cfg));
check(JSON.stringify(rt) === JSON.stringify(cfg), '全局配置落盘往返不变');
check(globalConfigToSettings(cfg).fullscreen_bg_file === 'fullscreen-background-ABC123', '全局背景文件落盘');

// 集成断言：开关入口、切歌套用、最小化按钮与权限。
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('prepareSongMemory') && player.includes('recordCovered'), '切歌套用+调整分流在 player');
check(player.includes('withoutSharedImageBg(normalizeSongMemory(res.config))'), '切歌/预载已记配置清共用图片背景');
check(player.includes('if (perSong && !r.file)'), '按歌上传无专属文件不记入歌曲');
check(player.includes("st.song_memory !== '0'"), '歌曲记忆默认开');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fs.includes('歌曲记忆') && fs.includes('p.setSongMemory'), '全屏顶栏歌曲记忆开关');
check(fs.includes('最小化') && fs.includes('.minimize()'), '全屏顶栏最小化按钮');
const views = readFileSync('src/components/Views.tsx', 'utf8');
check(views.includes('歌曲记忆') && views.includes('p.setSongMemory'), '设置页歌曲记忆开关');
check(player.includes('global_config_mode') && player.includes('setGlobalMode') && player.includes('perSongActive()'), '全局模式存设置+分流在 player');
check(views.includes('全局模式') && views.includes('p.setGlobalMode'), '设置页全局模式开关');
check(fs.includes('全局模式') && fs.includes('p.setGlobalMode'), '全屏顶栏全局模式开关');
const go = readFileSync('sidecar/server.go', 'utf8');
check(go.includes('"global_config_mode"') && go.includes('"fullscreen_bg_file"') && go.includes('"lyric_time_offset_ms"'), 'sidecar 白名单含全局模式/背景文件/歌词偏移');
const caps = readFileSync('src-tauri/capabilities/default.json', 'utf8');
check(caps.includes('core:window:allow-minimize'), 'allow-minimize 权限');

// 切歌立即响应：同步目标序号防连点读旧 index、点击先停旧声切界面、旧取链作废。
check(player.includes('targetIndexRef.current = index') && player.includes('const base = targetIndexRef.current ?? s.index'), '连点按同步目标序号推进');
check(player.includes('switchImmediately') && player.includes('resetDeck(audioRef.current)'), '点击立即停旧声切新歌并清旧 src');
check(player.includes('!audio.src || stateRef.current.error'), '取链失败后点播放重取当前歌不播上一首');
check(player.includes('seq !== playbackSeqRef.current'), '快速连点旧取链作废按最后一次');
check(!/currentTime\) > 3/.test(player), '上一首永远退一首不被重播本首吞掉');

// 歌曲记忆管理（设置页）：批量清除全部、导出 JSON 下载/复制、
// 导入恢复校验格式；覆盖范围与无删接口的代价必须明说。
check(views.includes('批量清除全部') && views.includes('确认清除全部'), '设置页批量清除全部带二次确认');
check(views.includes('导出 JSON 备份') && views.includes('复制 JSON') && views.includes('导入 JSON 恢复'), '导出下载/复制/导入恢复齐全');
check(views.includes("kind: 'song-memory'") && views.includes('parseSongMemoryBackup'), '备份带 kind 且导入走校验');
check(views.includes('不是合法的 JSON') && views.includes('不是歌曲记忆备份') && views.includes('缺有效的歌曲 hash'), '导入格式错误明说哪不对');
check(views.includes('normalizeSongMemory(e.config)'), '导入归一化后再存不写脏数据');
check(views.includes('api.songMemoryAll()') && views.includes('api.clearSongMemoryAll()'), '歌曲记忆全量列出与批量清除走 sidecar 接口');
check(views.includes('全部歌曲记忆') && views.includes('删掉全部记录'), '全量导出与清除代价明说');
check(views.includes('cacheCapacity') && views.includes('一键清理旧缓存') && views.includes('缓存接近满了') && views.includes('稍后'), '583 缓存容量检测+一键清理旧缓存/稍后');
check(views.includes('glass-alert-card cache-full-card') && views.includes('cache-capacity-fill'), '583 毛玻璃卡+容量条');
const css = readFileSync('src/index.css', 'utf8');
check(css.includes('.glass-alert-card') && css.includes('backdrop-filter: blur(22px)') && css.includes('.cache-capacity-full'), '毛玻璃卡与容量条样式在 index.css');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-song-memory OK');
