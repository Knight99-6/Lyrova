// 歌曲记忆（captain 定）：每首歌单独记一套配置，调好自动存，
// 下次播这首直接按记好的效果播；没记过的歌用全局设置。
// 开关关则不套用不记录，全局设置照常。
// 桌面歌词与全屏歌词设置分开（2026-12-12 captain 定）：
// 双色/字距/翻译/罗马音各记一套，互不影响；全屏自定义背景
// 选择（开关/类型/文件名/存储文件）也进记忆，上传文件按歌
// 分开存，互不覆盖。旧快照共享双色/字距迁移到两套。

import { FS_DEFAULT_LAYOUT, FS_LAYOUT_DEFAULT_COLORS, normalizeFsDecors, serializeFsDecors, normalizeFsFontScale, normalizeFsLayout, normalizeFsLyricOffset, normalizeFsOpacity } from './fullscreenLayout.js';
import type { FsDecorSet, FsLayout } from './fullscreenLayout.js';
import { normalizeDlColor, normalizeDlVariant, DL_DEFAULT_STYLE, DL_LETTER_SPACING_MAX, DL_LETTER_SPACING_MIN, DL_VARIANT_DEFAULT_COLORS } from './desktopLyricStyle.js';
import type { DlVariant } from './desktopLyricStyle.js';
import { normalizeQuality } from './quality.js';
import { normalizeLyricTimeOffsetMs } from './batch2.js';
import { EQ_PRESETS, normalizeGains, parseEqGains } from './equalizer.js';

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
  // 歌词时间轴微调（ms，±2000，步进 100）：每首歌单独记，
  // 全屏/桌面/多屏同步偏移；正值歌词提前显示。
  lyricTimeOffsetMs: number;
  // 均衡器按歌记（captain 2026-12-15 定）：每首记预设+10 段增益，
  // 切歌套这首的；没记过的歌用全局均衡，不带上一首。
  eqPreset: string;
  eqGains: number[];
  // 音量全局（captain 2026-12-13 定）：不进歌曲记忆，
  // 切歌不变，旧记录里的 volume 字段归一化时丢弃。
}

export const SONG_MEMORY_DEFAULT: SongMemoryConfig = {
  layout: FS_DEFAULT_LAYOUT, // 素心如简（captain 2026-12-15 定）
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
  lyricTimeOffsetMs: 0,
  eqPreset: 'flat',
  eqGains: normalizeGains(null),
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
    lyricTimeOffsetMs: normalizeLyricTimeOffsetMs(r.lyricTimeOffsetMs),
    eqPreset: r.eqPreset === 'custom' || EQ_PRESETS.some((p) => p.value === r.eqPreset)
      ? String(r.eqPreset) : 'flat',
    eqGains: Array.isArray(r.eqGains) ? normalizeGains(r.eqGains as number[])
      : parseEqGains(typeof r.eqGains === 'string' ? r.eqGains : null),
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
    fsBgFile: st?.fullscreen_bg_file ?? '',
    quality: st?.quality,
    lyricTimeOffsetMs: st?.lyric_time_offset_ms,
    eqPreset: st?.eq_preset,
    eqGains: st?.eq_gains,
  });
}

// 无记忆新歌的默认：版式素心如简、装饰素心（captain
// 2026-12-15 定），全屏与桌面双色都套默认并清自定义
// 标记，不带全局旧存的自定义色（captain 实报换歌版式
// 默认却是粉色，桌面歌词同样情况）；桌面正文白色、
// 高亮当前桌面样式定版色，桌面样式本身不换、旧样式
// 画法不动。其余字段照全局；已存歌曲记忆不走这里，
// 全局模式也不走这里（选定整套所有歌都用）。
export function withDefaultLayoutDecor(cfg: SongMemoryConfig): SongMemoryConfig {
  const def = FS_LAYOUT_DEFAULT_COLORS[FS_DEFAULT_LAYOUT];
  const dlDef = DL_VARIANT_DEFAULT_COLORS[cfg.dlVariant];
  return {
    ...cfg,
    layout: FS_DEFAULT_LAYOUT,
    decor: [],
    fsColor: def.body,
    fsHighlightColor: def.highlight,
    fsColorCustom: false,
    fsHighlightCustom: false,
    dlColor: dlDef.body,
    dlHighlightColor: dlDef.highlight,
    dlColorCustom: false,
    dlHighlightCustom: false,
    // 歌词偏移按歌记（captain 2026-12-15 定）：没记过的歌
    // 从 0 开始，不带上一首/全局的偏移，调过才存进这首记忆。
    lyricTimeOffsetMs: 0,
    // 全屏背景按歌记（captain 2026-12-16 实报每首歌背景都
    // 是同一张）：没记过的歌不继承全局/上一首背景四字段，
    // 只有明确给这首上传过专属文件才显示；想要所有歌同一
    // 张走全局模式（不走这里）。
    fsBgEnabled: false,
    fsBgType: '',
    fsBgName: '',
    fsBgFile: '',
  };
}

