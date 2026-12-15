// 歌词动画样式（captain 2026-12-15 看预览 454–457 定：
// 做成可选）：点亮（现有逐字点亮放大，默认）/逐字升起/
// 波浪律动/模糊聚焦/逐字填充。桌面歌词与全屏通用一个设置；
// 作用范围：桌面横排样式 + 全屏普通行式版式（走 SmoothLine
// 的版式）。自带动画的版式不叠加、以版式自身为准：全屏
// 新四版式（星轨折信/雨落成诗/落花化蝶+透视四版）、竖琴
// 诗行、漫天星词，桌面镭射角标与竖排家族。
// 纯逻辑：样式表、非法值回默认、逐字拆分、单字动画状态。
// 状态只给数值（位移 em/缩放/不透明度/模糊 em/填充比例），
// 颜色由渲染层按正文/高亮双色映射，不闪、无阴影。

import { timedLyricUnits } from './lyrics.js';

export type LyricAnimStyle = 'light' | 'rise' | 'wave' | 'blur' | 'fill';

export const LYRIC_ANIM_STYLES: { id: LyricAnimStyle; label: string; hint: string }[] = [
  { id: 'light', label: '点亮', hint: '唱到的字点亮放大（原有观感）' },
  { id: 'rise', label: '逐字升起', hint: '唱到的字跳起放大再落回' },
  { id: 'wave', label: '波浪律动', hint: '整行字波浪起伏，唱到变色' },
  { id: 'blur', label: '模糊聚焦', hint: '唱到的字清晰放大，远的字模糊' },
  { id: 'fill', label: '逐字填充', hint: '颜色在字内从左往右填满' },
];

export const LYRIC_ANIM_DEFAULT: LyricAnimStyle = 'light';

export function normalizeLyricAnim(v: unknown): LyricAnimStyle {
  return LYRIC_ANIM_STYLES.some((s) => s.id === v) ? (v as LyricAnimStyle) : LYRIC_ANIM_DEFAULT;
}

// 逐字拆分：词内字符均分词时长，保留空格占位（英文歌词
// 词间空格不丢）；无逐字时间戳时整行一个 word，字符均分
// 行时长，同一公式。
export interface LyricAnimChar { text: string; start: number; end: number }
export function lyricAnimChars(
  words: { start: number; end: number; text: string }[],
): LyricAnimChar[] {
  // 中文逐字、其他语言按单词/词组（captain 定，不拆字母）。
  return timedLyricUnits(words, true);
}

// 当前字下标：最后一个 start<=tMs 的字；还没唱到第一个字
// 回 -1，整行唱完回最后一个。模糊聚焦算距离用。
export function lyricAnimCurrentIndex(chars: LyricAnimChar[], tMs: number): number {
  let idx = -1;
  for (let i = 0; i < chars.length; i++) {
    if (tMs >= chars[i].start) idx = i;
    else break;
  }
  return idx;
}

export type LyricAnimPhase = 'unsung' | 'current' | 'sung';
export interface LyricAnimCharState {
  phase: LyricAnimPhase;
  fill: number; // 本字已唱比例 0–1（填充样式裁切用）
  translateYEm: number; // 纵向位移（em，负=上跳）
  scale: number;
  opacity: number;
  blurEm: number; // 模糊半径（em，0=清晰）
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// 单字动画状态。index/currentIndex 给波浪相位与模糊距离；
// 波浪相位由播放时间驱动（暂停即冻结，不空转）。
// 点亮样式状态与原有观感一致（当前字放大、未唱压暗），
// 但渲染层对点亮走原双层裁切路径，这里只作统一口径。
export function lyricAnimCharState(
  style: LyricAnimStyle,
  tMs: number,
  start: number,
  end: number,
  index: number,
  currentIndex: number,
): LyricAnimCharState {
  const dur = Math.max(1, end - start);
  const fill = end > start ? clamp01((tMs - start) / (end - start)) : (tMs >= end ? 1 : 0);
  const phase: LyricAnimPhase = tMs >= end ? 'sung' : tMs >= start ? 'current' : 'unsung';
  const base: LyricAnimCharState = {
    phase, fill, translateYEm: 0, scale: 1, opacity: 1, blurEm: 0,
  };
  if (style === 'light') {
    if (phase === 'current') return { ...base, scale: 1 + 0.1 * Math.sin(Math.PI * fill) };
    if (phase === 'unsung') return { ...base, opacity: 0.55 };
    return base;
  }
  if (style === 'rise') {
    // 跳动窗口向前后各延 40% 字时长，相邻字重叠接力；
    // 最高上跳 0.26em、放大 1.16（预览 454 参数量级）。
    const q = (tMs - (start - dur * 0.4)) / (dur * 1.8);
    const s = q > 0 && q < 1 ? Math.sin(Math.PI * q) : 0;
    return {
      ...base,
      translateYEm: -0.26 * s,
      scale: 1 + 0.16 * s,
      opacity: phase === 'unsung' ? 0.45 + 0.55 * s : 1,
    };
  }
  if (style === 'wave') {
    // 整行波浪：相位随字序错开，幅度 0.13em（预览 455）；
    // 唱到变色由渲染层按 phase 映射。
    return {
      ...base,
      translateYEm: Math.sin(tMs / 450 - index * 0.7) * 0.13,
      opacity: phase === 'unsung' ? 0.5 : 1,
    };
  }
  if (style === 'blur') {
    // 距当前字越远越模糊越淡（预览 456）；当前字清晰放大。
    // 还没唱到第一句时 currentIndex=-1，全行按距离渐模糊。
    const dist = Math.abs(index - currentIndex);
    if (phase === 'current') {
      return { ...base, scale: 1.13, opacity: 1, blurEm: 0 };
    }
    return {
      ...base,
      opacity: Math.max(0.3, 1 - dist * 0.2),
      blurEm: Math.min(0.16, dist * 0.055),
    };
  }
  // fill：字内左到右填色，渲染层双层裁切，本字状态只给比例。
  return { ...base, opacity: phase === 'unsung' ? 0.55 : 1 };
}

// 逐字颜色映射（升起/波浪/模糊/点亮）：当前字高亮色，
// 已唱正文色全浓度，未唱正文色（不透明度由状态给）。
// 填充样式不用这个：底层正文淡显、顶层高亮裁切。
export function lyricAnimCharColor(
  state: LyricAnimCharState,
  body: string,
  highlight: string,
): string {
  return state.phase === 'current' ? highlight : body;
}
