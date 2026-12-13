// 歌曲记忆（captain 定）：每首歌单独记一套配置，调好自动存，
// 下次播这首直接按记好的效果播；没记过的歌用全局设置。
// 开关关则不套用不记录，全局设置照常。
// 桌面歌词与全屏歌词设置分开（2026-12-12 captain 定）：
// 双色/字距/翻译/罗马音各记一套，互不影响；全屏自定义背景
// 选择（开关/类型/文件名/存储文件）也进记忆，上传文件按歌
// 分开存，互不覆盖。旧快照共享双色/字距迁移到两套。

import { normalizeFsDecors, normalizeFsFontScale, normalizeFsLayout, normalizeFsLyricOffset, normalizeFsOpacity } from './fullscreenLayout.js';
import type { FsDecorSet, FsLayout } from './fullscreenLayout.js';
import { normalizeDlColor, normalizeDlVariant, DL_DEFAULT_STYLE, DL_LETTER_SPACING_MAX, DL_LETTER_SPACING_MIN } from './desktopLyricStyle.js';
import type { DlVariant } from './desktopLyricStyle.js';
import { normalizeQuality } from './quality.js';

export interface SongMemoryConfig {
  layout: FsLayout;
  decor: FsDecorSet; // 多选叠加，空集=素心；旧单选字符串迁移
  opacity: number; // 全屏背景透明度 0–100
  lyricX: number;
  lyricY: number;
  // 桌面歌词一套
  dlColor: string;
  dlHighlightColor: string;
  dlColorCustom: boolean;
  dlHighlightCustom: boolean;
  dlLetterSpacing: number;
  dlVariant: DlVariant;
  dlTranslation: boolean;
  dlRoma: boolean;
  // 全屏歌词一套
  fsColor: string;
  fsHighlightColor: string;
  fsColorCustom: boolean;
  fsHighlightCustom: boolean;
  fsLetterSpacing: number;
  fsTranslation: boolean;
  fsRoma: boolean;
  fsTranslationFontSize: number;
  fsFontScale: number; // 全屏歌词字号缩放百分比 60–160，100 定版
  // 全屏自定义背景选择；fsBgFile='' 为全局背景文件，
  // 非空为这首歌专属文件前缀（sidecar 按歌存）。
  fsBgEnabled: boolean;
  fsBgType: string;
  fsBgName: string;
  fsBgFile: string;
  quality: string;
  // 音量全局（captain 2026-12-13 定）：不进歌曲记忆，
  // 切歌不变，旧记录里的 volume 字段归一化时丢弃。
}

