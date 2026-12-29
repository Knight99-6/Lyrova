import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, sidecarBase } from './api';
import type { CustomFont } from './api';
import { loadAndRegisterCustomFonts, registerCustomFonts } from './customFonts';
import { TRANSLATION_FONT_DEFAULT, activeLineIndex, normalizeTranslationFontSize, parseLyric } from './lyrics';
import { inAppActionForKey } from './inAppShortcuts';
import { SLEEP_OFF, sleepForMinutes, sleepRemainingMs, sleepVolumeRatio } from './sleepTimer';
import type { SleepState } from './sleepTimer';
import { parsePlaybackState, serializePlaybackState } from './playbackState';
import { isAutoSkippablePlaybackError, isInterruptedPlayError, isRetryableMediaError, isRetryablePlaybackError, playbackErrorMessage } from './playbackError';
import { AUTO_SKIP_DELAY_MS, autoSkipExhausted, nextAutoSkipIndex, songFailureKey } from './autoSkip';
import { platformDisplayName } from './sourcePlatform';
import { bufferingStalled, crossfadeGains, effectiveFadeSeconds, fadeDurationSeconds, nextAutoIndex, normalizeCrossfadeSeconds, retryDelayMs, shouldPreload, shouldRetryPlayback } from './crossfade';
import { applyNetworkQuality, currentNetworkInfo, normalizeQuality } from './quality';
import { parseVolumeSettings, volumeSettingsPatch } from './volume';
import { SONG_MEMORY_DEFAULT, normalizeSongMemory, songMemoryFromSettings, withDefaultLayoutDecor, withoutSharedImageBg, perSongMemoryActive, globalConfigToSettings } from './songMemory';
import type { SongMemoryConfig } from './songMemory';
import { EQ_FREQUENCIES, isFlatGains, normalizeGains, parseEqGains } from './equalizer';
import { DL_DEFAULT_STYLE, DL_VARIANT_DEFAULT_COLORS, FS_LYRIC_DEFAULT_STYLE, dlFontFamily, dlStyleToSettings, fsLyricStyleToSettings, mergeDlStylePatch, mergeFsLyricStylePatch, parseDlStyle, parseFsLyricStyle } from './desktopLyricStyle';
import type { DesktopLyricStyle, DlVariant, FsLyricStyle } from './desktopLyricStyle';
import { FS_DEFAULT_LAYOUT, FS_FONT_SCALE_DEFAULT, FS_OPACITY_DEFAULT, normalizeFsDecors, serializeFsDecors, normalizeFsFontScale, normalizeFsLayout, clampFsLyricOffset, normalizeFsLyricOffset, normalizeFsOpacity, normalizeFsSpectrum, normalizeFsDecorDensity, cycleFsLayout, fsDisplayColors, fsLayoutLabel } from './fullscreenLayout';
import { recommendLayout } from './layoutRecommend';
import { moveQueueItem, removeQueueItem } from './batch7';
import { insertPlayNext, sameSongIdentity } from './playNext';
import { taskbarTitle } from './taskbarTitle';
import { LYRIC_ANIM_DEFAULT, normalizeLyricAnim } from './lyricAnim';
import {
  duetLineColor, effectiveLyricTimeMs, normalizeFsWheelAction,
  normalizeLayoutIdList, normalizeLyricTimeOffsetMs, normalizeMultiMonitorIndex,
  serializeLayoutIdList, toggleLayoutFavorite as toggleLayoutFavoritePure,
  touchLayoutRecent,
} from './batch2';
import type { FsWheelAction } from './batch2';
import {
  buildSmtcState, deviceVolumeFor, effectiveLyricAnim, normalizeDeviceId,
  parseDeviceVolumes, pickDefaultOutputDevice, resumeHintText,
  serializeDeviceVolumes, withDeviceVolume, DEFAULT_DEVICE_ID, DEFAULT_DEVICE_LABEL,
} from './batch3';
import type { DeviceVolumeMap } from './batch3';
import {
  FOCUS_IDLE, focusRemainingMs, pauseFocus, resumeFocus,
  startFocus, tickFocus,
} from './batch4';
import type { FocusState } from './batch4';
import type { LyricAnimStyle } from './lyricAnim';
import type { FsDecorDensity, FsDecorSet, FsLayout } from './fullscreenLayout';
import type { ParsedLyric } from './lyrics';
import type { DesktopLyricUpdate, Song } from './types';
import { normalizeAccentColor, normalizeAppBgShade, normalizeAppTheme, APP_BG_SHADE_DEFAULT, APP_THEME_ACCENTS } from './appTheme';
import { FS_BUILTIN_PRESETS, fsPresetFromCurrent, normalizeFsPresets, serializeFsPresets } from './fsPresets';
import type { FsPreset } from './fsPresets';
import type { AppTheme } from './appTheme';
import { FS_WINDOW_ANIM_MS, fsFlipTransform } from './windowFullscreen';
import type { WinRect } from './windowFullscreen';

export type RepeatMode = 'off' | 'all' | 'one';

interface PlayerState {
  queue: Song[];
  index: number;
  current: Song | null;
  playing: boolean;
  loading: boolean;
  // 弱网缓冲中（waiting/stalled 或自动重取链等待）：新字段，
  // 现有 UI 不读它也不受影响，主线可在播放条显示「缓冲中」。
  buffering: boolean;
  currentTime: number; // 秒
  duration: number; // 秒
  volume: number;
  quality: string;
  qualityResolved: string;
  // 当前音频实际来源（补播标注）：platform 为空=酷狗直取/缓存/本地不标。
  sourcePlatform: string;
  sourceKind: string;
  lyric: ParsedLyric | null;
  lyricLoading: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  // 队列来源：'fm'=私人 FM（自动续拉无限连播），其余为空。
  // playSong 默认清掉，FM 入口显式带 source:'fm'；队列内
  // 切歌（next/prev/队列面板）不改来源。
  queueSource: string;
  error: string | null;
  favorites: Set<string>;
  fullscreen: boolean;
}

type Action =
  | { type: 'SET_QUEUE'; queue: Song[]; index: number }
  | { type: 'SET_CURRENT'; song: Song }
  | { type: 'CLEAR_CURRENT' }
  | { type: 'SET_PLAYING'; playing: boolean }
  | { type: 'SET_LOADING'; loading: boolean }
  | { type: 'SET_BUFFERING'; buffering: boolean }
  | { type: 'SET_TIME'; t: number }
  | { type: 'SET_DURATION'; d: number }
  | { type: 'SET_QUALITY'; quality: string; resolved: string; sourcePlatform?: string; sourceKind?: string }
  | { type: 'SET_LYRIC'; lyric: ParsedLyric | null; loading: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'SET_REPEAT'; repeat: RepeatMode }
  | { type: 'SET_QUEUE_SOURCE'; source: string }
  | { type: 'SET_SHUFFLE'; shuffle: boolean }
  | { type: 'SET_VOLUME'; volume: number }
  | { type: 'SET_FAVORITES'; favorites: Set<string> }
  | { type: 'SET_FULLSCREEN'; fullscreen: boolean };

const initialState: PlayerState = {
  queue: [], index: -1, current: null,
  playing: false, loading: false, buffering: false,
  currentTime: 0, duration: 0, volume: 0.8,
  quality: 'auto', qualityResolved: '', sourcePlatform: '', sourceKind: '',
  lyric: null, lyricLoading: false,
  repeat: 'off', shuffle: false, queueSource: '', error: null,
  favorites: new Set(), fullscreen: false,
};

function reducer(s: PlayerState, a: Action): PlayerState {
  switch (a.type) {
    case 'SET_QUEUE': return { ...s, queue: a.queue, index: a.index };
    case 'SET_CURRENT': return { ...s, current: a.song, currentTime: 0, duration: 0, error: null, lyric: null, buffering: false, sourcePlatform: '', sourceKind: '' };
    case 'CLEAR_CURRENT': return { ...s, current: null, currentTime: 0, duration: 0, error: null, lyric: null, lyricLoading: false, buffering: false, sourcePlatform: '', sourceKind: '' };
    case 'SET_PLAYING': return { ...s, playing: a.playing };
    case 'SET_LOADING': return { ...s, loading: a.loading };
    case 'SET_BUFFERING': return s.buffering === a.buffering ? s : { ...s, buffering: a.buffering };
    case 'SET_TIME': return { ...s, currentTime: a.t };
    case 'SET_DURATION': return { ...s, duration: a.d };
    case 'SET_QUALITY': return { ...s, quality: a.quality, qualityResolved: a.resolved, sourcePlatform: a.sourcePlatform ?? s.sourcePlatform, sourceKind: a.sourceKind ?? s.sourceKind };
    case 'SET_LYRIC': return { ...s, lyric: a.lyric, lyricLoading: a.loading };
    case 'SET_ERROR': return { ...s, error: a.error };
    case 'SET_REPEAT': return { ...s, repeat: a.repeat };
    case 'SET_QUEUE_SOURCE': return s.queueSource === a.source ? s : { ...s, queueSource: a.source };
    case 'SET_SHUFFLE': return { ...s, shuffle: a.shuffle };
    case 'SET_VOLUME': return { ...s, volume: a.volume };
    case 'SET_FAVORITES': return { ...s, favorites: a.favorites };
    case 'SET_FULLSCREEN': return { ...s, fullscreen: a.fullscreen };
    default: return s;
  }
}

interface PlayerApi extends PlayerState {
  playSong: (song: Song, queue?: Song[], opts?: { source?: string; index?: number }) => Promise<void>;
  playAt: (index: number, opts?: { autoSkip?: boolean }) => Promise<void>;
  togglePlay: () => void;
  next: (auto?: boolean) => Promise<void>;
  prev: () => Promise<void>;
  seek: (sec: number) => void;
  // 直读 audio 元素当前媒体时间（ms）：全屏平滑填充每帧用，
  // 不靠墙钟插值——卡顿时 currentTime 冻结、填充同步停，
  // 不抢跑。无 src（重启恢复未取链）回退状态里的存档进度。
  getMediaTimeMs: () => number;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
  changeQuality: (q: string) => Promise<void>;
  toggleFavorite: (song: Song) => Promise<void>;
  refreshFavorites: () => Promise<void>;
  setFullscreen: (v: boolean) => void;
  clearError: () => void;
  desktopLyric: boolean;
  desktopLyricPending: boolean;
  setDesktopLyric: (on: boolean) => Promise<void>;
  desktopLyricStyle: DesktopLyricStyle;
  setDesktopLyricStyle: (patch: Partial<DesktopLyricStyle>) => void;
  desktopLyricLocked: boolean;
  setDesktopLyricLocked: (locked: boolean) => Promise<void>;
  forceTopmost: boolean;
  setForceTopmost: (on: boolean) => Promise<void>;
  // 桌面/全屏歌词设置分开（captain 定）：翻译/罗马音各一套。
  desktopLyricTranslation: boolean;
  setDesktopLyricTranslation: (on: boolean) => void;
  desktopLyricRoma: boolean;
  setDesktopLyricRoma: (on: boolean) => void;
  fullscreenLyricStyle: FsLyricStyle;
  setFullscreenLyricStyle: (patch: Partial<FsLyricStyle>) => void;
  customFonts: CustomFont[]; // 自定义导入字体（桌面/全屏共用一份库）
  importCustomFont: (file: File) => Promise<void>;
  deleteCustomFont: (id: string) => Promise<void>;
  fullscreenLyricTranslation: boolean;
  setFullscreenLyricTranslation: (on: boolean) => void;
  fullscreenLyricTranslationFontSize: number;
  setFullscreenLyricTranslationFontSize: (px: number) => void;
  fullscreenLyricFontScale: number; // 全屏歌词字号缩放百分比，100 定版
  setFullscreenLyricFontScale: (pct: number) => void;
  fullscreenLyricRoma: boolean;
  setFullscreenLyricRoma: (on: boolean) => void;
  fullscreenLayout: FsLayout;
  setFullscreenLayout: (layout: FsLayout) => void;
  fullscreenSpectrum: boolean;
  setFullscreenSpectrum: (on: boolean) => void;
  fullscreenOpacity: number; // 背景透明度百分比 0–100，透出桌面
  setFullscreenOpacity: (pct: number) => void;
  windowFullscreen: boolean; // 窗口真全屏状态，captain 点「窗口」才切
  toggleWindowFullscreen: () => void;
  fullscreenDecor: FsDecorSet; // 透明装饰多选叠加，空集=素心透桌面
  setFullscreenDecor: (decor: FsDecorSet) => void;
  fullscreenDecorDensity: FsDecorDensity; // 装饰密度疏/正常/密
  setFullscreenDecorDensity: (d: FsDecorDensity) => void;
  fullscreenPresets: FsPreset[]; // 内置四套 + 自建氛围预设
  applyFullscreenPreset: (preset: FsPreset) => string; // 返回提示（背景缺失等），空串=无
  saveCurrentAsPreset: (name: string) => void;
  deleteFullscreenPreset: (id: string) => void;
  fullscreenLyricOffset: { x: number; y: number }; // 歌词位置偏移 px（居中基准）
  setFullscreenLyricOffset: (x: number, y: number) => void;
  songMemory: boolean; // 歌曲记忆开关，默认开
  setSongMemory: (on: boolean) => void;
  globalMode: boolean; // 全局模式：选定配置所有歌都用，不被歌曲记忆覆盖
  setGlobalMode: (on: boolean) => void;
  autoRecommendLayout: boolean; // 新歌自动推荐版式，默认关（captain 定默认素心如简+素心）
  setAutoRecommendLayout: (on: boolean) => void;
  dlSyncFsColor: boolean; // 桌面歌词同步全屏配色，默认开
  setDlSyncFsColor: (on: boolean) => void;
  lyricAnim: LyricAnimStyle; // 歌词动画样式（桌面+全屏通用），默认点亮
  setLyricAnim: (style: LyricAnimStyle) => void;
  layoutNotice: { songId: string; text: string } | null; // 全屏短暂提示（推荐/轮换版式）
  dismissLayoutNotice: () => void;
  appTheme: AppTheme;
  setAppTheme: (t: AppTheme) => void;
  appThemeBgType: string; // '' | image | video
  appThemeBgName: string;
  appThemeBgTick: number; // 上传后刷新背景 URL
  refreshAppThemeBg: (type: string, name: string) => void;
  appThemeBgShade: number; // 自定义背景暗遮罩 0–80，默认 40
  setAppThemeBgShade: (v: number) => void;
  fullscreenBgEnabled: boolean; // 全屏自定义背景开关，上传后开
  setFullscreenBgEnabled: (on: boolean) => void;
  coverBgLayouts: Record<string, boolean>; // 每版式封面背景开关（所有版式默认关，captain 2026-12-27 定）
  coverBgOn: (layout: string) => boolean;
  setCoverBg: (layout: string, on: boolean) => void;
  fullscreenBgType: string;
  fullscreenBgName: string;
  fullscreenBgTick: number;
  fullscreenBgFile: string; // ''=全局文件，非空=当前歌专属文件前缀
  uploadFullscreenBg: (file: File) => Promise<void>;
  clearFullscreenBg: () => Promise<void>;
  eqPreset: string;
  eqGains: number[];
  setEqualizer: (preset: string, gains: number[]) => void;
  sleep: SleepState;
  sleepRemaining: number | null; // 毫秒，mode=minutes 时有值
  // bedtime=true 为睡前模式：整段渐弱 + 全屏变暗，到期暂停；
  // 不传就是原睡眠定时（最后 1 分钟渐弱），行为不变。
  setSleepTimer: (option: number | 'song' | null, opts?: { bedtime?: boolean }) => void;
  crossfadeSeconds: number; // 无缝淡变秒数，0=关（默认），存设置 crossfade_seconds
  setCrossfadeSeconds: (sec: number) => void;
  miniPlayer: boolean;
  setMiniPlayer: (on: boolean) => Promise<void>;
  // 第 2 批：全屏滚轮动作（默认关，不改变现有行为）、
  // 合唱模式（默认关）、歌词时间偏移（记歌曲记忆）、
  // 版式收藏/最近使用、多屏歌词（默认关）。
  fullscreenWheelAction: FsWheelAction;
  setFullscreenWheelAction: (action: FsWheelAction) => void;
  duetMode: boolean;
  setDuetMode: (on: boolean) => void;
  lyricTimeOffsetMs: number;
  setLyricTimeOffsetMs: (ms: number) => void;
  qualityNetworkAuto: boolean; // 弱网自动降音质（默认开）
  setQualityNetworkAuto: (on: boolean) => void;
  layoutFavorites: FsLayout[];
  toggleLayoutFavorite: (layout: FsLayout) => void;
  layoutRecent: FsLayout[];
  multiLyric: boolean;
  multiLyricPending: boolean;
  setMultiLyric: (on: boolean) => Promise<void>;
  multiMonitorIndex: number; // -1=自动选非主屏
  setMultiMonitorIndex: (index: number) => void;
  // 第 3 批：全屏拼音注音（默认关）、减少动画（默认关）、
  // 智能续播提示、当前输出设备名（音量分设备记忆）。
  fullscreenPinyin: boolean;
  setFullscreenPinyin: (on: boolean) => void;
  reduceMotion: boolean;
  setReduceMotion: (on: boolean) => void;
  resumeHint: { songId: string; songName: string; currentTime: number; duration: number } | null;
  dismissResumeHint: () => void;
  continueResume: () => void;
  audioOutputLabel: string;
  // 第 4 批：专注计时（番茄钟）。状态放这里，关全屏/
  // 关菜单不停；结束响提示音并置 done，播放栏与全屏
  // 出提示，dismiss 后回 idle。不持久化，重启失效。
  focus: FocusState;
  focusRemaining: number | null; // 毫秒，running/paused 时有值
  startFocusTimer: (minutes: number) => void;
  pauseFocusTimer: () => void;
  resumeFocusTimer: () => void;
  cancelFocusTimer: () => void;
  dismissFocusDone: () => void;
  appendQueue: (songs: Song[], keepHistory?: number) => void;
  replaceUpcomingQueue: (songs: Song[]) => void; // FM 换一批：当前歌不动，待播整批换掉
  // 下一首播放：插到当前歌正后面并锁定，随机/单曲循环也先
  // 播它一次，播完恢复原模式；没在播则直接播这首。返回
  // false=选的就是当前歌，没做任何事。
  playNext: (song: Song) => boolean;
  removeFromQueue: (songId: string) => void; // 不感兴趣：移出队列，当前歌则跳下一首
  removeQueueAt: (index: number) => void; // 播放列表移除这一份（不拉黑、不影响同 id 其它份）
  reorderQueue: (from: number, to: number) => void; // 拖拽排序，当前歌跟着走
}

// 无缝淡变预载状态：下一首已抽定（随机提前抽、手动切歌作废），
// 第二 deck 预取链+缓冲；cfg 是下一首歌曲记忆（只读，淡变
// 开始才套用，预载期间不许动当前歌的音量/版式）。
interface PreloadState {
  key: string; // 当前歌 `${index}:${songId}`，防重复预载/失败打转
  index: number;
  song: Song;
  cfg: SongMemoryConfig;
  resolvedQuality: string;
  sourcePlatform: string;
  sourceKind: string;
  status: 'loading' | 'ready' | 'failed';
  token: number;
  recommended?: string; // 无记忆新歌自动推荐的版式名，淡变套用时提示+存记忆
}

// 淡变进行中：out 是旧歌 deck、inn 是新歌 deck（UI 已切到新歌）；
// outBase 冻结旧歌音量，inBase 跟全局音量/用户拖动。
interface FadeState {
  out: HTMLAudioElement;
  inn: HTMLAudioElement;
  outBase: number;
  inBase: number;
  startedAt: number;
  durationMs: number;
  timer: ReturnType<typeof setInterval>;
  resumeTries: number;
}

