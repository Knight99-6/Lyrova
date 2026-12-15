// 队列第 3 批纯逻辑：新用户三步上手、听歌足迹分组、
// 减少动画/字号档位、音量分设备记忆、歌单去重与失效
// 判定、智能续播提示、SMTC 状态拼装。全部纯函数，
// 渲染与副作用在组件/player/Rust 侧，测试直接跑这里。
import type { HistoryItem, Song } from './types';
// .js 后缀：测试脚本 tsc 编译后 node ESM 直接跑，
// 无后缀相对导入在 node 里解析不了（vite/tsc 均兼容）。
import { normalizeVolume } from './volume.js';
import type { VolumeSettings } from './volume.js';
import type { LyricAnimStyle } from './lyricAnim';

// ---- 1 新用户三步上手 ----
// 首次启动弹三步引导（登录平台/选版式装饰/快捷键），
// 右上角「跳过」随时退出；跳过或走完都写 onboarding_done，
// 之后不再弹。设置页可手动重看（清标记+事件唤起）。
export const ONBOARDING_SETTING_KEY = 'onboarding_done';
export const ONBOARDING_EVENT = 'lyrova-onboarding';

export function onboardingShouldShow(
  settings: Record<string, string> | null | undefined,
): boolean {
  if (!settings || settings[ONBOARDING_SETTING_KEY] === '1') return false;
  // 老用户（已有免责同意/播放记录等存量设置）升级上来没有
  // onboarding_done 键：不弹。键存在但为空是设置页「重新看」
  // 清的标记，照常弹；全新用户两样都没有，首次弹一次。
  if (!(ONBOARDING_SETTING_KEY in settings)
    && (settings.disclaimer_accepted_version || settings.playback_state)) {
    return false;
  }
  return true;
}

export interface OnboardingStep {
  id: 'login' | 'layout' | 'shortcuts';
  title: string;
  body: string;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'login',
    title: '第一步：登录平台',
    body: 'Lyrova 本身没有曲库，歌都来自你自己登录的平台账号。点左下角「登录酷狗」扫码登录；也可以在登录窗口里同时登录网易云、QQ音乐等多个平台，一首歌某个平台没版权时会自动换有版权的平台播（补播），音质和歌词跟实际播放的平台走。不登录也能先逛首页和榜单，但多数歌播不了。',
  },
  {
    id: 'layout',
    title: '第二步：选版式和装饰',
    body: '播一首歌后点播放条封面（或按 Ctrl+Alt+Shift+F）进全屏歌词：顶栏「版式」里有十几种歌词版式可换，「装饰」可叠加星轨、雨丝等透明装饰，颜色、字体、字号、字间距都能调。每首歌的版式、装饰、背景会被单独记住（歌曲记忆），下次播这首还是你调好的样子。桌面歌词在设置页开启，贴在桌面上逐字高亮。',
  },
  {
    id: 'shortcuts',
    title: '第三步：记住几个快捷键',
    body: '全局快捷键（应用在后台也能用）：Ctrl+Alt+Shift+空格 播放/暂停，Ctrl+Alt+Shift+←/→ 上一首/下一首，Ctrl+Alt+Shift+F 全屏歌词，Ctrl+Alt+Shift+L 桌面歌词，媒体键（播放/暂停、切歌）也可用。应用内：空格 播放/暂停，←/→ 切歌，↑/↓ 音量，全屏时 L 换版式。全局快捷键可在设置页改绑。',
  },
];