export const SONG_MEMORY_DEFAULT: SongMemoryConfig = {
  layout: 'ambience',
  decor: [],
  opacity: 100,
  lyricX: 0,
  lyricY: 0,
  dlColor: DL_DEFAULT_STYLE.color,
  dlHighlightColor: DL_DEFAULT_STYLE.highlightColor,
  dlColorCustom: false,
  dlHighlightCustom: false,
  dlLetterSpacing: 0,
  dlVariant: 'minimal',
  dlTranslation: true,
  dlRoma: false,
  fsColor: DL_DEFAULT_STYLE.color,
  fsHighlightColor: DL_DEFAULT_STYLE.highlightColor,
  fsColorCustom: false,
  fsHighlightCustom: false,
  fsLetterSpacing: 0,
  fsTranslation: true,
  fsRoma: false,
  fsTranslationFontSize: 16,
  fsFontScale: 100,
  fsBgEnabled: false,
  fsBgType: '',
  fsBgName: '',
  fsBgFile: '',
  quality: 'auto',
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function boolOr(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

// 任意来源（sidecar JSON/旧存档）归一化，非法字段回默认。
// 旧快照只有共享 color/highlightColor/letterSpacing：迁移到
// 桌面与全屏两套，旧观感不丢。
export function normalizeSongMemory(raw: unknown): SongMemoryConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const spacing = (v: unknown) => Math.round(clampNum(v, DL_LETTER_SPACING_MIN, DL_LETTER_SPACING_MAX, 0));
  const bgType = r.fsBgType === 'image' || r.fsBgType === 'video' ? r.fsBgType : '';
  const bgFile = typeof r.fsBgFile === 'string' && /^fullscreen-background(-[A-Za-z0-9_-]+)?$/.test(r.fsBgFile)
    ? r.fsBgFile : '';
  return {
    layout: normalizeFsLayout(r.layout),
    decor: normalizeFsDecors(r.decor),
    opacity: normalizeFsOpacity(r.opacity),
    lyricX: normalizeFsLyricOffset(r.lyricX, 'x'),
    lyricY: normalizeFsLyricOffset(r.lyricY, 'y'),
    dlColor: normalizeDlColor(r.dlColor ?? r.color, DL_DEFAULT_STYLE.color),
    dlHighlightColor: normalizeDlColor(r.dlHighlightColor ?? r.highlightColor, DL_DEFAULT_STYLE.highlightColor),
    dlColorCustom: boolOr(r.dlColorCustom ?? r.colorCustom, false),
    dlHighlightCustom: boolOr(r.dlHighlightCustom ?? r.highlightCustom, false),
    dlLetterSpacing: spacing(r.dlLetterSpacing ?? r.letterSpacing),
    dlVariant: normalizeDlVariant(r.dlVariant),
    dlTranslation: boolOr(r.dlTranslation, true),
    dlRoma: boolOr(r.dlRoma, false),
    fsColor: normalizeDlColor(r.fsColor ?? r.color, DL_DEFAULT_STYLE.color),
    fsHighlightColor: normalizeDlColor(r.fsHighlightColor ?? r.highlightColor, DL_DEFAULT_STYLE.highlightColor),
    fsColorCustom: boolOr(r.fsColorCustom ?? r.colorCustom, false),
    fsHighlightCustom: boolOr(r.fsHighlightCustom ?? r.highlightCustom, false),
    fsLetterSpacing: spacing(r.fsLetterSpacing ?? r.letterSpacing),
    fsTranslation: boolOr(r.fsTranslation, true),
    fsRoma: boolOr(r.fsRoma, false),
    fsTranslationFontSize: Math.round(clampNum(r.fsTranslationFontSize, 10, 32, 16)),
    fsFontScale: normalizeFsFontScale(r.fsFontScale),
    fsBgEnabled: r.fsBgEnabled === true && bgType !== '',
    fsBgType: bgType,
    fsBgName: typeof r.fsBgName === 'string' ? r.fsBgName.slice(0, 200) : '',
    fsBgFile: bgType ? bgFile : '',
    quality: normalizeQuality(typeof r.quality === 'string' ? r.quality : 'auto'),
  };
}

// 从全局设置表拼全局配置（没记过的歌套这个）。全屏新键缺失
// 时回退桌面旧共享键/旧翻译键迁移，旧值不丢。
export function songMemoryFromSettings(
  st: Record<string, string> | null | undefined,
): SongMemoryConfig {
  const pick = (fs: string, old: string) => st?.[fs] ?? st?.[old];
  return normalizeSongMemory({
    layout: st?.fullscreen_layout,
    decor: st?.fullscreen_decor,
    opacity: st?.fullscreen_opacity,
    lyricX: st?.fullscreen_lyric_x,
    lyricY: st?.fullscreen_lyric_y,
    dlColor: st?.desktop_lyric_color,
    dlHighlightColor: st?.desktop_lyric_highlight_color,
    dlColorCustom: st?.desktop_lyric_color_custom === '1',
    dlHighlightCustom: st?.desktop_lyric_highlight_custom === '1',
    dlLetterSpacing: st?.desktop_lyric_letter_spacing,
    dlVariant: st?.desktop_lyric_style,
    dlTranslation: pick('desktop_lyric_translation', 'lyric_translation') !== '0',
    dlRoma: pick('desktop_lyric_roma', 'lyric_roma') === '1',
    fsColor: pick('fullscreen_lyric_color', 'desktop_lyric_color'),
    fsHighlightColor: pick('fullscreen_lyric_highlight_color', 'desktop_lyric_highlight_color'),
    fsColorCustom: pick('fullscreen_lyric_color_custom', 'desktop_lyric_color_custom') === '1',
    fsHighlightCustom: pick('fullscreen_lyric_highlight_custom', 'desktop_lyric_highlight_custom') === '1',
    fsLetterSpacing: pick('fullscreen_lyric_letter_spacing', 'desktop_lyric_letter_spacing'),
    fsTranslation: pick('fullscreen_lyric_translation', 'lyric_translation') !== '0',
    fsRoma: pick('fullscreen_lyric_roma', 'lyric_roma') === '1',
    fsTranslationFontSize: pick('fullscreen_lyric_translation_font_size', 'lyric_translation_font_size'),
    fsFontScale: st?.fullscreen_lyric_font_scale,
    fsBgEnabled: st?.fullscreen_bg_enabled === '1',
    fsBgType: st?.fullscreen_bg_type,
    fsBgName: st?.fullscreen_bg_name,
    fsBgFile: '',
    quality: st?.quality,
  });
}
