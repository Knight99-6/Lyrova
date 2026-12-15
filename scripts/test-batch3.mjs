// 队列第 3 批测试：三步上手、拼音注音、锁屏 SMTC、
// 听歌足迹、减少动画/字号档位、音量分设备、歌单去重
// 失效、智能续播 + 各入口接线断言。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const outDir = path.join(os.tmpdir(), 'batch3-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/batch3.ts', 'src/lib/pinyin.ts', 'src/lib/volume.ts',
  'src/lib/lyricAnim.ts', 'src/lib/types.ts',
  '--outDir', outDir,
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const batch3 = await import(pathToFileURL(path.join(outDir, 'batch3.js')).href);
const pinyin = await import(pathToFileURL(path.join(outDir, 'pinyin.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// ---- 1 三步上手 ----
check(batch3.onboardingShouldShow({}) === true, '没完成过引导首次弹');
check(batch3.onboardingShouldShow({ onboarding_done: '1' }) === false,
  '跳过/走完后不再弹');
check(batch3.onboardingShouldShow(null) === false
  && batch3.onboardingShouldShow(undefined) === false,
  '设置没读到不弹');
check(batch3.onboardingShouldShow({ disclaimer_accepted_version: '3' }) === false
  && batch3.onboardingShouldShow({ playback_state: '{"queue":[]}' }) === false,
  '老用户有存量设置不弹引导');
check(batch3.onboardingShouldShow(
  { onboarding_done: '', disclaimer_accepted_version: '3' }) === true,
  '设置页重新看清标记后照常弹');
const serverGo = readFileSync('sidecar/server.go', 'utf8');
check(serverGo.includes('"onboarding_done", "fullscreen_presets"'),
  'sidecar 保存白名单放行 onboarding_done（漏了会每次都弹）');
check(batch3.ONBOARDING_STEPS.length === 3
  && batch3.ONBOARDING_STEPS.map((s) => s.id).join(',') === 'login,layout,shortcuts',
  '三步：登录平台/选版式装饰/快捷键');

// ---- 2 拼音注音 ----
check(pinyin.PINYIN_DICT_SIZE >= 1000,
  `拼音字典字数 ${pinyin.PINYIN_DICT_SIZE}（≥1000）`);
check(pinyin.pinyinOf('阑') === 'lán' && pinyin.pinyinOf('珊') === 'shān'
  && pinyin.pinyinOf('缱') === 'qiǎn' && pinyin.pinyinOf('绻') === 'quǎn'
  && pinyin.pinyinOf('旖') === 'yǐ' && pinyin.pinyinOf('旎') === 'nǐ'
  && pinyin.pinyinOf('蹁') === 'pián' && pinyin.pinyinOf('跹') === 'xiān',
  '常见生僻字注音正确（阑珊/缱绻/旖旎/蹁跹）');
check(pinyin.pinyinOf('爱') === 'ài' && pinyin.pinyinOf('梦') === 'mèng'
  && pinyin.pinyinOf('泪') === 'lèi', '歌词高频字注音');
check(pinyin.pinyinOf('龘') === '', '查不到不标');
const annotated = pinyin.annotatePinyin('爱A 梦!');
check(annotated.length === 5
  && annotated[0].pinyin === 'ài'
  && annotated[1].pinyin === '' && annotated[2].pinyin === ''
  && annotated[3].pinyin === 'mèng' && annotated[4].pinyin === '',
  '整行拆字：英文/空格/标点不标');
const cov = pinyin.pinyinCoverage('阑珊处蓦然回首');
check(cov.han === 7 && cov.covered === 7, '覆盖率口径：常见句全覆盖');
const cov2 = pinyin.pinyinCoverage('龘龘爱');
check(cov2.han === 3 && cov2.covered === 1, '覆盖率口径：生僻查不到计未覆盖');

// ---- 3 SMTC 状态拼装 ----
const song = { id: '1', name: '歌', artist: '歌手', album: '专辑', duration: 240 };
const smtc = batch3.buildSmtcState(song, true, 'http://127.0.0.1/cover', 83, 240);
check(smtc.title === '歌' && smtc.artist === '歌手' && smtc.album === '专辑'
  && smtc.coverUrl.includes('cover') && smtc.playing === true
  && smtc.durationSec === 240 && smtc.positionSec === 83,
  'SMTC 标题/歌手/专辑/封面/状态/进度齐全');
const smtcEmpty = batch3.buildSmtcState(null, true, 'x', -1, 0);
check(smtcEmpty.title === '' && smtcEmpty.playing === false
  && smtcEmpty.coverUrl === '' && smtcEmpty.positionSec === 0,
  '没歌时 SMTC 清空不留残影');
check(batch3.LOCK_SCREEN_NOTE.includes('不开放')
  && batch3.LOCK_SCREEN_NOTE.includes('桌面歌词'),
  '锁屏说明：明说不开放 + 替代方案');

// ---- 4 听歌足迹分组 ----
const now = new Date(2026, 11, 15, 12, 0, 0);
const at = (y, m, d, hh, mm) => Math.floor(new Date(y, m, d, hh, mm).getTime() / 1000);
const hist = [
  { hash: 'a', name: 'A', played_at: at(2026, 11, 15, 9, 30) },
  { hash: 'b', name: 'B', played_at: at(2026, 11, 15, 11, 0) },
  { hash: 'c', name: 'C', played_at: at(2026, 11, 14, 22, 15) },
  { hash: 'd', name: 'D', played_at: at(2026, 11, 10, 8, 0) },
  { hash: 'e', name: 'E', played_at: at(2025, 0, 3, 8, 0) },
  { hash: 'f', name: 'F', played_at: 0 },
];
const groups = batch3.groupHistoryByDay(hist, now);
check(groups.length === 4, '足迹按天分组（无效时间剔除）');
check(groups[0].label === '今天' && groups[0].items.map((i) => i.hash).join('') === 'ba',
  '今天组内时间倒序');
check(groups[1].label === '昨天', '昨天标签');
check(groups[2].label.includes('12月10日') && groups[2].label.includes('周'),
  '同年日期带星期');
check(groups[3].label.startsWith('2025年'), '跨年带年份');
check(batch3.historyTimeLabel(at(2026, 11, 15, 9, 5)) === '09:05', '足迹时间标签补零');

// ---- 5 减少动画 / 字号档位 ----
check(batch3.effectiveLyricAnim('wave', true) === 'light'
  && batch3.effectiveLyricAnim('rise', true) === 'light'
  && batch3.effectiveLyricAnim('blur', true) === 'light'
  && batch3.effectiveLyricAnim('fill', true) === 'light',
  '减少动画逐字动画降级静态点亮');
check(batch3.effectiveLyricAnim('wave', false) === 'wave', '没开减少动画动画不变');
check(batch3.FONT_SIZE_TIERS.map((t) => t.scale).join(',') === '100,125,150',
  '字号档位标准/大/特大');
check(batch3.fontSizeTierForScale(125) === 'large'
  && batch3.fontSizeTierForScale(110) === '', '档位识别（细调值不冒充档位）');

// ---- 6 音量分设备 ----
const map = batch3.parseDeviceVolumes('{"dev1":{"volume":0.3,"lastVolume":0.3},"bad":1}');
check(map.dev1.volume === 0.3 && !('bad' in map), '设备音量表解析+脏值剔除');
check(Object.keys(batch3.parseDeviceVolumes('not json')).length === 0
  && Object.keys(batch3.parseDeviceVolumes('')).length === 0,
  '设备音量表损坏回空');
const fallback = { volume: 0.8, lastVolume: 0.8 };
check(batch3.deviceVolumeFor(map, 'dev1', fallback).volume === 0.3,
  '切回记过的设备恢复其音量');
check(batch3.deviceVolumeFor(map, 'dev2', fallback).volume === 0.8,
  '没记过的设备用当前音量不跳变');
const map2 = batch3.withDeviceVolume(map, 'dev2', { volume: 0, lastVolume: 0.5 });
check(map2.dev2.volume === 0 && map2.dev2.lastVolume === 0.5
  && JSON.parse(batch3.serializeDeviceVolumes(map2)).dev1.volume === 0.3,
  '写入设备音量（静音+静音前）可序列化');
check(batch3.normalizeDeviceId('') === 'default'
  && batch3.normalizeDeviceId(null) === 'default', '拿不到设备名按默认设备');
const picked = batch3.pickDefaultOutputDevice([
  { deviceId: 'default', kind: 'audiooutput', label: 'Default - 扬声器 (Realtek)' },
  { deviceId: 'abc', kind: 'audiooutput', label: '扬声器 (Realtek)' },
  { deviceId: 'xyz', kind: 'audiooutput', label: '耳机 (USB)' },
  { deviceId: 'mic', kind: 'audioinput', label: '麦克风' },
]);
check(picked.id === 'abc' && picked.label === '扬声器 (Realtek)',
  '认默认输出设备（剥 Default 前缀对上真设备）');
const pickedLabelOnly = batch3.pickDefaultOutputDevice([
  { deviceId: 'default', kind: 'audiooutput', label: '默认 - 蓝牙耳机' },
]);
check(pickedLabelOnly.label === '蓝牙耳机' && pickedLabelOnly.id.startsWith('label:'),
  '只有默认条目时用标签作键');
const pickedNone = batch3.pickDefaultOutputDevice([
  { deviceId: 'default', kind: 'audiooutput', label: '' },
  { deviceId: 'abc', kind: 'audiooutput', label: '' },
]);
check(pickedNone.id === 'default' && pickedNone.label === '默认输出设备',
  '标签全空回默认设备（限制明说）');

// ---- 7 去重 / 失效 ----
const mk = (id, name, artist, duration, source) => ({ id, name, artist, duration, source });
const dupSongs = [
  mk('1', '晴天', '周杰伦', 269),
  mk('2', '晴天', '周杰伦', 269),
  mk('3', '晴天', '周杰伦', 240),
  mk('4', '晴天 ', '周杰伦', 269),
  mk('5', '夜曲', '周杰伦', 226),
  mk('5', '夜曲', '周杰伦', 227),
];
const dupGroups = batch3.findDuplicates(dupSongs);
const dupTotal = dupGroups.reduce((n, g) => n + g.duplicates.length, 0);
check(dupTotal === 3, `去重判定（同名歌手时长+同 id）共 ${dupTotal} 首多余`);
check(dupGroups.every((g) => g.keep && g.duplicates.length >= 1),
  '每组保留第一份');
check(batch3.findDuplicates([mk('1', 'A', 'B', 100), mk('2', 'C', 'D', 100)]).length === 0,
  '无重复不误判');
check(batch3.classifyProbeError('请求超时（90 秒）') === 'unknown'
  && batch3.classifyProbeError('Failed to fetch') === 'unknown'
  && batch3.classifyProbeError('连不上本地音源服务') === 'unknown',
  '网络/超时判未知不建议删');
check(batch3.classifyProbeError('该歌曲无版权') === 'dead'
  && batch3.classifyProbeError('取链失败：权益不足') === 'dead',
  '无版权/权益不足判失效');
check(batch3.isLocalSong(mk('local:1', 'A', 'B', 1)) === true
  && batch3.isLocalSong(mk('1', 'A', 'B', 1, 'local')) === true
  && batch3.isLocalSong(mk('1', 'A', 'B', 1, 'kugou')) === false,
  '本地歌不探活');
check(batch3.probeBatches([1, 2, 3, 4, 5, 6, 7]).map((b) => b.length).join(',') === '3,3,1',
  '探活限速分批并发 3');

// ---- 8 智能续播 ----
check(batch3.resumeHintText('晴天', 83, 269) === '上次听到《晴天》1:23，继续听吗？',
  '听到一半弹续播提示');
check(batch3.resumeHintText('晴天', 5, 269) === null, '刚开头不打扰');
check(batch3.resumeHintText('晴天', 260, 269) === null, '快播完不打扰');
check(batch3.resumeHintText('', 83, 269) === null, '没歌名不提示');
check(batch3.resumeHintText('晴天', 83, 0) !== null, '时长未知按一半提示');

// ---- 接线断言 ----
const app = readFileSync('src/App.tsx', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const player = readFileSync('src/lib/player.tsx', 'utf8');
const onboarding = readFileSync('src/components/Onboarding.tsx', 'utf8');
const rust = readFileSync('src-tauri/src/main.rs', 'utf8');
const smtcRs = readFileSync('src-tauri/src/smtc.rs', 'utf8');
const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8');
const css = readFileSync('src/index.css', 'utf8');

// 1 三步上手：跳过常驻、完成写标记、设置页可重看
check(onboarding.includes('跳过') && onboarding.includes('上一步')
  && onboarding.includes('下一步') && onboarding.includes('ONBOARDING_SETTING_KEY'),
  '引导跳过/上一步/下一步/写标记');
check(app.includes('<Onboarding') && views.includes('重新看三步上手'),
  '引导挂载+设置页重看入口');
check(css.includes('.onboarding-backdrop { z-index: 200; }'),
  '引导层级低于免责声明');

// 2 拼音：默认关、顶栏开关、ruby 渲染、设置页明说覆盖
check(player.includes("st.fullscreen_pinyin === '1'"), '拼音默认关');
check(fsx.includes("id: 'pinyin'") && fsx.includes('annotatePinyin')
  && fsx.includes('<ruby') && css.includes('.fs-ruby rt'),
  '全屏顶栏拼音开关+ruby 注音');
check(views.includes('PINYIN_DICT_SIZE') && views.includes('查不到的字不标注'),
  '设置页明说字典覆盖口径');

// 3 SMTC：Rust 命令+按钮回通道+前端同步+MediaSession
check(rust.includes('fn set_smtc_state') && rust.includes('set_smtc_state,')
  && rust.includes('smtc::install'), 'Rust SMTC 命令注册+安装');
check(smtcRs.includes('ISystemMediaTransportControlsInterop')
  && smtcRs.includes('GetForWindow')
  && smtcRs.includes('SetTitle') && smtcRs.includes('SetArtist')
  && smtcRs.includes('SetAlbumTitle') && smtcRs.includes('SetThumbnail')
  && smtcRs.includes('UpdateTimelineProperties')
  && smtcRs.includes('emit_player_control'),
  'SMTC 标题歌手专辑封面时间线+按钮回 player-control');
check(cargo.includes('"Media"') && cargo.includes('"Storage_Streams"')
  && cargo.includes('"Win32_System_WinRT"'), 'SMTC windows features');
check(player.includes("invoke('set_smtc_state'") && player.includes('mediaSession')
  && player.includes('buildSmtcState'), '前端同步 SMTC+MediaSession');
check(views.includes('LOCK_SCREEN_NOTE'), '设置页锁屏说明');

// 4 足迹：入口+分组+点播
check(app.includes("nav('timeline')") && app.includes('听歌足迹')
  && views.includes('groupHistoryByDay') && views.includes('api.history(500)')
  && css.includes('.timeline-list'), '足迹入口+按天分组+时间轴样式');

// 5 减少动画：默认关、装饰关、降级、字号档位
check(player.includes("st.reduce_motion === '1'"), '减少动画默认关');
check(fsx.includes('fs-reduce-motion') && fsx.includes('!p.reduceMotion')
  && fsx.includes('effectiveLyricAnim(player.lyricAnim, player.reduceMotion)')
  && css.includes('.fs-reduce-motion *'),
  '减少动画关装饰+逐字降级+CSS 动画停');
check(player.includes('effectiveLyricAnim(lyricAnimRef.current, reduceMotionRef.current)'),
  '桌面歌词动画同步降级');
check(views.includes('FONT_SIZE_TIERS') && views.includes('减少动画'),
  '设置页减少动画+字号档位');

// 6 音量分设备：枚举+devicechange+存设置+限制明说
check(player.includes('enumerateDevices') && player.includes('devicechange')
  && player.includes('volume_by_device') && player.includes('pickDefaultOutputDevice'),
  '设备枚举+切换恢复+分设备存设置');
check(views.includes('当前输出设备') && views.includes('拿不到设备名'),
  '设置页设备名+限制明说');

// 7 歌单工具：入口+限速+清理
check(views.includes('PlaylistTools') && views.includes('去重检测')
  && views.includes('失效检测') && views.includes('probeBatches')
  && views.includes('PROBE_BATCH_DELAY_MS') && views.includes('classifyProbeError'),
  '歌单去重/失效工具+限速探活');
check(views.includes('一键清理全部重复') && views.includes('一键清理全部失效'),
  '重复/失效一键清理');

// 8 续播：恢复提示+继续/不用了
check(player.includes('resumeHintText(song.name, saved.currentTime')
  && app.includes('上次的故事还没听完') && app.includes('接着听')
  && app.includes('resume-vinyl') && app.includes('resume-bars')
  && app.includes('dismissResumeHint') && app.includes('continueResume')
  && css.includes('resume-vinyl-spin') && css.includes('backdrop-filter: blur(20px)')
  && css.includes('var(--btn-bg'), '智能续播唱片版横幅（主题色+毛玻璃）');

// 默认顶栏不变，新项进更多菜单
check(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'export', 'colors', 'quality']"),
  '默认顶栏不变');

assert.equal(failures, 0, `${failures} 项失败`);
console.log('test-batch3 OK');