// ---- 4 听歌足迹：按天分组 ----
// 复用 history 数据（played_at 秒级时间戳），按本地自然日
// 分组、组内时间倒序，组间最近在前。标签：今天/昨天/
// M月D日（周X），跨年带年份。
export interface HistoryDayGroup {
  key: string; // YYYY-MM-DD（本地）
  label: string;
  items: HistoryItem[];
}

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dayKeyOf(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function historyDayLabel(key: string, now: Date): string {
  const today = dayKeyOf(now);
  const yesterday = dayKeyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (key === today) return '今天';
  if (key === yesterday) return '昨天';
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const base = `${m}月${d}日（${WEEKDAY_LABELS[date.getDay()]}）`;
  return y === now.getFullYear() ? base : `${y}年${base}`;
}

export function groupHistoryByDay(
  items: HistoryItem[],
  now: Date = new Date(),
): HistoryDayGroup[] {
  const groups = new Map<string, HistoryItem[]>();
  for (const item of items) {
    if (!Number.isFinite(item.played_at) || item.played_at <= 0) continue;
    const key = dayKeyOf(new Date(item.played_at * 1000));
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, list]) => ({
      key,
      label: historyDayLabel(key, now),
      items: [...list].sort((a, b) => b.played_at - a.played_at),
    }));
}

