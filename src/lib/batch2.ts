// 队列第 2 批纯逻辑：多屏歌词选屏、全屏滚轮动作、歌词
// 时间轴微调、版式收藏/最近使用、合唱分色、字体预览样字。
// 全部默认关/默认不改变现有观感：滚轮默认「关闭」（全屏
// 原本无滚轮动作，只有音量控件自己滚轮调音量，不受影响）、
// 时间偏移默认 0、合唱默认关、多屏默认关。
import { FS_LAYOUTS } from './fullscreenLayout.js';
import type { FsLayout } from './fullscreenLayout.js';
import type { LyricVoice } from './lyrics.js';

// ---- 全屏滚轮动作 ----
export type FsWheelAction = 'off' | 'line' | 'volume';
export const FS_WHEEL_ACTIONS: { id: FsWheelAction; label: string }[] = [
  { id: 'off', label: '关闭（默认）' },
  { id: 'line', label: '切句（上下滚跳句）' },
  { id: 'volume', label: '调音量' },
];
export function normalizeFsWheelAction(v: unknown): FsWheelAction {
  return v === 'line' || v === 'volume' ? v : 'off';
}

// 滚轮切句目标（秒，seek 用）：下滚下一句、上滚上一句。
// 按偏移后的有效歌词时间判当前句；目标句的 seek 位置扣掉
// 偏移，跳过去正好唱到该句（偏移 + = 歌词提前显示）。
// 已在最后一句下滚 / 还没唱到第一句上滚回 null 不动作。
export function wheelLineSeekTargetSec(
  lines: { start: number }[],
  mediaMs: number,
  offsetMs: number,
  deltaY: number,
): number | null {
  if (!lines.length || !Number.isFinite(deltaY) || deltaY === 0) return null;
  const eff = mediaMs + offsetMs;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].start <= eff) idx = i;
    else break;
  }
  const target = deltaY > 0 ? idx + 1 : idx - 1;
  if (target < 0 || target >= lines.length) return null;
  return Math.max(0, (lines[target].start - offsetMs) / 1000);
}

// ---- 歌词时间轴微调 ----
// 步进 0.1 秒、范围 ±2 秒，记歌曲记忆（没记过的歌用全局）。
// 正值 = 歌词提前显示（歌词慢了往 + 调），负值 = 延后。
export const LYRIC_TIME_OFFSET_STEP_MS = 100;
export const LYRIC_TIME_OFFSET_MAX_MS = 2000;
export function normalizeLyricTimeOffsetMs(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) return 0;
  const stepped = Math.round(n / LYRIC_TIME_OFFSET_STEP_MS) * LYRIC_TIME_OFFSET_STEP_MS;
  return Math.min(LYRIC_TIME_OFFSET_MAX_MS, Math.max(-LYRIC_TIME_OFFSET_MAX_MS, stepped));
}
export function stepLyricTimeOffsetMs(current: unknown, dir: 1 | -1): number {
  return normalizeLyricTimeOffsetMs(
    normalizeLyricTimeOffsetMs(current) + dir * LYRIC_TIME_OFFSET_STEP_MS,
  );
}
export function formatLyricTimeOffsetMs(ms: number): string {
  const v = normalizeLyricTimeOffsetMs(ms);
  if (v === 0) return '0.0s';
  return `${v > 0 ? '+' : '-'}${(Math.abs(v) / 1000).toFixed(1)}s`;
}
// 有效歌词时间：全屏/桌面/多屏同一口径，偏移只挪歌词
// 显示，不动音频进度。
export function effectiveLyricTimeMs(mediaMs: number, offsetMs: number): number {
  return mediaMs + normalizeLyricTimeOffsetMs(offsetMs);
}

