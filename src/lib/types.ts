// 与 Go sidecar 的 model.Song / Playlist / TopList 对应的类型。
import type { DesktopLyricStyle } from './desktopLyricStyle';
import type { LyricAnimStyle } from './lyricAnim';
export interface Song {
  id: string;
  name: string;
  artist: string;
  album: string;
  album_id?: string;
  duration: number; // 秒
  size?: number;
  bitrate?: number;
  source?: string;
  url?: string;
  ext?: string;
  cover?: string;
  link?: string;
  extra?: Record<string, string>;
  is_vip?: boolean;
}

export interface Playlist {
  id: string;
  name: string;
  cover: string;
  track_count: number;
  play_count: number;
  creator: string;
  description: string;
  source: string;
  link?: string;
  extra?: Record<string, string>;
}

export interface Artist {
  id: string;
  name: string;
  cover: string;
  song_count: number;
  album_count: number;
  fans_count: number;
  description: string;
}

export interface TopList {
  id: string;
  name: string;
  cover: string;
  description: string;
  update_frequency: string;
  track_count: number;
  play_count: number;
  source: string;
  link?: string;
}

export interface QualityOption {
  value: string;
  label: string;
  format: string;
  bitrate?: number;
  vip?: boolean;
}

export interface AuthStatus {
  logged_in: boolean;
  vip: boolean;
  vip_error?: string;
  user_id?: string;
  // Cookie 构成：app（仅扫码）、web（仅网页导入）、merged（两者合并，
  // 最完整）、anonymous（未登录）。songinfo_v2 为 true 时网页取链
  // 通道可用。
  cookie_source?: 'app' | 'web' | 'merged' | 'anonymous';
  app_cookie?: boolean;
  web_cookie?: boolean;
  songinfo_v2?: boolean;
  // App token 已确认被顶（手机端互踢/风控），重扫会顶手机。
  app_expired?: boolean;
  app_expired_at?: number;
  // 酷狗概念版独立登录状态（与正式版分开，互不覆盖）。
  lite?: AuthStatus;
}

// POST /api/auth/cookie 的返回：只含字段名与布尔值，不含任何 Cookie 值。
export interface CookieImportResult {
  logged_in: boolean;
  user_id?: string;
  cookie_source?: 'app' | 'web' | 'merged' | 'anonymous';
  app_cookie?: boolean;
  web_cookie?: boolean;
  songinfo_v2?: boolean;
  added_web_fields?: string[];
  missing_web_fields?: string[];
  message?: string;
}

export interface HistoryItem extends Song {
  played_at: number;
  hash: string;
}

export interface FavoriteItem extends Song {
  added_at: number;
  hash: string;
}

export interface CacheStatus {
  count: number;
  bytes: number;
  max_bytes: number;
  max_count: number;
  dir: string;
}

// 已缓存列表一行：歌名/歌手可能为空（历史和收藏里都没有时），
// 前端用 hash 占位显示。
export interface CachedItem {
  hash: string;
  name: string;
  artist: string;
  album: string;
  cover: string;
  duration: number;
  quality: string;
  ext: string;
  size: number;
  downloaded_at: number;
  last_played_at: number;
}

export function songHash(s: Song): string {
  return s.id || s.extra?.hash || '';
}

// 主窗口推给桌面歌词窗的当前行：带逐字时间戳和推送时刻的播放位置，
// 歌词窗用本地时钟插值逐字高亮，不靠推送频率。样式随推送带上，
// 设置页改字号/颜色/透明度时 200ms 内即时生效，不用重开歌词窗。
export interface DesktopLyricUpdate {
  title: string;
  artist: string;
  playing: boolean;
  tMs: number;
  style: DesktopLyricStyle;
  // 下一句原文（双行/竖排版式的次行用）；没有下一句为空。
  // 次行规则：有译文/罗马音时次行显示译文（与现规则一致），
  // 没有才显示下一句。
  nextLine?: string;
  prevLine?: string; // 多行模式上一句
  // 工具条状态随推送同步：当前歌收藏、随机开关、循环模式、锁定。
  favorite: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  locked: boolean;
  // 翻译/罗马音开关状态随推送，工具条「译/音」高亮用。
  translationOn?: boolean;
  romaOn?: boolean;
  // 全局模式状态随推送，工具条「全」高亮用。
  globalMode?: boolean;
  // 当前音量随推送，工具条音量滑杆同步（与播放栏同一音量）。
  volume?: number;
  // 歌词动画样式随推送（桌面横排样式用；镭射/竖排保留自身）。
  anim?: LyricAnimStyle;
  line: {
    start: number;
    end: number;
    words: { start: number; end: number; text: string }[];
    // 附属行已按主窗口开关过滤；翻译与罗马音各自开关、
    // 都开时桌面窗两行小字都显示（captain 定）。
    translation?: string;
    roma?: string;
  } | null;
  // 多屏歌词窗附加信息（第 2 批）：复用同一条
  // desktop-lyric-update 推送通道，桌面窗忽略此字段。
  // tMs 已含歌词时间偏移，三处显示同一口径。
  multi?: {
    layoutLabel: string;
    bodyColor: string;
    highlightColor: string;
    font: string; // 字体 id（自定义字体注册用）
    fontFamily: string;
    fontScale: number; // 百分比
    letterSpacing: number; // 百分之一 em
    cover: string;
    prevLine?: string;
    // 全屏翻译/罗马音开关过滤后的附属行（与桌面开关分开）。
    translation?: string;
    roma?: string;
    // 合唱模式：当前行/下一行分色，未开缺省。
    duetColor?: string;
    duetNextColor?: string;
  };
}

export function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatBytes(n: number): string {
  if (n >= 1 << 30) return `${(n / (1 << 30)).toFixed(1)} GB`;
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(0)} MB`;
  if (n >= 1 << 10) return `${(n / (1 << 10)).toFixed(0)} KB`;
  return `${n} B`;
}

// 本地歌单（sidecar SQLite 存，不同步酷狗云端）。
export interface LocalPlaylist {
  id: string;
  name: string;
  track_count?: number;
  created_at?: number;
  updated_at?: number;
}

// POST /api/download 起的下载任务状态（GET /api/download/status 轮询）。
// status 取值由后端定，前端按 done/completed/success 与
// failed/error 两组终态识别，其余都当进行中继续轮询。
export interface DownloadJobStatus {
  status: string;
  path?: string;
  error?: string;
  quality?: string;
  ext?: string;
}

// 相似歌曲种子：酷狗 album_audio_id 存在 song.extra 里，
// 有的来源（收藏/历史/缓存回填）没有，取不到返回空串。
export function albumAudioId(s: Song): string {
  return s.extra?.album_audio_id || s.extra?.albumAudioId || '';
}

// 私人 FM 上报用的 songid，同样藏在 extra 里，键名两种都认。
export function songIdOf(s: Song): string {
  return s.extra?.songid || s.extra?.song_id || '';
}
