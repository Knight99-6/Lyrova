import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, sidecarBase } from './api';
import type { CustomFont } from './api';
import { loadAndRegisterCustomFonts, registerCustomFonts } from './customFonts';
import { TRANSLATION_FONT_DEFAULT, activeLineIndex, normalizeTranslationFontSize, parseLyric } from './lyrics';
import { inAppActionForKey } from './inAppShortcuts';
import { SLEEP_OFF, sleepFadeRatio, sleepForMinutes, sleepRemainingMs } from './sleepTimer';
import type { SleepState } from './sleepTimer';
import { parsePlaybackState, serializePlaybackState } from './playbackState';
import { isAutoSkippablePlaybackError, isInterruptedPlayError, isRetryableMediaError, isRetryablePlaybackError, playbackErrorMessage } from './playbackError';
import { AUTO_SKIP_DELAY_MS, autoSkipExhausted, nextAutoSkipIndex, songFailureKey } from './autoSkip';
import { platformDisplayName } from './sourcePlatform';
import { crossfadeGains, effectiveFadeSeconds, fadeDurationSeconds, nextAutoIndex, normalizeCrossfadeSeconds, retryDelayMs, shouldPreload, shouldRetryPlayback } from './crossfade';
import { normalizeQuality } from './quality';
import { parseVolumeSettings, volumeSettingsPatch } from './volume';
import { SONG_MEMORY_DEFAULT, normalizeSongMemory, songMemoryFromSettings } from './songMemory';
import type { SongMemoryConfig } from './songMemory';
import { EQ_FREQUENCIES, isFlatGains, normalizeGains, parseEqGains } from './equalizer';
import { DL_DEFAULT_STYLE, FS_LYRIC_DEFAULT_STYLE, dlStyleToSettings, fsLyricStyleToSettings, mergeDlStylePatch, mergeFsLyricStylePatch, parseDlStyle, parseFsLyricStyle } from './desktopLyricStyle';
import type { DesktopLyricStyle, DlVariant, FsLyricStyle } from './desktopLyricStyle';
import { FS_DEFAULT_LAYOUT, FS_FONT_SCALE_DEFAULT, FS_OPACITY_DEFAULT, normalizeFsDecors, serializeFsDecors, normalizeFsFontScale, normalizeFsLayout, clampFsLyricOffset, normalizeFsLyricOffset, normalizeFsOpacity, normalizeFsSpectrum } from './fullscreenLayout';
import type { FsDecorSet, FsLayout } from './fullscreenLayout';
import type { ParsedLyric } from './lyrics';
import type { DesktopLyricUpdate, Song } from './types';
import { normalizeAppTheme } from './appTheme';
import type { AppTheme } from './appTheme';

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
  fullscreenLyricOffset: { x: number; y: number }; // 歌词位置偏移 px（居中基准）
  setFullscreenLyricOffset: (x: number, y: number) => void;
  songMemory: boolean; // 歌曲记忆开关，默认开
  setSongMemory: (on: boolean) => void;
  appTheme: AppTheme;
  setAppTheme: (t: AppTheme) => void;
  appThemeBgType: string; // '' | image | video
  appThemeBgName: string;
  appThemeBgTick: number; // 上传后刷新背景 URL
  refreshAppThemeBg: (type: string, name: string) => void;
  fullscreenBgEnabled: boolean; // 全屏自定义背景开关，上传后开
  setFullscreenBgEnabled: (on: boolean) => void;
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
  setSleepTimer: (option: number | 'song' | null) => void;
  crossfadeSeconds: number; // 无缝淡变秒数，0=关（默认），存设置 crossfade_seconds
  setCrossfadeSeconds: (sec: number) => void;
  miniPlayer: boolean;
  setMiniPlayer: (on: boolean) => Promise<void>;
  appendQueue: (songs: Song[], keepHistory?: number) => void;
  removeFromQueue: (songId: string) => void; // 不感兴趣：移出队列，当前歌则跳下一首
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
  | 'desktopLyricTranslation' | 'setDesktopLyricTranslation' | 'desktopLyricRoma'
  | 'setDesktopLyricRoma' | 'fullscreenLyricStyle' | 'setFullscreenLyricStyle'
  | 'fullscreenLyricTranslation' | 'setFullscreenLyricTranslation'
  | 'fullscreenLyricTranslationFontSize' | 'setFullscreenLyricTranslationFontSize'
  | 'fullscreenLyricFontScale' | 'setFullscreenLyricFontScale'
  | 'fullscreenLyricRoma' | 'setFullscreenLyricRoma' | 'songMemory' | 'setSongMemory'
  | 'appTheme' | 'setAppTheme' | 'appThemeBgName' | 'refreshAppThemeBg'
  | 'fullscreenBgEnabled' | 'setFullscreenBgEnabled' | 'fullscreenBgType'
  | 'fullscreenBgName' | 'uploadFullscreenBg' | 'clearFullscreenBg'
  | 'eqPreset' | 'eqGains' | 'setEqualizer' | 'crossfadeSeconds'
  | 'setCrossfadeSeconds' | 'miniPlayer' | 'setMiniPlayer'
  | 'customFonts' | 'importCustomFont' | 'deleteCustomFont'>;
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
  const [fullscreenDecor, setFullscreenDecorState] = useState<FsDecorSet>([]);
  const [fullscreenLyricOffset, setFullscreenLyricOffsetState] = useState({ x: 0, y: 0 });
  // 歌曲记忆（captain 定）：每首歌记版式/装饰/透明度/位置/
  // 双色/字间距/音质/音量/桌面歌词样式，调好自动存，下次播
  // 套用；没记过用全局。开关默认开，关则不套用不记录。
  // coveredRef 是当前生效配置，globalRef 是全局配置：记忆开且
  // 有当前歌时调整只写这首歌，不污染全局；切到没记过的歌
  // 套回 globalRef。
  const [songMemory, setSongMemoryState] = useState(true);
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
  const [fullscreenBgEnabled, setFullscreenBgEnabledState] = useState(false);
  const [fullscreenBgType, setFullscreenBgType] = useState('');
  const [fullscreenBgName, setFullscreenBgName] = useState('');
  const [fullscreenBgFile, setFullscreenBgFile] = useState('');
  const [fullscreenBgTick, setFullscreenBgTick] = useState(0);
  const songMemoryRef = useRef(true);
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
    const nextIdx = nextAutoSkipIndex({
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
      const idx = nextAutoSkipIndex({
        queueKeys: cur.queue.map(songFailureKey),
        index: targetIndexRef.current ?? cur.index,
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
  }, [cancelAutoSkip]);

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


  // 歌曲记忆：当前歌调整防抖自动存这首歌的完整配置快照。
  const scheduleSongMemorySave = useCallback(() => {
    if (!songMemoryRef.current || !stateRef.current.current) return;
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
    if (songMemoryRef.current && stateRef.current.current) {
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
      void api.saveSettings(
        volumeSettingsPatch(stateRef.current.volume, lastVolumeRef.current),
      ).catch(() => undefined);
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
    const perSong = songMemoryRef.current && !!song;
    const r = await api.uploadFullscreenBackground(file, perSong ? song!.id : undefined);
    setFullscreenBgType(r.type); setFullscreenBgName(r.name);
    setFullscreenBgFile(r.file || ''); setFullscreenBgEnabledState(true);
    setFullscreenBgTick((v) => v + 1);
    recordCovered(
      { fsBgEnabled: true, fsBgType: r.type, fsBgName: r.name, fsBgFile: r.file || '' },
      () => undefined, // 全局上传 sidecar 已落设置
    );
  }, [recordCovered]);
  const clearFullscreenBg = useCallback(async () => {
    const song = stateRef.current.current;
    const perSong = songMemoryRef.current && !!song;
    await api.clearFullscreenBackground(perSong ? song!.id : undefined);
    setFullscreenBgType(''); setFullscreenBgName(''); setFullscreenBgFile('');
    setFullscreenBgEnabledState(false);
    setFullscreenBgTick((v) => v + 1);
    recordCovered(
      { fsBgEnabled: false, fsBgType: '', fsBgName: '', fsBgFile: '' },
      () => undefined,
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
    setFullscreenBgEnabledState(c.fsBgEnabled);
    setFullscreenBgType(c.fsBgType);
    setFullscreenBgName(c.fsBgName);
    setFullscreenBgFile(c.fsBgFile);
    setFullscreenBgTick((v) => v + 1);
    dispatch({ type: 'SET_QUALITY', quality: c.quality, resolved: stateRef.current.qualityResolved });
    // 音量全局，切歌套用配置不动音量。
  }, []);

  // 切歌前准备：记忆开读这首歌的记录，记过套记录、没记过
  // 套全局；记忆关套全局。返回套用的配置（音质给取链用，
  // 不等 dispatch 渲染）。快速切歌用序号防旧请求后到盖新歌。
  const prepareSongMemory = useCallback(async (song: Song): Promise<SongMemoryConfig | null> => {
    const seq = ++songSeqRef.current;
    let cfg = globalRef.current;
    if (songMemoryRef.current) {
      try {
        const res = await api.songMemory(song.id);
        if (seq !== songSeqRef.current) return null;
        if (res.found) cfg = normalizeSongMemory(res.config);
      } catch { /* 读不到按全局，不挡播放 */ }
    }
    if (seq !== songSeqRef.current) return null;
    applySongConfig(cfg);
    return coveredRef.current;
  }, [applySongConfig]);

  const setSongMemory = useCallback((on: boolean) => {
    songMemoryRef.current = on;
    setSongMemoryState(on);
    void api.saveSettings({ song_memory: on ? '1' : '0' }).catch(() => undefined);
    // 中途打开：把当前歌现在的样子记下来；关闭不改当前界面，
    // 下一首起套全局、不再记录。
    if (on) scheduleSongMemorySave();
  }, [scheduleSongMemorySave]);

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
          setDesktopLyricState(false);
          void api.saveSettings({ desktop_lyric: '0' }).catch(() => undefined);
          dispatch({
            type: 'SET_ERROR',
            error: `桌面歌词${on ? '打开' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}`,
          });
          return;
        }
      }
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
    const nextStyle = mergeDlStylePatch(desktopLyricStyleRef.current, patch);
    desktopLyricStyleRef.current = nextStyle;
    setDesktopLyricStyleState(nextStyle);
    // 歌曲记忆覆盖项（样式/双色/字间距）分流；字体/字号/
    // 背景透明度没说要记，仍走全局，存盘时覆盖项用全局值
    // 拼，免得这首歌的样式污染全局。
    const coveredPatch: Partial<SongMemoryConfig> = {};
    if ('variant' in patch) coveredPatch.dlVariant = nextStyle.variant;
    if ('color' in patch || 'colorCustom' in patch) {
      coveredPatch.dlColor = nextStyle.color;
      coveredPatch.dlColorCustom = nextStyle.colorCustom;
    }
    if ('highlightColor' in patch || 'highlightCustom' in patch) {
      coveredPatch.dlHighlightColor = nextStyle.highlightColor;
      coveredPatch.dlHighlightCustom = nextStyle.highlightCustom;
    }
    if ('letterSpacing' in patch) coveredPatch.dlLetterSpacing = nextStyle.letterSpacing;
    const hasCovered = Object.keys(coveredPatch).length > 0;
    const hasGlobal = 'font' in patch || 'fontSize' in patch || 'opacity' in patch;
    if (hasCovered) recordCovered(coveredPatch);
    if (hasGlobal || !hasCovered || !(songMemoryRef.current && stateRef.current.current)) {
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
  }, [recordCovered]);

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
    setFullscreenLayoutState(next);
    recordCovered({ layout: next }, () => {
      void api.saveSettings({ fullscreen_layout: next }).catch(() => undefined);
    });
  }, [recordCovered]);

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

  // 进歌词页保持窗口模式（透明透桌面仍可），不再强制真全屏；
  // 退出歌词页时若窗口在真全屏，一并恢复原窗口。
  // 非 Tauri 环境（浏览器调试）静默忽略。
  const setFullscreen = useCallback((v: boolean) => {
    dispatch({ type: 'SET_FULLSCREEN', fullscreen: v });
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        if (!v && await win.isFullscreen()) {
          await win.setFullscreen(false);
          setWindowFullscreenState(false);
        } else if (v) {
          setWindowFullscreenState(await win.isFullscreen());
        }
        // 主窗恒无框：进出歌词页都重申，黑标题栏不再回来。
        await applyDecorations(false);
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
  }, [applyDecorations]);

  // 「窗口」按钮：窗口模式 <-> 真全屏手动切换，captain 点了才全屏。
  // 切换后重申无框：退真全屏系统恢复标题栏白条（截图实证）。
  const toggleWindowFullscreen = useCallback(() => {
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        const next = !(await win.isFullscreen());
        await win.setFullscreen(next);
        setWindowFullscreenState(next);
        await applyDecorations(false);
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
  }, [applyDecorations]);

  // 睡眠定时：不持久化，重启失效。到期前 3 秒淡出再暂停，
  // 暂停后恢复原音量；「播完当前歌曲」在 onEnded 里拦。
  const setSleepTimer = useCallback((option: number | 'song' | null) => {
    const next: SleepState = option === null
      ? SLEEP_OFF
      : option === 'song'
        ? { mode: 'song', endsAt: null }
        : sleepForMinutes(option, Date.now());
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
        sleepRatioRef.current = sleepFadeRatio(remaining);
        if (fadeRef.current) applyVolumes();
        else audio.volume = stateRef.current.volume * sleepRatioRef.current;
      }
    }, 500);
    return () => clearInterval(timer);
  }, [sleep.mode, sleep.endsAt, applyVolumes, cancelRetry, cancelAutoSkip]);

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
    void api.saveSettings({
      eq_preset: preset,
      eq_gains: JSON.stringify(normalized),
    }).catch(() => undefined);
    if (eqGraphRef.current) {
      const { ctx, filters } = eqGraphRef.current;
      connectDeckToEq(audioRef.current);
      filters.forEach((f, i) => f.gain.setTargetAtTime(normalized[i], ctx.currentTime, 0.03));
      void ctx.resume().catch(() => undefined);
    } else if (!isFlatGains(normalized)) {
      void ensureEqGraph();
    }
  }, [ensureEqGraph, connectDeckToEq]);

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

  // 读设置里的默认音质 + 桌面歌词开关 + 收藏列表 + 恢复上次播放。
  // 恢复只把歌放回播放条并定位进度，暂停等 captain 按播放，
  // 不自动出声；存档损坏/失效静默回退空状态。
  useEffect(() => {
    api.settings().then(async (st) => {
      if (st.quality) dispatch({ type: 'SET_QUALITY', quality: normalizeQuality(st.quality), resolved: '' });
      crossfadeRef.current = normalizeCrossfadeSeconds(st.crossfade_seconds);
      setCrossfadeSecondsState(crossfadeRef.current);
      const dlStyle = parseDlStyle(st);
      desktopLyricStyleRef.current = dlStyle;
      setDesktopLyricStyleState(dlStyle);
      // 锁定先同步给 Rust 再开歌词窗，恢复锁定时启动即穿透。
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
      setFullscreenLyricOffsetState({
        x: normalizeFsLyricOffset(st.fullscreen_lyric_x, 'x'),
        y: normalizeFsLyricOffset(st.fullscreen_lyric_y, 'y'),
      });
      // 歌曲记忆：开关默认开；全局配置从设置表拼，当前生效
      // 先等于全局，恢复的歌有记录再套记录。
      setAppThemeState(normalizeAppTheme(st.app_theme));
      setAppThemeBgType(st.app_theme_bg_type || '');
      setAppThemeBgName(st.app_theme_bg_name || '');
      setFullscreenBgEnabledState(st.fullscreen_bg_enabled === '1');
      setFullscreenBgType(st.fullscreen_bg_type || '');
      setFullscreenBgName(st.fullscreen_bg_name || '');
      songMemoryRef.current = st.song_memory !== '0';
      setSongMemoryState(songMemoryRef.current);
      // 全局音量重启恢复（静音即 volume=0，静音前音量一并
      // 恢复）；音量不进歌曲记忆，恢复的歌套记忆也不动音量。
      const savedVolume = parseVolumeSettings(st);
      lastVolumeRef.current = savedVolume.lastVolume;
      globalRef.current = songMemoryFromSettings(st);
      coveredRef.current = globalRef.current;
      dispatch({ type: 'SET_VOLUME', volume: savedVolume.volume });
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
      if (songMemoryRef.current) {
        try {
          const res = await api.songMemory(song.id);
          if (token !== preloadTokenRef.current) return;
          if (res.found) cfg = normalizeSongMemory(res.config);
        } catch { /* 读不到按全局，不挡预载 */ }
      }
      pre.cfg = cfg;
      const res = await api.songUrl(song, normalizeQuality(cfg.quality));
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
      || s.repeat === 'one' || sleepRef.current.mode === 'song') {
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
      dispatch({ type: 'SET_QUALITY', quality: pre.cfg.quality, resolved: pre.resolvedQuality, sourcePlatform: pre.sourcePlatform, sourceKind: pre.sourceKind });
      void loadLyric(pre.song);
      void api.addHistory(pre.song).catch(() => undefined);
      applyVolumes();
      if (durSec <= 0) settleFade();
      return true;
    } finally {
      fadeStartingRef.current = false;
    }
  }, [applySongConfig, applyVolumes, cancelRetry, connectDeckToEq, invalidatePreload, loadLyric, settleFade]);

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
    if (pre) {
      if (pre.key !== `${base}:${s.current.id}`) {
        invalidatePreload();
        return;
      }
      if (pre.status === 'loading' && standbyRef.current
        && standbyRef.current.readyState >= 3) pre.status = 'ready';
      const effFade = effectiveFadeSeconds(crossfadeRef.current, duration);
      if (crossfadeRef.current > 0 && pre.status === 'ready' && s.playing && !s.loading
        && sleepRef.current.mode !== 'song' && s.repeat !== 'one'
        && Number.isFinite(remaining) && remaining <= effFade) {
        void startFade();
      } else if (pre.status !== 'ready' && Number.isFinite(remaining) && remaining <= 0.3) {
        // 预载没赶上：放弃淡变，ended 走原路径取链。
        pre.status = 'failed';
      }
      return;
    }
    const nextIdx = nextAutoIndex({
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
  }, [beginPreload, invalidatePreload, startFade]);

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
    let resolvedPlatform = '';
    try {
      const res = await api.songUrl(song, quality);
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
  }, [ensureEqGraph, cancelRetry, handleFinalPlaybackFailure]);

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
    if (pre?.status === 'ready' && pre.index === index
      && pre.song.id === song.id && (pre.song.source ?? '') === (song.source ?? '') && base !== index
      && stateRef.current.repeat !== 'one'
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
  }, [loadLyric, startPlayback, prepareSongMemory, switchImmediately, startFade, resetAutoSkipStreak]);
  playAtRef.current = playAt;

  const next = useCallback(async (auto = false) => {
    const s = stateRef.current;
    if (s.queue.length === 0) return;
    const base = targetIndexRef.current ?? s.index;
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
  }, [playAt]);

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
  }, [state.volume, applyVolumes]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.current) return;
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
      default: break;
    }
  }, [togglePlay, next, prev, setVolume, setFullscreen, setDesktopLyric, desktopLyric]);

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
  // 空格=播放/暂停，左右=切歌，上下=音量。打字时（输入框等）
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
        await emitFn('mini-update', {
          title: st.current?.name ?? '',
          artist: st.current?.artist ?? '',
          cover: coverCache,
          playing: st.playing,
          currentTime: st.currentTime,
          duration: st.duration,
          volume: st.volume,
        });
      } catch { /* 非 Tauri 环境忽略 */ }
    };
    void push();
    const timer = setInterval(() => void push(), 200);
    return () => { stopped = true; clearInterval(timer); };
  }, [miniPlayer]);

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
  }, [runControlAction, seek, setVolume, setMiniPlayer]);

  // 桌面歌词推送：开着时每 200ms 推一次当前行（含逐字时间戳）
  // 和推送时刻的播放位置，歌词窗用本地时钟插值逐字高亮——
  // 同步精度不靠推送频率，200ms 只是纠偏和换行/切歌的延迟上限。
  // 主窗口隐藏到托盘时这个定时器在 WebView2 里可能被节流，
  // 靠歌词窗插值兜底；节流缓解开关在 Rust 侧启动时已设。
  useEffect(() => {
    if (!desktopLyric) return;
    let stopped = false;
    let emitFn: ((event: string, payload: DesktopLyricUpdate) => Promise<void>) | null = null;
    const push = async () => {
      if (stopped) return;
      try {
        if (!emitFn) {
          const mod = await import('@tauri-apps/api/event');
          emitFn = mod.emit;
        }
        const s = stateRef.current;
        const tMs = (currentDeck()?.currentTime ?? s.currentTime) * 1000;
        const lines = s.lyric?.lines ?? [];
        const idx = activeLineIndex(lines, tMs);
        const line = idx >= 0 ? lines[idx] : null;
        // 下一句：双行/竖排版式次行用；还没唱到第一句时
        // 下一句就是第一句。
        const next = lines[idx >= 0 ? idx + 1 : 0];
        await emitFn('desktop-lyric-update', {
          title: s.current?.name ?? '',
          artist: s.current?.artist ?? '',
          playing: s.playing,
          tMs,
          style: desktopLyricStyleRef.current,
          nextLine: next ? next.words.map((w) => w.text).join('') : undefined,
          favorite: s.current ? s.favorites.has(s.current.id) : false,
          shuffle: s.shuffle,
          repeat: s.repeat,
          locked: desktopLyricLockedRef.current,
          translationOn: desktopLyricTranslation,
          romaOn: desktopLyricRoma,
          line: line
            ? {
                start: line.start, end: line.end, words: line.words,
                // 附属行在主窗口按开关过滤，歌词窗只负责渲染。
                translation: desktopLyricTranslation ? line.translation : undefined,
                roma: desktopLyricRoma ? line.roma : undefined,
              }
            : null,
        });
      } catch { /* 非 Tauri 环境推不出去，忽略 */ }
    };
    void push();
    const timer = setInterval(() => void push(), 200);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [desktopLyric, desktopLyricTranslation, desktopLyricRoma, desktopLyricStyle, currentDeck]);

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
                setDesktopLyricStyle({ highlightColor: DL_DEFAULT_STYLE.highlightColor, highlightCustom: false });
              } else if (event.payload.startsWith('color:')) {
                setDesktopLyricStyle({ color: event.payload.slice('color:'.length) });
              } else if (event.payload.startsWith('highlight:')) {
                setDesktopLyricStyle({ highlightColor: event.payload.slice('highlight:'.length) });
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
  }, [prev, next, togglePlay, toggleFavorite, toggleShuffle, cycleRepeat, setDesktopLyricLocked, setDesktopLyricStyle, setDesktopLyricTranslation, setDesktopLyricRoma]);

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
    fullscreenLyricOffset,
    setFullscreenLyricOffset,
    songMemory,
    setSongMemory,
    appTheme, setAppTheme, appThemeBgType, appThemeBgName, appThemeBgTick, refreshAppThemeBg, fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType, fullscreenBgName, fullscreenBgTick, fullscreenBgFile, uploadFullscreenBg, clearFullscreenBg,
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
    appendQueue, removeFromQueue,
  }), [state, playSong, playAt, togglePlay, next, prev, seek, getMediaTimeMs, setVolume, toggleMute, cycleRepeat, toggleShuffle, changeQuality, toggleFavorite, desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle, setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked, desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma, setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle, customFonts, importCustomFont, deleteCustomFont, fullscreenLyricTranslation, setFullscreenLyricTranslation, fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize, fullscreenLyricFontScale, setFullscreenLyricFontScale, fullscreenLyricRoma, setFullscreenLyricRoma, fullscreenLayout, setFullscreenLayout, fullscreenSpectrum, setFullscreenSpectrum, fullscreenOpacity, setFullscreenOpacity, windowFullscreen, toggleWindowFullscreen, fullscreenDecor, setFullscreenDecor, fullscreenLyricOffset, setFullscreenLyricOffset, songMemory, setSongMemory, appTheme, setAppTheme, appThemeBgType, appThemeBgName, appThemeBgTick, refreshAppThemeBg, fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType, fullscreenBgName, fullscreenBgTick, fullscreenBgFile, uploadFullscreenBg, clearFullscreenBg, setFullscreen, eqPreset, eqGains, setEqualizer, sleep, sleepRemaining, setSleepTimer, crossfadeSeconds, setCrossfadeSeconds, miniPlayer, setMiniPlayer, appendQueue, removeFromQueue, cancelAutoSkip]);

  const settingsValue = useMemo<PlayerSettingsApi>(() => ({
    desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle,
    setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked,
    desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma,
    setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle,
    customFonts, importCustomFont, deleteCustomFont,
    fullscreenLyricTranslation, setFullscreenLyricTranslation,
    fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize,
    fullscreenLyricFontScale, setFullscreenLyricFontScale,
    fullscreenLyricRoma, setFullscreenLyricRoma, songMemory, setSongMemory,
    appTheme, setAppTheme, appThemeBgName, refreshAppThemeBg,
    fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType,
    fullscreenBgName, uploadFullscreenBg, clearFullscreenBg,
    eqPreset, eqGains, setEqualizer, crossfadeSeconds, setCrossfadeSeconds,
    miniPlayer, setMiniPlayer,
  }), [desktopLyric, desktopLyricPending, setDesktopLyric, desktopLyricStyle,
    setDesktopLyricStyle, desktopLyricLocked, setDesktopLyricLocked,
    desktopLyricTranslation, setDesktopLyricTranslation, desktopLyricRoma,
    setDesktopLyricRoma, fullscreenLyricStyle, setFullscreenLyricStyle,
    customFonts, importCustomFont, deleteCustomFont,
    fullscreenLyricTranslation, setFullscreenLyricTranslation,
    fullscreenLyricTranslationFontSize, setFullscreenLyricTranslationFontSize,
    fullscreenLyricFontScale, setFullscreenLyricFontScale,
    fullscreenLyricRoma, setFullscreenLyricRoma, songMemory, setSongMemory,
    appTheme, setAppTheme, appThemeBgName, refreshAppThemeBg,
    fullscreenBgEnabled, setFullscreenBgEnabled, fullscreenBgType,
    fullscreenBgName, uploadFullscreenBg, clearFullscreenBg,
    eqPreset, eqGains, setEqualizer, crossfadeSeconds, setCrossfadeSeconds,
    miniPlayer, setMiniPlayer]);

  return (
    <PlayerContext.Provider value={value}>
      <PlayerSettingsContext.Provider value={settingsValue}>{children}</PlayerSettingsContext.Provider>
    </PlayerContext.Provider>
  );
}