function clampVolume(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

// 停 deck 并释放缓冲；EQ 已捕获的元素清 src 也安全，
// 下次设 src 照常经滤波链出声。
function resetDeck(deck: HTMLAudioElement) {
  deck.pause();
  deck.removeAttribute('src');
  deck.load();
}

const PlayerContext = createContext<PlayerApi | null>(null);
// 设置页专用订阅（captain 实报歌词换行时设置页一直跳改不动）：
// 只含设置相关字段，不随 currentTime/歌词行变化重渲染，
// 布局稳定不重排、滑杆拖动不被打断。
export type PlayerSettingsApi = Pick<PlayerApi,
  'desktopLyric' | 'desktopLyricPending' | 'setDesktopLyric' | 'desktopLyricStyle'
  | 'setDesktopLyricStyle' | 'desktopLyricLocked' | 'setDesktopLyricLocked'
  | 'forceTopmost' | 'setForceTopmost'
  | 'desktopLyricTranslation' | 'setDesktopLyricTranslation' | 'desktopLyricRoma'
  | 'setDesktopLyricRoma' | 'fullscreenLyricStyle' | 'setFullscreenLyricStyle'
  | 'fullscreenLyricTranslation' | 'setFullscreenLyricTranslation'
  | 'fullscreenLyricTranslationFontSize' | 'setFullscreenLyricTranslationFontSize'
  | 'fullscreenLyricFontScale' | 'setFullscreenLyricFontScale'
  | 'fullscreenLyricRoma' | 'setFullscreenLyricRoma' | 'songMemory' | 'setSongMemory' | 'globalMode' | 'setGlobalMode'
  | 'autoRecommendLayout' | 'setAutoRecommendLayout' | 'dlSyncFsColor' | 'setDlSyncFsColor'
  | 'lyricAnim' | 'setLyricAnim'
  | 'appTheme' | 'setAppTheme' | 'appThemeBgName' | 'refreshAppThemeBg' | 'appThemeBgShade' | 'setAppThemeBgShade'
  | 'fullscreenBgEnabled' | 'setFullscreenBgEnabled' | 'fullscreenBgType'
  | 'coverBgLayouts' | 'coverBgOn' | 'setCoverBg' | 'fullscreenLayout'
  | 'fullscreenBgName' | 'uploadFullscreenBg' | 'clearFullscreenBg'
  | 'eqPreset' | 'eqGains' | 'setEqualizer' | 'crossfadeSeconds'
  | 'setCrossfadeSeconds' | 'miniPlayer' | 'setMiniPlayer'
  | 'fullscreenWheelAction' | 'setFullscreenWheelAction'
  | 'duetMode' | 'setDuetMode' | 'multiLyric' | 'multiLyricPending'
  | 'setMultiLyric' | 'multiMonitorIndex' | 'setMultiMonitorIndex'
  | 'fullscreenPinyin' | 'setFullscreenPinyin'
  | 'reduceMotion' | 'setReduceMotion' | 'audioOutputLabel'
  | 'customFonts' | 'importCustomFont' | 'deleteCustomFont'
  | 'qualityNetworkAuto' | 'setQualityNetworkAuto'>;
const PlayerSettingsContext = createContext<PlayerSettingsApi | null>(null);
export function usePlayerSettings(): PlayerSettingsApi {
  const ctx = useContext(PlayerSettingsContext);
  if (!ctx) throw new Error('usePlayerSettings 必须在 PlayerProvider 内使用');
  return ctx;
}

export function usePlayer(): PlayerApi {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer 必须在 PlayerProvider 内使用');
  return ctx;
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [desktopLyric, setDesktopLyricState] = useState(false);
  // 迷你窗 mini-control 回调里读最新开/关态（闭包里的
  // desktopLyric 会过期），与 desktopLyricLockedRef 同理。
  const desktopLyricRef = useRef(false);
  const [desktopLyricPending, setDesktopLyricPending] = useState(false);
  const desktopLyricPendingRef = useRef(false);
  // 桌面歌词自定义样式：默认与写死外观一致，存设置表重启恢复，
  // 随 200ms 推送带给歌词窗，改完即时生效。
  const [desktopLyricStyle, setDesktopLyricStyleState] =
    useState<DesktopLyricStyle>(DL_DEFAULT_STYLE);
  const desktopLyricStyleRef = useRef<DesktopLyricStyle>(DL_DEFAULT_STYLE);
  const dlStyleSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 桌面歌词锁定（鼠标穿透）：存设置表重启恢复，解锁走设置页
  // 开关或托盘「解锁桌面歌词」，防锁死。
  const [desktopLyricLocked, setDesktopLyricLockedState] = useState(false);
  const desktopLyricLockedRef = useRef(false);
  // 强制置顶（迷你+桌面歌词覆盖所有窗口）：默认开=现有 always-on-top 行为，
  // 开时 Rust 定时重申 HWND_TOPMOST 尽量压过全屏应用；关则普通窗口层级。
  const [forceTopmost, setForceTopmostState] = useState(true);
  const forceTopmostRef = useRef(true);
  // 歌词附属行开关：默认开翻译、关罗马音（翻译是主要诉求，
  // 罗马音占屏且多数歌用不上），存 sidecar 设置表重启恢复。
  const [desktopLyricTranslation, setDesktopLyricTranslationState] = useState(true);
  const desktopLyricTranslationRef = useRef(true);
  const desktopLyricRomaRef = useRef(false);
  const [fullscreenLyricStyle, setFullscreenLyricStyleState] = useState<FsLyricStyle>(FS_LYRIC_DEFAULT_STYLE);
  const [customFonts, setCustomFonts] = useState<CustomFont[]>([]);
  const fullscreenLyricStyleRef = useRef<FsLyricStyle>(FS_LYRIC_DEFAULT_STYLE);
  const fsStyleSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [fullscreenLyricTranslation, setFullscreenLyricTranslationState] = useState(true);
  const [fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSizeState] = useState(TRANSLATION_FONT_DEFAULT);
  const [fullscreenLyricFontScale, setFullscreenLyricFontScaleState] = useState(FS_FONT_SCALE_DEFAULT);
  // 全屏歌词版式（七版式可切换）：存设置表重启恢复，默认氛围。
  const [fullscreenLayout, setFullscreenLayoutState] = useState<FsLayout>(FS_DEFAULT_LAYOUT);
  // 全屏律动条开关（七版式通用）：默认开，存设置表重启恢复。
  const [fullscreenSpectrum, setFullscreenSpectrumState] = useState(true);
  // 全屏背景透明度（百分比）：独立设置，默认 100 不透明，
  // 只透背景氛围层，歌词文字保持可读，存设置表重启恢复。
  const [fullscreenOpacity, setFullscreenOpacityState] = useState(FS_OPACITY_DEFAULT);
  // 窗口真全屏：进歌词页不自动全屏（captain：强制全屏不好），
  // 点顶栏「窗口」才切，收起/Esc 退出歌词页时一并恢复窗口。
  const [windowFullscreen, setWindowFullscreenState] = useState(false);
  // 无边框铺满式全屏：进全屏前的位置大小（退出缩回）、是否
  // 原本最大化、动画中防连点。状态本身以 windowFullscreen 为准，
  // 不再问系统 isFullscreen（真全屏已不用）。
  const windowFullscreenRef = useRef(false);
  const savedWinRectRef = useRef<{ rect: WinRect; maximized: boolean } | null>(null);
  const winFsAnimatingRef = useRef(false);
  const [fullscreenDecor, setFullscreenDecorState] = useState<FsDecorSet>([]);
  const [fullscreenDecorDensity, setFullscreenDecorDensityState] = useState<FsDecorDensity>('normal');
  const [customPresets, setCustomPresets] = useState<FsPreset[]>([]);
  const [fullscreenLyricOffset, setFullscreenLyricOffsetState] = useState({ x: 0, y: 0 });
  // 歌曲记忆（captain 定）：每首歌记版式/装饰/透明度/位置/
  // 双色/字间距/音质/音量/桌面歌词样式，调好自动存，下次播
  // 套用；没记过用全局。开关默认开，关则不套用不记录。
  // coveredRef 是当前生效配置，globalRef 是全局配置：记忆开且
  // 有当前歌时调整只写这首歌，不污染全局；切到没记过的歌
  // 套回 globalRef。
  const [songMemory, setSongMemoryState] = useState(true);
  // 全局模式（captain 2026-12-15 定）：开则当前选定整套成
  // 全局、所有歌都用选定的，歌曲记忆不套用不记录；关回
  // 歌曲记忆。存设置表 global_config_mode，默认关。
  const [globalMode, setGlobalModeState] = useState(false);
  // 新歌自动推荐版式默认关（会覆盖默认素心如简+素心），手动开才推荐；
  // 桌面歌词同步全屏配色默认开。都存设置表。
  const [autoRecommendLayout, setAutoRecommendLayoutState] = useState(false);
  const autoRecommendRef = useRef(false);
  const [dlSyncFsColor, setDlSyncFsColorState] = useState(true);
  const dlSyncFsColorRef = useRef(true);
  // 歌词动画样式（桌面横排+全屏普通行式通用）：默认点亮
  // 保持原观感，存设置表 lyric_anim_style 重启恢复；桌面窗
  // 靠 200ms 推送带过去，改完即时生效。
  const [lyricAnim, setLyricAnimState] = useState<LyricAnimStyle>(LYRIC_ANIM_DEFAULT);
  const lyricAnimRef = useRef<LyricAnimStyle>(LYRIC_ANIM_DEFAULT);
  // 第 2 批状态：全部默认关/零，不改变现有观感与行为。
  const [fullscreenWheelAction, setFullscreenWheelActionState] = useState<FsWheelAction>('off');
  const [duetMode, setDuetModeState] = useState(false);
  const duetModeRef = useRef(false);
  const [lyricTimeOffsetMs, setLyricTimeOffsetMsState] = useState(0);
  const [qualityNetworkAuto, setQualityNetworkAutoState] = useState(true);
  const qualityNetworkAutoRef = useRef(true);
  const lyricTimeOffsetRef = useRef(0);
  const [layoutFavorites, setLayoutFavoritesState] = useState<FsLayout[]>([]);
  const layoutFavoritesRef = useRef<FsLayout[]>([]);
  const [layoutRecent, setLayoutRecentState] = useState<FsLayout[]>([]);
  const layoutRecentRef = useRef<FsLayout[]>([]);
  const [multiLyric, setMultiLyricState] = useState(false);
  const multiLyricRef = useRef(false);
  const [multiLyricPending, setMultiLyricPending] = useState(false);
  const multiLyricPendingRef = useRef(false);
  const [multiMonitorIndex, setMultiMonitorIndexState] = useState(-1);
  const multiMonitorIndexRef = useRef(-1);
  // 第 3 批状态：拼音注音/减少动画默认关，不改变现有观感；
  // 续播提示只在重启恢复听到一半时出现；输出设备默认
  // 「默认输出设备」，枚举到真名后更新（音量按设备记）。
  const [fullscreenPinyin, setFullscreenPinyinState] = useState(false);
  const [reduceMotion, setReduceMotionState] = useState(false);
  const reduceMotionRef = useRef(false);
  const [resumeHint, setResumeHint] = useState<{ songId: string; songName: string; currentTime: number; duration: number } | null>(null);
  const [audioOutputLabel, setAudioOutputLabel] = useState(DEFAULT_DEVICE_LABEL);
  const audioDeviceRef = useRef<{ id: string; label: string }>({
    id: DEFAULT_DEVICE_ID, label: DEFAULT_DEVICE_LABEL,
  });
  const deviceVolumesRef = useRef<DeviceVolumeMap>({});
  // 全屏短暂提示（已为这首歌推荐：XX / 轮换到的版式名），
  // 4 秒自动消失，可点 × 关；带 songId 防切歌后串提示。
  const [layoutNotice, setLayoutNotice] = useState<{ songId: string; text: string } | null>(null);
  const layoutNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [appTheme, setAppThemeState] = useState<AppTheme>('blue-purple');
  const [appThemeBgType, setAppThemeBgType] = useState('');
  const [appThemeBgName, setAppThemeBgName] = useState('');
  const [appThemeBgTick, setAppThemeBgTick] = useState(0);
  const setAppTheme = useCallback((t: AppTheme) => {
    setAppThemeState(t);
    void api.saveSettings({ app_theme: t }).catch(() => undefined);
  }, []);
  const refreshAppThemeBg = useCallback((type: string, name: string) => {
    setAppThemeBgType(type); setAppThemeBgName(name);
    setAppThemeBgTick((v) => v + 1); setAppThemeState('custom');
  }, []);
  const [appThemeBgShade, setAppThemeBgShadeState] = useState(APP_BG_SHADE_DEFAULT);
  const setAppThemeBgShade = useCallback((v: number) => {
    const n = normalizeAppBgShade(v);
    setAppThemeBgShadeState(n);
    void api.saveSettings({ app_theme_bg_shade: String(n) }).catch(() => undefined);
  }, []);
  const [fullscreenBgEnabled, setFullscreenBgEnabledState] = useState(false);
  const [coverBgLayouts, setCoverBgLayoutsState] = useState<Record<string, boolean>>({});
  const coverBgOn = useCallback((layout: string) => coverBgLayouts[layout] ?? false, [coverBgLayouts]);
  const setCoverBg = useCallback((layout: string, on: boolean) => {
    setCoverBgLayoutsState((prev) => {
      const next = { ...prev, [layout]: on };
      void api.saveSettings({ fullscreen_cover_bg_layouts: JSON.stringify(next) }).catch(() => undefined);
      return next;
    });
  }, []);
  const [fullscreenBgType, setFullscreenBgType] = useState('');
  const [fullscreenBgName, setFullscreenBgName] = useState('');
  const [fullscreenBgFile, setFullscreenBgFile] = useState('');
  const [fullscreenBgTick, setFullscreenBgTick] = useState(0);
  const songMemoryRef = useRef(true);
  const globalModeRef = useRef(false);
  // 歌曲记忆是否实际生效（全局模式开时不生效）。
  const perSongActive = () => perSongMemoryActive(songMemoryRef.current, globalModeRef.current);
  const coveredRef = useRef<SongMemoryConfig>(SONG_MEMORY_DEFAULT);
  const globalRef = useRef<SongMemoryConfig>(SONG_MEMORY_DEFAULT);
  const songMemorySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const songSeqRef = useRef(0);
  // 切歌目标序号同步更新：dispatch 渲染前连点上一首/下一首
  // 不能再读旧 index（否则连点都切同一首、像要点两次）。
  const targetIndexRef = useRef<number | null>(null);
  const playbackSeqRef = useRef(0);
  const lastVolumeRef = useRef(0.8);
  const fsOffsetSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fsOpacitySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [desktopLyricRoma, setDesktopLyricRomaState] = useState(false);
  const [fullscreenLyricRoma, setFullscreenLyricRomaState] = useState(false);
  const [sleep, setSleepState] = useState<SleepState>(SLEEP_OFF);
  const [focus, setFocusState] = useState<FocusState>(FOCUS_IDLE);
  const [focusRemaining, setFocusRemaining] = useState<number | null>(null);
  const focusRef = useRef<FocusState>(FOCUS_IDLE);
  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null);
  const sleepRef = useRef<SleepState>(SLEEP_OFF);
  // 重启恢复：settingsLoaded 前不保存，免得空初始状态盖掉存档；
  // pendingSeek 是恢复的进度，按播放真正取链后定位。
  const settingsLoadedRef = useRef(false);
  const pendingSeekRef = useRef(0);
  const lastSaveRef = useRef(0);
  const [eqPreset, setEqPreset] = useState('flat');
  const [eqGains, setEqGains] = useState<number[]>(() => normalizeGains(null));
  const eqGainsRef = useRef<number[]>(normalizeGains(null));
  const eqGraphRef = useRef<{ ctx: AudioContext; filters: BiquadFilterNode[] } | null>(null);
  const eqFailedRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Apple Music 外部播放（伴侣窗 MusicKit 出声，DRM 无音频
  // 地址）：当前歌 catalog id + 进度轮询定时器。非 Apple
  // 播放时为 null，原 audio 链完全不变。
  const appleExternalRef = useRef<{ catalogId: string; timer: number } | null>(null);
  const appleNextRef = useRef<((auto?: boolean) => Promise<void>) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // 无缝淡变（功能 7）：crossfade_seconds 默认 0 关。提前缓存
  // 下一首（captain 2026-12-13 定）与淡变解耦：淡变关也在
  // 当前歌尾段预取下一首到 standbyRef，播完/手动下一首直接
  // 硬切已缓冲 deck；淡变开则在此基础上提前淡入。
  const [crossfadeSeconds, setCrossfadeSecondsState] = useState(0);
  const [miniPlayer, setMiniPlayerState] = useState(false);
  const crossfadeRef = useRef(0);
  const standbyRef = useRef<HTMLAudioElement | null>(null);
  const fadeRef = useRef<FadeState | null>(null);
  const preloadRef = useRef<PreloadState | null>(null);
  // 「下一首播放」一次性锁定：歌已物理插到当前歌正后面，
  // 但随机抽歌/单曲循环不看位置，靠这把锁让下一次切歌
  // （自动播完/手动下一首/失败自动跳/预载淡变）必去它，
  // 切过去即清锁、恢复原模式。按歌身份校验，队列被拖拽/
  // 移除/换新队列时清锁，不锁错歌。
  const pinnedNextRef = useRef<{ song: Song; after: Song } | null>(null);
  const pinnedNextIndex = useCallback((queue: Song[], base: number): number | null => {
    const pin = pinnedNextRef.current;
    if (!pin || base < 0 || base + 1 >= queue.length) return null;
    if (!sameSongIdentity(queue[base], pin.after)) return null;
    if (!sameSongIdentity(queue[base + 1], pin.song)) return null;
    return base + 1;
  }, []);
  const preloadTokenRef = useRef(0);
  const fadeStartingRef = useRef(false);
  // 睡眠淡出比例：淡变斜坡与睡眠淡出叠乘，统一经 applyVolumes
  // 写元素音量，多个写入方（音量滑杆/歌曲记忆/睡眠/斜坡）
  // 不再互相覆盖打架。非淡变路径仍按原样直写，行为不变。
  const sleepRatioRef = useRef(1);
  // 弱网重试（功能 12）：当前 src 是否真出过声、连续失败次数。
  const hasPlayedRef = useRef(false);
  const retryRef = useRef<{
    count: number; resumeAt: number; gen: number;
    timer: ReturnType<typeof setTimeout> | null;
  }>({ count: 0, resumeAt: 0, gen: 0, timer: null });
  // 已接进 EQ 图的 deck 集合：createMediaElementSource 每元素
  // 只能调一次，重复调会抛错；接过的元素输出被图捕获，
  // ctx 不跑就没声，淡变起播前必须确认 ctx 在跑。
  const eqConnectedRef = useRef<Set<HTMLAudioElement>>(new Set());
  // 后定义的函数供先定义的回调（睡眠定时等）调用的跳板。
  const settleFadeRef = useRef<(() => void) | null>(null);
  const scheduleRetryRef = useRef<((song: Song, resumeAt: number, quality: string) => boolean) | null>(null);
  // 播放失败自动下一首（captain 2026-12-13 定）：连续失败
  // 名单防跳回失败歌、全失败/连败封顶停（纯逻辑 autoSkip.ts）；
  // intent 是「captain 还想继续播」——暂停/睡眠到期后失败
  // 不许自己跳歌复活。playAt 后定义，跳板同 scheduleRetryRef。
  const failedKeysRef = useRef<Set<string>>(new Set());
  const autoSkipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSkipGenRef = useRef(0);
  const playbackIntentRef = useRef(false);
  const playAtRef = useRef<((index: number, opts?: { autoSkip?: boolean }) => Promise<void>) | null>(null);

  // 界面当前歌对应的 deck：淡变中是新歌 deck，其余是主 deck。
  // 进度/歌词推送/存档都读它，淡变中不读旧歌尾巴的时间。
  const currentDeck = useCallback((): HTMLAudioElement | null => (
    fadeRef.current ? fadeRef.current.inn : audioRef.current
  ), []);

  // 淡变/睡眠期间的音量唯一出口：旧 deck 按冻结音量淡出、
  // 新 deck 按新歌音量淡入，再叠乘睡眠淡出比例。
  // 元素 volume 斜坡，不建 AudioContext（EQ 平直铁律不变）。
  const applyVolumes = useCallback(() => {
    const sleep = sleepRatioRef.current;
    const fade = fadeRef.current;
    if (fade) {
      const p = fade.durationMs > 0 ? (Date.now() - fade.startedAt) / fade.durationMs : 1;
      const g = crossfadeGains(p);
      fade.out.volume = clampVolume(fade.outBase * g.out * sleep);
      fade.inn.volume = clampVolume(fade.inBase * g.inn * sleep);
    } else if (audioRef.current) {
      audioRef.current.volume = clampVolume(stateRef.current.volume * sleep);
    }
  }, []);

  // 作废预载：手动切歌/循环模式/随机开关/睡眠播完/切音质/
  // 关淡变都走这里，预载 deck 停掉释放，下一首重新判定。
  const invalidatePreload = useCallback(() => {
    preloadTokenRef.current++;
    const had = preloadRef.current;
    preloadRef.current = null;
    if (had && standbyRef.current && !fadeRef.current) resetDeck(standbyRef.current);
  }, []);

  const cancelRetry = useCallback(() => {
    retryRef.current.gen++;
    if (retryRef.current.timer) {
      clearTimeout(retryRef.current.timer);
      retryRef.current.timer = null;
    }
    retryRef.current.count = 0;
  }, []);

  const cancelAutoSkip = useCallback(() => {
    autoSkipGenRef.current++;
    if (autoSkipTimerRef.current) {
      clearTimeout(autoSkipTimerRef.current);
      autoSkipTimerRef.current = null;
    }
  }, []);

  // 手动切歌/手动重试/一首正常播完：连续失败名单清零，
  // 之前失败的歌下次手动点播照常给机会。
  const resetAutoSkipStreak = useCallback(() => {
    cancelAutoSkip();
    failedKeysRef.current.clear();
  }, [cancelAutoSkip]);

  // 最终播放失败的统一出口（取链失败/弱网重试用完/音频
  // error 事件/恢复播放失败都走这里）：报错停一秒让 captain
  // 看见原因，再自动跳下一首没失败过的；全失败或连败封顶
  // 停下明说。睡眠「播完当前歌」、已暂停（intent 关）、
  // 自动播放拦截（跳哪首都会被拦）不跳。
  const handleFinalPlaybackFailure = useCallback((song: Song, message: string, error?: unknown) => {
    dispatch({ type: 'SET_BUFFERING', buffering: false });
    const s = stateRef.current;
    const isCurrent = s.current?.id === song.id
      && (s.current?.source ?? '') === (song.source ?? '');
    if (!isCurrent || !playbackIntentRef.current
      || sleepRef.current.mode === 'song'
      || (error !== undefined && !isAutoSkippablePlaybackError(error))) {
      dispatch({ type: 'SET_ERROR', error: message });
      dispatch({ type: 'SET_PLAYING', playing: false });
      return;
    }
    failedKeysRef.current.add(songFailureKey(song));
    const base = targetIndexRef.current ?? s.index;
    const queueKeys = s.queue.map(songFailureKey);
    const pinnedIdx = pinnedNextIndex(s.queue, base);
    const nextIdx = pinnedIdx !== null && !failedKeysRef.current.has(queueKeys[pinnedIdx])
      ? pinnedIdx
      : nextAutoSkipIndex({
        queueKeys, index: base, repeat: s.repeat,
        shuffle: s.shuffle, failedKeys: failedKeysRef.current,
      });
    if (nextIdx === null) {
      playbackIntentRef.current = false;
      const failedCount = failedKeysRef.current.size;
      const suffix = autoSkipExhausted(s.queue.length, failedCount) && failedCount > 1
        ? ` 连续 ${failedCount} 首播放失败，已停止自动切歌。`
        : s.queue.length > 1 ? ' 后面没有可自动切的歌了。' : '';
      dispatch({ type: 'SET_ERROR', error: message + suffix });
      dispatch({ type: 'SET_PLAYING', playing: false });
      return;
    }
    dispatch({ type: 'SET_ERROR', error: `${message} 已自动切下一首。` });
    dispatch({ type: 'SET_PLAYING', playing: false });
    cancelAutoSkip();
    const gen = autoSkipGenRef.current;
    const failedKey = songFailureKey(song);
    autoSkipTimerRef.current = setTimeout(() => {
      autoSkipTimerRef.current = null;
      if (gen !== autoSkipGenRef.current) return;
      // 等待期间暂停/改睡眠/手动切歌都作废（gen 或下面校验）。
      if (!playbackIntentRef.current || sleepRef.current.mode === 'song') return;
      const cur = stateRef.current;
      if (!cur.current || songFailureKey(cur.current) !== failedKey) return;
      // 目标到时重算：等待期间队列可能续拉/裁剪（FM）、
      // 循环/随机模式可能改过，按最新状态选没失败过的。
      const curBase = targetIndexRef.current ?? cur.index;
      const curKeys = cur.queue.map(songFailureKey);
      const curPinned = pinnedNextIndex(cur.queue, curBase);
      const idx = curPinned !== null && !failedKeysRef.current.has(curKeys[curPinned])
        ? curPinned
        : nextAutoSkipIndex({
          queueKeys: curKeys,
          index: curBase,
          repeat: cur.repeat, shuffle: cur.shuffle,
          failedKeys: failedKeysRef.current,
        });
      if (idx === null) {
        playbackIntentRef.current = false;
        dispatch({
          type: 'SET_ERROR',
          error: `连续 ${failedKeysRef.current.size} 首播放失败，已停止自动切歌。`,
        });
        dispatch({ type: 'SET_PLAYING', playing: false });
        return;
      }
      void playAtRef.current?.(idx, { autoSkip: true });
    }, AUTO_SKIP_DELAY_MS);
  }, [cancelAutoSkip, pinnedNextIndex]);

  // 无框隐藏（captain 截图顶部白条还在）：走 Rust 命令
  // set_main_decorations（落日志+读回 is_decorated），失败重试；
  // 真全屏退出时系统会恢复边框，必须在切换后重申去框，
  // 之前只在进歌词页调一次且 catch 吞掉，白条就留下了。
  const applyDecorations = useCallback(async (decorated: boolean) => {
    const { invoke } = await import('@tauri-apps/api/core');
    let lastErr: unknown = null;
    for (const delay of [0, 250, 750, 1500]) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      try {
        await invoke('set_main_decorations', { decorated });
        return;
      } catch (e) { lastErr = e; }
    }
    console.warn('set_main_decorations failed', decorated, lastErr);
  }, []);


  const showLayoutNotice = useCallback((songId: string, text: string) => {
    if (layoutNoticeTimerRef.current) clearTimeout(layoutNoticeTimerRef.current);
    setLayoutNotice({ songId, text });
    layoutNoticeTimerRef.current = setTimeout(() => setLayoutNotice(null), 4000);
  }, []);
  const dismissLayoutNotice = useCallback(() => {
    if (layoutNoticeTimerRef.current) clearTimeout(layoutNoticeTimerRef.current);
    setLayoutNotice(null);
  }, []);
  const setAutoRecommendLayout = useCallback((on: boolean) => {
    autoRecommendRef.current = on;
    setAutoRecommendLayoutState(on);
    void api.saveSettings({ fullscreen_auto_recommend: on ? '1' : '0' }).catch(() => undefined);
  }, []);
  const setDlSyncFsColor = useCallback((on: boolean) => {
    dlSyncFsColorRef.current = on;
    setDlSyncFsColorState(on);
    void api.saveSettings({ desktop_lyric_sync_fs_color: on ? '1' : '0' }).catch(() => undefined);
  }, []);
  const setLyricAnim = useCallback((style: LyricAnimStyle) => {
    const next = normalizeLyricAnim(style);
    lyricAnimRef.current = next;
    setLyricAnimState(next);
    void api.saveSettings({ lyric_anim_style: next }).catch(() => undefined);
  }, []);
  const setFullscreenWheelAction = useCallback((action: FsWheelAction) => {
    const next = normalizeFsWheelAction(action);
    setFullscreenWheelActionState(next);
    void api.saveSettings({ fullscreen_wheel_action: next }).catch(() => undefined);
  }, []);
  const setDuetMode = useCallback((on: boolean) => {
    duetModeRef.current = on;
    setDuetModeState(on);
    void api.saveSettings({ fullscreen_duet: on ? '1' : '0' }).catch(() => undefined);
  }, []);
  const setFullscreenPinyin = useCallback((on: boolean) => {
    setFullscreenPinyinState(on);
    void api.saveSettings({ fullscreen_pinyin: on ? '1' : '0' }).catch(() => undefined);
  }, []);
  const setReduceMotion = useCallback((on: boolean) => {
    reduceMotionRef.current = on;
    setReduceMotionState(on);
    void api.saveSettings({ reduce_motion: on ? '1' : '0' }).catch(() => undefined);
  }, []);
  const dismissResumeHint = useCallback(() => setResumeHint(null), []);
  const toggleLayoutFavorite = useCallback((layout: FsLayout) => {
    const next = toggleLayoutFavoritePure(layoutFavoritesRef.current, layout);
    layoutFavoritesRef.current = next;
    setLayoutFavoritesState(next);
    void api.saveSettings({ fullscreen_layout_favorites: serializeLayoutIdList(next) })
      .catch(() => undefined);
  }, []);

  // 歌曲记忆：当前歌调整防抖自动存这首歌的完整配置快照。
  const scheduleSongMemorySave = useCallback(() => {
    if (!perSongActive() || !stateRef.current.current) return;
    if (songMemorySaveTimerRef.current) clearTimeout(songMemorySaveTimerRef.current);
    const hash = stateRef.current.current.id;
    songMemorySaveTimerRef.current = setTimeout(() => {
      void api.saveSongMemory(hash, coveredRef.current).catch(() => undefined);
    }, 400);
  }, []);

  // 覆盖项变更分流：记忆开+有当前歌 -> 只记这首歌；
  // 否则写全局（globalSave 是原有存设置动作）。
  const recordCovered = useCallback((patch: Partial<SongMemoryConfig>, globalSave?: () => void) => {
    coveredRef.current = normalizeSongMemory({ ...coveredRef.current, ...patch });
    if (perSongActive() && stateRef.current.current) {
      scheduleSongMemorySave();
    } else {
      globalRef.current = normalizeSongMemory({ ...globalRef.current, ...patch });
      globalSave?.();
    }
  }, [scheduleSongMemorySave]);

  // 全局音量落设置表（防抖 300ms，滑杆拖动连发不连写盘）：
  // 音量全局（captain 2026-12-13 定），不进歌曲记忆，切歌
  // 不变；写当前全局音量 + 静音前音量，重启恢复。设置没
  // 读完不存，免得初始默认盖掉存档。
  const scheduleVolumeSave = useCallback(() => {
    if (!settingsLoadedRef.current) return;
    if (volumeSaveTimerRef.current) clearTimeout(volumeSaveTimerRef.current);
    volumeSaveTimerRef.current = setTimeout(() => {
      // 音量分设备记忆（第 3 批）：全局两键照旧写（兼容
      // 旧版/拿不到设备名时），同时把当前音量记到当前
      // 输出设备名下，切换设备时恢复该设备上次音量。
      const device = audioDeviceRef.current;
      deviceVolumesRef.current = withDeviceVolume(deviceVolumesRef.current, device.id, {
        volume: stateRef.current.volume,
        lastVolume: lastVolumeRef.current,
      });
      void api.saveSettings({
        ...volumeSettingsPatch(stateRef.current.volume, lastVolumeRef.current),
        volume_by_device: serializeDeviceVolumes(deviceVolumesRef.current),
        volume_device_id: device.id,
        volume_device_label: device.label,
      }).catch(() => undefined);
    }, 300);
  }, []);

  // 全屏自定义背景进歌曲记忆：记忆开+有当前歌时上传存这首歌
  // 专属文件、选择只记这首歌，不污染全局；否则走全局背景。
  const setFullscreenBgEnabled = useCallback((on: boolean) => {
    setFullscreenBgEnabledState(on);
    recordCovered({ fsBgEnabled: on }, () => {
      void api.saveSettings({ fullscreen_bg_enabled: on ? '1' : '0' }).catch(() => undefined);
    });
  }, [recordCovered]);
  const uploadFullscreenBg = useCallback(async (file: File) => {
    const song = stateRef.current.current;
    const perSong = perSongActive() && !!song;
    const r = await api.uploadFullscreenBackground(file, perSong ? song!.id : undefined);
    // 按歌上传必须落专属文件（图片/视频都一样），没返回文件
    // 前缀说明存成了共用文件，宁可报错也不记进这首歌，
    // 免得又多首共用一张背景。
    if (perSong && !r.file) throw new Error('按歌背景没存成专属文件，已取消');
    setFullscreenBgType(r.type); setFullscreenBgName(r.name);
    setFullscreenBgFile(r.file || ''); setFullscreenBgEnabledState(true);
    setFullscreenBgTick((v) => v + 1);
    recordCovered(
      { fsBgEnabled: true, fsBgType: r.type, fsBgName: r.name, fsBgFile: r.file || '' },
      // 全局上传 sidecar 已落 type/name/enabled；清掉可能残留的
      // 专属文件指向，免得重启又指回旧歌的背景文件。
      () => { void api.saveSettings({ fullscreen_bg_file: '' }).catch(() => undefined); },
    );
  }, [recordCovered]);
  const clearFullscreenBg = useCallback(async () => {
    const song = stateRef.current.current;
    const perSong = perSongActive() && !!song;
    await api.clearFullscreenBackground(perSong ? song!.id : undefined);
    setFullscreenBgType(''); setFullscreenBgName(''); setFullscreenBgFile('');
    setFullscreenBgEnabledState(false);
    setFullscreenBgTick((v) => v + 1);
    recordCovered(
      { fsBgEnabled: false, fsBgType: '', fsBgName: '', fsBgFile: '' },
      () => { void api.saveSettings({ fullscreen_bg_file: '' }).catch(() => undefined); },
    );
  }, [recordCovered]);

  // 套用一套配置到界面（不存任何设置）：切歌/恢复时用。
  const applySongConfig = useCallback((cfg: SongMemoryConfig) => {
    const c = normalizeSongMemory(cfg);
    coveredRef.current = c;
    setFullscreenLayoutState(c.layout);
    setFullscreenDecorState(c.decor);
    setFullscreenOpacityState(c.opacity);
    setFullscreenLyricOffsetState({ x: c.lyricX, y: c.lyricY });
    const dl = {
      ...desktopLyricStyleRef.current,
      variant: c.dlVariant,
      color: c.dlColor,
      highlightColor: c.dlHighlightColor,
      colorCustom: c.dlColorCustom,
      highlightCustom: c.dlHighlightCustom,
      letterSpacing: c.dlLetterSpacing,
    };
    desktopLyricStyleRef.current = dl;
    setDesktopLyricStyleState(dl);
    const fsStyle: FsLyricStyle = {
      font: fullscreenLyricStyleRef.current.font,
      color: c.fsColor, highlightColor: c.fsHighlightColor,
      colorCustom: c.fsColorCustom, highlightCustom: c.fsHighlightCustom,
      letterSpacing: c.fsLetterSpacing,
    };
    fullscreenLyricStyleRef.current = fsStyle;
    setFullscreenLyricStyleState(fsStyle);
    desktopLyricTranslationRef.current = c.dlTranslation; setDesktopLyricTranslationState(c.dlTranslation);
    desktopLyricRomaRef.current = c.dlRoma; setDesktopLyricRomaState(c.dlRoma);
    setFullscreenLyricTranslationState(c.fsTranslation);
    setFullscreenLyricRomaState(c.fsRoma);
    setFullscreenLyricTranslationFontSizeState(c.fsTranslationFontSize);
    setFullscreenLyricFontScaleState(c.fsFontScale);
    lyricTimeOffsetRef.current = c.lyricTimeOffsetMs;
    setLyricTimeOffsetMsState(c.lyricTimeOffsetMs);
    setFullscreenBgEnabledState(c.fsBgEnabled);
    setFullscreenBgType(c.fsBgType);
    setFullscreenBgName(c.fsBgName);
    setFullscreenBgFile(c.fsBgFile);
    setFullscreenBgTick((v) => v + 1);
    dispatch({ type: 'SET_QUALITY', quality: c.quality, resolved: stateRef.current.qualityResolved });
    // 均衡器按歌记：套这首的预设/增益；图已建就平滑改滤波器，
    // 没建图等播放手势 ensureEqGraph 按 eqGainsRef 建（平直不建）。
    eqGainsRef.current = c.eqGains;
    setEqPreset(c.eqPreset);
    setEqGains(c.eqGains);
    if (eqGraphRef.current) {
      const { ctx, filters } = eqGraphRef.current;
      filters.forEach((f, i) => f.gain.setTargetAtTime(c.eqGains[i] || 0, ctx.currentTime, 0.03));
    }
    // 音量全局，切歌套用配置不动音量。
  }, []);

  // 切歌前准备：记忆开读这首歌的记录，记过套记录、没记过
  // 套全局；记忆关套全局。返回套用的配置（音质给取链用，
  // 不等 dispatch 渲染）。快速切歌用序号防旧请求后到盖新歌。
  const prepareSongMemory = useCallback(async (song: Song): Promise<SongMemoryConfig | null> => {
    const seq = ++songSeqRef.current;
    let cfg = globalRef.current;
    let found = false;
    if (perSongActive()) {
      try {
        const res = await api.songMemory(song.id);
        if (seq !== songSeqRef.current) return null;
        if (res.found) { cfg = withoutSharedImageBg(normalizeSongMemory(res.config)); found = true; }
      } catch { /* 读不到按全局，不挡播放 */ }
    }
    if (seq !== songSeqRef.current) return null;
    // 无记忆新歌：版式默认素心如简、装饰默认素心（captain
    // 2026-12-15 定），不带上一首的版式装饰；记忆关套全局不动。
    if (!found && perSongActive()) cfg = withDefaultLayoutDecor(cfg);
    // 新歌自动推荐版式：歌曲记忆开且这首没记过才推荐（记忆关
    // 时用全局，不许推荐反复覆盖用户全局选择）；推荐结果存成
    // 这首歌的记忆，之后手动改版式走原记录路、不再自动覆盖。
    // 拿不准 recommendLayout 回 null，照常套全局。
    let recommended = '';
    if (!found && perSongActive() && autoRecommendRef.current) {
      const rec = recommendLayout(song);
      if (rec) {
        cfg = normalizeSongMemory({
          ...cfg, layout: rec.layout,
          ...(rec.decor ? { decor: rec.decor } : {}),
        });
        recommended = fsLayoutLabel(rec.layout);
      }
    }
    applySongConfig(cfg);
    if (recommended) {
      showLayoutNotice(song.id, `已为这首歌推荐：${recommended}`);
      void api.saveSongMemory(song.id, coveredRef.current).catch(() => undefined);
    }
    return coveredRef.current;
  }, [applySongConfig, showLayoutNotice]);

  const setSongMemory = useCallback((on: boolean) => {
    songMemoryRef.current = on;
    setSongMemoryState(on);
    void api.saveSettings({ song_memory: on ? '1' : '0' }).catch(() => undefined);
    // 中途打开：把当前歌现在的样子记下来；关闭不改当前界面，
    // 下一首起套全局、不再记录。全局模式开时打开也不记。
    if (on) scheduleSongMemorySave();
  }, [scheduleSongMemorySave]);

  const setGlobalMode = useCallback((on: boolean) => {
    globalModeRef.current = on;
    setGlobalModeState(on);
    void api.saveSettings({ global_config_mode: on ? '1' : '0' }).catch(() => undefined);
    // 预载的下一首配置是按旧模式算的，作废重算，免得淡变
    // 时旧歌曲记忆盖掉全局（或反过来）。
    invalidatePreload();
    if (on) {
      // 当前选定的整套（版式/装饰/背景/双色等）写成全局，
      // 之后所有歌都用这套，调整也只改全局。
      if (songMemorySaveTimerRef.current) clearTimeout(songMemorySaveTimerRef.current);
      globalRef.current = normalizeSongMemory(coveredRef.current);
      void api.saveSettings(globalConfigToSettings(globalRef.current)).catch(() => undefined);
    } else if (songMemoryRef.current) {
      // 关全局回歌曲记忆：当前样子记回这首歌，下一首起
      // 各套各的记录。
      scheduleSongMemorySave();
    }
  }, [invalidatePreload, scheduleSongMemorySave]);

  // 桌面歌词开关：状态存 sidecar 设置表（重启恢复），
  // 窗口的创建/隐藏走 Rust 命令 set_desktop_lyric。
  const setDesktopLyric = useCallback(async (on: boolean) => {
    // 先调 Rust 建窗/隐藏，成功了才更新状态和存设置。之前是
    // 先存设置再 invoke、失败 catch{} 静默吞掉：建窗失败时
    // 界面显示开、设置存 1，窗却不出现且无任何报错
    //（2026-12-11 captain 实测）。现在失败回退状态并在
    // 播放条报错区可见，Rust 侧另有日志落盘。
    // invoke 挂住时按钮不能假死：pending 期间忽略重复点击，
    // 5 秒无响应按失败处理（回退状态 + 报错），按钮恢复可点。
    // 2026-12-11 建窗死锁时 invoke 永不返回，后续点击全无反应。
    if (desktopLyricPendingRef.current) return;
    desktopLyricPendingRef.current = true;
    setDesktopLyricPending(true);
    try {
      const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
      if (inTauri) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await Promise.race([
            invoke('set_desktop_lyric', { enabled: on }),
            new Promise((_, reject) => {
              setTimeout(() => reject(new Error('5 秒无响应，建窗可能挂住了')), 5000);
            }),
          ]);
        } catch (e) {
          desktopLyricRef.current = false;
          setDesktopLyricState(false);
          void api.saveSettings({ desktop_lyric: '0' }).catch(() => undefined);
          dispatch({
            type: 'SET_ERROR',
            error: `桌面歌词${on ? '打开' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}`,
          });
          return;
        }
      }
      desktopLyricRef.current = on;
      setDesktopLyricState(on);
      void api.saveSettings({ desktop_lyric: on ? '1' : '0' }).catch(() => undefined);
    } finally {
      desktopLyricPendingRef.current = false;
      setDesktopLyricPending(false);
      // 主窗恒无框（自绘顶栏融入主题）：歌词窗创建/焦点切换
      // 可能让系统边框回来，开关后重申无框。
      void applyDecorations(false);
    }
  }, [applyDecorations]);

  const setDesktopLyricStyle = useCallback((patch: Partial<DesktopLyricStyle>) => {
    // 手动改桌面双色（工具条/设置页）以手动为准：自动关同步，
    // 不然推送层同步色盖住手动色、点了没反应。只改样式/字号/
    // 字距不关。设置页说明写清，重新打开同步即恢复跟随全屏。
    if (dlSyncFsColorRef.current
      && ('color' in patch || 'highlightColor' in patch
        || 'colorCustom' in patch || 'highlightCustom' in patch)) {
      setDlSyncFsColor(false);
    }
    const nextStyle = mergeDlStylePatch(desktopLyricStyleRef.current, patch);
    desktopLyricStyleRef.current = nextStyle;
    setDesktopLyricStyleState(nextStyle);
    // 歌曲记忆覆盖项（样式/双色/字间距）分流；字体/字号/
    // 背景透明度没说要记，仍走全局，存盘时覆盖项用全局值
    // 拼，免得这首歌的样式污染全局。
    const coveredPatch: Partial<SongMemoryConfig> = {};
    if ('variant' in patch) coveredPatch.dlVariant = nextStyle.variant;
    // 切样式会清双色自定义回定版（mergeDlStylePatch），清掉的
    // 双色/标记必须一并记入覆盖项，不然歌曲记忆/全局存档里
    // 旧自定义色还在，切回这首歌又串回来。
    if ('color' in patch || 'colorCustom' in patch || 'variant' in patch) {
      coveredPatch.dlColor = nextStyle.color;
      coveredPatch.dlColorCustom = nextStyle.colorCustom;
    }
    if ('highlightColor' in patch || 'highlightCustom' in patch || 'variant' in patch) {
      coveredPatch.dlHighlightColor = nextStyle.highlightColor;
      coveredPatch.dlHighlightCustom = nextStyle.highlightCustom;
    }
    if ('letterSpacing' in patch) coveredPatch.dlLetterSpacing = nextStyle.letterSpacing;
    const hasCovered = Object.keys(coveredPatch).length > 0;
    const hasGlobal = 'font' in patch || 'fontSize' in patch || 'opacity' in patch || 'badge' in patch;
    if (hasCovered) recordCovered(coveredPatch);
    if (hasGlobal || !hasCovered || !(perSongActive() && stateRef.current.current)) {
      // 滑杆拖动会连发，存设置防抖 300ms；状态本身立即生效，
      // 推送带新样式，歌词窗不用等存盘就变。
      if (dlStyleSaveTimerRef.current) clearTimeout(dlStyleSaveTimerRef.current);
      dlStyleSaveTimerRef.current = setTimeout(() => {
        const cur = desktopLyricStyleRef.current;
        const g = globalRef.current;
        void api.saveSettings(dlStyleToSettings({
          ...cur,
          variant: g.dlVariant, color: g.dlColor, highlightColor: g.dlHighlightColor,
          colorCustom: g.dlColorCustom, highlightCustom: g.dlHighlightCustom,
          letterSpacing: g.dlLetterSpacing,
        })).catch(() => undefined);
      }, 300);
    }
  }, [recordCovered, setDlSyncFsColor]);

  const setDesktopLyricLocked = useCallback(async (locked: boolean) => {
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (inTauri) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await Promise.race([
          invoke('set_desktop_lyric_locked', { locked }),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('5 秒无响应')), 5000);
          }),
        ]);
      } catch (e) {
        dispatch({
          type: 'SET_ERROR',
          error: `桌面歌词${locked ? '锁定' : '解锁'}失败：${e instanceof Error ? e.message : String(e)}`,
        });
        return;
      }
    }
    desktopLyricLockedRef.current = locked;
    setDesktopLyricLockedState(locked);
    void api.saveSettings({ desktop_lyric_locked: locked ? '1' : '0' })
      .catch(() => undefined);
  }, []);

  const setForceTopmost = useCallback(async (on: boolean) => {
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (inTauri) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_force_topmost', { enabled: on });
      } catch (e) {
        dispatch({ type: 'SET_ERROR', error: `强制置顶${on ? '开启' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}` });
        return;
      }
    }
    forceTopmostRef.current = on;
    setForceTopmostState(on);
    void api.saveSettings({ force_topmost: on ? '1' : '0' }).catch(() => undefined);
  }, []);

  const setDesktopLyricTranslation = useCallback((on: boolean) => {
    desktopLyricTranslationRef.current = on;
    setDesktopLyricTranslationState(on);
    recordCovered({ dlTranslation: on }, () => {
      void api.saveSettings({ desktop_lyric_translation: on ? '1' : '0' }).catch(() => undefined);
    });
  }, [recordCovered]);
  const setDesktopLyricRoma = useCallback((on: boolean) => {
    desktopLyricRomaRef.current = on;
    setDesktopLyricRomaState(on);
    recordCovered({ dlRoma: on }, () => {
      void api.saveSettings({ desktop_lyric_roma: on ? '1' : '0' }).catch(() => undefined);
    });
  }, [recordCovered]);
  const setFullscreenLyricStyle = useCallback((patch: Partial<FsLyricStyle>) => {
    const nextStyle = mergeFsLyricStylePatch(fullscreenLyricStyleRef.current, patch);
    fullscreenLyricStyleRef.current = nextStyle;
    setFullscreenLyricStyleState(nextStyle);
    // 字体同桌面：全局设置不进歌曲记忆，单独落盘。
    if ('font' in patch) {
      void api.saveSettings({ fullscreen_lyric_font: nextStyle.font }).catch(() => undefined);
      if (!('color' in patch || 'highlightColor' in patch || 'letterSpacing' in patch
        || 'colorCustom' in patch || 'highlightCustom' in patch)) return;
    }
    recordCovered({
      fsColor: nextStyle.color, fsHighlightColor: nextStyle.highlightColor,
      fsColorCustom: nextStyle.colorCustom, fsHighlightCustom: nextStyle.highlightCustom,
      fsLetterSpacing: nextStyle.letterSpacing,
    }, () => {
      if (fsStyleSaveTimerRef.current) clearTimeout(fsStyleSaveTimerRef.current);
      fsStyleSaveTimerRef.current = setTimeout(() => {
        const g = globalRef.current;
        void api.saveSettings(fsLyricStyleToSettings({
          font: fullscreenLyricStyleRef.current.font,
          color: g.fsColor, highlightColor: g.fsHighlightColor,
          colorCustom: g.fsColorCustom, highlightCustom: g.fsHighlightCustom,
          letterSpacing: g.fsLetterSpacing,
        })).catch(() => undefined);
      }, 300);
    });
  }, [recordCovered]);
  const importCustomFont = useCallback(async (file: File) => {
    const r = await api.importFont(file);
    setCustomFonts(r.fonts);
    await registerCustomFonts(r.fonts);
  }, []);
  const deleteCustomFont = useCallback(async (id: string) => {
    const r = await api.deleteFont(id);
    setCustomFonts(r.fonts);
  }, []);
  const setFullscreenLyricTranslation = useCallback((on: boolean) => {
    setFullscreenLyricTranslationState(on);
    recordCovered({ fsTranslation: on }, () => {
      void api.saveSettings({ fullscreen_lyric_translation: on ? '1' : '0' }).catch(() => undefined);
    });
  }, [recordCovered]);
  const setFullscreenLyricRoma = useCallback((on: boolean) => {
    setFullscreenLyricRomaState(on);
    recordCovered({ fsRoma: on }, () => {
      void api.saveSettings({ fullscreen_lyric_roma: on ? '1' : '0' }).catch(() => undefined);
    });
  }, [recordCovered]);
  const setFullscreenLyricTranslationFontSize = useCallback((px: number) => {
    const next = normalizeTranslationFontSize(px);
    setFullscreenLyricTranslationFontSizeState(next);
    recordCovered({ fsTranslationFontSize: next }, () => {
      void api.saveSettings({ fullscreen_lyric_translation_font_size: String(next) }).catch(() => undefined);
    });
  }, [recordCovered]);

  // 全屏歌词字号缩放：同译文字号分流，记忆开+有当前歌记
  // 这首歌，否则存全局设置 fullscreen_lyric_font_scale。
  const setFullscreenLyricFontScale = useCallback((pct: number) => {
    const next = normalizeFsFontScale(pct);
    setFullscreenLyricFontScaleState(next);
    recordCovered({ fsFontScale: next }, () => {
      void api.saveSettings({ fullscreen_lyric_font_scale: String(next) }).catch(() => undefined);
    });
  }, [recordCovered]);

  const setFullscreenLayout = useCallback((layout: FsLayout) => {
    const next = normalizeFsLayout(layout);
    // 切版式清双色自定义回新版式定版色（captain 2026-12-17
    // 定方案 1，同桌面切样式）：自定义色全局一份会串版。
    // 只在版式真变时清，重选同一版式不清；歌曲记忆套用走
    // applySongConfig 整套自带双色、不走这里；氛围预设在
    // 切版式后随即套预设双色，不受影响。清掉的双色走
    // setFullscreenLyricStyle 记入歌曲记忆/全局，不留旧色。
    if (next !== coveredRef.current.layout) {
      setFullscreenLyricStyle({
        color: FS_LYRIC_DEFAULT_STYLE.color,
        highlightColor: FS_LYRIC_DEFAULT_STYLE.highlightColor,
        colorCustom: false,
        highlightCustom: false,
      });
    }
    setFullscreenLayoutState(next);
    // 最近使用排前（第 2 批）：手动切版式才记，切歌套
    // 歌曲记忆不算使用，免得最近列表被自动推荐刷掉。
    const recent = touchLayoutRecent(layoutRecentRef.current, next);
    layoutRecentRef.current = recent;
    setLayoutRecentState(recent);
    void api.saveSettings({ fullscreen_layout_recent: serializeLayoutIdList(recent) })
      .catch(() => undefined);
    recordCovered({ layout: next }, () => {
      void api.saveSettings({ fullscreen_layout: next }).catch(() => undefined);
    });
  }, [recordCovered, setFullscreenLyricStyle]);

  // 歌词时间轴微调：记歌曲记忆分流同字号缩放；全屏/桌面/
  // 多屏都读同一偏移（推送 tMs 已含偏移）。
  const setLyricTimeOffsetMs = useCallback((ms: number) => {
    const next = normalizeLyricTimeOffsetMs(ms);
    lyricTimeOffsetRef.current = next;
    setLyricTimeOffsetMsState(next);
    recordCovered({ lyricTimeOffsetMs: next }, () => {
      void api.saveSettings({ lyric_time_offset_ms: String(next) }).catch(() => undefined);
    });
  }, [recordCovered]);

  const setQualityNetworkAuto = useCallback((on: boolean) => {
    qualityNetworkAutoRef.current = on;
    setQualityNetworkAutoState(on);
    void api.saveSettings({ quality_network_auto: on ? '1' : '0' }).catch(() => undefined);
  }, []);

  const setFullscreenSpectrum = useCallback((on: boolean) => {
    setFullscreenSpectrumState(on);
    void api.saveSettings({ fullscreen_spectrum: on ? '1' : '0' }).catch(() => undefined);
  }, []);

  const setFullscreenOpacity = useCallback((pct: number) => {
    const next = normalizeFsOpacity(pct);
    setFullscreenOpacityState(next);
    recordCovered({ opacity: next }, () => {
      // 滑杆拖动连发，防抖 300ms 再落盘，界面即时生效。
      if (fsOpacitySaveTimerRef.current) clearTimeout(fsOpacitySaveTimerRef.current);
      fsOpacitySaveTimerRef.current = setTimeout(() => {
        void api.saveSettings({ fullscreen_opacity: String(globalRef.current.opacity) }).catch(() => undefined);
      }, 300);
    });
  }, [recordCovered]);

  const setFullscreenDecor = useCallback((decor: FsDecorSet) => {
    const next = normalizeFsDecors(decor);
    setFullscreenDecorState(next);
    recordCovered({ decor: next }, () => {
      void api.saveSettings({ fullscreen_decor: serializeFsDecors(next) }).catch(() => undefined);
    });
  }, [recordCovered]);

  const setFullscreenDecorDensity = useCallback((d: FsDecorDensity) => {
    const next = normalizeFsDecorDensity(d);
    setFullscreenDecorDensityState(next);
    void api.saveSettings({ fullscreen_decor_density: next }).catch(() => undefined);
  }, []);

  // 氛围预设：应用走现有 setter 逐项套用，歌曲记忆分流自动
  // 生效（记忆开+有当前歌记入这首歌，否则写全局）。
  const applyFullscreenPreset = useCallback((preset: FsPreset): string => {
    setFullscreenLayout(preset.layout);
    setFullscreenDecor(preset.decor);
    setFullscreenLyricStyle({
      color: preset.body, highlightColor: preset.highlight,
      colorCustom: preset.bodyCustom, highlightCustom: preset.highlightCustom,
    });
    let note = '';
    if (preset.bg === 'custom') {
      if (coveredRef.current.fsBgType) setFullscreenBgEnabled(true);
      else note = '还没有上传自定义背景，已用版式默认背景';
    } else {
      setFullscreenBgEnabled(false);
    }
    setFullscreenOpacity(preset.bg === 'transparent' ? 0 : preset.opacity);
    return note;
  }, [setFullscreenLayout, setFullscreenDecor, setFullscreenLyricStyle, setFullscreenBgEnabled, setFullscreenOpacity]);

  const saveCurrentAsPreset = useCallback((name: string) => {
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) return;
    const c = coveredRef.current;
    const preset = fsPresetFromCurrent(
      `preset-${Date.now().toString(36)}`, trimmed,
      {
        layout: c.layout, decor: c.decor, bgEnabled: c.fsBgEnabled, opacity: c.opacity,
        body: c.fsColor, highlight: c.fsHighlightColor,
        bodyCustom: c.fsColorCustom, highlightCustom: c.fsHighlightCustom,
      },
    );
    setCustomPresets((prev) => {
      const next = normalizeFsPresets([...prev.filter((x) => x.name !== trimmed), preset]);
      void api.saveSettings({ fullscreen_presets: serializeFsPresets(next) }).catch(() => undefined);
      return next;
    });
  }, []);

  const deleteFullscreenPreset = useCallback((id: string) => {
    setCustomPresets((prev) => {
      const next = prev.filter((x) => x.id !== id);
      void api.saveSettings({ fullscreen_presets: serializeFsPresets(next) }).catch(() => undefined);
      return next;
    });
  }, []);

  const setFullscreenLyricOffset = useCallback((x: number, y: number) => {
    // 按当前窗口半宽/半高钳制：能移到边缘、不越界，存值也不
    // 跑过头（免得反向步进要点很多次才回来）。captain 2026-12-13。
    const next = clampFsLyricOffset(
      x, y,
      typeof window !== 'undefined' ? window.innerWidth : 0,
      typeof window !== 'undefined' ? window.innerHeight : 0,
    );
    setFullscreenLyricOffsetState(next);
    recordCovered({ lyricX: next.x, lyricY: next.y }, () => {
      if (fsOffsetSaveTimerRef.current) clearTimeout(fsOffsetSaveTimerRef.current);
      fsOffsetSaveTimerRef.current = setTimeout(() => {
        void api.saveSettings({
          fullscreen_lyric_x: String(globalRef.current.lyricX),
          fullscreen_lyric_y: String(globalRef.current.lyricY),
        }).catch(() => undefined);
      }, 300);
    });
  }, [recordCovered]);

  // 无边框铺满式全屏（captain 批准预览）：不走真全屏
  // setFullscreen（tao 内部 hide/show 瞬间消失、任务栏按钮
  // 闪没，knight 日志实证）。记住位置大小，440ms 平滑扩到
  // 当前屏整屏（置顶盖住任务栏），退出缩回原位。减少动画
  // 开启时直接到位不动画。非 Tauri 环境静默忽略。
  const setWindowFullscreen = useCallback(async (next: boolean) => {
    if (winFsAnimatingRef.current || windowFullscreenRef.current === next) return;
    winFsAnimatingRef.current = true;
    try {
      const { getCurrentWindow, currentMonitor, PhysicalPosition, PhysicalSize } =
        await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      const pos = await win.outerPosition();
      const size = await win.outerSize();
      const from: WinRect = { x: pos.x, y: pos.y, width: size.width, height: size.height };
      let to: WinRect;
      if (next) {
        const monitor = await currentMonitor();
        if (!monitor) return;
        savedWinRectRef.current = { rect: from, maximized: await win.isMaximized() };
        if (savedWinRectRef.current.maximized) {
          await win.unmaximize();
          // unmaximize 会瞬间跳回还原尺寸，先钉回最大化矩形再动画，
          // 不然扩屏第一帧先缩一下再扩，别扭（captain 实报）。
          await win.setPosition(new PhysicalPosition(from.x, from.y)).catch(() => undefined);
          await win.setSize(new PhysicalSize(from.width, from.height)).catch(() => undefined);
        }
        // 当前屏整屏（含任务栏区域），多屏只铺当前屏。
        to = {
          x: monitor.position.x, y: monitor.position.y,
          width: monitor.size.width, height: monitor.size.height,
        };
        await win.setAlwaysOnTop(true).catch(() => undefined);
      } else {
        const saved = savedWinRectRef.current;
        to = saved?.rect ?? from;
        await win.setAlwaysOnTop(false).catch(() => undefined);
      }
      windowFullscreenRef.current = next;
      setWindowFullscreenState(next);
      const dur = reduceMotionRef.current ? 0 : FS_WINDOW_ANIM_MS;
      // 单次原子定位 + FLIP：逐帧 resize 整窗重排（React 布局+
      // canvas+毛玻璃每帧重算）是卡的真因，captain 实报还是卡。
      // 窗口一次 SetWindowPos 到位，内容 transform 反演到旧矩形
      // 再 GPU 动画回原样，全程不重排、60fps。
      const el = document.querySelector<HTMLElement>('.fullscreen');
      const flip = dur > 0 && el ? fsFlipTransform(from, to) : null;
      if (el && flip) {
        el.style.transformOrigin = '0 0';
        el.style.transform = flip;
        el.style.willChange = 'transform';
      }
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_main_window_rect', { x: to.x, y: to.y, width: to.width, height: to.height });
      } catch {
        await win.setPosition(new PhysicalPosition(to.x, to.y));
        await win.setSize(new PhysicalSize(to.width, to.height));
      }
      if (el && flip) {
        try {
          await el.animate(
            [{ transform: flip }, { transform: 'none' }],
            { duration: dur, easing: 'cubic-bezier(.22,1,.36,1)' },
          ).finished;
        } catch { /* 动画被打断直接落定 */ }
        el.style.transform = '';
        el.style.transformOrigin = '';
        el.style.willChange = '';
      }
      if (!next && savedWinRectRef.current?.maximized) await win.maximize();
      if (!next) savedWinRectRef.current = null;
      await applyDecorations(false);
    } catch { /* 非 Tauri 环境忽略 */ } finally {
      winFsAnimatingRef.current = false;
    }
  }, [applyDecorations]);

  // 进歌词页保持窗口模式（透明透桌面仍可），不强制全屏；
  // 退出歌词页时若在铺满全屏，一并缩回原窗口。
  const setFullscreen = useCallback((v: boolean) => {
    dispatch({ type: 'SET_FULLSCREEN', fullscreen: v });
    void (async () => {
      if (!v && windowFullscreenRef.current) await setWindowFullscreen(false);
      // 主窗恒无框：进出歌词页都重申，黑标题栏不再回来。
      await applyDecorations(false).catch(() => undefined);
    })();
  }, [applyDecorations, setWindowFullscreen]);

  // 「窗口」按钮：窗口模式 <-> 无边框铺满全屏，captain 点了才切。
  const toggleWindowFullscreen = useCallback(() => {
    void setWindowFullscreen(!windowFullscreenRef.current);
  }, [setWindowFullscreen]);

  // 睡眠定时：不持久化，重启失效。到期前最后 1 分钟渐弱再暂停，
  // 暂停后恢复原音量；「播完当前歌曲」在 onEnded 里拦。
  // 睡前模式（bedtime）复用同一套定时：音量整段渐弱、
  // 全屏歌词变暗（FullscreenPlayer 读 sleep.bedtime），
  // 到期同样暂停并恢复原音量。
  const setSleepTimer = useCallback((option: number | 'song' | null, opts?: { bedtime?: boolean }) => {
    const next: SleepState = option === null
      ? SLEEP_OFF
      : option === 'song'
        ? { mode: 'song', endsAt: null }
        : sleepForMinutes(option, Date.now(), !!opts?.bedtime);
    sleepRef.current = next;
    setSleepState(next);
    setSleepRemaining(sleepRemainingMs(next, Date.now()));
    sleepRatioRef.current = 1;
    // 「播完当前歌」不预载不淡变：已预载的作废（淡变已开始
    // 则让它走完，播完的是界面当前的新歌，语义一致）。
    if (next.mode === 'song') { invalidatePreload(); cancelAutoSkip(); }
    if (fadeRef.current) applyVolumes();
    else if (audioRef.current) audioRef.current.volume = stateRef.current.volume;
  }, [applyVolumes, invalidatePreload, cancelAutoSkip]);

  useEffect(() => {
    if (sleep.mode !== 'minutes') return;
    const timer = setInterval(() => {
      const remaining = sleepRemainingMs(sleepRef.current, Date.now());
      setSleepRemaining(remaining);
      if (remaining === null) return;
      const audio = audioRef.current;
      if (remaining <= 0) {
        // 淡变中到期：先瞬间完成淡变切到新歌再暂停，免得
        // 旧 deck 停了新 deck 还在响、界面与出声对不上。
        settleFadeRef.current?.();
        cancelRetry();
        cancelAutoSkip();
        playbackIntentRef.current = false;
        audioRef.current?.pause();
        dispatch({ type: 'SET_PLAYING', playing: false });
        dispatch({ type: 'SET_BUFFERING', buffering: false });
        sleepRef.current = SLEEP_OFF;
        setSleepState(SLEEP_OFF);
        setSleepRemaining(null);
        sleepRatioRef.current = 1;
        if (audioRef.current) audioRef.current.volume = stateRef.current.volume;
      } else if (audio) {
        // 睡前整段渐弱 / 原睡眠最后 1 分钟渐弱，纯逻辑分发。
        sleepRatioRef.current = sleepVolumeRatio(sleepRef.current, remaining);
        if (fadeRef.current) applyVolumes();
        else audio.volume = stateRef.current.volume * sleepRatioRef.current;
      }
    }, 500);
    return () => clearInterval(timer);
  }, [sleep.mode, sleep.endsAt, applyVolumes, cancelRetry, cancelAutoSkip]);

  // 专注计时（第 4 批）：与睡眠定时互不影响，不停歌。
  // 现有代码没有系统通知（无通知插件），结束用 WebAudio
  // 提示音 + 播放栏/全屏内提示；提示音失败也不吞 done 状态。
  const applyFocus = useCallback((next: FocusState) => {
    focusRef.current = next;
    setFocusState(next);
    setFocusRemaining(
      next.status === 'running' || next.status === 'paused'
        ? focusRemainingMs(next, Date.now())
        : null,
    );
  }, []);
  const startFocusTimer = useCallback((minutes: number) => {
    applyFocus(startFocus(minutes, Date.now()));
  }, [applyFocus]);
  const pauseFocusTimer = useCallback(() => {
    applyFocus(pauseFocus(focusRef.current, Date.now()));
  }, [applyFocus]);
  const resumeFocusTimer = useCallback(() => {
    applyFocus(resumeFocus(focusRef.current, Date.now()));
  }, [applyFocus]);
  const cancelFocusTimer = useCallback(() => applyFocus(FOCUS_IDLE), [applyFocus]);
  const dismissFocusDone = useCallback(() => {
    if (focusRef.current.status === 'done') applyFocus(FOCUS_IDLE);
  }, [applyFocus]);

  useEffect(() => {
    if (focus.status !== 'running') return;
    const timer = setInterval(() => {
      const next = tickFocus(focusRef.current, Date.now());
      if (next.status === 'done') {
        applyFocus(next);
        try {
          const Ctx = window.AudioContext
            || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (Ctx) {
            const ctx = new Ctx();
            [0, 0.35, 0.7].forEach((offset) => {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.frequency.value = 880;
              gain.gain.setValueAtTime(0.12, ctx.currentTime + offset);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.3);
              osc.connect(gain).connect(ctx.destination);
              osc.start(ctx.currentTime + offset);
              osc.stop(ctx.currentTime + offset + 0.32);
            });
            window.setTimeout(() => void ctx.close().catch(() => undefined), 1500);
          }
        } catch { /* 提示音放不出，done 提示照常显示 */ }
      } else {
        setFocusRemaining(focusRemainingMs(focusRef.current, Date.now()));
      }
    }, 500);
    return () => clearInterval(timer);
  }, [focus.status, focus.endsAt, applyFocus]);

  if (!audioRef.current && typeof Audio !== 'undefined') {
    audioRef.current = new Audio();
    audioRef.current.preload = 'auto';
    // 均衡器要把元素接进 Web Audio：跨源媒体没 CORS 会被静音。
    // 播放流来自本地 sidecar，/api/stream 走 CORS 白名单
    // （tauri.localhost + Range 放行），这里必须在设 src 前
    // 就声明 crossOrigin，之后改没用。
    audioRef.current.crossOrigin = 'anonymous';
  }
  // 第二 deck 只供淡变预载：crossfade=0 时永不设 src、
  // 不发网络请求，行为与单 deck 时完全一致。
  if (!standbyRef.current && typeof Audio !== 'undefined') {
    standbyRef.current = new Audio();
    standbyRef.current.preload = 'auto';
    standbyRef.current.crossOrigin = 'anonymous';
  }

  const loadLyric = useCallback(async (song: Song) => {
    dispatch({ type: 'SET_LYRIC', lyric: null, loading: true });
    try {
      // Apple 网页登录逐字歌词经伴侣窗 TTML，转换后同格式。
      if (song.source === 'apple' && song.extra?.catalog_id) {
        try {
          const m = await import('./appleCompanion');
          const ttml = await m.appleLyrics(song.extra.catalog_id);
          if (ttml) {
            const { convertTtmlToVerbatimLrc } = await import('./ttml');
            const text = convertTtmlToVerbatimLrc(ttml);
            if (text) {
              dispatch({ type: 'SET_LYRIC', lyric: parseLyric(text), loading: false });
              return;
            }
          }
        } catch { /* 伴侣窗没登录/无歌词，落到 sidecar 跨平台 */ }
      }
      const res = await api.lyric(song);
      dispatch({ type: 'SET_LYRIC', lyric: parseLyric(res.text), loading: false });
    } catch {
      dispatch({ type: 'SET_LYRIC', lyric: null, loading: false });
    }
  }, []);

  // 均衡器图懒建：默认平直时完全不建图，播放链与原来一致；
  // 用户选了非平直预设/拖滑杆，或存档是非平直且按了播放，
  // 才在用户手势里建图并 resume。建图失败标记后不再重试，
  // 元素保持直通——宁可均衡器不可用，也不能没声。
  // 把一个 deck 接进已有 EQ 滤波链（淡变第二 deck 与主 deck
  // 共用同一组滤波器）。连不上（元素已被捕获等）返回 false，
  // 元素保持直通出声只是没 EQ——宁可降级，不许没声。
  const connectDeckToEq = useCallback((deck: HTMLAudioElement | null): boolean => {
    const graph = eqGraphRef.current;
    if (!deck || !graph) return false;
    if (eqConnectedRef.current.has(deck)) return true;
    try {
      const source = graph.ctx.createMediaElementSource(deck);
      source.connect(graph.filters[0]);
      eqConnectedRef.current.add(deck);
      return true;
    } catch {
      return false;
    }
  }, []);

  const ensureEqGraph = useCallback(async (): Promise<boolean> => {
    const audio = audioRef.current;
    if (!audio) return false;
    if (eqGraphRef.current) {
      // 淡变换过主 deck 时新主 deck 可能还没接图，补接一次。
      connectDeckToEq(audio);
      try { await eqGraphRef.current.ctx.resume(); } catch { /* 已在跑 */ }
      return true;
    }
    if (eqFailedRef.current || isFlatGains(eqGainsRef.current)) return false;
    try {
      const Ctx = window.AudioContext
        || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) throw new Error('Web Audio 不可用');
      const ctx = new Ctx();
      const filters = EQ_FREQUENCIES.map((freq, i) => {
        const f = ctx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1;
        f.gain.value = eqGainsRef.current[i] || 0;
        return f;
      });
      // 先把滤波链接到 destination，最后才捕获元素：中途失败
      // 时元素还没被图捕获，保持直通出声，不会变哑。
      let node: AudioNode = filters[0];
      for (const f of filters.slice(1)) {
        node.connect(f);
        node = f;
      }
      node.connect(ctx.destination);
      const source = ctx.createMediaElementSource(audio);
      source.connect(filters[0]);
      eqConnectedRef.current.add(audio);
      eqGraphRef.current = { ctx, filters };
      await ctx.resume();
      return true;
    } catch {
      eqFailedRef.current = true;
      return false;
    }
  }, [connectDeckToEq]);

  const setEqualizer = useCallback((preset: string, gains: number[]) => {
    const normalized = normalizeGains(gains);
    eqGainsRef.current = normalized;
    setEqPreset(preset);
    setEqGains(normalized);
    // 均衡按歌记：记忆开+有当前歌只记这首，不污染全局；
    // 记忆关/全局模式/没歌才写全局设置（recordCovered 分流）。
    recordCovered({ eqPreset: preset, eqGains: normalized }, () => {
      void api.saveSettings({
        eq_preset: preset,
        eq_gains: JSON.stringify(normalized),
      }).catch(() => undefined);
    });
    if (eqGraphRef.current) {
      const { ctx, filters } = eqGraphRef.current;
      connectDeckToEq(audioRef.current);
      filters.forEach((f, i) => f.gain.setTargetAtTime(normalized[i], ctx.currentTime, 0.03));
      void ctx.resume().catch(() => undefined);
    } else if (!isFlatGains(normalized)) {
      void ensureEqGraph();
    }
  }, [ensureEqGraph, connectDeckToEq, recordCovered]);

  // 无缝淡变秒数：设置页（主线）调这里，存设置表重启恢复。
  // 关淡变不作废预载：提前缓存下一首照常，只是不再淡入。
  const setCrossfadeSeconds = useCallback((sec: number) => {
    const next = normalizeCrossfadeSeconds(sec);
    crossfadeRef.current = next;
    setCrossfadeSecondsState(next);
    void api.saveSettings({ crossfade_seconds: String(next) }).catch(() => undefined);
  }, []);

  // 迷你播放器开关：async 命令建/隐小窗（同步建 WebView2
  // 会死锁，桌面歌词实证）；失败回滚并报错。存设置重启恢复。
  const setMiniPlayer = useCallback(async (on: boolean) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_mini_player', { enabled: on });
    } catch (e) {
      dispatch({ type: 'SET_ERROR', error: `迷你播放器${on ? '打开' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    setMiniPlayerState(on);
    void api.saveSettings({ mini_player: on ? '1' : '0' }).catch(() => undefined);
  }, []);

  // 多屏歌词开关（第 2 批）：Rust 命令 set_multi_lyric 在
  // 选定显示器上开全屏歌词窗（async 建窗，理由同桌面歌词）；
  // 状态同步复用 desktop-lyric-update 推送通道。失败回滚
  // 并在播放条报错，不静默装成功；5 秒无响应按失败处理。
  const setMultiLyric = useCallback(async (on: boolean) => {
    if (multiLyricPendingRef.current) return;
    const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (!inTauri) {
      dispatch({ type: 'SET_ERROR', error: '多屏歌词需要在桌面应用里打开，浏览器预览开不了第二块屏的窗口。' });
      return;
    }
    multiLyricPendingRef.current = true;
    setMultiLyricPending(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await Promise.race([
        invoke('set_multi_lyric', { enabled: on, monitorIndex: multiMonitorIndexRef.current }),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error('5 秒无响应，建窗可能挂住了')), 5000);
        }),
      ]);
      multiLyricRef.current = on;
      setMultiLyricState(on);
      void api.saveSettings({
        multi_lyric: on ? '1' : '0',
        multi_lyric_monitor: String(multiMonitorIndexRef.current),
      }).catch(() => undefined);
    } catch (e) {
      multiLyricRef.current = false;
      setMultiLyricState(false);
      void api.saveSettings({ multi_lyric: '0' }).catch(() => undefined);
      dispatch({
        type: 'SET_ERROR',
        error: `多屏歌词${on ? '打开' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      multiLyricPendingRef.current = false;
      setMultiLyricPending(false);
    }
  }, []);

  // 选屏：存设置；多屏开着时立即把窗口挪到新屏。
  const setMultiMonitorIndex = useCallback((index: number) => {
    const next = normalizeMultiMonitorIndex(index);
    multiMonitorIndexRef.current = next;
    setMultiMonitorIndexState(next);
    void api.saveSettings({ multi_lyric_monitor: String(next) }).catch(() => undefined);
    if (multiLyricRef.current) void setMultiLyric(true);
  }, [setMultiLyric]);

  // FM 续拉入队：追加到队列尾，不打断当前歌。keepHistory
  // 给了就裁掉当前歌之前更早的历史（FM 无限连播队列不
  // 无限涨，播放状态存档上限 100 首也不会错位），index
  // 与切歌目标同步前移。
  const appendQueue = useCallback((songs: Song[], keepHistory?: number) => {
    if (songs.length === 0) return;
    const s = stateRef.current;
    const drop = keepHistory === undefined ? 0 : Math.max(0, s.index - keepHistory);
    if (drop > 0 && targetIndexRef.current !== null) {
      targetIndexRef.current = Math.max(0, targetIndexRef.current - drop);
    }
    dispatch({ type: 'SET_QUEUE', queue: [...s.queue.slice(drop), ...songs], index: s.index - drop });
  }, []);

  // FM 换一批：当前歌继续播，当前歌之后的待播整批换成
  // 新歌；预载的下一首作废。没队列/空批不动。
  const replaceUpcomingQueue = useCallback((songs: Song[]) => {
    if (songs.length === 0) return;
    const s = stateRef.current;
    if (s.index < 0 || s.queue.length === 0) return;
    pinnedNextRef.current = null;
    invalidatePreload();
    dispatch({ type: 'SET_QUEUE', queue: [...s.queue.slice(0, s.index + 1), ...songs], index: s.index });
  }, [invalidatePreload]);

  // 读设置里的默认音质 + 桌面歌词开关 + 收藏列表 + 恢复上次播放。
  // 恢复只把歌放回播放条并定位进度，暂停等 captain 按播放，
  // 不自动出声；存档损坏/失效静默回退空状态。
  useEffect(() => {
    api.settings().then(async (st) => {
      if (st.quality) dispatch({ type: 'SET_QUALITY', quality: normalizeQuality(st.quality), resolved: '' });
      qualityNetworkAutoRef.current = st.quality_network_auto !== '0';
      setQualityNetworkAutoState(qualityNetworkAutoRef.current);
      crossfadeRef.current = normalizeCrossfadeSeconds(st.crossfade_seconds);
      setCrossfadeSecondsState(crossfadeRef.current);
      const dlStyle = parseDlStyle(st);
      desktopLyricStyleRef.current = dlStyle;
      setDesktopLyricStyleState(dlStyle);
      // 锁定先同步给 Rust 再开歌词窗，恢复锁定时启动即穿透。
      if (st.force_topmost === '0') await setForceTopmost(false);
      if (st.desktop_lyric_locked === '1') await setDesktopLyricLocked(true);
      if (st.desktop_lyric === '1') void setDesktopLyric(true);
      if (st.mini_player === '1') void setMiniPlayer(true);
      // 桌面/全屏翻译分开：新键缺失回退旧共享键迁移。
      desktopLyricTranslationRef.current = (st.desktop_lyric_translation ?? st.lyric_translation) !== '0'; setDesktopLyricTranslationState(desktopLyricTranslationRef.current);
      desktopLyricRomaRef.current = (st.desktop_lyric_roma ?? st.lyric_roma) === '1'; setDesktopLyricRomaState(desktopLyricRomaRef.current);
      void loadAndRegisterCustomFonts().then(setCustomFonts);
      const fsStyle = parseFsLyricStyle(st);
      fullscreenLyricStyleRef.current = fsStyle;
      setFullscreenLyricStyleState(fsStyle);
      setFullscreenLyricTranslationState((st.fullscreen_lyric_translation ?? st.lyric_translation) !== '0');
      setFullscreenLyricRomaState((st.fullscreen_lyric_roma ?? st.lyric_roma) === '1');
      setFullscreenLyricTranslationFontSizeState(normalizeTranslationFontSize(
        st.fullscreen_lyric_translation_font_size ?? st.lyric_translation_font_size));
      setFullscreenLyricFontScaleState(normalizeFsFontScale(st.fullscreen_lyric_font_scale));
      setFullscreenLayoutState(normalizeFsLayout(st.fullscreen_layout));
      setFullscreenSpectrumState(normalizeFsSpectrum(st.fullscreen_spectrum));
      setFullscreenOpacityState(normalizeFsOpacity(st.fullscreen_opacity));
      setFullscreenDecorState(normalizeFsDecors(st.fullscreen_decor));
      setFullscreenDecorDensityState(normalizeFsDecorDensity(st.fullscreen_decor_density));
      setCustomPresets(normalizeFsPresets(st.fullscreen_presets));
      setFullscreenLyricOffsetState({
        x: normalizeFsLyricOffset(st.fullscreen_lyric_x, 'x'),
        y: normalizeFsLyricOffset(st.fullscreen_lyric_y, 'y'),
      });
      // 歌曲记忆：开关默认开；全局配置从设置表拼，当前生效
      // 先等于全局，恢复的歌有记录再套记录。
      setAppThemeState(normalizeAppTheme(st.app_theme));
      setAppThemeBgType(st.app_theme_bg_type || '');
      setAppThemeBgName(st.app_theme_bg_name || '');
      setAppThemeBgShadeState(normalizeAppBgShade(st.app_theme_bg_shade));
      setFullscreenBgEnabledState(st.fullscreen_bg_enabled === '1');
      setFullscreenBgType(st.fullscreen_bg_type || '');
      setFullscreenBgName(st.fullscreen_bg_name || '');
      setFullscreenBgFile(st.fullscreen_bg_file || '');
      songMemoryRef.current = st.song_memory !== '0';
      setSongMemoryState(songMemoryRef.current);
      globalModeRef.current = st.global_config_mode === '1';
      setGlobalModeState(globalModeRef.current);
      autoRecommendRef.current = st.fullscreen_auto_recommend === '1';
      setAutoRecommendLayoutState(autoRecommendRef.current);
      dlSyncFsColorRef.current = st.desktop_lyric_sync_fs_color !== '0';
      setDlSyncFsColorState(dlSyncFsColorRef.current);
      lyricAnimRef.current = normalizeLyricAnim(st.lyric_anim_style);
      setLyricAnimState(lyricAnimRef.current);
      // 第 2 批设置恢复：滚轮默认关、合唱默认关、多屏默认关。
      setFullscreenWheelActionState(normalizeFsWheelAction(st.fullscreen_wheel_action));
      lyricTimeOffsetRef.current = normalizeLyricTimeOffsetMs(st.lyric_time_offset_ms);
      setLyricTimeOffsetMsState(lyricTimeOffsetRef.current);
      duetModeRef.current = st.fullscreen_duet === '1';
      setDuetModeState(duetModeRef.current);
      layoutFavoritesRef.current = normalizeLayoutIdList(st.fullscreen_layout_favorites);
      setLayoutFavoritesState(layoutFavoritesRef.current);
      layoutRecentRef.current = normalizeLayoutIdList(st.fullscreen_layout_recent, 6);
      setLayoutRecentState(layoutRecentRef.current);
      multiMonitorIndexRef.current = normalizeMultiMonitorIndex(st.multi_lyric_monitor);
      setMultiMonitorIndexState(multiMonitorIndexRef.current);
      if (st.multi_lyric === '1') void setMultiLyric(true);
      // 第 3 批设置恢复：拼音注音/减少动画默认关。
      setFullscreenPinyinState(st.fullscreen_pinyin === '1');
      // 封面背景开关每版式一份，所有版式默认关；只有明确保存过开启才恢复。
      // 旧漫天星词开关仅在明确为 '1' 时迁移，缺省不再默认开。
      try {
        const parsed = st.fullscreen_cover_bg_layouts ? JSON.parse(st.fullscreen_cover_bg_layouts) : null;
        const map: Record<string, boolean> = {};
        if (st.scatter_cover_bg === '1') map.sakurarain = true;
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) if (typeof v === 'boolean') map[k] = v;
        }
        setCoverBgLayoutsState(map);
      } catch { setCoverBgLayoutsState(st.scatter_cover_bg === '1' ? { sakurarain: true } : {}); }
      reduceMotionRef.current = st.reduce_motion === '1';
      setReduceMotionState(reduceMotionRef.current);
      // 全局音量重启恢复（静音即 volume=0，静音前音量一并
      // 恢复）；音量不进歌曲记忆，恢复的歌套记忆也不动音量。
      const savedVolume = parseVolumeSettings(st);
      // 音量分设备：先认上次的输出设备，该设备记过音量
      // 就用记的，没记过用全局音量兜底；随后枚举真实
      // 设备，认出是另一台再切到那台的记忆（见下方 effect）。
      deviceVolumesRef.current = parseDeviceVolumes(st.volume_by_device);
      audioDeviceRef.current = {
        id: normalizeDeviceId(st.volume_device_id),
        label: st.volume_device_label || DEFAULT_DEVICE_LABEL,
      };
      setAudioOutputLabel(audioDeviceRef.current.label);
      const deviceVolume = deviceVolumeFor(
        deviceVolumesRef.current, audioDeviceRef.current.id, savedVolume);
      lastVolumeRef.current = deviceVolume.lastVolume;
      globalRef.current = songMemoryFromSettings(st);
      coveredRef.current = globalRef.current;
      dispatch({ type: 'SET_VOLUME', volume: deviceVolume.volume });
      if (st.eq_preset || st.eq_gains) {
        const gains = parseEqGains(st.eq_gains);
        eqGainsRef.current = gains;
        setEqPreset(st.eq_preset || 'flat');
        setEqGains(gains);
        // 不在这里建图：等按播放（用户手势）时 ensureEqGraph。
      }
      if (st.restore_playback !== '0') {
        const saved = parsePlaybackState(st.playback_state);
        if (saved) {
          const song = saved.queue[saved.index];
          targetIndexRef.current = saved.index;
          dispatch({ type: 'SET_QUEUE', queue: saved.queue, index: saved.index });
          dispatch({ type: 'SET_QUEUE_SOURCE', source: saved.source || '' });
          dispatch({ type: 'SET_CURRENT', song });
          dispatch({ type: 'SET_TIME', t: saved.currentTime });
          dispatch({ type: 'SET_DURATION', d: song.duration || 0 });
          dispatch({ type: 'SET_QUALITY', quality: normalizeQuality(saved.quality || st.quality || 'auto'), resolved: '' });
          pendingSeekRef.current = saved.currentTime;
          // 智能续播（第 3 批）：上次听到一半才提示，
          // 刚开头/快播完不打扰；点继续走 togglePlay
          // 原恢复路径（pendingSeek 定位），不用了只关提示。
          const hint = resumeHintText(song.name, saved.currentTime, song.duration || 0);
          if (hint) setResumeHint({ songId: song.id, songName: song.name, currentTime: saved.currentTime, duration: song.duration || 0 });
          void loadLyric(song);
          // 恢复的歌有歌曲记忆就套用（暂停状态，不出声）。
          void prepareSongMemory(song);
        }
      }
    }).catch(() => undefined).finally(() => {
      settingsLoadedRef.current = true;
    });
    refreshFavorites().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 保存播放状态：队列/当前歌曲/音质变化防抖 800ms 写；
  // 进度靠下面 5 秒间隔 + 暂停时写，不每秒写盘。
  const savePlaybackState = useCallback(() => {
    if (!settingsLoadedRef.current) return;
    const s = stateRef.current;
    if (!s.current || s.queue.length === 0) return;
    lastSaveRef.current = Date.now();
    void api.saveSettings({
      playback_state: serializePlaybackState({
        queue: s.queue,
        index: s.index,
        currentTime: currentDeck()?.currentTime || s.currentTime,
        quality: s.quality,
        source: s.queueSource,
      }),
    }).catch(() => undefined);
  }, [currentDeck]);

  useEffect(() => {
    if (!settingsLoadedRef.current || !state.current) return;
    const timer = setTimeout(savePlaybackState, 800);
    return () => clearTimeout(timer);
  }, [state.queue, state.index, state.current, state.quality, state.queueSource, savePlaybackState]);

  // 任务栏缩略图中间按钮图标随播放状态切换（非 Tauri 静默跳过）。
  useEffect(() => {
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_thumbbar_playing', { playing: state.playing });
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
  }, [state.playing]);

  // 任务栏显示歌曲歌手（2026-12-16 captain 要）：主窗口标题
  // 改成「歌名 - 歌手 · Lyrova」（暂停加 ⏸），任务栏按钮与
  // 悬停缩略图、托盘悬停提示都显这一串；切歌/播放暂停即推，
  // 没歌恢复 Lyrova。非 Tauri 环境静默跳过。
  useEffect(() => {
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_taskbar_title', {
          title: taskbarTitle(state.current, state.playing),
        });
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
  }, [state.current?.id, state.current?.name, state.current?.artist, state.playing]);

  useEffect(() => {
    if (!state.playing) {
      if (settingsLoadedRef.current && stateRef.current.current) savePlaybackState();
      return;
    }
    const timer = setInterval(() => {
      if (Date.now() - lastSaveRef.current >= 5000) savePlaybackState();
    }, 5000);
    return () => clearInterval(timer);
  }, [state.playing, savePlaybackState]);

  // 淡变收尾：新 deck 转正为主 deck，旧 deck 停掉释放变预载
  // deck。手动暂停/seek/切歌/睡眠到期都先瞬间 settle 再执行
  // 原动作，状态永远只有一首「当前歌」、一个出声 deck。
  const settleFade = useCallback(() => {
    const fade = fadeRef.current;
    if (!fade) return;
    clearInterval(fade.timer);
    fadeRef.current = null;
    preloadRef.current = null;
    resetDeck(fade.out);
    audioRef.current = fade.inn;
    standbyRef.current = fade.out;
    applyVolumes();
    dispatch({ type: 'SET_TIME', t: fade.inn.currentTime });
    if (fade.inn.duration) dispatch({ type: 'SET_DURATION', d: fade.inn.duration });
    dispatch({
      type: 'SET_BUFFERING',
      buffering: stateRef.current.playing && fade.inn.readyState < 3,
    });
    connectDeckToEq(fade.inn);
  }, [applyVolumes, connectDeckToEq]);
  settleFadeRef.current = settleFade;

  // 手动切歌作废淡变+预载：新歌 deck 停掉，主 deck 仍是旧歌
  // deck，随后 switchImmediately 暂停它、startPlayback 换链。
  const cancelFadeAndPreload = useCallback(() => {
    const fade = fadeRef.current;
    if (fade) {
      clearInterval(fade.timer);
      fadeRef.current = null;
      resetDeck(fade.inn);
    }
    invalidatePreload();
    applyVolumes();
  }, [applyVolumes, invalidatePreload]);

  // 预载下一首：只读它的歌曲记忆（音质取链用），不套用；
  // 失败静默标记 failed，播完走原 ended 路径取链并报错，
  // 不打扰当前歌。随机下一首在此抽定并记住。
  const beginPreload = useCallback(async (index: number, key: string) => {
    const song = stateRef.current.queue[index];
    const deck = standbyRef.current;
    if (!song || !deck) return;
    const token = ++preloadTokenRef.current;
    const pre: PreloadState = {
      key, index, song, cfg: globalRef.current,
      resolvedQuality: '', sourcePlatform: '', sourceKind: '', status: 'loading', token,
    };
    preloadRef.current = pre;
    try {
      let cfg = globalRef.current;
      let found = false;
      if (perSongActive()) {
        try {
          const res = await api.songMemory(song.id);
          if (token !== preloadTokenRef.current) return;
          if (res.found) { cfg = withoutSharedImageBg(normalizeSongMemory(res.config)); found = true; }
        } catch { /* 读不到按全局，不挡预载 */ }
      }
      if (!found && perSongActive()) cfg = withDefaultLayoutDecor(cfg);
      // 预载的新歌同样先算好推荐，淡变套用时再提示+存记忆；
      // 预载作废则什么都不落盘，下次走 prepareSongMemory 重算。
      if (!found && perSongActive() && autoRecommendRef.current) {
        const rec = recommendLayout(song);
        if (rec) {
          cfg = normalizeSongMemory({
            ...cfg, layout: rec.layout,
            ...(rec.decor ? { decor: rec.decor } : {}),
          });
          pre.recommended = fsLayoutLabel(rec.layout);
        }
      }
      pre.cfg = cfg;
      const res = await api.songUrl(song, applyNetworkQuality(cfg.quality, currentNetworkInfo(), qualityNetworkAutoRef.current));
      if (token !== preloadTokenRef.current) return;
      const base = await sidecarBase();
      if (token !== preloadTokenRef.current) return;
      pre.resolvedQuality = res.quality;
      pre.sourcePlatform = res.source_platform ?? '';
      pre.sourceKind = res.source_kind ?? '';
      deck.volume = 0;
      deck.src = base + res.stream_url;
      deck.load();
      // EQ 已建图时第二元素接同一滤波链；连不上保持直通，
      // 降级为无 EQ 出声，绝不没声。EQ 未建图（平直）不碰图。
      connectDeckToEq(deck);
      if (deck.readyState >= 3) pre.status = 'ready';
    } catch {
      if (token === preloadTokenRef.current) pre.status = 'failed';
    }
  }, [connectDeckToEq]);

  // 开始淡变（instant=true 是 ended 兜底硬切预载 deck，
  // 无取链间隙）。UI/歌词/历史/歌曲记忆在淡变开始时切换；
  // 起播失败放弃淡变、旧歌继续播到 ended 走原路径。
  const startFade = useCallback(async (instant = false, forcePlay = false): Promise<boolean> => {
    const pre = preloadRef.current;
    const deck = standbyRef.current;
    const out = audioRef.current;
    const s = stateRef.current;
    if (!pre || pre.status !== 'ready' || !deck || !out
      || fadeRef.current || fadeStartingRef.current) return false;
    // 预载期间队列/模式变过就作废：单曲循环与睡眠播完当前歌
    // 不淡变，下一首不是预载那首也不淡变。
    const base = targetIndexRef.current ?? s.index;
    if (s.queue[pre.index]?.id !== pre.song.id || (s.queue[pre.index]?.source ?? '') !== (pre.song.source ?? '') || base === pre.index
      || (s.repeat === 'one' && pinnedNextIndex(s.queue, base) !== pre.index)
      || sleepRef.current.mode === 'song') {
      invalidatePreload();
      return false;
    }
    fadeStartingRef.current = true;
    const token = pre.token;
    try {
      connectDeckToEq(deck);
      const graph = eqGraphRef.current;
      if (graph) {
        try { await graph.ctx.resume(); } catch { /* 下面按状态判断 */ }
        if (token !== preloadTokenRef.current) return false;
        // 新 deck 已被 EQ 图捕获但 ctx 没跑起来：起播会没声，
        // 放弃淡变，旧歌播完走原路径（宁可降级不许没声）。
        if (eqConnectedRef.current.has(deck) && graph.ctx.state !== 'running') {
          pre.status = 'failed';
          return false;
        }
      }
      deck.volume = 0;
      let playError: unknown = null;
      const playPromise = deck.play().catch((e: unknown) => { playError = e; });
      await Promise.race([
        playPromise,
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      if (token !== preloadTokenRef.current || fadeRef.current) {
        deck.pause();
        return false;
      }
      if (!forcePlay && !stateRef.current.playing) {
        // 等起播期间用户暂停/睡眠到期：不许新歌自己响起来，
        // 预载保持 ready，恢复播放后时机检查会再淡变。
        deck.pause();
        return false;
      }
      if (playError) {
        // 起播真失败：标记 failed 防重复尝试，旧歌继续。
        pre.status = 'failed';
        resetDeck(deck);
        return false;
      }
      const duration = out.duration || s.duration;
      const remaining = duration ? duration - out.currentTime : crossfadeRef.current;
      const durSec = instant
        ? 0
        : fadeDurationSeconds(effectiveFadeSeconds(crossfadeRef.current, duration), remaining);
      // 作废在途的旧歌取链/记忆请求，防后到盖新歌。
      songSeqRef.current++;
      playbackSeqRef.current++;
      hasPlayedRef.current = true;
      cancelRetry();
      targetIndexRef.current = pre.index;
      pinnedNextRef.current = null; // 锁定已兑现（或淡变到别的歌），清锁
      dispatch({ type: 'SET_QUEUE', queue: s.queue, index: pre.index });
      dispatch({ type: 'SET_CURRENT', song: pre.song });
      dispatch({ type: 'SET_DURATION', d: deck.duration || pre.song.duration || 0 });
      dispatch({ type: 'SET_TIME', t: deck.currentTime });
      dispatch({ type: 'SET_PLAYING', playing: true });
      dispatch({ type: 'SET_LOADING', loading: false });
      dispatch({ type: 'SET_BUFFERING', buffering: deck.readyState < 3 });
      const fade: FadeState = {
        out, inn: deck, outBase: s.volume, inBase: s.volume,
        startedAt: Date.now(), durationMs: durSec * 1000,
        resumeTries: 0,
        timer: setInterval(() => {
          if (fadeRef.current !== fade) return;
          // play() 超时后迟到拒绝等异常让新 deck 停住时，
          // 有限次补起播，别让旧歌淡完只剩静音。
          if (fade.inn.paused && stateRef.current.playing && fade.resumeTries < 3) {
            fade.resumeTries++;
            void fade.inn.play().catch(() => undefined);
          }
          applyVolumes();
          if (Date.now() - fade.startedAt >= fade.durationMs) settleFade();
        }, 50),
      };
      fadeRef.current = fade;
      applySongConfig(pre.cfg);
      if (pre.recommended) {
        showLayoutNotice(pre.song.id, `已为这首歌推荐：${pre.recommended}`);
        void api.saveSongMemory(pre.song.id, coveredRef.current).catch(() => undefined);
      }
      dispatch({ type: 'SET_QUALITY', quality: pre.cfg.quality, resolved: pre.resolvedQuality, sourcePlatform: pre.sourcePlatform, sourceKind: pre.sourceKind });
      void loadLyric(pre.song);
      void api.addHistory(pre.song).catch(() => undefined);
      applyVolumes();
      if (durSec <= 0) settleFade();
      return true;
    } finally {
      fadeStartingRef.current = false;
    }
  }, [applySongConfig, applyVolumes, cancelRetry, connectDeckToEq, invalidatePreload, loadLyric, settleFade, showLayoutNotice, pinnedNextIndex]);

  // 预载/淡变时机检查：timeupdate 与 500ms 定时器共用
  //（窗口隐藏到托盘时 timeupdate 可能被节流，定时器兜底）。
  const checkCrossfade = useCallback(() => {
    if (fadeRef.current || fadeStartingRef.current) return;
    const s = stateRef.current;
    const deck = audioRef.current;
    if (!s.current || !deck || !deck.src) return;
    const base = targetIndexRef.current ?? s.index;
    const duration = deck.duration || s.duration;
    const remaining = duration ? duration - deck.currentTime : NaN;
    const pre = preloadRef.current;
    const pinnedIdx = pinnedNextIndex(s.queue, base);
    if (pre) {
      if (pinnedIdx !== null && pre.index !== pinnedIdx) {
        // 锁了下一首播放，预载的还是旧下一首：作废重预载锁定的。
        invalidatePreload();
        return;
      }
      if (pre.key !== `${base}:${s.current.id}`) {
        invalidatePreload();
        return;
      }
      if (pre.status === 'loading' && standbyRef.current
        && standbyRef.current.readyState >= 3) pre.status = 'ready';
      const effFade = effectiveFadeSeconds(crossfadeRef.current, duration);
      if (crossfadeRef.current > 0 && pre.status === 'ready' && s.playing && !s.loading
        && sleepRef.current.mode !== 'song' && (s.repeat !== 'one' || pinnedIdx === pre.index)
        && Number.isFinite(remaining) && remaining <= effFade) {
        void startFade();
      } else if (pre.status !== 'ready' && Number.isFinite(remaining) && remaining <= 0.3) {
        // 预载没赶上：放弃淡变，ended 走原路径取链。
        pre.status = 'failed';
      }
      return;
    }
    const nextIdx = pinnedIdx ?? nextAutoIndex({
      queueLength: s.queue.length, index: base,
      repeat: s.repeat, shuffle: s.shuffle,
    });
    if (nextIdx === null) return;
    if (!shouldPreload({
      crossfadeSeconds: crossfadeRef.current, playing: s.playing,
      loading: s.loading, duration, currentTime: deck.currentTime,
      sleepSong: sleepRef.current.mode === 'song', hasNext: true,
    })) return;
    void beginPreload(nextIdx, `${base}:${s.current.id}`);
  }, [beginPreload, invalidatePreload, startFade, pinnedNextIndex]);

  // Apple 外部播放停轮询（切歌/暂停出声由 MusicKit 侧管）。
  const stopAppleExternal = useCallback((pauseCompanion: boolean) => {
    const ext = appleExternalRef.current;
    if (!ext) return;
    window.clearInterval(ext.timer);
    appleExternalRef.current = null;
    if (pauseCompanion) {
      void import('./appleCompanion').then((m) => m.applePause()).catch(() => undefined);
    }
  }, []);

  // Apple 歌单的歌走伴侣窗原生播放：起播后 500ms 轮询进度
  // 驱动歌词时钟，播完走队列下一首。失败抛错由 startPlayback
  // 回退全平台竞速搜同版（界面标实际来源）。
  const startAppleExternal = useCallback(async (song: Song, startAt: number) => {
    const catalogId = song.extra?.catalog_id || '';
    if (!catalogId) throw new Error('Apple 歌曲缺少目录 id');
    const m = await import('./appleCompanion');
    const st = await m.appleStatus();
    if (!st.authorized) throw new Error('Apple Music 网页登录已失效，请在登录页重新登录');
    stopAppleExternal(false);
    audioRef.current?.pause();
    await m.applePlay(catalogId, stateRef.current.volume, st.storefront);
    if (startAt > 0) await m.appleSeek(startAt).catch(() => undefined);
    let sawPlaying = false;
    const timer = window.setInterval(() => {
      void m.applePlaybackStatus().then((ps) => {
        const ext = appleExternalRef.current;
        if (!ext || ext.catalogId !== catalogId) return;
        if (ps.duration > 0) dispatch({ type: 'SET_DURATION', d: ps.duration });
        dispatch({ type: 'SET_TIME', t: ps.currentTime });
        if (ps.isPlaying) {
          sawPlaying = true;
          dispatch({ type: 'SET_BUFFERING', buffering: false });
        }
        const ended = sawPlaying && !ps.isPlaying && ps.duration > 0
          && ps.currentTime >= ps.duration - 1.5;
        if (ended) {
          stopAppleExternal(false);
          if (sleepRef.current.mode === 'song') {
            playbackIntentRef.current = false;
            sleepRef.current = SLEEP_OFF;
            setSleepState(SLEEP_OFF);
            setSleepRemaining(null);
            dispatch({ type: 'SET_PLAYING', playing: false });
            return;
          }
          void appleNextRef.current?.(true);
        }
      }).catch(() => undefined);
    }, 500);
    appleExternalRef.current = { catalogId, timer };
    dispatch({ type: 'SET_QUALITY', quality: stateRef.current.quality, resolved: 'standard', sourcePlatform: 'apple', sourceKind: 'native' });
    dispatch({ type: 'SET_PLAYING', playing: true });
    dispatch({ type: 'SET_BUFFERING', buffering: true });
  }, [stopAppleExternal]);

  // isRetry=true 是弱网自动重试的续播尝试：失败不直接报错，
  // 交给 scheduleRetry 决定再试还是最终报错；也不重复记历史。
  const startPlayback = useCallback(async (
    song: Song, startAt = 0, qualityOverride?: string, isRetry = false,
    opts?: { autoSkip?: boolean },
  ): Promise<{ ok: boolean; error?: unknown }> => {
    const audio = audioRef.current;
    if (!audio) return { ok: false };
    if (!isRetry) cancelRetry();
    const seq = ++playbackSeqRef.current;
    hasPlayedRef.current = false;
    dispatch({ type: 'SET_LOADING', loading: true });
    dispatch({ type: 'SET_ERROR', error: null });
    const quality = normalizeQuality(qualityOverride ?? stateRef.current.quality);
    // 弱网自动降：只封顶这一次取链，不改选档/歌曲记忆。
    const fetchQuality = applyNetworkQuality(quality, currentNetworkInfo(), qualityNetworkAutoRef.current);
    let resolvedPlatform = '';
    try {
      // Apple 歌先走伴侣窗原生播放，失败回退竞速搜同版。
      if (song.source === 'apple' && song.extra?.catalog_id) {
        try {
          await startAppleExternal(song, startAt);
          if (seq !== playbackSeqRef.current) return { ok: false };
          if (!isRetry) void api.addHistory(song).catch(() => undefined);
          return { ok: true };
        } catch (e) {
          if (seq !== playbackSeqRef.current) return { ok: false };
          // 伴侣窗没登录/无订阅/起播失败：落到竞速，不报错没声。
          console.warn('Apple 原生播放失败，回退搜同版', e);
        }
      } else {
        stopAppleExternal(true);
      }
      const res = await api.songUrl(song, fetchQuality);
      resolvedPlatform = platformDisplayName(res.source_platform);
      if (seq !== playbackSeqRef.current) return { ok: false }; // 已切到更新的歌，旧链作废
      const base = await sidecarBase();
      if (seq !== playbackSeqRef.current) return { ok: false };
      audio.src = base + res.stream_url;
      if (startAt > 0) {
        const applySeek = () => {
          try {
            audio.currentTime = audio.duration
              ? Math.min(startAt, Math.max(0, audio.duration - 1))
              : startAt;
          } catch { /* 元数据还没好，loadedmetadata 再试 */ }
        };
        audio.addEventListener('loadedmetadata', applySeek, { once: true });
        applySeek();
      }
      dispatch({ type: 'SET_QUALITY', quality, resolved: res.quality, sourcePlatform: res.source_platform ?? '', sourceKind: res.source_kind ?? '' });
      await ensureEqGraph();
      if (seq !== playbackSeqRef.current) return { ok: false };
      await audio.play();
      dispatch({ type: 'SET_PLAYING', playing: true });
      dispatch({ type: 'SET_BUFFERING', buffering: false });
      if (!isRetry) void api.addHistory(song).catch(() => undefined);
      return { ok: true };
    } catch (e) {
      // 快速切歌/切音质时上一轮 play() 被新 load 打断（AbortError）：
      // 不是真失败，新一轮 startPlayback 会自己处理状态，静默忽略，
      // 不设 error、也不把 playing 打回 false。
      if (isInterruptedPlayError(e) || seq !== playbackSeqRef.current) {
        return { ok: false, error: e };
      }
      // 弱网自动重试：网络类失败且次数未用完时不报错，
      // 保持播放意图显缓冲，退避后重取链续播断点。
      if (!isRetry && isRetryablePlaybackError(e)
        && scheduleRetryRef.current?.(song, startAt, quality)) {
        dispatch({ type: 'SET_PLAYING', playing: true });
        return { ok: false, error: e };
      }
      if (!isRetry) {
        // 切音质失败不自动跳歌（歌本来在播，跳走是惊吓），
        // 其余最终失败走自动下一首统一出口。
        if (opts?.autoSkip === false) {
          dispatch({ type: 'SET_ERROR', error: playbackErrorMessage(e, resolvedPlatform) });
          dispatch({ type: 'SET_PLAYING', playing: false });
          dispatch({ type: 'SET_BUFFERING', buffering: false });
        } else {
          handleFinalPlaybackFailure(song, playbackErrorMessage(e, resolvedPlatform), e);
        }
      }
      return { ok: false, error: e };
    } finally {
      if (seq === playbackSeqRef.current) dispatch({ type: 'SET_LOADING', loading: false });
    }
  }, [ensureEqGraph, cancelRetry, handleFinalPlaybackFailure, startAppleExternal, stopAppleExternal]);

  // 弱网自动重取链续播断点：限 3 次、退避 1/2/4 秒（纯逻辑
  // 在 crossfade.ts）。等待期间显 buffering 不报错；用户切歌/
  // 暂停经 cancelRetry 作废（gen 校验防迟到定时器复活播放）。
  const scheduleRetry = useCallback((song: Song, resumeAt: number, quality: string): boolean => {
    const retry = retryRef.current;
    if (!shouldRetryPlayback(retry.count)) return false;
    const attempt = retry.count;
    retry.count++;
    retry.resumeAt = resumeAt;
    const gen = ++retry.gen;
    if (retry.timer) clearTimeout(retry.timer);
    dispatch({ type: 'SET_BUFFERING', buffering: true });
    dispatch({ type: 'SET_ERROR', error: null });
    retry.timer = setTimeout(() => {
      retry.timer = null;
      if (gen !== retryRef.current.gen) return;
      const s = stateRef.current;
      if (s.current?.id !== song.id || !s.playing) return;
      void (async () => {
        // resumeAt 读最新值：等待期间用户 seek 过就续到新位置。
        const result = await startPlayback(song, retryRef.current.resumeAt, quality, true);
        if (gen !== retryRef.current.gen || result.ok) return;
        if (isRetryablePlaybackError(result.error)
          && scheduleRetryRef.current?.(song, retryRef.current.resumeAt, quality)) return;
        handleFinalPlaybackFailure(song, playbackErrorMessage(result.error, platformDisplayName(stateRef.current.sourcePlatform)), result.error);
      })();
    }, retryDelayMs(attempt));
    return true;
  }, [startPlayback, handleFinalPlaybackFailure]);
  scheduleRetryRef.current = scheduleRetry;

  // 点击立即响应：先停旧声、界面切到新歌并显加载，
  // 取链/读记忆在后面完成，不让旧歌继续响装没点上。
  const switchImmediately = useCallback((song: Song) => {
    // 手动切歌作废淡变与预载（随机预载抽定的下一首也不用，
    // 按手动下一首的原规则重新抽），双 deck 都停干净。
    cancelFadeAndPreload();
    cancelRetry();
    // 清掉旧歌 src（不只 pause）：新歌取链失败时旧 src 还在，
    // 再点播放键会把上一首播出来（captain 实测）。清了之后
    // togglePlay 走无 src 分支重取当前歌的链。
    if (audioRef.current) resetDeck(audioRef.current);
    dispatch({ type: 'SET_CURRENT', song });
    dispatch({ type: 'SET_TIME', t: 0 });
    dispatch({ type: 'SET_DURATION', d: song.duration || 0 });
    dispatch({ type: 'SET_LOADING', loading: true });
    dispatch({ type: 'SET_ERROR', error: null });
  }, [cancelFadeAndPreload, cancelRetry]);

  const playSong = useCallback(async (song: Song, queue?: Song[], opts?: { source?: string; index?: number }) => {
    pinnedNextRef.current = null; // 换了播放上下文，旧锁定作废
    resetAutoSkipStreak();
    playbackIntentRef.current = true;
    dispatch({ type: 'SET_QUEUE_SOURCE', source: opts?.source || '' });
    const q = queue ?? stateRef.current.queue;
    // opts.index 指定队列里哪一份（FM 兜底循环的歌在历史里
    // 也有一份，只按 id 找会跳回旧位置）。
    let idx = opts?.index !== undefined && q[opts.index]?.id === song.id
      ? opts.index
      : q.findIndex((s) => s.id === song.id);
    if (idx < 0) {
      idx = q.length;
      dispatch({ type: 'SET_QUEUE', queue: [...q, song], index: idx });
    } else {
      dispatch({ type: 'SET_QUEUE', queue: q, index: idx });
    }
    targetIndexRef.current = idx;
    switchImmediately(song);
    pendingSeekRef.current = 0;
    void loadLyric(song);
    const cfg = await prepareSongMemory(song);
    if (!cfg) return; // 已被更新的切歌 supersede
    await startPlayback(song, 0, cfg.quality);
  }, [loadLyric, startPlayback, prepareSongMemory, switchImmediately, resetAutoSkipStreak]);

  const playAt = useCallback(async (index: number, opts?: { autoSkip?: boolean }) => {
    const q = stateRef.current.queue;
    if (index < 0 || index >= q.length) return;
    // 自动跳歌保留连续失败名单；手动点选/下一首/上一首清零。
    if (!opts?.autoSkip) resetAutoSkipStreak();
    playbackIntentRef.current = true;
    const song = q[index];
    // 提前缓存命中：目标正是已缓冲的下一首，直接切已缓冲
    // deck 无取链间隙（手动下一首/队列点选都走这里）；起播
    // 失败落回下面正常取链。当前歌本身不走（重播走原路径）。
    const pre = preloadRef.current;
    const base = targetIndexRef.current ?? stateRef.current.index;
    const pinnedIdx = pinnedNextIndex(q, base);
    pinnedNextRef.current = null; // 任何切歌都兑现/作废锁定
    if (pre?.status === 'ready' && pre.index === index
      && pre.song.id === song.id && (pre.song.source ?? '') === (song.source ?? '') && base !== index
      && (stateRef.current.repeat !== 'one' || pinnedIdx === index)
      && sleepRef.current.mode !== 'song') {
      if (await startFade(true, true)) return;
    }
    targetIndexRef.current = index;
    dispatch({ type: 'SET_QUEUE', queue: q, index });
    switchImmediately(song);
    pendingSeekRef.current = 0;
    void loadLyric(song);
    const cfg = await prepareSongMemory(song);
    if (!cfg) return;
    await startPlayback(song, 0, cfg.quality);
  }, [loadLyric, startPlayback, prepareSongMemory, switchImmediately, startFade, resetAutoSkipStreak, pinnedNextIndex]);
  playAtRef.current = playAt;

  const next = useCallback(async (auto = false) => {
    const s = stateRef.current;
    if (s.queue.length === 0) return;
    const base = targetIndexRef.current ?? s.index;
    const pinnedIdx = pinnedNextIndex(s.queue, base);
    if (pinnedIdx !== null) {
      // 下一首播放锁定：随机/单曲循环都先播它，playAt 里清锁。
      await playAt(pinnedIdx);
      return;
    }
    if (auto && s.repeat === 'one') {
      await playAt(base);
      return;
    }
    let idx: number;
    const pre = preloadRef.current;
    if (s.shuffle && pre?.status === 'ready' && pre.index !== base
      && s.queue[pre.index]?.id === pre.song.id && (s.queue[pre.index]?.source ?? '') === (pre.song.source ?? '')) {
      // 随机下一首已提前抽定并缓冲，手动下一首就播它，
      // 不重新抽把已缓冲的扔掉。
      idx = pre.index;
    } else if (s.shuffle) {
      do {
        idx = Math.floor(Math.random() * s.queue.length);
      } while (s.queue.length > 1 && idx === base);
    } else {
      idx = base + 1;
      if (idx >= s.queue.length) {
        // 顺序播放手动下一首：最后一首回第一首（captain 定）；
        // 自动播完 repeat=off 仍停，不擅自循环。
        if (s.repeat === 'all' || !auto) idx = 0;
        else return;
      }
    }
    await playAt(idx);
  }, [playAt, pinnedNextIndex]);
  appleNextRef.current = next;

  const prev = useCallback(async () => {
    // 淡变中按上一首：先瞬间完成淡变（界面当前歌转正），
    // 再退一首。
    settleFade();
    const s = stateRef.current;
    if (s.queue.length === 0) return;
    const base = targetIndexRef.current ?? s.index;
    // 上一首永远回上一首（captain 2026-12-13 实报点两次才
    // 有效）：旧规则播过 3 秒先重播本首、3 秒内再点才退，
    // 间隔几秒点一次就永远在重播本首，后台任务栏更看不见
    // 进度归零，像按钮失灵。重播本首拖进度条回开头即可。
    await playAt((base - 1 + s.queue.length) % s.queue.length);
  }, [playAt, settleFade]);

  // 不感兴趣移出队列：非当前歌只删队列项不打断播放
  // （预载的下一首可能变，作废预载）；当前歌被移则直接
  // 切到队列里下一首（末尾回第一首，同手动下一首规则），
  // 队列删空则暂停停住，当前歌留在播放条不自动再播。
  const removeFromQueue = useCallback((songId: string) => {
    pinnedNextRef.current = null;
    const s = stateRef.current;
    if (!s.queue.some((x) => x.id === songId)) return;
    const filtered = s.queue.filter((x) => x.id !== songId);
    invalidatePreload();
    if (s.current?.id !== songId) {
      const index = Math.max(0, filtered.findIndex((x) => x.id === s.current?.id));
      targetIndexRef.current = index;
      dispatch({ type: 'SET_QUEUE', queue: filtered, index });
      return;
    }
    if (filtered.length === 0) {
      cancelAutoSkip();
      playbackIntentRef.current = false;
      audioRef.current?.pause();
      dispatch({ type: 'SET_QUEUE', queue: [], index: -1 });
      targetIndexRef.current = null;
      dispatch({ type: 'SET_PLAYING', playing: false });
      return;
    }
    const nextSong = filtered[Math.max(0, s.index) % filtered.length];
    void playSong(nextSong, filtered, { source: s.queueSource });
  }, [invalidatePreload, playSong, cancelAutoSkip]);

  // 播放列表移除歌曲（captain 2026-12-16 要）：与「不感兴趣」
  // 分开——只把点中的这一份移出队列，不记黑名单、不影响
  // 收藏/歌单，同 id 在队列里还有一份也不连坐。非当前歌
  // 只删项不打断播放（当前 index 跟住正在播的歌）；当前歌
  // 被移时，正在播/加载中就接播顶上来的下一首（删最后一
  // 首回第一首），暂停时只选中下一首不擅自出声；删空停
  // 干净并清重启恢复存档，免得重启把删掉的歌又放回来。
  const removeQueueAt = useCallback((removeAt: number) => {
    settleFade();
    const s = stateRef.current;
    const result = removeQueueItem(s.queue, s.index, removeAt);
    if (result.queue.length === s.queue.length) return;
    // 下一首可能变（删的正是预载/锁定那首，或位置全移了），
    // 预载作废重新判定；锁定按歌身份校验，删掉锁定歌时
    // pinnedNextIndex 自然对不上，不用连带清掉无关锁定。
    invalidatePreload();
    if (!result.removedCurrent) {
      targetIndexRef.current = result.index;
      dispatch({ type: 'SET_QUEUE', queue: result.queue, index: result.index });
      return;
    }
    if (result.queue.length === 0) {
      songSeqRef.current++;
      playbackSeqRef.current++;
      cancelRetry();
      cancelAutoSkip();
      playbackIntentRef.current = false;
      pendingSeekRef.current = 0;
      pinnedNextRef.current = null;
      if (audioRef.current) resetDeck(audioRef.current);
      if (standbyRef.current) resetDeck(standbyRef.current);
      targetIndexRef.current = null;
      dispatch({ type: 'SET_QUEUE', queue: [], index: -1 });
      dispatch({ type: 'SET_QUEUE_SOURCE', source: '' });
      dispatch({ type: 'CLEAR_CURRENT' });
      dispatch({ type: 'SET_PLAYING', playing: false });
      dispatch({ type: 'SET_LOADING', loading: false });
      if (settingsLoadedRef.current) {
        void api.saveSettings({ playback_state: '' }).catch(() => undefined);
      }
      return;
    }
    const nextSong = result.queue[result.index];
    if (s.playing || s.loading || playbackIntentRef.current) {
      void playSong(nextSong, result.queue, { source: s.queueSource, index: result.index });
      return;
    }
    // 暂停时移除当前歌：选中下一首、歌词与歌曲记忆套好，
    // 等 captain 按播放，不自己出声。旧歌的异步取链/记忆
    // 用序号作废，免得回来盖掉新选中的歌。
    songSeqRef.current++;
    playbackSeqRef.current++;
    pendingSeekRef.current = 0;
    targetIndexRef.current = result.index;
    dispatch({ type: 'SET_QUEUE', queue: result.queue, index: result.index });
    switchImmediately(nextSong);
    dispatch({ type: 'SET_PLAYING', playing: false });
    dispatch({ type: 'SET_LOADING', loading: false });
    void loadLyric(nextSong);
    void prepareSongMemory(nextSong);
  }, [settleFade, invalidatePreload, cancelRetry, cancelAutoSkip, playSong, switchImmediately, loadLyric, prepareSongMemory]);

  // 队列拖拽排序（captain 2026-12-15 定）：只换顺序不切歌，
  // 当前歌 index 跟着歌走；下一首可能变，作废预载重新判定，
  // 淡变进行中不许拖（新旧 deck 已定，拖了会串）。
  const reorderQueue = useCallback((from: number, to: number) => {
    pinnedNextRef.current = null; // 手动拖了顺序，以拖的结果为准
    if (fadeRef.current) return;
    const s = stateRef.current;
    const moved = moveQueueItem(s.queue, s.index, from, to);
    if (moved.queue.every((song, i) => song === s.queue[i])) return;
    invalidatePreload();
    targetIndexRef.current = moved.index;
    dispatch({ type: 'SET_QUEUE', queue: moved.queue, index: moved.index });
  }, [invalidatePreload]);

  // 下一首播放（captain 2026-12-15 定）：插/挪到当前歌正
  // 后面并锁定下一次切歌必去它（随机/单曲循环也先播它，
  // 播完恢复原模式）；预载的旧下一首作废、改预载它。
  // 没在播（队列空/无当前歌）就直接播这首，不留悬空队列。
  // 选的就是当前歌：什么都不做返回 false，按钮如实提示。
  const playNext = useCallback((song: Song): boolean => {
    const s = stateRef.current;
    const base = targetIndexRef.current ?? s.index;
    if (!s.current || s.queue.length === 0 || base < 0 || base >= s.queue.length) {
      void playSong(song, [song]);
      return true;
    }
    const result = insertPlayNext(s.queue, base, song);
    if (result.at === result.index) return false;
    pinnedNextRef.current = { song: result.queue[result.at], after: result.queue[result.index] };
    // 预载正好是它就留着缓冲，不然作废改预载锁定的。
    const pre = preloadRef.current;
    if (!pre || pre.index !== result.at || !sameSongIdentity(pre.song, song)) {
      invalidatePreload();
    }
    if (result.changed) {
      targetIndexRef.current = result.index;
      dispatch({ type: 'SET_QUEUE', queue: result.queue, index: result.index });
    }
    return true;
  }, [invalidatePreload, playSong]);

  // 音频事件：双 deck 都绑，按角色分流——界面当前歌的 deck
  //（淡变中是新歌）驱动进度/缓冲/错误重试，旧歌 deck 播完
  // 只收尾淡变，预载 deck 出错只标记预载失败不打扰当前歌。
  useEffect(() => {
    const decks = [audioRef.current, standbyRef.current]
      .filter((d): d is HTMLAudioElement => !!d);
    if (decks.length === 0) return;
    // 当前歌播完的统一处理：睡眠播完停、预载就绪直接切
    // 预载 deck（淡变没赶上时的无间隙兜底）、否则原路径。
    const handleTrackEnded = () => {
      // 正常播完 = 连续失败断了，名单清零。
      resetAutoSkipStreak();
      dispatch({ type: 'SET_BUFFERING', buffering: false });
      if (sleepRef.current.mode === 'song') {
        playbackIntentRef.current = false;
        sleepRef.current = SLEEP_OFF;
        setSleepState(SLEEP_OFF);
        setSleepRemaining(null);
        dispatch({ type: 'SET_PLAYING', playing: false });
        dispatch({ type: 'SET_BUFFERING', buffering: false });
        return;
      }
      const pre = preloadRef.current;
      if (pre?.status === 'ready') {
        void startFade(true).then((ok) => { if (!ok) void next(true); });
        return;
      }
      void next(true);
    };
    const cleanups = decks.map((deck) => {
      const isTimeSource = () => currentDeck() === deck;
      const onEnded = () => {
        const fade = fadeRef.current;
        if (fade && deck === fade.out) {
          settleFade();
          return;
        }
        if (fade && deck === fade.inn) settleFade();
        if (!isTimeSource()) return;
        handleTrackEnded();
      };
      const onTime = () => {
        if (!isTimeSource()) return;
        dispatch({ type: 'SET_TIME', t: deck.currentTime });
        // 弱网续播成功推进 10 秒后，连续失败计数清零，
        // 长歌多次断流都能各自重试，不被历史失败拖累。
        if (retryRef.current.count > 0
          && deck.currentTime > retryRef.current.resumeAt + 10) {
          retryRef.current.count = 0;
        }
        // 一首正常播过 10 秒，连续失败名单清零（刚起播就
        // 出错不算成功，防两首歌轮流起播-出错死循环）。
        if (deck.currentTime >= 10 && failedKeysRef.current.size > 0) {
          failedKeysRef.current.clear();
        }
        checkCrossfade();
      };
      const onMeta = () => {
        if (isTimeSource()) dispatch({ type: 'SET_DURATION', d: deck.duration || 0 });
      };
      // 弱网缓冲状态：waiting/stalled 置 buffering，playing/
      // canplay 清除。只认界面当前歌 deck，预载缓冲不误报。
      const onWaiting = () => {
        if (isTimeSource() && deck.src && stateRef.current.playing) {
          dispatch({ type: 'SET_BUFFERING', buffering: true });
        }
      };
      const onPlaying = () => {
        if (!isTimeSource()) return;
        hasPlayedRef.current = true;
        dispatch({ type: 'SET_BUFFERING', buffering: false });
      };
      const onCanPlay = () => {
        if (deck === standbyRef.current && !fadeRef.current
          && preloadRef.current && deck.readyState >= 3) {
          preloadRef.current.status = 'ready';
        }
        if (isTimeSource()) dispatch({ type: 'SET_BUFFERING', buffering: false });
      };
      const onErr = () => {
        if (!deck.src) return;
        const fade = fadeRef.current;
        if (fade && deck === fade.out) {
          // 旧歌尾巴出错不影响新歌，收尾淡变即可。
          settleFade();
          return;
        }
        if (fade && deck === fade.inn) settleFade();
        if (deck === standbyRef.current && preloadRef.current && !fadeRef.current) {
          // 预载失败静默降级：当前歌照播，播完走原路径。
          preloadRef.current.status = 'failed';
          return;
        }
        if (!isTimeSource()) return;
        const s = stateRef.current;
        // 还没出过声的起播错误由 startPlayback 的 catch 处理
        //（含自动重试），这里不双报；重试等待中也不重复排。
        if ((!hasPlayedRef.current && s.loading) || retryRef.current.timer) return;
        // 网络类错误自动重取链续播断点（限 3 次退避），
        // 解码/打断类不重试直接报错（分类在 playbackError）。
        if (s.current && s.playing && isRetryableMediaError(deck.error?.code)) {
          const resumeAt = deck.currentTime || s.currentTime;
          const duration = deck.duration || s.duration;
          if (duration > 0 && duration - resumeAt < 1.5) {
            // 尾巴断流按播完处理，不为最后 1 秒重取整条链。
            handleTrackEnded();
            return;
          }
          if (scheduleRetry(s.current, resumeAt, s.quality)) return;
        }
        // 别再写“系统代理干扰”：已证实 FlClash 不是原因
        //（ProxyOverride 含 localhost，Go 客户端不读系统代理）；
        // 真实原因多是来源平台链接太慢/失效，或无损 FLAC 在
        // 弱网下供不上。文案标实际来源平台（补播酷我/波点时
        // 不写酷狗，captain 实测标错）。
        if (s.current) {
          handleFinalPlaybackFailure(
            s.current,
            `音频播不了：${platformDisplayName(s.sourcePlatform) || '音频'}链接太慢或已失效，弱网下无损 FLAC 更容易这样。已缓存的歌会直接从本地播。`,
            deck.error?.code === 1 ? { name: 'AbortError' } : undefined,
          );
        }
      };
      deck.addEventListener('ended', onEnded);
      deck.addEventListener('timeupdate', onTime);
      deck.addEventListener('loadedmetadata', onMeta);
      deck.addEventListener('error', onErr);
      deck.addEventListener('waiting', onWaiting);
      deck.addEventListener('stalled', onWaiting);
      deck.addEventListener('playing', onPlaying);
      deck.addEventListener('canplay', onCanPlay);
      return () => {
        deck.removeEventListener('ended', onEnded);
        deck.removeEventListener('timeupdate', onTime);
        deck.removeEventListener('loadedmetadata', onMeta);
        deck.removeEventListener('error', onErr);
        deck.removeEventListener('waiting', onWaiting);
        deck.removeEventListener('stalled', onWaiting);
        deck.removeEventListener('playing', onPlaying);
        deck.removeEventListener('canplay', onCanPlay);
      };
    });
    return () => cleanups.forEach((fn) => fn());
  }, [next, currentDeck, settleFade, startFade, checkCrossfade, scheduleRetry, handleFinalPlaybackFailure, resetAutoSkipStreak]);

  // 预载/淡变时机定时兜底：窗口隐藏到托盘时 timeupdate
  // 可能被节流，500ms 检查保证淡变不迟到整首歌。
  useEffect(() => {
    if (!state.playing) return;
    const timer = setInterval(checkCrossfade, 500);
    return () => clearInterval(timer);
  }, [state.playing, checkCrossfade]);

  // 缓冲看门狗（2026-12-23 captain 实测一直缓冲）：缓冲
  // 持续 12 秒且进度没推进判定卡死，自动重取链换源续播；
  // 重试用尽走最终失败自动下一首。取链中（loading）不算
  // 缓冲卡死，竞速有自己的超时；重试等待中不重复排。
  useEffect(() => {
    if (!state.playing || !state.buffering || state.loading) return;
    const bufferingSince = Date.now();
    let lastProgressAt = bufferingSince;
    let lastTime = currentDeck()?.currentTime ?? 0;
    const timer = setInterval(() => {
      const deck = currentDeck();
      const t = deck?.currentTime ?? 0;
      if (t > lastTime + 0.25) {
        lastTime = t;
        lastProgressAt = Date.now();
        return;
      }
      if (!bufferingStalled(bufferingSince, lastProgressAt, Date.now())) return;
      clearInterval(timer);
      const s = stateRef.current;
      if (!s.current || !s.playing || retryRef.current.timer) return;
      const resumeAt = deck?.currentTime || s.currentTime;
      if (scheduleRetry(s.current, resumeAt, s.quality)) return;
      handleFinalPlaybackFailure(
        s.current,
        `音频播不了：${platformDisplayName(s.sourcePlatform) || '音频'}链接太慢或已失效，稍后重试或换一首。`,
        undefined,
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [state.playing, state.buffering, state.loading, currentDeck, scheduleRetry, handleFinalPlaybackFailure]);

  // 音量同步到 audio 元素。淡变中用户拖音量只改新歌的
  // 淡入目标，旧歌尾巴按冻结音量继续淡出，不跳变。
  useEffect(() => {
    if (fadeRef.current) {
      fadeRef.current.inBase = state.volume;
      // 静音要两路都静，旧歌尾巴不许还响；取消静音只恢复
      // 新歌，旧尾巴保持静音淡完即可。
      if (state.volume === 0) fadeRef.current.outBase = 0;
      applyVolumes();
    } else if (audioRef.current) {
      audioRef.current.volume = state.volume;
    }
    if (appleExternalRef.current) {
      void import('./appleCompanion').then((m) => m.appleVolume(state.volume))
        .catch(() => undefined);
    }
  }, [state.volume, applyVolumes]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.current) return;
    if (appleExternalRef.current) {
      const playing = stateRef.current.playing;
      playbackIntentRef.current = !playing;
      dispatch({ type: 'SET_PLAYING', playing: !playing });
      void import('./appleCompanion').then((m) => (playing ? m.applePause() : m.appleResume()))
        .catch(() => undefined);
      return;
    }
    if (stateRef.current.playing) {
      // 淡变中暂停：先瞬间完成淡变再停新歌，免得旧 deck
      // 停了新 deck 还在响。重试等待中暂停作废重试。
      settleFade();
      cancelRetry();
      cancelAutoSkip();
      playbackIntentRef.current = false;
      audioRef.current?.pause();
      dispatch({ type: 'SET_PLAYING', playing: false });
      dispatch({ type: 'SET_BUFFERING', buffering: false });
    } else if ((!audio.src || stateRef.current.error) && stateRef.current.current) {
      // 手动点播放重试当前歌：取消待跳、名单清零重新计数。
      resetAutoSkipStreak();
      playbackIntentRef.current = true;
      // 重启恢复还没取链、或取链失败停在当前歌：按播放
      // 重取当前歌的链重试，绝不播 deck 里残留的上一首。
      const startAt = pendingSeekRef.current || stateRef.current.currentTime;
      pendingSeekRef.current = 0;
      void startPlayback(stateRef.current.current, startAt);
    } else {
      // 手动恢复播放：弱网重试计数清零，再断流可重新重试。
      retryRef.current.count = 0;
      cancelAutoSkip();
      playbackIntentRef.current = true;
      const resumeSong = stateRef.current.current;
      void ensureEqGraph()
        .then(() => audio.play())
        .then(() => dispatch({ type: 'SET_PLAYING', playing: true }))
        .catch((e) => {
          // 与 startPlayback 一致：被新 load 打断的 AbortError 静默
          // 忽略；真失败显示中文提示，不泄漏英文原文。
          if (isInterruptedPlayError(e)) return;
          if (resumeSong) {
            handleFinalPlaybackFailure(resumeSong, playbackErrorMessage(e, platformDisplayName(stateRef.current.sourcePlatform)), e);
          }
        });
    }
  }, [startPlayback, ensureEqGraph, settleFade, cancelRetry, cancelAutoSkip, resetAutoSkipStreak, handleFinalPlaybackFailure]);

  const seek = useCallback((sec: number) => {
    if (appleExternalRef.current) {
      dispatch({ type: 'SET_TIME', t: sec });
      void import('./appleCompanion').then((m) => m.appleSeek(sec)).catch(() => undefined);
      return;
    }
    // 淡变中 seek：先瞬间完成淡变，seek 落在界面当前的新歌上。
    settleFade();
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.src) pendingSeekRef.current = sec;
    else audio.currentTime = sec;
    // 弱网重试等待中 seek：续播断点跟到新位置。
    if (retryRef.current.timer) retryRef.current.resumeAt = sec;
    dispatch({ type: 'SET_TIME', t: sec });
  }, [settleFade]);

  const getMediaTimeMs = useCallback((): number => {
    const audio = currentDeck();
    if (audio && audio.src) return audio.currentTime * 1000;
    return stateRef.current.currentTime * 1000;
  }, [currentDeck]);

  const setVolume = useCallback((v: number) => {
    const volume = Math.min(1, Math.max(0, v));
    if (volume > 0) lastVolumeRef.current = volume;
    dispatch({ type: 'SET_VOLUME', volume });
    // 音量全局：不记歌曲记忆，防抖落设置表重启恢复。
    // 滑杆（播放栏/全屏/迷你）、快捷键、托盘都走这里。
    scheduleVolumeSave();
  }, [scheduleVolumeSave]);

  // 静音切换（全屏/播放栏喇叭按钮共用）：静音记住原音量，
  // 恢复回原音量；滑杆拖到 0 后恢复回上次非零音量。
  const toggleMute = useCallback(() => {
    const cur = stateRef.current.volume;
    if (cur > 0) {
      lastVolumeRef.current = cur;
      dispatch({ type: 'SET_VOLUME', volume: 0 });
    } else {
      const volume = lastVolumeRef.current || 0.8;
      dispatch({ type: 'SET_VOLUME', volume });
    }
    // 静音状态（volume=0）+ 静音前音量一并持久化。
    scheduleVolumeSave();
  }, [scheduleVolumeSave]);

  const cycleRepeat = useCallback(() => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const cur = stateRef.current.repeat;
    dispatch({ type: 'SET_REPEAT', repeat: order[(order.indexOf(cur) + 1) % order.length] });
    // 循环模式变了，预载抽定的下一首作废重新判定；
    // 淡变已开始则让它走完，新模式作用于新歌播完时。
    invalidatePreload();
  }, [invalidatePreload]);

  const toggleShuffle = useCallback(() => {
    dispatch({ type: 'SET_SHUFFLE', shuffle: !stateRef.current.shuffle });
    invalidatePreload();
  }, [invalidatePreload]);

  const changeQuality = useCallback(async (rawQuality: string) => {
    // 淡变中切音质：先瞬间完成淡变，音质作用于界面当前歌；
    // 预载的下一首音质可能随全局变化，作废重新预载。
    settleFade();
    invalidatePreload();
    cancelAutoSkip();
    const q = normalizeQuality(rawQuality);
    dispatch({ type: 'SET_QUALITY', quality: q, resolved: stateRef.current.qualityResolved });
    recordCovered({ quality: q }, () => {
      void api.saveSettings({ quality: q }).catch(() => undefined);
    });
    const s = stateRef.current;
    if (s.current && s.playing) {
      const t = audioRef.current?.currentTime || 0;
      await startPlayback(s.current, 0, q, false, { autoSkip: false });
      if (audioRef.current) audioRef.current.currentTime = Math.min(t, (audioRef.current.duration || t) - 1);
    }
  }, [startPlayback, recordCovered, settleFade, invalidatePreload, cancelAutoSkip]);

  // 播放控制动作分发：全局快捷键、托盘菜单、应用内快捷键共用，
  // 音量步进 5% 三处一致。
  const runControlAction = useCallback((action: string) => {
    const step = 0.05;
    switch (action) {
      case 'toggle': togglePlay(); break;
      case 'next': void next(); break;
      case 'prev': void prev(); break;
      case 'volume-up': setVolume(Math.min(1, stateRef.current.volume + step)); break;
      case 'volume-down': setVolume(Math.max(0, stateRef.current.volume - step)); break;
      // 全屏/桌面歌词开关（captain 2026-12-13）：全局注册，
      // 应用内按同样生效；桌面歌词 pending 期间 setDesktopLyric
      // 自行忽略重复触发，不会连开连关。
      case 'fullscreen': setFullscreen(!stateRef.current.fullscreen); break;
      case 'desktop-lyric': void setDesktopLyric(!desktopLyric); break;
      // 全屏时 L/Shift+L 轮换版式（应用内裸键，不动全局快捷键）；
      // 不在全屏不动作。轮换走 setFullscreenLayout，歌曲记忆
      // 分流照常（手动改过即记这首歌）。
      case 'layout-next':
      case 'layout-prev': {
        if (!stateRef.current.fullscreen) break;
        const nextLayout = cycleFsLayout(
          coveredRef.current.layout, action === 'layout-next' ? 1 : -1);
        setFullscreenLayout(nextLayout);
        showLayoutNotice(stateRef.current.current?.id ?? '', fsLayoutLabel(nextLayout));
        break;
      }
      default: break;
    }
  }, [togglePlay, next, prev, setVolume, setFullscreen, setDesktopLyric, desktopLyric, setFullscreenLayout, showLayoutNotice]);

  // 全局快捷键 / 托盘菜单：Rust 侧 emit "player-control" 动作名，
  // 这里复用现成的播放器方法。非 Tauri 环境（浏览器调试/冒烟测试）
  // listen 会失败，静默跳过即可。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen<string>('player-control', (event) => {
          runControlAction(event.payload);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境没有全局快捷键，忽略 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [runControlAction]);

  // 应用内快捷键：主窗口 keydown 监听，webview 聚焦时才触发，
  // 天然满足「窗口在前」；桌面歌词窗没有 PlayerProvider，不受影响。
  // 空格=播放/暂停，左右=切歌，上下=音量，全屏时 L/Shift+L
  // 轮换版式（不在全屏放行）。打字时（输入框等）
  // 和按住 Ctrl/Alt/Meta 时放行，判断在 inAppShortcuts.ts。
  // 冒泡阶段监听：设置页录制全局快捷键时用捕获+stopPropagation
  // 先截走，不会误触发这里。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && state.fullscreen) {
        e.preventDefault();
        setFullscreen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const action = inAppActionForKey(e, target);
      if (!action) return;
      if ((action === 'layout-next' || action === 'layout-prev') && !state.fullscreen) return;
      // 空格防页面滚动、也防焦点在按钮上时误激活按钮；
      // 方向键防页面滚动。
      e.preventDefault();
      runControlAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [runControlAction, state.fullscreen, setFullscreen]);

  // 焦点回主窗时重申无框：桌面歌词窗抢焦点后系统可能
  // 恢复主窗边框，焦点事件兜底（captain 实报）。
  useEffect(() => {
    const onFocus = () => { void applyDecorations(false); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [applyDecorations]);

  // 迷你播放器推送：开着时每 200ms 推状态（封面走 sidecar
  // 代理 URL，CSP 只放行 127.0.0.1）；控制动作回主窗执行，
  // 播放逻辑只一份。expand 显示主窗并隐藏迷你窗。
  // 迷你窗是独立窗口、不加载主界面 index.css，必须把主界面
  // 当前 --app-accent 一并推过去（固定主题、自定义背景取色、
  // AI 封面取色都在这个计算值里），否则小窗只能写死一种颜色，
  // captain 实报换了主题迷你还是粉。
  useEffect(() => {
    if (!miniPlayer) return;
    let stopped = false;
    let emitFn: ((event: string, payload: unknown) => Promise<void>) | null = null;
    let coverCache = '';
    let coverFor = '';
    const push = async () => {
      if (stopped) return;
      try {
        if (!emitFn) {
          const mod = await import('@tauri-apps/api/event');
          emitFn = mod.emit as (event: string, payload: unknown) => Promise<void>;
        }
        const st = stateRef.current;
        const cover = st.current?.cover || '';
        if (cover !== coverFor) {
          coverFor = cover;
          coverCache = cover ? await api.coverUrl(cover) : '';
        }
        const appEl = document.querySelector('.app');
        const computedAccent = appEl
          ? getComputedStyle(appEl).getPropertyValue('--app-accent')
          : '';
        await emitFn('mini-update', {
          accent: normalizeAccentColor(computedAccent, APP_THEME_ACCENTS[appTheme]),
          title: st.current?.name ?? '',
          artist: st.current?.artist ?? '',
          cover: coverCache,
          playing: st.playing,
          currentTime: st.currentTime,
          duration: st.duration,
          volume: st.volume,
          desktopLyric: desktopLyricRef.current,
          desktopLyricLocked: desktopLyricLockedRef.current,
        });
      } catch { /* 非 Tauri 环境忽略 */ }
    };
    void push();
    const timer = setInterval(() => void push(), 200);
    return () => { stopped = true; clearInterval(timer); };
  }, [miniPlayer, appTheme]);

  useEffect(() => {
    let unlisteners: (() => void)[] = [];
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const offControl = await listen<string>('mini-control', (event) => {
          const action = event.payload;
          if (action === 'close') {
            setMiniPlayerState(false);
            void api.saveSettings({ mini_player: '0' }).catch(() => undefined);
          } else if (action === 'expand') {
            void (async () => {
              try {
                const { getCurrentWindow } = await import('@tauri-apps/api/window');
                const win = getCurrentWindow();
                await win.show();
                await win.unminimize();
                await win.setFocus();
              } catch { /* 忽略 */ }
              void setMiniPlayer(false);
            })();
          } else if (action === 'toggle-desktop-lyric') {
            void setDesktopLyric(!desktopLyricRef.current);
          } else if (action === 'toggle-desktop-lyric-lock') {
            void setDesktopLyricLocked(!desktopLyricLockedRef.current);
          } else if (action.startsWith('seek:')) {
            seek(parseFloat(action.slice(5)) || 0);
          } else if (action.startsWith('volume:')) {
            setVolume(parseFloat(action.slice(7)) || 0);
          } else {
            runControlAction(action);
          }
        });
        const offClosed = await listen('mini-closed', () => {
          setMiniPlayerState(false);
          void api.saveSettings({ mini_player: '0' }).catch(() => undefined);
        });
        if (cancelled) { offControl(); offClosed(); }
        else unlisteners = [offControl, offClosed];
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    return () => { cancelled = true; unlisteners.forEach((off) => off()); };
  }, [runControlAction, seek, setVolume, setMiniPlayer, setDesktopLyric, setDesktopLyricLocked]);

  // 桌面/多屏歌词推送：任一开着时每 200ms 推一次当前行（含逐字时间戳）
  // 和推送时刻的播放位置，歌词窗用本地时钟插值逐字高亮——
  // 同步精度不靠推送频率，200ms 只是纠偏和换行/切歌的延迟上限。
  // 主窗口隐藏到托盘时这个定时器在 WebView2 里可能被节流，
  // 靠歌词窗插值兜底；节流缓解开关在 Rust 侧启动时已设。
  useEffect(() => {
    if (!desktopLyric && !multiLyric) return;
    let stopped = false;
    let coverCache = '';
    let coverFor = '';
    let emitFn: ((event: string, payload: DesktopLyricUpdate) => Promise<void>) | null = null;
    const push = async () => {
      if (stopped) return;
      try {
        if (!emitFn) {
          const mod = await import('@tauri-apps/api/event');
          emitFn = mod.emit;
        }
        const s = stateRef.current;
        // 歌词时间偏移（第 2 批）：推送 tMs 含偏移，桌面/
        // 多屏选行与逐字填充同全屏一个口径同步挪。
        const tMs = effectiveLyricTimeMs(
          (currentDeck()?.currentTime ?? s.currentTime) * 1000,
          lyricTimeOffsetRef.current,
        );
        const cover = s.current?.cover || '';
        if (multiLyric && cover !== coverFor) {
          coverFor = cover;
          coverCache = cover ? await api.coverUrl(cover) : '';
        }
        const lines = s.lyric?.lines ?? [];
        const idx = activeLineIndex(lines, tMs);
        const line = idx >= 0 ? lines[idx] : null;
        // 下一句：双行/竖排版式次行用；还没唱到第一句时
        // 下一句就是第一句。
        const next = lines[idx >= 0 ? idx + 1 : 0];
        // 桌面同步全屏配色：推送层把双色换成全屏当前显示色
        // （版式定版或自定义，fsDisplayColors 与全屏同一算法），
        // 桌面自己的双色存档不动，关同步即恢复。只同步颜色，
        // 桌面样式/字号/字距照旧。custom 标记置真，免得竖排
        // 主题把同步色当未自定义忽略。
        const c = coveredRef.current;
        const syncColors = dlSyncFsColorRef.current
          ? fsDisplayColors(c.layout,
            { color: c.fsColor, highlightColor: c.fsHighlightColor },
            { body: c.fsColorCustom, highlight: c.fsHighlightCustom })
          : null;
        await emitFn('desktop-lyric-update', {
          title: s.current?.name ?? '',
          artist: s.current?.artist ?? '',
          playing: s.playing,
          tMs,
          style: syncColors
            ? {
              ...desktopLyricStyleRef.current,
              color: syncColors.body, highlightColor: syncColors.highlight,
              colorCustom: true, highlightCustom: true,
            }
            : desktopLyricStyleRef.current,
          nextLine: next ? next.words.map((w) => w.text).join('') : undefined,
          prevLine: idx > 0 ? lines[idx - 1].words.map((w) => w.text).join('') : undefined,
          favorite: s.current ? s.favorites.has(s.current.id) : false,
          shuffle: s.shuffle,
          repeat: s.repeat,
          locked: desktopLyricLockedRef.current,
          anim: effectiveLyricAnim(lyricAnimRef.current, reduceMotionRef.current),
          translationOn: desktopLyricTranslation,
          romaOn: desktopLyricRoma,
          globalMode: globalModeRef.current,
          volume: s.volume,
          line: line
            ? {
                start: line.start, end: line.end, words: line.words,
                // 附属行在主窗口按开关过滤，歌词窗只负责渲染。
                translation: desktopLyricTranslation ? line.translation : undefined,
                roma: desktopLyricRoma ? line.roma : undefined,
              }
            : null,
          // 多屏附加：全屏配色/字体/字号 + 上一句 + 全屏开关
          // 过滤的附属行 + 合唱分色。桌面窗忽略此字段。
          multi: (() => {
            const fsColors = fsDisplayColors(c.layout,
              { color: c.fsColor, highlightColor: c.fsHighlightColor },
              { body: c.fsColorCustom, highlight: c.fsHighlightCustom });
            const prev = idx > 0 ? lines[idx - 1] : undefined;
            const nextIdx = idx >= 0 ? idx + 1 : 0;
            return {
              layoutLabel: fsLayoutLabel(c.layout),
              bodyColor: fsColors.body,
              highlightColor: fsColors.highlight,
              font: fullscreenLyricStyleRef.current.font,
              fontFamily: dlFontFamily(fullscreenLyricStyleRef.current.font),
              fontScale: c.fsFontScale,
              letterSpacing: c.fsLetterSpacing,
              cover: coverCache,
              prevLine: prev ? prev.words.map((w) => w.text).join('') : undefined,
              translation: fullscreenLyricTranslation ? line?.translation : undefined,
              roma: fullscreenLyricRoma ? line?.roma : undefined,
              ...(duetModeRef.current ? {
                duetColor: duetLineColor(Math.max(0, idx), line?.voice, fsColors.highlight),
                duetNextColor: next
                  ? duetLineColor(nextIdx, next.voice, fsColors.highlight) : undefined,
              } : {}),
            };
          })(),
        });
      } catch { /* 非 Tauri 环境推不出去，忽略 */ }
    };
    void push();
    const timer = setInterval(() => void push(), 200);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [desktopLyric, multiLyric, desktopLyricTranslation, desktopLyricRoma, desktopLyricStyle, currentDeck, dlSyncFsColor, fullscreenLayout, fullscreenLyricStyle, lyricAnim, fullscreenLyricTranslation, fullscreenLyricRoma, duetMode, lyricTimeOffsetMs]);

  // 桌面歌词窗被关（× 按钮或 Alt+F4）时同步开关状态。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen('desktop-lyric-closed', () => {
          void setDesktopLyric(false);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [setDesktopLyric]);

  // 多屏窗被关（Alt+F4 等）时同步开关状态。
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen('multi-lyric-closed', () => {
          multiLyricRef.current = false;
          setMultiLyricState(false);
          void api.saveSettings({ multi_lyric: '0' }).catch(() => undefined);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  async function refreshFavorites() {
    try {
      const res = await api.favorites();
      dispatch({ type: 'SET_FAVORITES', favorites: new Set(res.items.map((i) => i.hash)) });
    } catch { /* 未连接 sidecar 时静默 */ }
  }

  const toggleFavorite = useCallback(async (song: Song) => {
    const hash = song.id;
    const fav = new Set(stateRef.current.favorites);
    try {
      if (fav.has(hash)) {
        await api.removeFavorite(hash);
        fav.delete(hash);
      } else {
        await api.addFavorite(song);
        fav.add(hash);
      }
      dispatch({ type: 'SET_FAVORITES', favorites: fav });
    } catch { /* 静默失败 */ }
  }, []);

  // 桌面歌词工具条按钮：歌词窗 emit 动作名，主窗口复用现成
  // 播放方法执行，状态经 200ms 推送同步回歌词窗。
  // 托盘「解锁桌面歌词」也走事件同步锁定状态与设置表。
  useEffect(() => {
    let unlisteners: Array<() => void> = [];
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const offControl = await listen<string>('desktop-lyric-control', (event) => {
          const s = stateRef.current;
          switch (event.payload) {
            case 'prev': void prev(); break;
            case 'toggle': togglePlay(); break;
            case 'next': void next(); break;
            case 'favorite':
              if (s.current) void toggleFavorite(s.current);
              break;
            case 'shuffle': toggleShuffle(); break;
            case 'repeat': cycleRepeat(); break;
            case 'lock': void setDesktopLyricLocked(true); break;
            case 'translation': setDesktopLyricTranslation(!desktopLyricTranslationRef.current); break;
            case 'roma': setDesktopLyricRoma(!desktopLyricRomaRef.current); break;
            // 工具条「全」：与设置页/全屏同一开关，当前整套变全局或回歌曲记忆。
            case 'global-mode': setGlobalMode(!globalModeRef.current); break;
            case 'auto-fade': setDesktopLyricStyle({ autoFade: !desktopLyricStyleRef.current.autoFade }); break;
            // 工具条「行」：与设置页「多行模式」同一开关，推送同步回歌词窗。
            case 'multi-line': setDesktopLyricStyle({ multiLine: !desktopLyricStyleRef.current.multiLine }); break;
            // 工具条「深」旧开关动作保留兼容；深度条走下面
            // color-deepen-level:N，与设置页同一深度。
            case 'color-deepen': setDesktopLyricStyle({ colorDeepen: !desktopLyricStyleRef.current.colorDeepen }); break;
            // 工具条音量：与播放栏同一 setVolume（分设备记忆/持久化照旧），
            // 静音走 toggleMute 恢复静音前音量。
            case 'mute': toggleMute(); break;
            // 字号/颜色与设置页同一条路：更新样式状态+防抖存盘，
            // 推送带新样式即时生效，设置页滑杆/色块同步。
            case 'font-dec':
              setDesktopLyricStyle({ fontSize: desktopLyricStyleRef.current.fontSize - 2 });
              break;
            case 'font-inc':
              setDesktopLyricStyle({ fontSize: desktopLyricStyleRef.current.fontSize + 2 });
              break;
            // 字间距步进 0.02em，与设置页滑杆同一设置双向同步。
            case 'spacing-dec':
              setDesktopLyricStyle({ letterSpacing: desktopLyricStyleRef.current.letterSpacing - 2 });
              break;
            case 'spacing-inc':
              setDesktopLyricStyle({ letterSpacing: desktopLyricStyleRef.current.letterSpacing + 2 });
              break;
            default:
              if (event.payload === 'color-default') {
                // 点样式默认：清自定义标记回定版（白色本身可选，
                // 不能再靠写回白色当恢复信号）。
                setDesktopLyricStyle({ color: DL_DEFAULT_STYLE.color, colorCustom: false });
              } else if (event.payload === 'highlight-default') {
                setDesktopLyricStyle({ highlightColor: DL_VARIANT_DEFAULT_COLORS[desktopLyricStyleRef.current.variant].highlight, highlightCustom: false });
              } else if (event.payload.startsWith('color:')) {
                setDesktopLyricStyle({ color: event.payload.slice('color:'.length) });
              } else if (event.payload.startsWith('highlight:')) {
                setDesktopLyricStyle({ highlightColor: event.payload.slice('highlight:'.length) });
              } else if (event.payload.startsWith('preset-card:')) {
                // 预设色卡一键套：一条消息原子写双色，自定义
                // 标记/歌曲记忆/同步关停走 setDesktopLyricStyle
                // 同一路，不分两条发免得中间态串色。
                const [body, highlight] = event.payload.slice('preset-card:'.length).split(',');
                if (/^#[0-9a-f]{6}$/i.test(body ?? '') && /^#[0-9a-f]{6}$/i.test(highlight ?? '')) {
                  setDesktopLyricStyle({ color: body, highlightColor: highlight });
                }
              } else if (event.payload.startsWith('color-deepen-level:')) {
                setDesktopLyricStyle({ colorDeepenLevel: parseInt(event.payload.slice('color-deepen-level:'.length), 10) || 0 });
              } else if (event.payload.startsWith('volume:')) {
                setVolume(parseFloat(event.payload.slice('volume:'.length)) || 0);
              } else if (event.payload.startsWith('variant:')) {
                // 工具条样式菜单切版式，与设置页下拉同一设置；
                // normalizeDlStyle 兜底非法值，横竖窗尺寸/位置
                // 走歌词窗现有 set_desktop_lyric_variant 逻辑。
                setDesktopLyricStyle({ variant: event.payload.slice('variant:'.length) as DlVariant });
              }
              break;
          }
        });
        const offUnlock = await listen('desktop-lyric-unlocked', () => {
          desktopLyricLockedRef.current = false;
          setDesktopLyricLockedState(false);
          void api.saveSettings({ desktop_lyric_locked: '0' }).catch(() => undefined);
        });
        if (cancelled) { offControl(); offUnlock(); }
        else unlisteners = [offControl, offUnlock];
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    return () => {
      cancelled = true;
      unlisteners.forEach((off) => off());
    };
  }, [prev, next, togglePlay, toggleFavorite, toggleShuffle, cycleRepeat, setDesktopLyricLocked, setDesktopLyricStyle, setDesktopLyricTranslation, setDesktopLyricRoma, setGlobalMode, setVolume, toggleMute]);

  // 音量分设备（第 3 批）：枚举输出设备认当前默认设备，
  // devicechange（插拔耳机/切默认设备）时重新认；认出
  // 换了设备就把当前音量存回旧设备、恢复新设备记的
  // 音量（没记过保持当前不跳变）。拿不到设备名（标签
  // 为空/接口不可用）统一按默认设备记，设置页明说限制。
  // 不调 setSinkId 改路由：声音始终跟系统默认设备走，
  // 这里只做音量记忆，不动出声路径。
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return;
    let stopped = false;
    let retries = 0;
    const detect = async () => {
      try {
        const devices = await md.enumerateDevices();
        if (stopped) return;
        const next = pickDefaultOutputDevice(devices);
        const prev = audioDeviceRef.current;
        if (next.id === prev.id) {
          if (next.label !== prev.label) {
            audioDeviceRef.current = next;
            setAudioOutputLabel(next.label);
          }
          return;
        }
        // 设置还没读完不切：免得初始默认盖掉存档设备；
        // 枚举常比设置先回来，隔 1 秒重试认（最多 10 次），
        // 不然启动时认不出真设备、要等下次插拔才生效。
        if (!settingsLoadedRef.current) {
          if (retries++ < 10) setTimeout(() => void detect(), 1000);
          return;
        }
        deviceVolumesRef.current = withDeviceVolume(deviceVolumesRef.current, prev.id, {
          volume: stateRef.current.volume,
          lastVolume: lastVolumeRef.current,
        });
        const restored = deviceVolumeFor(deviceVolumesRef.current, next.id, {
          volume: stateRef.current.volume,
          lastVolume: lastVolumeRef.current,
        });
        audioDeviceRef.current = next;
        setAudioOutputLabel(next.label);
        lastVolumeRef.current = restored.lastVolume;
        dispatch({ type: 'SET_VOLUME', volume: restored.volume });
        scheduleVolumeSave();
      } catch { /* 枚举失败按默认设备，不挡播放 */ }
    };
    void detect();
    md.addEventListener?.('devicechange', detect);
    return () => {
      stopped = true;
      md.removeEventListener?.('devicechange', detect);
    };
  }, [scheduleVolumeSave]);

  // 续播提示自动收起：开始播放或切了别的歌就不再提示。
  useEffect(() => {
    if (!resumeHint) return;
    if (state.playing || state.current?.id !== resumeHint.songId) setResumeHint(null);
  }, [resumeHint, state.playing, state.current?.id]);

  const continueResume = useCallback(() => {
    setResumeHint(null);
    if (!stateRef.current.playing) togglePlay();
  }, [togglePlay]);

  // 系统媒体控件 SMTC（第 3 批，锁屏歌词调研结论）：
  // Windows 锁屏不开放自定义歌词，系统只显示 SMTC 的
  // 标题/歌手/封面/播放控制。把这四样 + 进度时间线
  // 同步给 Rust 侧 SMTC（按钮点击经 player-control
  // 回来），同时给 WebView 的 MediaSession 填同样的
  // 元数据——两条通道哪条在真机生效，锁屏看到的都是
  // 齐全信息。切歌/播放暂停立即推，播放中每 5 秒推
  // 一次进度校准时间线。
  const smtcCoverRef = useRef<{ cover: string; url: string }>({ cover: '', url: '' });
  useEffect(() => {
    let stopped = false;
    const push = async () => {
      const song = stateRef.current.current;
      const cover = song?.cover || '';
      if (cover !== smtcCoverRef.current.cover) {
        smtcCoverRef.current = { cover, url: cover ? await api.coverUrl(cover).catch(() => '') : '' };
      }
      if (stopped) return;
      const payload = buildSmtcState(
        song,
        stateRef.current.playing,
        smtcCoverRef.current.url,
        currentDeck()?.currentTime ?? stateRef.current.currentTime,
        stateRef.current.duration,
      );
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_smtc_state', { ...payload });
      } catch { /* 非 Tauri 环境忽略 */ }
      try {
        if ('mediaSession' in navigator) {
          navigator.mediaSession.metadata = song
            ? new MediaMetadata({
              title: payload.title,
              artist: payload.artist,
              album: payload.album,
              artwork: payload.coverUrl ? [{ src: payload.coverUrl }] : [],
            })
            : null;
          navigator.mediaSession.playbackState = !song
            ? 'none'
            : payload.playing ? 'playing' : 'paused';
        }
      } catch { /* MediaSession 不可用忽略 */ }
    };
    void push();
    const timer = state.playing ? setInterval(() => void push(), 5000) : null;
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
    };
  }, [state.current?.id, state.playing, currentDeck]);

  // MediaSession 按钮（锁屏/音量浮层）接回播放控制。
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.setActionHandler('play', () => { if (!stateRef.current.playing) togglePlay(); });
      ms.setActionHandler('pause', () => { if (stateRef.current.playing) togglePlay(); });
      ms.setActionHandler('previoustrack', () => void prev());
      ms.setActionHandler('nexttrack', () => void next());
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seek(details.seekTime);
      });
    } catch { /* 不支持的动作忽略 */ }
    return () => {
      try {
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
        ms.setActionHandler('seekto', null);
      } catch { /* 忽略 */ }
    };
  }, [togglePlay, prev, next, seek]);

  const value = useMemo<PlayerApi>(() => ({
    ...state,
    playSong, playAt, togglePlay, next, prev, seek, getMediaTimeMs, setVolume, toggleMute,
    cycleRepeat, toggleShuffle, changeQuality, toggleFavorite, refreshFavorites,
    setFullscreen,
    clearError: () => { cancelAutoSkip(); dispatch({ type: 'SET_ERROR', error: null }); },
    desktopLyric,
    desktopLyricPending,
    setDesktopLyric,
    desktopLyricStyle,
    setDesktopLyricStyle,
    desktopLyricLocked,
    setDesktopLyricLocked,
    forceTopmost, setForceTopmost,
    desktopLyricTranslation, setDesktopLyricTranslation,
    desktopLyricRoma, setDesktopLyricRoma,
    fullscreenLyricStyle, setFullscreenLyricStyle, customFonts, importCustomFont, deleteCustomFont,
    fullscreenLyricTranslation, setFullscreenLyricTranslation,
    fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize,
    fullscreenLyricFontScale, setFullscreenLyricFontScale,
    fullscreenLyricRoma, setFullscreenLyricRoma,
    fullscreenLayout,
    setFullscreenLayout,
    fullscreenSpectrum,
    setFullscreenSpectrum,
    fullscreenOpacity,
    setFullscreenOpacity,
    windowFullscreen,
    toggleWindowFullscreen,
    fullscreenDecor,
    setFullscreenDecor,
    fullscreenDecorDensity,
    setFullscreenDecorDensity,
    fullscreenPresets: [...FS_BUILTIN_PRESETS, ...customPresets],
    applyFullscreenPreset, saveCurrentAsPreset, deleteFullscreenPreset,
    fullscreenLyricOffset,
    setFullscreenLyricOffset,
    songMemory,
    setSongMemory,
    globalMode,
    setGlobalMode,
    autoRecommendLayout, setAutoRecommendLayout,
    dlSyncFsColor, setDlSyncFsColor,
    lyricAnim, setLyricAnim,
    layoutNotice, dismissLayoutNotice,
    appTheme, setAppTheme, appThemeBgType, appThemeBgName, appThemeBgTick, refreshAppThemeBg, appThemeBgShade, setAppThemeBgShade, fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType, fullscreenBgName, fullscreenBgTick, fullscreenBgFile, uploadFullscreenBg, clearFullscreenBg, coverBgLayouts, coverBgOn, setCoverBg,
    eqPreset,
    eqGains,
    setEqualizer,
    sleep,
    sleepRemaining,
    setSleepTimer,
    crossfadeSeconds,
    setCrossfadeSeconds,
    miniPlayer,
    setMiniPlayer,
    fullscreenWheelAction, setFullscreenWheelAction,
    duetMode, setDuetMode,
    lyricTimeOffsetMs, setLyricTimeOffsetMs, qualityNetworkAuto, setQualityNetworkAuto,
    layoutFavorites, toggleLayoutFavorite, layoutRecent,
    multiLyric, multiLyricPending, setMultiLyric,
    multiMonitorIndex, setMultiMonitorIndex,
    fullscreenPinyin, setFullscreenPinyin,
    reduceMotion, setReduceMotion,
    resumeHint, dismissResumeHint, continueResume,
    audioOutputLabel,
    focus, focusRemaining, startFocusTimer, pauseFocusTimer,
    resumeFocusTimer, cancelFocusTimer, dismissFocusDone,
    appendQueue, replaceUpcomingQueue, removeFromQueue, removeQueueAt, reorderQueue, playNext,
  }), [state, playSong, playAt, togglePlay, next, prev, seek, getMediaTimeMs, setVolume, toggleMute, cycleRepeat, toggleShuffle, changeQuality, toggleFavorite, desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle, setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked, forceTopmost, setForceTopmost, forceTopmost, setForceTopmost, desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma, setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle, customFonts, importCustomFont, deleteCustomFont, fullscreenLyricTranslation, setFullscreenLyricTranslation, fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize, fullscreenLyricFontScale, setFullscreenLyricFontScale, fullscreenLyricRoma, setFullscreenLyricRoma, fullscreenLayout, setFullscreenLayout, fullscreenSpectrum, setFullscreenSpectrum, fullscreenOpacity, setFullscreenOpacity, windowFullscreen, toggleWindowFullscreen, fullscreenDecor, setFullscreenDecor, fullscreenDecorDensity, setFullscreenDecorDensity, customPresets, applyFullscreenPreset, saveCurrentAsPreset, deleteFullscreenPreset, fullscreenLyricOffset, setFullscreenLyricOffset, songMemory, setSongMemory, globalMode, setGlobalMode, autoRecommendLayout, setAutoRecommendLayout, dlSyncFsColor, setDlSyncFsColor, lyricAnim, setLyricAnim, layoutNotice, dismissLayoutNotice, appTheme, setAppTheme, appThemeBgType, appThemeBgName, appThemeBgTick, refreshAppThemeBg, appThemeBgShade, setAppThemeBgShade, fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType, fullscreenBgName, fullscreenBgTick, fullscreenBgFile, uploadFullscreenBg, clearFullscreenBg, coverBgLayouts, coverBgOn, setCoverBg, setFullscreen, eqPreset, eqGains, setEqualizer, sleep, sleepRemaining, setSleepTimer, crossfadeSeconds, setCrossfadeSeconds, miniPlayer, setMiniPlayer, fullscreenWheelAction, setFullscreenWheelAction, duetMode, setDuetMode, lyricTimeOffsetMs, setLyricTimeOffsetMs, qualityNetworkAuto, setQualityNetworkAuto, layoutFavorites, toggleLayoutFavorite, layoutRecent, multiLyric, multiLyricPending, setMultiLyric, multiMonitorIndex, setMultiMonitorIndex, fullscreenPinyin, setFullscreenPinyin, reduceMotion, setReduceMotion, resumeHint, dismissResumeHint, continueResume, audioOutputLabel, focus, focusRemaining, startFocusTimer, pauseFocusTimer, resumeFocusTimer, cancelFocusTimer, dismissFocusDone, appendQueue, replaceUpcomingQueue, removeFromQueue, removeQueueAt, reorderQueue, playNext, cancelAutoSkip]);

  const settingsValue = useMemo<PlayerSettingsApi>(() => ({
    desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle,
    setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked, forceTopmost, setForceTopmost,
    desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma,
    setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle,
    customFonts, importCustomFont, deleteCustomFont,
    fullscreenLyricTranslation, setFullscreenLyricTranslation,
    fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize,
    fullscreenLyricFontScale, setFullscreenLyricFontScale,
    fullscreenLyricRoma, setFullscreenLyricRoma, songMemory, setSongMemory, globalMode, setGlobalMode,
    autoRecommendLayout, setAutoRecommendLayout, dlSyncFsColor, setDlSyncFsColor,
    lyricAnim, setLyricAnim,
    appTheme, setAppTheme, appThemeBgName, refreshAppThemeBg, appThemeBgShade, setAppThemeBgShade,
    fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType,
    fullscreenBgName, uploadFullscreenBg, clearFullscreenBg,
    coverBgLayouts, coverBgOn, setCoverBg, fullscreenLayout,
    eqPreset, eqGains, setEqualizer, crossfadeSeconds, setCrossfadeSeconds,
    miniPlayer, setMiniPlayer,
    fullscreenWheelAction, setFullscreenWheelAction, duetMode, setDuetMode,
    multiLyric, multiLyricPending, setMultiLyric,
    multiMonitorIndex, setMultiMonitorIndex,
    fullscreenPinyin, setFullscreenPinyin,
    reduceMotion, setReduceMotion, audioOutputLabel, qualityNetworkAuto, setQualityNetworkAuto,
  }), [desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle,
    setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked, forceTopmost, setForceTopmost,
    desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma,
    setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle,
    customFonts, importCustomFont, deleteCustomFont,
    fullscreenLyricTranslation, setFullscreenLyricTranslation,
    fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize,
    fullscreenLyricFontScale, setFullscreenLyricFontScale,
    fullscreenLyricRoma, setFullscreenLyricRoma, songMemory, setSongMemory, globalMode, setGlobalMode,
    autoRecommendLayout, setAutoRecommendLayout, dlSyncFsColor, setDlSyncFsColor,
    lyricAnim, setLyricAnim,
    appTheme, setAppTheme, appThemeBgName, refreshAppThemeBg, appThemeBgShade, setAppThemeBgShade,
    fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType,
    fullscreenBgName, uploadFullscreenBg, clearFullscreenBg,
    coverBgLayouts, coverBgOn, setCoverBg, fullscreenLayout,
    eqPreset, eqGains, setEqualizer, crossfadeSeconds, setCrossfadeSeconds,
    miniPlayer, setMiniPlayer,
    fullscreenWheelAction, setFullscreenWheelAction, duetMode, setDuetMode,
    multiLyric, multiLyricPending, setMultiLyric,
    multiMonitorIndex, setMultiMonitorIndex,
    fullscreenPinyin, setFullscreenPinyin,
    reduceMotion, setReduceMotion, audioOutputLabel, qualityNetworkAuto, setQualityNetworkAuto]);

  return (
    <PlayerContext.Provider value={value}>
      <PlayerSettingsContext.Provider value={settingsValue}>{children}</PlayerSettingsContext.Provider>
    </PlayerContext.Provider>
  );
}
