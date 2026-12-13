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

const { normalizeSongMemory, songMemoryFromSettings, SONG_MEMORY_DEFAULT } =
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
check(Array.isArray(bad.decor) && bad.decor.length === 0, '非法装饰回素心空集');
check(bad.opacity === 100 && !('volume' in bad), '透明度钳制、音量不进记忆');
check(bad.quality === 'standard', '旧假档位迁移');
check(bad.dlVariant === 'minimal', '已删桌面样式迁移极简');
check(bad.dlColor === '#ffffff' && bad.dlColorCustom === false, '非法颜色回默认白未自定义');
const legacy = normalizeSongMemory({ color: '#ffc9c9', highlightColor: '#ff6b6b', colorCustom: true, letterSpacing: 20, dlVariant: 'v-moon-random', decor: 'aurora' });
check(legacy.dlColor === '#ffc9c9' && legacy.fsColor === '#ffc9c9' && legacy.dlLetterSpacing === 20 && legacy.fsLetterSpacing === 20, '旧共享快照迁移两套');
check(legacy.dlVariant === 'v-moon' && legacy.decor.length === 0, '月亮随机/极光幕旧记忆迁移');
check(JSON.stringify(normalizeSongMemory({ decor: 'snow' }).decor) === '["snow"]', '歌曲记忆旧单选装饰迁移多选');
check(JSON.stringify(normalizeSongMemory({ decor: ['firefly', 'snow'] }).decor) === '["snow","firefly"]', '歌曲记忆多选装饰保留');
check(normalizeSongMemory(null).quality === 'auto', '空记录回默认');

const g = songMemoryFromSettings({
  fullscreen_layout: 'petals', fullscreen_decor: 'snow', fullscreen_opacity: '0',
  fullscreen_lyric_x: '20', fullscreen_lyric_y: '0',
  desktop_lyric_color: '#ffffff', desktop_lyric_highlight_color: '#4da3ff',
  desktop_lyric_color_custom: '1', desktop_lyric_highlight_custom: '0',
  desktop_lyric_letter_spacing: '20', fullscreen_lyric_color: '#69db7c',
  fullscreen_lyric_letter_spacing: '-5', fullscreen_bg_enabled: '1',
  fullscreen_bg_type: 'image', fullscreen_bg_name: 'x.png',
  quality: 'lossless', desktop_lyric_style: 'neon', fullscreen_lyric_font_scale: '80',
});
check(g.layout === 'petals' && JSON.stringify(g.decor) === '["snow"]' && g.opacity === 0, '全局拼装版式/装饰旧单选迁移/透明');
check(g.dlColorCustom === true && g.dlHighlightCustom === false, '全局自定义标记拼装');
check(g.fsColor === '#69db7c' && g.fsLetterSpacing === -5 && g.dlLetterSpacing === 20, '全局两套分开拼装');
check(g.fsBgEnabled && g.fsBgName === 'x.png', '全局背景选择拼装');
check(g.quality === 'lossless' && g.dlVariant === 'neon', '全局音质/样式拼装');
check(g.fsFontScale === 80, '全局字号缩放拼装');

// 集成断言：开关入口、切歌套用、最小化按钮与权限。
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('prepareSongMemory') && player.includes('recordCovered'), '切歌套用+调整分流在 player');
check(player.includes("st.song_memory !== '0'"), '歌曲记忆默认开');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(fs.includes('歌曲记忆') && fs.includes('p.setSongMemory'), '全屏顶栏歌曲记忆开关');
check(fs.includes('最小化') && fs.includes('.minimize()'), '全屏顶栏最小化按钮');
const views = readFileSync('src/components/Views.tsx', 'utf8');
check(views.includes('歌曲记忆') && views.includes('p.setSongMemory'), '设置页歌曲记忆开关');
const caps = readFileSync('src-tauri/capabilities/default.json', 'utf8');
check(caps.includes('core:window:allow-minimize'), 'allow-minimize 权限');

// 切歌立即响应：同步目标序号防连点读旧 index、点击先停旧声切界面、旧取链作废。
check(player.includes('targetIndexRef.current = index') && player.includes('const base = targetIndexRef.current ?? s.index'), '连点按同步目标序号推进');
check(player.includes('switchImmediately') && player.includes('resetDeck(audioRef.current)'), '点击立即停旧声切新歌并清旧 src');
check(player.includes('!audio.src || stateRef.current.error'), '取链失败后点播放重取当前歌不播上一首');
check(player.includes('seq !== playbackSeqRef.current'), '快速连点旧取链作废按最后一次');
check(!/currentTime\) > 3/.test(player), '上一首永远退一首不被重播本首吞掉');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-song-memory OK');