// 足迹一行的时间标签（HH:MM，本地）。
export function historyTimeLabel(playedAtSec: number): string {
  const d = new Date(playedAtSec * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

// ---- 5 减少动画 / 字号档位 ----
// 减少动画开：装饰动画关（canvas 装饰不渲染、CSS 动画
// 全停），逐字动画降级为静态点亮（light：只变色填充，
// 无升起/波浪/模糊位移）。桌面歌词推送同步降级。
export function effectiveLyricAnim(
  anim: LyricAnimStyle,
  reduceMotion: boolean,
): LyricAnimStyle {
  return reduceMotion ? 'light' : anim;
}

// 歌词字号放大档位：写全屏歌词字号缩放（fullscreenLyricFontScale，
// 60–160%），档位只是快捷入口，滑杆细调照常。
export const FONT_SIZE_TIERS = [
  { id: 'standard', label: '标准', scale: 100 },
  { id: 'large', label: '大', scale: 125 },
  { id: 'xlarge', label: '特大', scale: 150 },
] as const;

export function fontSizeTierForScale(scale: number): string {
  const tier = FONT_SIZE_TIERS.find((t) => t.scale === scale);
  return tier ? tier.id : '';
}

// ---- 6 音量分设备记忆 ----
// 按输出设备记音量：设置表 volume_by_device 存 JSON
// {设备键: {volume, lastVolume}}，volume_device_id/label
// 记上次设备。设备键来自 enumerateDevices 的默认输出
// 设备标签；拿不到设备名（标签为空/接口不可用）时统一
// 用 DEFAULT_DEVICE_ID 按默认设备记，限制在设置页明说。
export const DEFAULT_DEVICE_ID = 'default';
export const DEFAULT_DEVICE_LABEL = '默认输出设备';

export type DeviceVolumeMap = Record<string, VolumeSettings>;

export function normalizeDeviceId(id: unknown): string {
  return typeof id === 'string' && id.trim() ? id.trim() : DEFAULT_DEVICE_ID;
}

export function parseDeviceVolumes(raw: string | null | undefined): DeviceVolumeMap {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: DeviceVolumeMap = {};
    for (const [id, v] of Object.entries(data)) {
      if (!v || typeof v !== 'object') continue;
      const rec = v as Record<string, unknown>;
      const volume = normalizeVolume(rec.volume);
      const last = normalizeVolume(rec.lastVolume, volume > 0 ? volume : 0.8);
      out[normalizeDeviceId(id)] = {
        volume,
        lastVolume: last > 0 ? last : (volume > 0 ? volume : 0.8),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeDeviceVolumes(map: DeviceVolumeMap): string {
  return JSON.stringify(map);
}

// 切到某设备时该用的音量：记过用记的，没记过用当前
// 音量兜底（不跳变），并把当前值记为该设备初始值。
export function deviceVolumeFor(
  map: DeviceVolumeMap,
  deviceId: string,
  fallback: VolumeSettings,
): VolumeSettings {
  return map[normalizeDeviceId(deviceId)] ?? fallback;
}

export function withDeviceVolume(
  map: DeviceVolumeMap,
  deviceId: string,
  settings: VolumeSettings,
): DeviceVolumeMap {
  const volume = normalizeVolume(settings.volume);
  const last = normalizeVolume(settings.lastVolume, volume > 0 ? volume : 0.8);
  return {
    ...map,
    [normalizeDeviceId(deviceId)]: {
      volume,
      lastVolume: last > 0 ? last : (volume > 0 ? volume : 0.8),
    },
  };
}

// 从 enumerateDevices 结果里认当前默认输出设备：
// deviceId='default' 的条目标签形如「Default - 扬声器 (…)」
// 或直接是设备名；剥掉 Default 前缀后与其它条目标签
// 对上就用那台的 deviceId+标签；对不上用标签本身作键
// （标签变了就是换了设备）；标签全空回默认设备。
export interface AudioDeviceLike {
  deviceId: string;
  kind: string;
  label: string;
}

export function pickDefaultOutputDevice(
  devices: AudioDeviceLike[],
): { id: string; label: string } {
  const outputs = devices.filter((d) => d.kind === 'audiooutput');
  const def = outputs.find((d) => d.deviceId === 'default');
  const strip = (label: string) => label
    .replace(/^default\s*[-–—:：]\s*/i, '')
    .replace(/^默认\s*[-–—:：]\s*/, '')
    .trim();
  if (def && def.label.trim()) {
    const name = strip(def.label);
    const match = outputs.find(
      (d) => d.deviceId !== 'default' && strip(d.label) === name && name,
    );
    if (match) return { id: match.deviceId, label: name };
    return { id: `label:${name}`, label: name };
  }
  const first = outputs.find((d) => d.label.trim());
  if (first) return { id: first.deviceId, label: strip(first.label) };
  return { id: DEFAULT_DEVICE_ID, label: DEFAULT_DEVICE_LABEL };
}

// ---- 7 歌单去重 / 失效检测 ----
// 去重口径：同歌名+歌手（归一化空白/大小写/全半角括号）
// + 时长（秒，四舍五入；时长未知 0 时只按歌名歌手，
// 但同 id 必判重）。保留第一份，其余列为重复可清理。
export function normalizeSongText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
}

export function dedupeKey(song: Song): string {
  const dur = song.duration > 0 ? Math.round(song.duration) : 0;
  return `${normalizeSongText(song.name)}|${normalizeSongText(song.artist)}|${dur}`;
}

export interface DuplicateGroup {
  key: string;
  keep: Song;
  duplicates: Song[];
}

export function findDuplicates(songs: Song[]): DuplicateGroup[] {
  const byKey = new Map<string, Song[]>();
  const byId = new Map<string, Song[]>();
  for (const song of songs) {
    const key = dedupeKey(song);
    const list = byKey.get(key);
    if (list) list.push(song);
    else byKey.set(key, [song]);
    if (song.id) {
      const idList = byId.get(song.id);
      if (idList) idList.push(song);
      else byId.set(song.id, [song]);
    }
  }
  const groups: DuplicateGroup[] = [];
  const claimed = new Set<Song>();
  // 同 id 重复优先成组（同一首歌加了两次，时长口径可能
  // 因来源不同差 1 秒漏判，id 相同必是重复）。
  for (const [id, list] of byId) {
    if (list.length < 2) continue;
    groups.push({ key: `id:${id}`, keep: list[0], duplicates: list.slice(1) });
    list.forEach((s) => claimed.add(s));
  }
  for (const [key, list] of byKey) {
    const rest = list.filter((s) => !claimed.has(s));
    if (rest.length < 2) continue;
    // 同名同歌手同时长但 id 不同（不同来源同一首）也判重。
    groups.push({ key, keep: rest[0], duplicates: rest.slice(1) });
    rest.forEach((s) => claimed.add(s));
  }
  return groups;
}

// 失效判定：取链成功=正常；失败分两类——网络/超时/
// sidecar 没起是「未知」（不能据此删歌），其余取链失败
// （无版权/下架/权益不足）判「失效」。本地歌不探活。
export type ProbeVerdict = 'ok' | 'dead' | 'unknown' | 'local';

const UNKNOWN_PROBE_PATTERNS = [
  '超时', 'timeout', 'network', 'fetch', 'sidecar', 'econnrefused',
  'failed to fetch', 'load failed', 'abort', '网络', '断连', '连不上',
];

export function classifyProbeError(message: string): ProbeVerdict {
  const lower = (message || '').toLowerCase();
  return UNKNOWN_PROBE_PATTERNS.some((p) => lower.includes(p)) ? 'unknown' : 'dead';
}

export function isLocalSong(song: Song): boolean {
  return song.source === 'local' || song.id.startsWith('local:');
}

// 探活限速：并发上限 + 批间间隔，组件按此分批跑，
// 不一口气打爆 sidecar/平台接口。
export const PROBE_CONCURRENCY = 3;
export const PROBE_BATCH_DELAY_MS = 300;

export function probeBatches<T>(items: T[], size: number = PROBE_CONCURRENCY): T[][] {
  const batches: T[][] = [];
  const n = Math.max(1, Math.floor(size) || 1);
  for (let i = 0; i < items.length; i += n) batches.push(items.slice(i, i + n));
  return batches;
}

// ---- 8 智能续播提示 ----
// 重启恢复已有（队列/进度放回播放条、暂停等按播放）。
// 智能补：上次听到一半（进度 ≥15 秒且没接近播完）时
// 弹续播提示，点「继续播放」从原进度播；刚开头/快播完
// 不打扰。
export const RESUME_HINT_MIN_SEC = 15;
export const RESUME_HINT_TAIL_SEC = 20;

export function formatResumeTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function resumeHintText(
  songName: string,
  currentTimeSec: number,
  durationSec: number,
): string | null {
  if (!songName) return null;
  if (!Number.isFinite(currentTimeSec) || currentTimeSec < RESUME_HINT_MIN_SEC) return null;
  if (durationSec > 0 && currentTimeSec >= durationSec - RESUME_HINT_TAIL_SEC) return null;
  return `上次听到《${songName}》${formatResumeTime(currentTimeSec)}，继续听吗？`;
}

// ---- 3 锁屏歌词 / SMTC ----
// Windows 锁屏界面不开放给普通应用自定义内容（锁屏只显示
// 系统媒体控件 SMTC 的标题/歌手/封面/播放控制，歌词行
// 没有公开接口塞进去）。能做的是把 SMTC 信息做齐：
// 标题/歌手/专辑/封面/播放状态/进度时间线 + 播放暂停
// 上一首下一首按钮。替代方案：桌面歌词、多屏歌词。
export const LOCK_SCREEN_NOTE =
  'Windows 锁屏界面不开放给普通应用自定义，歌词行塞不进锁屏（系统只显示媒体控件的歌名、歌手、封面和播放按钮）。Lyrova 已把这些信息同步给系统媒体控件，锁屏和音量浮层里能看到歌名歌手封面、能暂停切歌；想看歌词行用桌面歌词或多屏歌词。';

export interface SmtcState {
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  playing: boolean;
  durationSec: number;
  positionSec: number;
}

export function buildSmtcState(
  song: Song | null,
  playing: boolean,
  coverUrl: string,
  positionSec: number,
  durationSec: number,
): SmtcState {
  return {
    title: song?.name ?? '',
    artist: song?.artist ?? '',
    album: song?.album ?? '',
    coverUrl: song ? coverUrl : '',
    playing: !!song && playing,
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : (song?.duration ?? 0),
    positionSec: Number.isFinite(positionSec) && positionSec > 0 ? positionSec : 0,
  };
}