// 已记歌曲的旧快照可能烘进了继承来的共用图片背景
// （fsBgFile='' 指共用 fullscreen-background.png，多首共用
// 一张、改一首全变）。按歌套用时清掉这种共用图片背景，
// 只认这首歌专属文件（fsBgFile 非空）；下次调整存快照时
// 清理结果一并落盘。全局模式不走这里，全局图片照常。
export function withoutSharedImageBg(cfg: SongMemoryConfig): SongMemoryConfig {
  if (cfg.fsBgType !== 'image' || cfg.fsBgFile) return cfg;
  return { ...cfg, fsBgEnabled: false, fsBgType: '', fsBgName: '', fsBgFile: '' };
}

// 全局模式（captain 2026-12-15 定）：除歌曲记忆外可选全局，
// 选定的版式/装饰/背景等所有歌都用选定的，不被歌曲记忆
// 覆盖。全局开时歌曲记忆不套用不记录（记录保留、关全局
// 后恢复），调整一律写全局。
export function perSongMemoryActive(songMemory: boolean, globalMode: boolean): boolean {
  return songMemory && !globalMode;
}

// 全局配置落设置表（开全局时把当前选定整套写成全局、重启
// 恢复；与 songMemoryFromSettings 互为逆映射）。
export function globalConfigToSettings(cfg: SongMemoryConfig): Record<string, string> {
  const c = normalizeSongMemory(cfg);
  const b = (v: boolean) => (v ? '1' : '0');
  return {
    fullscreen_layout: c.layout,
    fullscreen_decor: serializeFsDecors(c.decor),
    fullscreen_opacity: String(c.opacity),
    fullscreen_lyric_x: String(c.lyricX),
    fullscreen_lyric_y: String(c.lyricY),
    desktop_lyric_color: c.dlColor,
    desktop_lyric_highlight_color: c.dlHighlightColor,
    desktop_lyric_color_custom: b(c.dlColorCustom),
    desktop_lyric_highlight_custom: b(c.dlHighlightCustom),
    desktop_lyric_letter_spacing: String(c.dlLetterSpacing),
    desktop_lyric_style: c.dlVariant,
    desktop_lyric_translation: b(c.dlTranslation),
    desktop_lyric_roma: b(c.dlRoma),
    fullscreen_lyric_color: c.fsColor,
    fullscreen_lyric_highlight_color: c.fsHighlightColor,
    fullscreen_lyric_color_custom: b(c.fsColorCustom),
    fullscreen_lyric_highlight_custom: b(c.fsHighlightCustom),
    fullscreen_lyric_letter_spacing: String(c.fsLetterSpacing),
    fullscreen_lyric_translation: b(c.fsTranslation),
    fullscreen_lyric_roma: b(c.fsRoma),
    fullscreen_lyric_translation_font_size: String(c.fsTranslationFontSize),
    fullscreen_lyric_font_scale: String(c.fsFontScale),
    fullscreen_bg_enabled: b(c.fsBgEnabled),
    fullscreen_bg_type: c.fsBgType,
    fullscreen_bg_name: c.fsBgName,
    fullscreen_bg_file: c.fsBgFile,
    quality: c.quality,
    lyric_time_offset_ms: String(c.lyricTimeOffsetMs),
    eq_preset: c.eqPreset,
    eq_gains: JSON.stringify(c.eqGains),
  };
}