// ---- 版式收藏 / 最近使用 ----
// 存设置逗号串。只认注册表里还存在的版式：版式被删后
// 收藏/最近里的残留 id 自动剔除（与歌曲记忆删版式回退
// 默认同一原则，注册表可删可改不留死引用）。
export const FS_LAYOUT_RECENT_MAX = 6;
export function normalizeLayoutIdList(v: unknown, cap = FS_LAYOUTS.length): FsLayout[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out: FsLayout[] = [];
  for (const item of raw) {
    const id = String(item).trim();
    if (FS_LAYOUTS.some((l) => l.id === id) && !out.includes(id as FsLayout)) {
      out.push(id as FsLayout);
    }
    if (out.length >= cap) break;
  }
  return out;
}
export function serializeLayoutIdList(list: FsLayout[]): string {
  return normalizeLayoutIdList(list).join(',');
}
export function toggleLayoutFavorite(list: FsLayout[], id: FsLayout): FsLayout[] {
  const norm = normalizeLayoutIdList(list);
  return norm.includes(id) ? norm.filter((x) => x !== id) : [...norm, id];
}
// 最近使用：新用的排最前，去重，封顶 6 个。
export function touchLayoutRecent(list: FsLayout[], id: FsLayout): FsLayout[] {
  return normalizeLayoutIdList(
    [id, ...normalizeLayoutIdList(list, FS_LAYOUT_RECENT_MAX).filter((x) => x !== id)],
    FS_LAYOUT_RECENT_MAX,
  );
}
// 版式菜单顺序：收藏排前（收藏顺序），其次最近使用
// （最近在前，不重复收藏），其余按注册表顺序。
export function orderedFsLayouts(
  favorites: FsLayout[],
  recent: FsLayout[],
): { id: FsLayout; label: string }[] {
  const fav = normalizeLayoutIdList(favorites);
  const rec = normalizeLayoutIdList(recent, FS_LAYOUT_RECENT_MAX)
    .filter((id) => !fav.includes(id));
  const front = [...fav, ...rec];
  const rest = FS_LAYOUTS.map((l) => l.id).filter((id) => !front.includes(id));
  return [...front, ...rest].map(
    (id) => FS_LAYOUTS.find((l) => l.id === id) as { id: FsLayout; label: string },
  );
}

// ---- 合唱模式分色 ----
// 默认关。开时双人两色：A 色 = 当前高亮色，B 色 = A 色
// 色相旋转 160° 的对照色（跟随版式/自定义高亮走，不写死
// 粉蓝）；有声部标记按标记（男=A、女=B、合唱=两色混合），
// 没标记按行交替。下一行预告用它自己的声部色。
function hexToHsl(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}
function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0]
    : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c]
      : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}
export function duetOtherColor(accent: string): string {
  const hsl = hexToHsl(accent);
  if (!hsl) return '#ff6b9d';
  const [h, s, l] = hsl;
  // 灰白高亮没有色相可转：给一个明确的粉色作 B 色，
  // 保证两色分得开；饱和度太低时抬到能看清分色。
  if (s < 0.08) return '#ff6b9d';
  return hslToHex(h + 160, Math.max(s, 0.55), Math.min(0.72, Math.max(0.42, l)));
}
export function mixHexColors(a: string, b: string): string {
  const parse = (hex: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return a;
  return `#${pa.map((v, i) => Math.round((v + pb[i]) / 2).toString(16).padStart(2, '0')).join('')}`;
}
// 0=A 声部、1=B 声部、2=合唱混合。没标记按行号交替。
export function duetVoiceSlot(lineIndex: number, voice?: LyricVoice): 0 | 1 | 2 {
  if (voice === 'male') return 0;
  if (voice === 'female') return 1;
  if (voice === 'chorus') return 2;
  return ((lineIndex % 2) + 2) % 2 === 0 ? 0 : 1;
}
export function duetLineColor(
  lineIndex: number,
  voice: LyricVoice | undefined,
  accent: string,
): string {
  const slot = duetVoiceSlot(lineIndex, voice);
  if (slot === 0) return accent;
  const other = duetOtherColor(accent);
  return slot === 1 ? other : mixHexColors(accent, other);
}

// ---- 多屏歌词选屏 ----
// monitorIndex -1 = 自动（第一块非主屏，没有就主屏）。
export interface MonitorInfoLike {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
}
export function normalizeMultiMonitorIndex(v: unknown): number {
  const n = typeof v === 'string' ? parseInt(v, 10) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < 0) return -1;
  return Math.min(15, Math.floor(n));
}
export function pickMonitorIndex(monitors: MonitorInfoLike[], selected: unknown): number {
  if (!monitors.length) return -1;
  const sel = normalizeMultiMonitorIndex(selected);
  if (sel >= 0 && monitors.some((m) => m.index === sel)) return sel;
  const nonPrimary = monitors.find((m) => !m.primary);
  return (nonPrimary ?? monitors[0]).index;
}

// ---- 字体预览样字 ----
export const FONT_PREVIEW_SAMPLE = '歌词预览 星河滚烫 Lyrova Aa 0123';
