// 全局音量持久化纯逻辑测试：解析/钳制/静音往返 + player 接线断言。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/volume.ts',
  '--outDir', path.join(os.tmpdir(), 'volume-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { normalizeVolume, parseVolumeSettings, volumeSettingsPatch, volumeAfterWheel, VOLUME_DEFAULT } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'volume-out', 'volume.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(VOLUME_DEFAULT === 0.8, '默认音量 0.8 不变');
check(normalizeVolume('0.35') === 0.35 && normalizeVolume(0) === 0, '字符串/静音 0 保留');
check(normalizeVolume(5) === 1 && normalizeVolume(-1) === 0, '超界钳制 0–1');
check(normalizeVolume('') === 0.8 && normalizeVolume('abc') === 0.8 && normalizeVolume(undefined) === 0.8, '空/非法/缺失回默认');
check(normalizeVolume(NaN, 0.5) === 0.5, 'NaN 回传入兜底');

const fresh = parseVolumeSettings(null);
check(fresh.volume === 0.8 && fresh.lastVolume === 0.8, '无存档回默认 0.8');
const muted = parseVolumeSettings({ volume: '0', volume_before_mute: '0.35' });
check(muted.volume === 0 && muted.lastVolume === 0.35, '静音状态+静音前音量恢复');
const normal = parseVolumeSettings({ volume: '0.6' });
check(normal.volume === 0.6 && normal.lastVolume === 0.6, '只有音量时静音前音量跟当前');
const dirty = parseVolumeSettings({ volume: '9', volume_before_mute: '0' });
check(dirty.volume === 1 && dirty.lastVolume === 1, '脏值钳制且静音前音量恒 >0');
const dirtyMuted = parseVolumeSettings({ volume: '0', volume_before_mute: 'x' });
check(dirtyMuted.volume === 0 && dirtyMuted.lastVolume === 0.8, '静音+脏静音前音量回默认');

const patch = volumeSettingsPatch(0, 0.35);
check(patch.volume === '0' && patch.volume_before_mute === '0.35', '静音落盘两键');
const roundTrip = parseVolumeSettings(volumeSettingsPatch(0.42, 0.42));
check(roundTrip.volume === 0.42 && roundTrip.lastVolume === 0.42, '存取往返');
check(volumeSettingsPatch(0, 0).volume_before_mute === '0.8', '静音前音量非正落默认不落 0');

// 滚轮调音量：上滚 +5%、下滚 -5%、钳制 0–1、无滚动不变。
check(volumeAfterWheel(0.5, -100) === 0.55, '滚轮上滚加 5%');
check(volumeAfterWheel(0.5, 100) === 0.45, '滚轮下滚减 5%');
check(volumeAfterWheel(0.98, -100) === 1 && volumeAfterWheel(0.02, 100) === 0, '滚轮钳制 0–1');
check(volumeAfterWheel(0.5, 0) === 0.5, '无滚动音量不变');

// 接线断言：启动恢复、改动防抖落盘、音量全局不进歌曲记忆
// （切歌套用不动音量，setVolume/toggleMute 不走 recordCovered）。
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('parseVolumeSettings(st)'), '启动从设置恢复全局音量');
check(player.includes('songMemoryFromSettings(st)'), '全局配置拼装不带音量');
// 第 3 批音量分设备：恢复先认上次设备、没记过用全局
// savedVolume 兜底，静音前音量随设备恢复。
check(player.includes('deviceVolumeFor(') && player.includes('savedVolume)'),
  '恢复音量按设备（全局兜底）');
check(player.includes("dispatch({ type: 'SET_VOLUME', volume: deviceVolume.volume })"), '恢复音量进界面状态');
check(player.includes('lastVolumeRef.current = deviceVolume.lastVolume'), '静音前音量恢复');
check(!player.includes('recordCovered({ volume'), '改音量不记歌曲记忆');
check((player.match(/scheduleVolumeSave\(\)/g) || []).length >= 2, 'setVolume/toggleMute 都落盘');
check(player.includes('volumeSettingsPatch(stateRef.current.volume, lastVolumeRef.current)'),
  '落盘写当前全局音量');
check(player.includes('if (!settingsLoadedRef.current) return;'), '设置未读完不落盘盖存档');
const applyBody = player.slice(player.indexOf('const applySongConfig'), player.indexOf('const prepareSongMemory'));
check(!applyBody.includes('saveSettings') && !applyBody.includes('scheduleVolumeSave'),
  '切歌套用不写全局设置');
check(!applyBody.includes('SET_VOLUME') && !applyBody.includes('.volume'),
  '切歌套用配置不动全局音量');
// 入口汇聚：滑杆/快捷键/迷你都走 setVolume，静音走 toggleMute。
check(player.includes("case 'volume-up': setVolume") && player.includes("action.startsWith('volume:')"),
  '快捷键/迷你音量走 setVolume');
const vc = readFileSync('src/components/VolumeControl.tsx', 'utf8');
check(vc.includes('setVolume(parseFloat') && vc.includes('onClick={toggleMute}'),
  '播放栏/全屏共用滑杆+静音走 setVolume/toggleMute');
check(vc.includes("addEventListener('wheel', onWheel, { passive: false })")
  && vc.includes('e.preventDefault()') && vc.includes('volumeAfterWheel'),
  '音量控件滚轮非被动监听拦页面滚动并调音量');
// sidecar 白名单放行两键（不放行保存会被 400 拒）。
const server = readFileSync('sidecar/server.go', 'utf8');
check(server.includes('"volume", "volume_before_mute"'), 'sidecar 设置白名单放行音量两键');

// 桌面歌词工具条音量：推送带 volume，滑杆 emit volume:/mute，
// 主窗口走同一 setVolume/toggleMute（分设备记忆照旧）。
const dl = readFileSync('src/components/DesktopLyric.tsx', 'utf8');
check(dl.includes('dl-volume-pop') && dl.includes('control(`volume:${clamped.toFixed(3)}`)')
  && dl.includes("control('mute')"), '桌面工具条音量滑杆+静音 emit');
check(player.includes('volume: s.volume,') && player.includes("case 'mute': toggleMute(); break;")
  && player.includes("event.payload.startsWith('volume:')"), '主窗口推送音量并处理工具条 volume/mute');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('test-volume OK');
