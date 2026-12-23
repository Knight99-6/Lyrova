import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ErrorBanner from './ErrorBanner';
import LockIcon from './LockIcon';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { api } from '../lib/api';
import { extractCoverColors } from '../lib/color';
import type { CoverColors } from '../lib/color';
import { DL_COLOR_SWATCHES, DL_DEFAULT_STYLE, DL_HIGHLIGHT_SWATCHES, fsCustomColors, dlFontFamily, dlSpectrumHeight } from '../lib/desktopLyricStyle';
import { FS_DECORS, FS_DECOR_DENSITIES, FS_NEW_LAYOUTS, FS_PERSPECTIVE_LAYOUTS, FS_TRIO_LAYOUTS, fsDecorDensityScale, toggleFsDecor, FS_LAYOUTS, FS_LAYOUT_DEFAULT_COLORS, fsBubbleSide, fsBubbleTimeLabel, fsBubbleFit, fsCanvasTextMeasurer, fsFitScale, fsSubFit, fsCharFillFrac, fsDisplayColors, fsHighlightCustomEffective, fsStressedChar, fsFillClip, fsFillClipPx, fsKeywordChar, fsLineSungFrac, fsWrappedFillUnits, fsScatterPos, fsLineSungWidthPx, fsThemeAccent, fsVerticalFontPx, fsVerticalIsLatin, fsVerticalScrollLayout } from '../lib/fullscreenLayout';
import type { FsDecor, FsLayout } from '../lib/fullscreenLayout';
import { activeLineIndex, activeWordIndex, timedLyricUnits, verticalTranslationChars } from '../lib/lyrics';
import { lyricAnimChars, lyricAnimCharColor, lyricAnimCharState, lyricAnimCurrentIndex } from '../lib/lyricAnim';
import type { LyricLine } from '../lib/lyrics';
import { usePlayer } from '../lib/player';
import { normalizeQuality, qualityLabel } from '../lib/quality';
import { pressHandlers } from '../lib/pressAction';
import type { QualityOption } from '../lib/types';
import FullscreenDecor from './FullscreenDecor';
import FullscreenNewLayout from './FullscreenNewLayouts';
import { MistFlowerCanvas } from './newlayouts/MistFlower';
import LayoutPreview from './LayoutPreview';
import { inAppActionForKey, nextSingleDecor, pickRandomDecorSet, pickRandomLayoutId } from '../lib/inAppShortcuts';
import type { DecorRandomMode } from '../lib/inAppShortcuts';
import {
  copyPngToClipboard, copyTextToClipboard, drawLyricPoster,
  formatLyricShare, loadPosterCover, posterFilename,
} from '../lib/lyricPoster';
import { estimateClimaxSegments, nextClimaxStart } from '../lib/climax';
import { bedtimeDimRatio } from '../lib/sleepTimer';
import { FS_CURSOR_HIDE_MS, fsCursorShouldHide } from '../lib/batch7';
import {
  duetLineColor, effectiveLyricTimeMs, formatLyricTimeOffsetMs,
  orderedFsLayouts, stepLyricTimeOffsetMs, wheelLineSeekTargetSec,
} from '../lib/batch2';
import { volumeAfterWheel } from '../lib/volume';
import { effectiveLyricAnim } from '../lib/batch3';
import { annotatePinyin } from '../lib/pinyin';
import { formatDuration } from '../lib/types';
import PlayPauseButton, { RepeatIcon, ShuffleIcon } from './PlayPauseButton';
import VolumeControl from './VolumeControl';
import QueuePanel from './QueuePanel';
import Dropdown from './Dropdown';
import { FocusMenu, StoryCard } from './Batch4';
import ProgressBar from './ProgressBar';

// 全屏歌词版式（captain 定版，效果图 57–63 七版 +
// 172 字海漫游 / 181 和声气泡）：
// 57 氛围 / 58 双行大字 / 59 粒子 / 60 唱片 / 61 竖排（64 优化）/
// 62 卡拉OK / 63 极简。版式右上「版式」菜单切换存设置；
// 现有功能（收起/译/音质/收藏/控制/进度/点行跳转/翻译罗马音）
// 各版全保留。平滑填充双层 clip+mask 羽化，不用
// background-clip:text 防毛刺；律动伪频谱暂停衰减；
// 粒子 canvas 暂停/隐藏停。双色同桌面歌词机制：默认双色
// 保持各版定版配色，改色立即跟随。

const BadgeMoon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M19.5 15.5 A8.5 8.5 0 1 1 8.5 4.5 A6.8 6.8 0 1 0 19.5 15.5 Z" fill="currentColor" />
    <path d="M19 2 L19.7 4.3 L22 5 L19.7 5.7 L19 8 L18.3 5.7 L16 5 L18.3 4.3 Z" fill="currentColor" />
  </svg>
);

interface Palette { accent: string; body: string; theme: string }

// 未自定义时用当前版式定版代表色，自定义后跟随自定义色；
// 圆点/色板与歌词实际颜色同一来源，不再都显示默认蓝。
function usePalette(layout: FsLayout): Palette {
  const p = usePlayer();
  const custom = fsCustomColors(p.fullscreenLyricStyle);
  const display = fsDisplayColors(layout, p.fullscreenLyricStyle, custom);
  return {
    accent: display.highlight,
    body: display.body,
    theme: fsThemeAccent(layout, p.fullscreenLyricStyle, custom),
  };
}

// 650A 素心白字光泽（captain 定）：移植预览 A 组 172deg
// 白字渐变原画；自选/合唱高亮色走同构白→该色渐变。
function plainWhiteGradient(accent: string, now: boolean): string {
  if (accent.toLowerCase() === '#eef1f6') {
    return now
      ? 'linear-gradient(172deg,#ffffff 0%,#ffffff 34%,#dbe3ee 58%,#ffffff 100%)'
      : 'linear-gradient(172deg,#ffffff 0%,#eef1f6 38%,#c7d0dd 62%,#f7f9fc 100%)';
  }
  return now
    ? `linear-gradient(172deg,#ffffff 0%,#ffffff 34%,color-mix(in srgb, ${accent} 55%, #ffffff) 58%,#ffffff 100%)`
    : `linear-gradient(172deg,#ffffff 0%,color-mix(in srgb, ${accent} 45%, #ffffff) 38%,${accent} 62%,color-mix(in srgb, ${accent} 35%, #ffffff) 100%)`;
}

// 648A 对影珍珠白虹彩（captain 定）：默认已唱/当前字逐词
// 移植预览 A 组 165deg 渐变原画；自选/合唱高亮色走同构
// 白→该色渐变跟着变，不写死珍珠色。无阴影。
function pearlGradient(accent: string, now: boolean): string {
  if (accent.toLowerCase() === '#e8e4f5') {
    return now
      ? 'linear-gradient(165deg,#ffffff,#f2ecff 35%,#d6ecff 65%,#ffeef6)'
      : 'linear-gradient(165deg,#ffffff,#e8e4f5 35%,#cfe4f2 65%,#f5e6ee)';
  }
  return now
    ? `linear-gradient(165deg,#ffffff,color-mix(in srgb, ${accent} 35%, #ffffff) 35%,color-mix(in srgb, ${accent} 65%, #ffffff) 65%,#ffffff)`
    : `linear-gradient(165deg,#ffffff,color-mix(in srgb, ${accent} 55%, #ffffff) 35%,${accent} 65%,color-mix(in srgb, ${accent} 35%, #ffffff))`;
}

// 649D 岁月留声冰蓝（captain 定）：只改字体颜色，移植
// 预览 D 组 165deg 冰蓝渐变原画，背景/黑胶/结构不动；
// 自选/合唱高亮色走同构浅→该色→深渐变跟着变。无阴影。
function iceBlueGradient(accent: string, now: boolean): string {
  if (accent.toLowerCase() === '#7cc3e8') {
    return now
      ? 'linear-gradient(165deg,#eef9ff,#a8dcf7 55%,#5faedb)'
      : 'linear-gradient(165deg,#bfe6f7,#7cc3e8 55%,#4a96c9)';
  }
  return now
    ? `linear-gradient(165deg,color-mix(in srgb, ${accent} 18%, #ffffff),color-mix(in srgb, ${accent} 55%, #ffffff) 55%,color-mix(in srgb, ${accent} 85%, #000000))`
    : `linear-gradient(165deg,color-mix(in srgb, ${accent} 45%, #ffffff),${accent} 55%,color-mix(in srgb, ${accent} 72%, #000000))`;
}

// 665 雾里看花朦胧深邃（captain 定换）：深邃楷体纵深
// 渐变，上部清辉向下沉入冷青黛；自选/合唱走同构渐变。
function deepMistGradient(accent: string, now: boolean): string {
  if (accent.toLowerCase() === '#dfe7ec') {
    return now
      ? 'linear-gradient(180deg,#fcfaf8 0%,#e8ecf0 48%,#b0c0cc 100%)'
      : 'linear-gradient(180deg,#e0e8ee 0%,#c3d2dc 55%,#a8b8c4 100%)';
  }
  return now
    ? `linear-gradient(180deg,color-mix(in srgb, ${accent} 15%, #ffffff) 0%,color-mix(in srgb, ${accent} 55%, #ffffff) 48%,color-mix(in srgb, ${accent} 80%, #5a6e7c) 100%)`
    : `linear-gradient(180deg,color-mix(in srgb, ${accent} 40%, #ffffff) 0%,${accent} 55%,color-mix(in srgb, ${accent} 75%, #5a6e7c) 100%)`;
}

// 落樱缤纷柔樱白 B（captain 2026-12-19 定）：移植预览
// B 组竖向渐变原画 #fff6fa→#ffc2d6→#ff8fb5，未唱半透明
// 樱白；自选/合唱高亮色走同构浅→该色→深渐变。无阴影。
function sakuraGradient(accent: string, now: boolean): string {
  if (accent.toLowerCase() === '#ffc2d6') {
    return now
      ? 'linear-gradient(180deg,#fff6fa 0%,#ffc2d6 55%,#ff8fb5 100%)'
      : 'linear-gradient(180deg,#fff6fa 0%,#ffc2d6 55%,#ff8fb5 100%)';
  }
  return now
    ? `linear-gradient(180deg,color-mix(in srgb, ${accent} 12%, #ffffff) 0%,color-mix(in srgb, ${accent} 55%, #ffffff) 55%,${accent} 100%)`
    : `linear-gradient(180deg,color-mix(in srgb, ${accent} 25%, #ffffff) 0%,${accent} 55%,color-mix(in srgb, ${accent} 78%, #000000) 100%)`;
}

// 平滑填充一行：底层未唱色，顶层强调色同文绝对定位，
// clip+mask 羽化扫过。active 才填充，其余纯色。
function SmoothLine({ line, tMs, active, palette, className, onClick, sub, color, style, pearl, plainWhite, iceBlue, deepMist, sakura }: {
  line: LyricLine; tMs: number; active: boolean; palette: Palette;
  className?: string; onClick?: () => void; sub?: ReactNode;
  // 长句 fit 缩字号（fsFitStyle），短句不传观感不变。
  style?: CSSProperties;
  // 合唱模式非当前行分色（默认不传，观感不变）。
  color?: string;
  // 对影成双 648A 珍珠虹彩字质感（其余版式不传零变化）。
  pearl?: boolean;
  // 素心如简 650A 白字光泽字质感（其余版式不传零变化）。
  plainWhite?: boolean;
  // 岁月留声 649D 冰蓝字体颜色（其余版式不传零变化）。
  iceBlue?: boolean;
  // 雾里看花 665 朦胧深邃字质感（其余版式不传零变化）。
  deepMist?: boolean;
  // 落樱缤纷柔樱白 B 字质感（其余版式不传零变化）。
  sakura?: boolean;
}) {
  const words = line.words.length ? line.words : [{ start: line.start, end: line.end, text: line.text }];
  // 实测词宽像素填充：填充边按逐字时间戳落在唱到的字上。
  // 旧算法字数比例×整列容器宽，短句填充边跑到字前面
  // （captain 实报氛围/粒子/唱片/极简不覆盖到唱处）。
  const baseRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState<number[] | null>(null);
  const [wrapped, setWrapped] = useState(false);
  useLayoutEffect(() => {
    if (!active) return;
    const base = baseRef.current;
    if (!base) return;
    const spans = [...base.querySelectorAll<HTMLElement>('[data-fs-word]')];
    if (spans.length !== words.length) return;
    // 折行（长句分两行）整块横向 clip 会让两行同一横向
    // 位置同时亮、高亮与演唱不同步（captain 实报字海
    // 漫游）；标记折行，顶层改逐词独立填充两行连续同步。
    const isWrapped = spans.some((s) => Math.abs(s.offsetTop - spans[0].offsetTop) > 2)
      || (spans.length === 1 && spans[0].offsetHeight > parseFloat(getComputedStyle(spans[0]).lineHeight || '0') * 1.6);
    setWrapped((prev) => (prev === isWrapped ? prev : isWrapped));
    if (isWrapped) {
      setWidths((prev) => (prev === null ? prev : null));
      return;
    }
    const next = spans.map((s, i) => {
      const end = i + 1 < spans.length ? spans[i + 1].offsetLeft : s.offsetLeft + s.offsetWidth;
      return Math.max(0, end - s.offsetLeft);
    });
    setWidths((prev) => (
      prev && prev.length === next.length && prev.every((w, i) => Math.abs(w - next[i]) < 0.5) ? prev : next
    ));
  });
  // 拼音注音（第 3 批）：汉字上方 ruby 标拼音，查不到
  // 不标；底层/顶层/逐字动画三处同一渲染，宽度一致
  // 不破坏填充裁切。自带排版版式不经 SmoothLine 不叠加。
  const player = usePlayer();
  const renderAnnotated = (text: string) => {
    if (!player.fullscreenPinyin) return text;
    return annotatePinyin(text).map((c, i) => (c.pinyin
      ? (
        <ruby key={i} className="fs-ruby">
          {c.char}
          <rt>{c.pinyin}</rt>
        </ruby>
      )
      : <span key={i}>{c.char === ' ' ? '\u00a0' : c.char}</span>));
  };
  // 歌词动画（升起/波浪/模糊/填充）：普通行式版式逐字渲染；
  // 点亮走原双层裁切。自带动画版式不经 SmoothLine 不叠加。
  // 减少动画开时降级为静态点亮（effectiveLyricAnim）。
  const anim = effectiveLyricAnim(player.lyricAnim, player.reduceMotion);
  const gradientLine = pearl || plainWhite || iceBlue || deepMist || sakura;
  const gradientOf = plainWhite ? plainWhiteGradient : iceBlue ? iceBlueGradient : deepMist ? deepMistGradient : sakura ? sakuraGradient : pearlGradient;
  const unsungPct = plainWhite ? 30 : iceBlue ? 38 : deepMist ? 42 : sakura ? 45 : 36;
  // 649D 未唱原画 rgba(220,242,255,.38)；自选正文色时跟自选色。
  const unsungColor = sakura && palette.body.toLowerCase() === '#ffffff'
    ? 'rgba(255,240,246,.45)'
    : iceBlue && palette.body.toLowerCase() === '#ffffff'
    ? 'rgba(220,242,255,.38)'
    : `color-mix(in srgb, ${palette.body} ${unsungPct}%, transparent)`;
  if (active && anim !== 'light') {
    const chars = lyricAnimChars(words);
    const cur = lyricAnimCurrentIndex(chars, tMs);
    return (
      <div className={`fs-smooth active fs-anim-line${pearl ? ' fs-pearl-line' : plainWhite ? ' fs-plainwhite-line' : iceBlue ? ' fs-iceblue-line' : deepMist ? ' fs-deepmist-line' : sakura ? ' fs-sakura-line' : ''} ${className ?? ''}`} onClick={onClick} style={style}>
        <div className="fs-smooth-inner">
          <div className="fs-smooth-base">
            {chars.map((c, i) => {
              const st = lyricAnimCharState(anim, tMs, c.start, c.end, i, cur);
              const style = gradientLine
                ? (anim === 'fill'
                  ? {
                    backgroundImage: `linear-gradient(90deg, transparent ${Math.round(st.fill * 100)}%, color-mix(in srgb, ${palette.body} 72%, transparent) ${Math.round(st.fill * 100)}%), ${gradientOf(palette.accent, true)}`,
                    WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
                    opacity: st.opacity,
                  } as CSSProperties
                  : st.phase === 'unsung'
                    ? {
                      color: `color-mix(in srgb, ${palette.body} 72%, transparent)`,
                      opacity: st.opacity,
                      transform: `translateY(${st.translateYEm.toFixed(3)}em) scale(${st.scale.toFixed(3)})`,
                      filter: st.blurEm > 0.004 ? `blur(${st.blurEm.toFixed(3)}em)` : undefined,
                    } as CSSProperties
                    : {
                      backgroundImage: gradientOf(palette.accent, st.phase === 'current'),
                      WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
                      opacity: st.opacity,
                      transform: `translateY(${st.translateYEm.toFixed(3)}em) scale(${st.scale.toFixed(3)})`,
                      filter: st.blurEm > 0.004 ? `blur(${st.blurEm.toFixed(3)}em)` : undefined,
                    } as CSSProperties)
                : anim === 'fill'
                ? {
                  backgroundImage: `linear-gradient(90deg, ${palette.accent} ${Math.round(st.fill * 100)}%, ${palette.body} ${Math.round(st.fill * 100)}%)`,
                  WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
                  opacity: st.opacity,
                } as CSSProperties
                : {
                  color: lyricAnimCharColor(st, palette.body, palette.accent),
                  opacity: st.opacity,
                  transform: `translateY(${st.translateYEm.toFixed(3)}em) scale(${st.scale.toFixed(3)})`,
                  filter: st.blurEm > 0.004 ? `blur(${st.blurEm.toFixed(3)}em)` : undefined,
                } as CSSProperties;
              return <span key={i} className="fs-anim-char" style={style}>{renderAnnotated(c.text)}</span>;
            })}
          </div>
        </div>
        {sub}
      </div>
    );
  }
  const clip = active && widths
    ? fsFillClipPx(fsLineSungWidthPx(tMs, { ...line, words }, widths))
    : fsFillClip(active ? fsLineSungFrac(tMs, line) : 0, 'x');
  // 折两行：不用整块 clip，顶层逐词 mask 独立填充。
  const wrappedUnits = active && wrapped ? fsWrappedFillUnits(tMs, { ...line, words }) : null;
  const overlayStyle = wrappedUnits
    ? { color: gradientLine ? 'transparent' : palette.accent } as CSSProperties
    : {
      color: gradientLine ? 'transparent' : palette.accent,
      clipPath: clip.clipPath,
      WebkitMaskImage: clip.maskImage,
      maskImage: clip.maskImage,
    } as CSSProperties;
  return (
    <div className={`fs-smooth ${active ? 'active' : ''}${pearl ? ' fs-pearl-line' : plainWhite ? ' fs-plainwhite-line' : iceBlue ? ' fs-iceblue-line' : deepMist ? ' fs-deepmist-line' : sakura ? ' fs-sakura-line' : ''} ${className ?? ''}`} onClick={onClick} style={style}>
      <div className="fs-smooth-inner">
        <div ref={baseRef} className="fs-smooth-base" style={active ? { color: gradientLine ? unsungColor : palette.body } : color ? { color } : undefined}>
          {words.map((w, j) => <span key={j} data-fs-word="1">{renderAnnotated(w.text)}</span>)}
        </div>
        {active && (
          <div className="fs-smooth-top" style={overlayStyle} aria-hidden="true">
            {wrappedUnits
              ? wrappedUnits.map((u, j) => {
                const pct = (u.frac * 100).toFixed(2);
                const mask = `linear-gradient(to right, black 0, black calc(${pct}% - 6px), transparent ${pct}%)`;
                return (
                  <span
                    key={j}
                    style={{
                      WebkitMaskImage: mask, maskImage: mask,
                      ...(gradientLine ? {
                        backgroundImage: gradientOf(palette.accent, tMs >= u.start && tMs < u.end),
                        WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
                      } : {}),
                    } as CSSProperties}
                  >{renderAnnotated(u.text)}</span>
                );
              })
              : words.map((w, j) => (
                <span
                  key={j}
                  style={gradientLine ? {
                    backgroundImage: gradientOf(palette.accent, tMs >= w.start && tMs < w.end),
                    WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
                  } as CSSProperties : undefined}
                >{renderAnnotated(w.text)}</span>
              ))}
          </div>
        )}
      </div>
      {sub}
    </div>
  );
}


// 284 漫天星词一行：句内关键词（浮生若梦同启发式）放大，
// 冰蓝逐字填充（顶层同文 clip 羽化，无阴影）。
function ScatterLine({ line, tMs, active, palette, onClick, sub, style }: {
  line: LyricLine; tMs: number; active: boolean; palette: Palette;
  onClick?: () => void; sub?: ReactNode; style?: CSSProperties;
}) {
  const key = fsKeywordChar(line.text);
  let keyUsed = false;
  const renderText = () => [...line.text].map((c, i) => {
    const isKey = !keyUsed && c === key;
    if (isKey) keyUsed = true;
    return <span key={i} className={isKey ? 'fs-scatter-key' : undefined}>{c}</span>;
  });
  const clip = fsFillClip(active ? fsLineSungFrac(tMs, line) : 0, 'x');
  return (
    <div className="fs-smooth fs-scatter-text" onClick={onClick} style={style}>
      <div className="fs-smooth-inner">
        <div className="fs-smooth-base" style={{ color: palette.body }}>{renderText()}</div>
        {active && (
          <div
            className="fs-smooth-top"
            style={{
              color: palette.accent, clipPath: clip.clipPath,
              WebkitMaskImage: clip.maskImage, maskImage: clip.maskImage,
            } as CSSProperties}
            aria-hidden="true"
          >{(() => { keyUsed = false; return renderText(); })()}</div>
        )}
      </div>
      {sub}
    </div>
  );
}

// 伪频谱律动条：无真实频谱源，包络+正弦伪随机；暂停衰减。
function Spectrum({ playing, palette }: { playing: boolean; palette: Palette }) {
  const [now, setNow] = useState(() => performance.now());
  const ampRef = useRef(0.12);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - last < 50) return;
      last = t;
      ampRef.current += ((playing ? 0.95 : 0.1) - ampRef.current) * 0.08;
      setNow(t);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const count = 36;
  return (
    <div className="fs-spectrum fs-chrome" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        const h = dlSpectrumHeight(i, count, now, ampRef.current, 0);
        // 律动跟主题色渐变，不再写死粉色相。
        const color = `color-mix(in srgb, ${palette.theme} ${55 + Math.round((i / count) * 45)}%, #ffffff)`;
        return <span key={i} style={{ height: `${Math.max(8, h * 100)}%`, background: color }} />;
      })}
    </div>
  );
}

// 樱花瓣粒子 canvas：飘落旋转；暂停停 rAF（留静止帧），
// 页面隐藏停，卸载清理。
function Petals({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w; canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);
    const petals = Array.from({ length: 30 }, () => ({
      x: Math.random(), y: Math.random(), s: 5 + Math.random() * 8,
      vy: 0.012 + Math.random() * 0.02, sway: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 0.02,
      a: 0.25 + Math.random() * 0.5,
    }));
    let last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(50, t - last);
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (const pt of petals) {
        pt.y += pt.vy * dt / 16.7 / 60;
        pt.sway += 0.01 * dt / 16.7;
        pt.rot += pt.vr * dt / 16.7;
        if (pt.y > 1.05) { pt.y = -0.05; pt.x = Math.random(); }
        const x = (pt.x + Math.sin(pt.sway) * 0.012) * w;
        const y = pt.y * h;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(pt.rot);
        ctx.fillStyle = `rgba(247, 168, 197, ${pt.a})`;
        ctx.beginPath();
        ctx.moveTo(0, -pt.s);
        ctx.bezierCurveTo(pt.s * 0.9, -pt.s * 0.3, pt.s * 0.7, pt.s * 0.8, 0, pt.s);
        ctx.bezierCurveTo(-pt.s * 0.7, pt.s * 0.8, -pt.s * 0.9, -pt.s * 0.3, 0, -pt.s);
        ctx.fill();
        ctx.restore();
      }
    };
    const loop = (t: number) => {
      if (!document.hidden) draw(t);
      raf = requestAnimationFrame(loop);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [playing]);
  return <canvas ref={ref} className="fs-petals" aria-hidden="true" />;
}

// 银粉尘埃 canvas（64 竖排优化）：细银点缓落闪烁；暂停停
// rAF 留静止帧，页面隐藏停，卸载清理。同 Petals 节奏。
function SilverDust({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w; canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);
    const dust = Array.from({ length: 42 }, () => ({
      x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 1.8,
      vy: 0.008 + Math.random() * 0.016, sway: Math.random() * Math.PI * 2,
      tw: Math.random() * Math.PI * 2, a: 0.25 + Math.random() * 0.55,
    }));
    let last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(50, t - last);
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (const d of dust) {
        d.y += d.vy * dt / 16.7 / 60;
        d.sway += 0.008 * dt / 16.7;
        d.tw += 0.05 * dt / 16.7;
        if (d.y > 1.03) { d.y = -0.03; d.x = Math.random(); }
        const x = (d.x + Math.sin(d.sway) * 0.01) * w;
        const y = d.y * h;
        const alpha = d.a * (0.55 + 0.45 * Math.sin(d.tw));
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(214, 232, 255, ${alpha.toFixed(3)})`;
        ctx.fill();
      }
    };
    const loop = (t: number) => {
      if (!document.hidden) draw(t);
      raf = requestAnimationFrame(loop);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [playing]);
  return <canvas ref={ref} className="fs-dust" aria-hidden="true" />;
}

// 全屏顶栏按钮全集与默认留在顶栏的常用项（其余进「更多」）。
const FS_TOPBAR_IDS = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'poster', 'copyLine', 'climax', 'colors', 'fontSize', 'spacing', 'opacity', 'decor', 'bg', 'pos', 'window', 'songMemory', 'globalMode', 'minimize', 'hideChrome', 'translation', 'roma', 'pinyin', 'transSize', 'subMove', 'quality', 'duet', 'lyricOffset', 'multiLyric', 'focus', 'story'];
const FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'colors', 'subMove', 'quality'];
// 「更多」菜单分组（captain 2026-12-15 批准试试，预览 521）：
// 歌词/画面/工具三组网格，31 项全覆盖一个不少；自定义顶栏
// 收进二级展开。顶栏本身与 pinned 逻辑不动。
const FS_MORE_GROUPS: { title: string; ids: string[] }[] = [
  { title: '歌词', ids: ['desktopLyric', 'translation', 'roma', 'pinyin', 'fontSize', 'spacing', 'transSize', 'subMove', 'lyricOffset', 'colors', 'copyLine'] },
  { title: '画面', ids: ['layout', 'preset', 'decor', 'bg', 'opacity', 'pos', 'duet', 'multiLyric', 'window', 'hideChrome'] },
  { title: '工具', ids: ['volume', 'queue', 'quality', 'poster', 'climax', 'focus', 'story', 'songMemory', 'globalMode', 'minimize'] },
];
// 滑杆/双色类宽控件在网格里占整行，其余按钮三列网格。
const FS_MORE_WIDE = new Set(['volume', 'fontSize', 'spacing', 'transSize', 'lyricOffset', 'colors']);

export default function FullscreenPlayer() {
  const p = usePlayer();
  // 版式随机模式（全屏菜单开关，本次打开期间有效、重启
  // 失效，不存设置）：开时每切一首从全部版式随机抽一个
  // 只在本组件本地覆盖显示，不走 setFullscreenLayout，
  // 所以不改歌曲记忆、也不改全局版式；关掉立即恢复这首
  // 原本的版式（歌曲记忆/全局）。手动选版式或套氛围预设
  // 会自动关随机；随机开时按 L 换一个随机版式（同样不
  // 写记忆）。抽取结果按 songId 存，同一首重播不重抽。
  const [layoutRandomMode, setLayoutRandomMode] = useState(false);
  const [layoutRandomPick, setLayoutRandomPick] = useState<{ songId: string; layout: FsLayout } | null>(null);
  const layout = layoutRandomMode && layoutRandomPick
    && layoutRandomPick.songId === (p.current?.id ?? '')
    ? layoutRandomPick.layout
    : p.fullscreenLayout;
  const layoutLabelOf = (id: FsLayout) => FS_LAYOUTS.find((l) => l.id === id)?.label ?? id;
  // 装饰随机模式（captain 2026-12-15 定：随机一个/随机多个
  // 可选，装饰菜单里切）：与版式随机同口径——本次打开期间
  // 有效、重启失效、不存设置；每切一首抽一组只在本组件
  // 本地覆盖显示，不走 setFullscreenDecor，不改歌曲记忆/
  // 全局装饰，关掉立即恢复这首原本的装饰。手动勾装饰或套
  // 氛围预设会自动关随机；随机开时 Shift+D 换一组随机装饰
  // （同样不写记忆）。抽取按 songId+档位存，同一首重播不
  // 重抽，切档位为当前歌重抽。随机池不含素心，抽到必有装饰。
  const [decorRandomMode, setDecorRandomMode] = useState<'off' | DecorRandomMode>('off');
  const [decorRandomPick, setDecorRandomPick] = useState<{ songId: string; mode: DecorRandomMode; decors: FsDecor[] } | null>(null);
  const effectiveDecor = decorRandomMode !== 'off' && decorRandomPick
    && decorRandomPick.songId === (p.current?.id ?? '')
    && decorRandomPick.mode === decorRandomMode
    ? decorRandomPick.decors
    : p.fullscreenDecor;
  const decorLabelsOf = (list: readonly FsDecor[]) => list.length
    ? list.map((id) => FS_DECORS.find((d) => d.id === id)?.label ?? id).join('、')
    : '素心';
  const palette = usePalette(layout);
  // 版式切换交叉淡化（captain 批准预览，约 360ms）：旧版式
  // 背景层淡出、新版式 body 淡入。旧 body 不双挂载，避免
  // 歌词行 ref/滚动被旧树抢走；减少动画时不淡化直接切。
  const [leavingBg, setLeavingBg] = useState<string | null>(null);
  const prevLayoutRef = useRef(layout);
  const prevBgRef = useRef('');
  const leavingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (prevLayoutRef.current !== layout) {
      if (!p.reduceMotion && prevBgRef.current) {
        setLeavingBg(prevBgRef.current);
        if (leavingTimerRef.current) clearTimeout(leavingTimerRef.current);
        leavingTimerRef.current = setTimeout(() => setLeavingBg(null), 380);
      }
      prevLayoutRef.current = layout;
    }
  }, [layout, p.reduceMotion]);
  const [colors, setColors] = useState<CoverColors>({ primary: 'rgb(38,42,58)', dark: 'rgb(16,18,28)', light: 'rgb(120,124,150)' });
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [allQualities, setAllQualities] = useState<QualityOption[]>([]);
  const [coverSrc, setCoverSrc] = useState('');
  const [coverRetry, setCoverRetry] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  // 字体颜色入口：正文/高亮双色圆点，与桌面歌词同一设置同步。
  const [colorOpen, setColorOpen] = useState<'body' | 'highlight' | null>(null);
  // 背景透明度入口：顶栏滑杆，只透背景氛围层，文字保持可读。
  const [opacityOpen, setOpacityOpen] = useState(false);
  // 控件手动隐藏（captain：不要主动隐藏）：点顶栏「隐藏组件」
  // 才隐藏顶栏/封面列/底栏/律动开关，只剩歌词；隐藏后右下
  // 留「显示组件」小入口恢复。静止/移动鼠标都不自动淡出。
  const [chromeHidden, setChromeHidden] = useState(false);
  // 无边框铺满全屏切换时内容同步落定（扩屏 440ms 同步，不掉透明度透黑），
  // 减少动画时不淡。首挂不触发，只响应 windowFullscreen 变化。
  const [winFsFading, setWinFsFading] = useState(false);
  const winFsFirstRef = useRef(true);
  useEffect(() => {
    if (winFsFirstRef.current) { winFsFirstRef.current = false; return; }
    closeMenus();
    if (p.reduceMotion) return;
    setWinFsFading(true);
    const t = setTimeout(() => setWinFsFading(false), 460);
    return () => clearTimeout(t);
  }, [p.windowFullscreen, p.reduceMotion]);
  // 装饰/位置菜单（顶栏入口，互斥）。
  const [decorOpen, setDecorOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [fsBgUrl, setFsBgUrl] = useState('');
  const [bgMsg, setBgMsg] = useState('');
  const [posOpen, setPosOpen] = useState(false);
  // 播放列表入口（顶栏 ☰，与播放栏同一队列面板）：与其它
  // 顶栏菜单互斥，隐藏组件/收起全屏时一并关，不留悬空面板。
  const [queueOpen, setQueueOpen] = useState(false);
  // 氛围预设菜单（顶栏入口，互斥）。
  const [presetOpen, setPresetOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetMsg, setPresetMsg] = useState('');
  // 歌词海报菜单（队列第 1 批）：打开时定格当前句生成预览，
  // 可保存 PNG 到下载目录 / 复制图片；失败在菜单里明说。
  const [posterOpen, setPosterOpen] = useState(false);
  // 第 4 批：专注计时菜单 / 歌曲故事卡，
  // 默认都在「更多」里，可勾选留顶栏。
  const [focusOpen, setFocusOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [posterState, setPosterState] = useState<{ status: 'idle' | 'making' | 'ready'; msg: string; previewUrl: string }>(
    { status: 'idle', msg: '', previewUrl: '' },
  );
  const posterBlobRef = useRef<Blob | null>(null);
  const posterLineRef = useRef('');
  // 全屏短提示（复制一句/高潮跳结果）：几秒自动消失。
  const [fsToast, setFsToast] = useState('');
  const fsToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showFsToast = (msg: string) => {
    setFsToast(msg);
    if (fsToastTimerRef.current) clearTimeout(fsToastTimerRef.current);
    fsToastTimerRef.current = setTimeout(() => setFsToast(''), 3600);
  };
  // 版式随机抽取：开关打开或切到另一首时抽一个（排除当前
  // 显示与上一首抽到的，保证换样子）；只写本地 pick，
  // 不调 setFullscreenLayout，歌曲记忆/全局版式不动。
  useEffect(() => {
    if (!layoutRandomMode || !p.current) return;
    if (layoutRandomPick?.songId === p.current.id) return;
    const picked = pickRandomLayoutId(
      FS_LAYOUTS.map((l) => l.id),
      [layout, p.fullscreenLayout, ...(layoutRandomPick ? [layoutRandomPick.layout] : [])],
    );
    if (!picked) return;
    setLayoutRandomPick({ songId: p.current.id, layout: picked });
    if (p.fullscreen) {
      showFsToast(`版式随机：本首「${layoutLabelOf(picked)}」（不改歌曲记忆，关随机恢复原版式）`);
    }
    // 只随开关/切歌抽，layout/pick 变化不重抽。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutRandomMode, p.current?.id]);
  const toggleLayoutRandomMode = () => {
    if (layoutRandomMode) {
      setLayoutRandomMode(false);
      setLayoutRandomPick(null);
      showFsToast(`版式随机已关，恢复这首原本的版式「${layoutLabelOf(p.fullscreenLayout)}」`);
    } else {
      setLayoutRandomPick(null); // 清旧抽取，effect 立即为当前歌抽一个
      setLayoutRandomMode(true);
    }
  };
  // 装饰随机抽取：开关打开/切档位或切到另一首时抽一组
  // （避开当前显示、这首原本的与上一首抽到的整组，保证
  // 换样子）；只写本地 pick，不调 setFullscreenDecor，
  // 歌曲记忆/全局装饰不动。
  useEffect(() => {
    if (decorRandomMode === 'off' || !p.current) return;
    if (decorRandomPick?.songId === p.current.id && decorRandomPick.mode === decorRandomMode) return;
    const picked = pickRandomDecorSet(
      FS_DECORS.filter((d) => d.id !== 'plain').map((d) => d.id),
      decorRandomMode,
      [effectiveDecor, p.fullscreenDecor, ...(decorRandomPick ? [decorRandomPick.decors] : [])],
    );
    if (!picked.length) return;
    setDecorRandomPick({ songId: p.current.id, mode: decorRandomMode, decors: picked });
    if (p.fullscreen) {
      showFsToast(`装饰随机：本首「${decorLabelsOf(picked)}」（不改歌曲记忆，关随机恢复原装饰）`);
    }
    // 只随开关/档位/切歌抽，pick/effectiveDecor 变化不重抽。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decorRandomMode, p.current?.id]);
  const toggleDecorRandomMode = (next: 'off' | DecorRandomMode) => {
    if (next === 'off' || next === decorRandomMode) {
      setDecorRandomMode('off');
      setDecorRandomPick(null);
      showFsToast(`装饰随机已关，恢复这首原本的装饰「${decorLabelsOf(p.fullscreenDecor)}」`);
    } else {
      setDecorRandomPick(null); // 清旧抽取，effect 立即为当前歌抽一组
      setDecorRandomMode(next);
    }
  };
  // 全屏快捷键本地拦截（捕获阶段，先于 player 的冒泡监听）：
  // Shift+D 轮换单装饰/素心（装饰随机开时改为换一组随机
  // 装饰，不写记忆）；版式随机开时 L/Shift+L 改为
  // 换一个随机版式，避免 player 的版式轮换把随机结果写进
  // 歌曲记忆。打字目标由 inAppActionForKey 放行；随机关时
  // L 不拦截，走 player 原轮换。长按 repeat 不连发。
  useEffect(() => {
    if (!p.fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const action = inAppActionForKey(e, e.target as HTMLElement | null);
      if (action === 'decor-next') {
        e.preventDefault();
        e.stopPropagation();
        if (decorRandomMode !== 'off') {
          if (!p.current) return;
          const picked = pickRandomDecorSet(
            FS_DECORS.filter((d) => d.id !== 'plain').map((d) => d.id),
            decorRandomMode,
            [effectiveDecor],
          );
          if (!picked.length) return;
          setDecorRandomPick({ songId: p.current.id, mode: decorRandomMode, decors: picked });
          showFsToast(`装饰随机：本首「${decorLabelsOf(picked)}」（不改歌曲记忆）`);
          return;
        }
        const next = nextSingleDecor(
          p.fullscreenDecor,
          FS_DECORS.filter((d) => d.id !== 'plain').map((d) => d.id),
        );
        p.setFullscreenDecor(next);
        showFsToast(next.length
          ? `装饰：${FS_DECORS.find((d) => d.id === next[0])?.label ?? next[0]}（Shift+D 轮换，装饰菜单可多选叠加）`
          : '装饰：素心（无装饰，Shift+D 继续轮换）');
      } else if (layoutRandomMode && (action === 'layout-next' || action === 'layout-prev')) {
        e.preventDefault();
        e.stopPropagation();
        if (!p.current) return;
        const picked = pickRandomLayoutId(FS_LAYOUTS.map((l) => l.id), layout);
        if (!picked) return;
        setLayoutRandomPick({ songId: p.current.id, layout: picked });
        showFsToast(`版式随机：本首「${layoutLabelOf(picked)}」（不改歌曲记忆）`);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // showFsToast/layoutLabelOf 只用 setState 与常量表，引用变化不重挂。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fullscreen, p.fullscreenDecor, p.setFullscreenDecor, layoutRandomMode, layout, decorRandomMode, effectiveDecor, p.current?.id]);
  // 顶栏自定义：默认只留常用（音量/词/列表/版式/双色/音质），
  // 其余收进「更多」；勾选存设置 fullscreen_topbar_pinned。
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreCustomOpen, setMoreCustomOpen] = useState(false);
  const [pinned, setPinned] = useState<string[]>(FS_TOPBAR_DEFAULT_PINNED);
  useEffect(() => {
    let alive = true;
    void api.settings().then((st) => {
      if (!alive) return;
      const raw = st.fullscreen_topbar_pinned;
      const saved = typeof raw === 'string' && raw
        ? raw.split(',').filter((id) => FS_TOPBAR_IDS.includes(id)) : [];
      const ids = saved.length ? saved : FS_TOPBAR_DEFAULT_PINNED;
      // 移动译文按钮进顶栏（captain 2026-12-23 问为什么不能放
      // 工具栏）：老用户存的顶栏勾选里没有它，一次性补进顶栏
      // 并打标记，之后他在自定义里取消就尊重取消、不再补。
      if (st.fullscreen_sub_move_pinned_v1 !== '1') {
        const next = ids.includes('subMove') ? ids : [...ids, 'subMove'];
        setPinned(next);
        void api.saveSettings({
          fullscreen_topbar_pinned: next.join(','),
          fullscreen_sub_move_pinned_v1: '1',
        }).catch(() => undefined);
      } else if (saved.length) setPinned(ids);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const savePinned = (next: string[]) => {
    setPinned(next);
    void api.saveSettings({ fullscreen_topbar_pinned: next.join(',') }).catch(() => undefined);
  };
  const togglePinned = (id: string) => savePinned(
    pinned.includes(id) ? pinned.filter((x) => x !== id) : [...pinned, id],
  );
  const resetPinned = () => savePinned(FS_TOPBAR_DEFAULT_PINNED);
  // 附属行（翻译/罗马音）移动按钮（captain 2026-12-23 定：
  // 有些版式附属行挡正文，加移动按钮自己拖；随后定按钮放
  // 顶栏工具栏，不要只藏在附属行旁悬停手柄）：顶栏「移动
  // 译文」点开拖动模式，拖当前句附属行改偏移、双击复位、
  // 再点按钮退出；偏移按版式存设置
  // fullscreen_sub_offset_<layout>="x,y"，切版式各记各的。
  // 拼音是逐字注音贴正文，不单独拖。
  const [subMoveMode, setSubMoveMode] = useState(false);
  const toggleSubMoveMode = () => {
    closeMenus();
    if (!subMoveMode && !p.fullscreenLyricTranslation && !p.fullscreenLyricRoma) {
      showFsToast('先打开翻译或罗马音，再移动位置');
      return;
    }
    setSubMoveMode(!subMoveMode);
    showFsToast(subMoveMode
      ? '已退出移动译文，位置按当前版式记住了'
      : '拖动翻译/罗马音到不挡正文的位置，双击复位，再点「移动译文」退出');
  };
  const [subOffsets, setSubOffsets] = useState<Record<string, { x: number; y: number }>>({});
  useEffect(() => {
    let alive = true;
    void api.settings().then((st) => {
      if (!alive) return;
      const next: Record<string, { x: number; y: number }> = {};
      for (const [k, v] of Object.entries(st)) {
        if (!k.startsWith('fullscreen_sub_offset_') || typeof v !== 'string') continue;
        const [x, y] = v.split(',').map(Number);
        if (Number.isFinite(x) && Number.isFinite(y)) next[k.slice(23)] = { x, y };
      }
      if (Object.keys(next).length) setSubOffsets(next);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const saveSubOffset = (id: string, off: { x: number; y: number }) => {
    setSubOffsets((prev) => ({ ...prev, [id]: off }));
    void api.saveSettings({ [`fullscreen_sub_offset_${id}`]: `${Math.round(off.x)},${Math.round(off.y)}` }).catch(() => undefined);
  };
  const startSubDrag = (e: ReactPointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const id = layout; const start = subOffsets[id] ?? { x: 0, y: 0 };
    const sx = e.clientX; const sy = e.clientY;
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    const move = (ev: PointerEvent) => setSubOffsets((prev) => ({
      ...prev, [id]: { x: clamp(start.x + ev.clientX - sx, 600), y: clamp(start.y + ev.clientY - sy, 400) },
    }));
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveSubOffset(id, { x: clamp(start.x + ev.clientX - sx, 600), y: clamp(start.y + ev.clientY - sy, 400) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const closeMenus = (keepMore = false) => { setMenuOpen(false); setColorOpen(null); setOpacityOpen(false); setDecorOpen(false); setPosOpen(false); setBgOpen(false); setQueueOpen(false); setPresetOpen(false); setPosterOpen(false); setFocusOpen(false); setStoryOpen(false); if (!keepMore) { setMoreOpen(false); setMoreCustomOpen(false); } };
  // 「显示组件」按钮自动隐藏：控件隐藏后静止 3 秒淡出，
  // 鼠标移动唤醒淡入（captain 定版；控件本身仍手动隐藏）。
  const [restoreVisible, setRestoreVisible] = useState(true);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeRestore = () => {
    setRestoreVisible(true);
    if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = setTimeout(() => setRestoreVisible(false), 3000);
  };
  useEffect(() => {
    if (chromeHidden) wakeRestore();
    else if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chromeHidden]);
  // 全屏鼠标静止 3 秒藏光标（captain 2026-12-15 定）：只藏
  // 光标不藏组件；菜单开着不藏，动一下立即回来。
  const [cursorHidden, setCursorHidden] = useState(false);
  const cursorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anyMenuOpen = menuOpen || moreOpen || queueOpen || decorOpen || bgOpen || posOpen
    || presetOpen || posterOpen || focusOpen || storyOpen || !!colorOpen || opacityOpen;
  const wakeCursor = () => {
    setCursorHidden(false);
    if (cursorTimerRef.current) clearTimeout(cursorTimerRef.current);
    const movedAt = Date.now();
    cursorTimerRef.current = setTimeout(() => {
      if (fsCursorShouldHide(movedAt, Date.now(), false)) setCursorHidden(true);
    }, FS_CURSOR_HIDE_MS);
  };
  useEffect(() => {
    if (!p.fullscreen || anyMenuOpen) {
      setCursorHidden(false);
      if (cursorTimerRef.current) clearTimeout(cursorTimerRef.current);
      return;
    }
    wakeCursor();
    return () => { if (cursorTimerRef.current) clearTimeout(cursorTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fullscreen, anyMenuOpen]);
  useEffect(() => {
    if (p.fullscreen) setChromeHidden(false);
    else setSubMoveMode(false);
    // 进出歌词页把所有菜单关干净：组件常驻挂载（退出只
    // return null），菜单开着时点「收起」/Esc 退出，状态
    // 还留着，再进来全屏 overlay 盖住控制区，首次点上下
    // 首只关菜单不切歌（captain 实报首次点击失灵）。
    closeMenus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fullscreen]);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const fsRootRef = useRef<HTMLDivElement>(null);
  const wheelDataRef = useRef({ lines: [] as LyricLine[], offsetMs: 0, volume: 0.8 });
  wheelDataRef.current = {
    lines: p.lyric?.lines ?? [],
    offsetMs: p.lyricTimeOffsetMs,
    volume: p.volume,
  };
  const wheelAction = p.fullscreenWheelAction;
  useEffect(() => {
    if (!p.fullscreen || wheelAction === 'off') return;
    const el = fsRootRef.current;
    if (!el) return;
    // 触控板小步进累积满一格（约 100px）再动作，同音量滚轮。
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.fs-layout-menu, .fs-queue-panel, .volume-control, input, select, textarea')) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      acc += e.deltaY * unit;
      while (Math.abs(acc) >= 100) {
        const step = acc > 0 ? 100 : -100;
        acc -= step;
        const data = wheelDataRef.current;
        if (wheelAction === 'volume') {
          const next = volumeAfterWheel(data.volume, step);
          wheelDataRef.current = { ...data, volume: next };
          p.setVolume(next);
        } else {
          const targetSec = wheelLineSeekTargetSec(
            data.lines, p.getMediaTimeMs(), data.offsetMs, step,
          );
          if (targetSec !== null) p.seek(targetSec);
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // p 的方法引用稳定（useCallback），只随开关/动作重挂。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fullscreen, wheelAction]);
  // 平滑填充时钟：rAF 每帧直读 audio.currentTime（getMediaTimeMs），
  // 不用墙钟插值——旧插值在 Hi-Res 卡顿时 audio 时间冻结、
  // 墙钟继续跑，锚点偏差 0.4s 才纠偏，填充抢跑覆盖完
  // （captain 实报）。直读则暂停/卡顿/seek 全同步冻结或跳变。
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!p.fullscreen) return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - last < 33) return;
      last = t;
      setTick(t);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p.fullscreen]);

  void tick;
  // 歌词时间偏移（第 2 批）：显示时间 = 媒体时间 + 偏移，
  // 选行/逐字填充/点行跳转同一口径；音频进度不动。
  const tMs = effectiveLyricTimeMs(p.getMediaTimeMs(), p.lyricTimeOffsetMs);

  useEffect(() => {
    setCoverRetry(0);
    if (!p.current?.cover) {
      setCoverSrc('');
      return;
    }
    let alive = true;
    void api.coverUrl(p.current.cover).then((u) => {
      if (!alive) return;
      setCoverSrc(u);
      void extractCoverColors(u).then((c) => { if (alive) setColors(c); });
    });
    return () => { alive = false; };
  }, [p.current?.cover]);

  // 封面加载失败重试 2 次，仍失败清掉显占位，不留破图。
  const onCoverError = () => {
    if (coverRetry >= 2) { setCoverSrc(''); return; }
    const next = coverRetry + 1;
    setCoverRetry(next);
    window.setTimeout(() => {
      setCoverSrc((u) => (u ? `${u.split('&retry=')[0]}&retry=${next}` : u));
    }, 600 * next);
  };

  useEffect(() => {
    if (!p.fullscreenBgEnabled || !p.fullscreenBgType) { setFsBgUrl(''); return; }
    let alive = true;
    void api.fullscreenBackgroundUrl(p.fullscreenBgTick, p.fullscreenBgFile).then((u) => { if (alive) setFsBgUrl(u); });
    return () => { alive = false; };
  }, [p.fullscreenBgEnabled, p.fullscreenBgType, p.fullscreenBgTick, p.fullscreenBgFile]);

  useEffect(() => {
    // 档位下拉列全档位表（all），理由同前：available 会藏档位。
    void api.qualities().then((q) => { setQualities(q.all); setAllQualities(q.all); }).catch(() => undefined);
  }, []);

  // 切歌后旧海报作废：不然保存时文件名是新歌、海报是旧歌。
  useEffect(() => {
    posterBlobRef.current = null;
    setPosterOpen(false);
    setPosterState((st) => {
      if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
      return { status: 'idle', msg: '', previewUrl: '' };
    });
  }, [p.current?.id]);

  const lines = p.lyric?.lines ?? [];
  const activeIdx = activeLineIndex(lines, tMs);
  const resolvedOpt = allQualities.find((q) => q.value === p.qualityResolved);
  const qualityText = !p.qualityResolved ? '' : qualityLabel(p.qualityResolved);
  const selectedQuality = normalizeQuality(p.quality);
  const qualityOptions = qualities.some((q) => q.value === selectedQuality) || selectedQuality === 'auto'
    ? qualities
    : [...qualities, allQualities.find((q) => q.value === selectedQuality) ?? { value: selectedQuality, label: selectedQuality, format: '' }];

  const columnLayout = layout === 'ambience' || layout === 'petals' || layout === 'vinyl' || layout === 'minimal';
  // 打开全屏立马定位当前行（captain 实报不会立马跳）：组件常驻
  // 不卸载、关闭只 return null，旧 effect 依赖没有 fullscreen，
  // 打开时当前行没变就不触发，歌词列停在顶部，要等唱到下一行
  // 才从顶部慢慢滑过去。改 useLayoutEffect 绘制前定位（不闪
  // 顶部行），依赖带 fullscreen/歌曲：刚打开、切版式、换歌、
  // 大跳行（seek）都瞬时定位，正常逐行推进才平滑滚动。
  const fsScrollKeyRef = useRef<string | null>(null);
  const fsLastActiveRef = useRef(-1);
  useLayoutEffect(() => {
    if (!p.fullscreen) {
      fsScrollKeyRef.current = null;
      fsLastActiveRef.current = -1;
      return;
    }
    if (!columnLayout || activeIdx < 0) return;
    const el = lineRefs.current.get(activeIdx);
    if (!el) return;
    const key = `${p.current?.id ?? ''}|${layout}`;
    const firstPosition = fsScrollKeyRef.current !== key;
    const bigJump = Math.abs(activeIdx - fsLastActiveRef.current) > 3;
    const instant = p.reduceMotion || firstPosition || bigJump;
    el.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'center' });
    fsScrollKeyRef.current = key;
    fsLastActiveRef.current = activeIdx;
    if (firstPosition && !p.reduceMotion) {
      // 窗口扩屏动画 360ms 期间视口高度在变，居中位置会漂；
      // 动画结束后按最终尺寸再瞬时居中一次（期间换歌/切版式
      // 则 key 已变，不抢定位；逐行推进的平滑滚动不受影响）。
      const t = window.setTimeout(() => {
        if (fsScrollKeyRef.current !== key) return;
        lineRefs.current.get(fsLastActiveRef.current)
          ?.scrollIntoView({ behavior: 'auto', block: 'center' });
      }, 400);
      return () => window.clearTimeout(t);
    }
  }, [p.fullscreen, p.current?.id, activeIdx, columnLayout, layout, p.reduceMotion]);

  if (!p.fullscreen || !p.current) return null;
  const song = p.current;
  // 专辑名可能为空（captain 实报《阴天快乐》显「专辑《》」）：
  // 空/纯空白时全屏各处只显歌手，不拼空书名号和尾随分隔点。
  const albumName = song.album?.trim() ?? '';
  const fav = p.favorites.has(song.id);
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : undefined;
  const nextLine = activeIdx >= 0 ? lines[activeIdx + 1] : lines[0];
  const prevLine = activeIdx > 0 ? lines[activeIdx - 1] : undefined;

  const subFor = (line: LyricLine, draggable = true) => {
    const roma = p.fullscreenLyricRoma && line.roma;
    const trans = p.fullscreenLyricTranslation && line.translation;
    if (!roma && !trans) return null;
    const off = subOffsets[layout] ?? { x: 0, y: 0 };
    const movable = draggable && subMoveMode;
    return (
      <div
        className={`fs-sub-wrap${movable ? ' fs-sub-move' : ''}`}
        style={(off.x || off.y) ? { transform: `translate(${off.x}px, ${off.y}px)` } : undefined}
        title={movable ? '拖动翻译/罗马音位置（双击复位）' : undefined}
        onPointerDown={movable ? startSubDrag : undefined}
        onDoubleClick={movable ? (e) => { e.preventDefault(); e.stopPropagation(); saveSubOffset(layout, { x: 0, y: 0 }); } : undefined}
        onClick={movable ? (e) => e.stopPropagation() : undefined}
      >
        {roma && <div className="lyric-sub">{line.roma}</div>}
        {trans && <div className="lyric-sub">{line.translation}</div>}
        {movable && (
          <button type="button" className="fs-sub-drag" title="拖动翻译/罗马音位置（双击复位）"
            aria-label="拖动翻译位置"
            onPointerDown={startSubDrag}
            onDoubleClick={(e) => { e.preventDefault(); e.stopPropagation(); saveSubOffset(layout, { x: 0, y: 0 }); }}
            onClick={(e) => e.stopPropagation()}>⠿</button>
        )}
      </div>
    );
  };

  // 合唱分色（默认关）：当前行高亮色按声部/交替取色，
  // 下一行预告用它自己的声部色；关时 palette 原样。
  const duetColorOf = (index: number, line?: LyricLine) => (
    p.duetMode && line ? duetLineColor(index, line.voice, palette.accent) : undefined
  );
  const paletteFor = (index: number, line?: LyricLine): Palette => {
    const c = duetColorOf(index, line);
    return c ? { ...palette, accent: c } : palette;
  };
  const duetDim = (index: number, line?: LyricLine) => {
    const c = duetColorOf(index, line);
    return c ? `color-mix(in srgb, ${c} 62%, transparent)` : undefined;
  };
  // 点行跳转扣偏移：跳过去有效歌词时间正好到该句开头。
  const seekLine = (line: LyricLine) => p.seek(
    Math.max(0, (line.start - p.lyricTimeOffsetMs) / 1000),
  );

  // 长句 fit（captain 实报英文长句贴边）：大字单行版式按
  // canvas 真实测宽 + 用户字距/字号缩放算缩放，左右留约
  // 4% 边距；短句返回 undefined 走 CSS 定版字号零变化。
  // 超长句缩到 minScale 封底后仍按原样换行，不缩成蚂蚁字。
  const fsW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const fsFitStyle = (
    text: string, clampMin: number, clampVw: number, clampMax: number,
    weight: number, availablePx: number, extraEm = 0, minScale = 0.45,
    fontFamily?: string,
  ): CSSProperties | undefined => {
    const basePx = Math.min(Math.max(clampMin, (clampVw / 100) * fsW), clampMax)
      * (p.fullscreenLyricFontScale / 100);
    const scale = fsFitScale(
      text, basePx, availablePx,
      fsCanvasTextMeasurer(fontFamily ?? dlFontFamily(p.fullscreenLyricStyle.font), weight),
      { letterSpacingEm: p.fullscreenLyricStyle.letterSpacing / 100, extraEm, minScale },
    );
    return scale < 1 ? { fontSize: `${(basePx * scale).toFixed(1)}px` } : undefined;
  };

  const controls = (
    <div className="fs-controls">
      <button className={`icon-btn light ${fav ? 'active' : ''}`} onClick={() => p.toggleFavorite(song)} title="收藏">
        {fav ? '♥' : '♡'}
      </button>
      <button
        className={`icon-btn light ${p.shuffle ? 'active' : ''}`}
        onClick={() => p.toggleShuffle()}
        title={p.shuffle ? '随机播放：开' : '随机播放：关'}
        aria-label="随机播放"
      >
        <ShuffleIcon />
      </button>
      <button className="icon-btn light" {...pressHandlers(() => void p.prev())} title="上一首">⏮</button>
      <PlayPauseButton big playing={p.playing} loading={p.loading} onClick={p.togglePlay} />
      <button className="icon-btn light" {...pressHandlers(() => void p.next())} title="下一首">⏭</button>
      <button className={`icon-btn light ${p.repeat !== 'off' ? 'active' : ''}`} onClick={p.cycleRepeat} title={p.repeat === 'one' ? '单曲循环' : p.repeat === 'all' ? '列表循环' : '顺序播放'} aria-label="循环模式">
        <RepeatIcon mode={p.repeat} />
      </button>
    </div>
  );
  const progress = (
    <div className="fs-progress">
      <ProgressBar
        currentTime={p.currentTime} duration={p.duration}
        lyricLines={p.lyric?.lines} onSeek={p.seek}
      />
    </div>
  );
  const meta = (
    <div className="fs-meta">
      <h1
        className="fs-song-name"
        title="歌曲故事卡：作词/作曲/编曲/专辑/年份"
        onClick={() => setStoryOpen(true)}
      >
        {song.name}
      </h1>
      <p>{song.artist}{albumName ? ` · ${albumName}` : ''}</p>
    </div>
  );
  const coverImg = (cls: string) => (coverSrc
    ? <img src={coverSrc} alt="" className={cls} onError={onCoverError} />
    : <div className={`${cls} placeholder`}>♪</div>);

  const minimal650Font = layout === 'minimal' && p.fullscreenLyricStyle.font === 'dengxian';
  const minimalCustom = fsCustomColors(p.fullscreenLyricStyle);
  const vinyl649Font = layout === 'vinyl' && p.fullscreenLyricStyle.font === 'dengxian';
  const vinylCustom = fsCustomColors(p.fullscreenLyricStyle);
  const mist665Font = layout === 'ambience' && p.fullscreenLyricStyle.font === 'dengxian';
  const mistCustom = fsCustomColors(p.fullscreenLyricStyle);
  const petalsCustom = fsCustomColors(p.fullscreenLyricStyle);
  const lyricsColumn = (cls: string) => (
    <div className={`fs-lyrics ${cls}${layout === 'minimal' && minimal650Font ? ' fs-minimal-650-font' : ''}${vinyl649Font ? ' fs-vinyl-649-font' : ''}${mist665Font ? ' fs-mist-665-font' : ''}`}>
      {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
      {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
      {lines.map((line, i) => {
        const isActive = i === activeIdx;
        const dist = Math.abs(i - activeIdx);
        return (
          <div
            key={i}
            ref={(el) => { if (el) lineRefs.current.set(i, el); else lineRefs.current.delete(i); }}
            className="fs-line-wrap"
            style={layout === 'minimal' && !isActive ? { opacity: i < activeIdx ? Math.max(0.26, 0.34 - (dist - 1) * 0.04) : dist === 1 ? 0.58 : Math.max(0.18, 0.26 - (dist - 2) * 0.04) } : undefined}
          >
            <SmoothLine
              line={line} tMs={tMs} active={isActive} palette={paletteFor(i, line)}
              color={isActive ? undefined : duetDim(i, line) ?? (layout === 'minimal' ? (minimalCustom.body ? palette.body : '#eef1f6') : layout === 'vinyl' ? (vinylCustom.body ? palette.body : 'rgba(220,242,255,.55)') : layout === 'ambience' ? (mistCustom.body ? palette.body : 'rgba(196,210,220,.62)') : layout === 'petals' ? (petalsCustom.body ? palette.body : 'rgba(255,240,246,.55)') : undefined)}
              plainWhite={layout === 'minimal' && isActive}
              iceBlue={layout === 'vinyl' && isActive}
              deepMist={layout === 'ambience' && isActive}
              sakura={layout === 'petals' && isActive}
              className={`lyric-line ${isActive ? 'active' : ''}`}
              onClick={() => seekLine(line)}
              sub={subFor(line, isActive)}
            />
          </div>
        );
      })}
      <div className="lyric-spacer" />
    </div>
  );

  const bottomBar = (
    <div className="fs-bottombar fs-chrome">
      {controls}
      <div className="fs-bottombar-progress">{progress}</div>
    </div>
  );
  // 律动条开关（七版式通用）：关时保留同高占位，布局不跳。
  const spectrum = () => (p.fullscreenSpectrum
    ? <Spectrum playing={p.playing && !p.reduceMotion} palette={palette} />
    : <div className="fs-spectrum fs-spectrum-off" aria-hidden="true" />);

  let body: ReactNode = null;
  if (layout === 'ambience') {
    // 665 朦胧深邃：全屏雾花画布铺底，左封面列收小，
    // 歌词列居中；上下安全边距防裁（CSS .fs-body-mist）。
    body = (
      <>
        <div className="fs-body fs-body-mist">
          <div className="fs-cover-col fs-mist-col fs-chrome">
            {coverImg('fs-cover fs-cover-sm')}
            {meta}
            {controls}
            {progress}
          </div>
          {lyricsColumn('fs-lyrics-mist')}
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'petals') {
    body = (
      <>
        <div className="fs-body">
          <div className="fs-cover-col fs-chrome">
            {coverImg('fs-cover')}
            {meta}
            {controls}
            {progress}
          </div>
          {lyricsColumn('')}
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'vinyl') {
    body = (
      <>
        <div className="fs-body">
          <div className="fs-cover-col fs-vinyl-col fs-chrome">
            <div className="fs-vinyl-wrap">
              <div className={`fs-vinyl ${p.playing ? 'spinning' : ''}`}>
                {coverSrc
                  ? <img src={coverSrc} alt="" className="fs-vinyl-center" onError={onCoverError} />
                  : <div className="fs-vinyl-center placeholder">♪</div>}
                <span className="fs-vinyl-hole" />
              </div>
              <div className={`fs-tonearm ${p.playing ? 'on' : ''}`} aria-hidden="true">
                <span className="fs-tonearm-pivot" />
                <span className="fs-tonearm-arm" />
              </div>
            </div>
            {meta}
            {controls}
            {progress}
          </div>
          {lyricsColumn('fs-lyrics-vinyl')}
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'bigline') {
    // 648A 珍珠白虹彩：默认等线时当前句楷体、歌手/下一句
    // 宋体（fs-bigline-648-font），用户自选字体不覆盖；结构
    // 歌手行+当前大字+下一句+左下封面不变。
    const big648Font = p.fullscreenLyricStyle.font === 'dengxian';
    const bigCustom = fsCustomColors(p.fullscreenLyricStyle);
    body = (
      <>
        <div className={`fs-bigline${big648Font ? ' fs-bigline-648-font' : ''}`}>
          <p className="fs-bigline-artist" style={{ color: bigCustom.body ? palette.body : 'rgba(240,243,255,.85)' }}>{song.artist} · {song.name}</p>
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {activeLine && (
            <SmoothLine
              line={activeLine} tMs={tMs} active pearl palette={paletteFor(activeIdx, activeLine)}
              className="fs-bigline-current"
              style={fsFitStyle(activeLine.text, 38, 6, 68, 600, Math.min(fsW * 0.92, fsW - 128), 0.03, 0.45, big648Font ? '"KaiTi", "STKaiti", "Kaiti SC", serif' : undefined)}
              onClick={() => seekLine(activeLine)}
              sub={subFor(activeLine)}
            />
          )}
          {nextLine && (
            <div className="fs-bigline-next" style={{ color: duetColorOf(activeIdx + 1, nextLine) ?? (bigCustom.body ? palette.body : 'rgba(240,243,255,.9)'), ...fsFitStyle(nextLine.text, 18, 2.4, 26, 600, Math.min(fsW * 0.92, fsW - 128), 0.08, 0.45, big648Font ? '"Songti SC", "STSong", "SimSun", serif' : undefined) }} onClick={() => seekLine(nextLine)}>
              {nextLine.text}
            </div>
          )}
          <div className="fs-bigline-foot fs-chrome">
            {coverImg('fs-mini-cover')}
            <div className="fs-meta sm"><h1>{song.name}</h1><p>{song.artist}{albumName ? ` · ${albumName}` : ''}</p></div>
          </div>
        </div>
        {bottomBar}
      </>
    );
  } else if (layout === 'vertical') {
    // 102 定版：左译文小列（字母正立竖排）/ 中原文主列 /
    // 右下一句，原文与下一句间截图同款渐变细竖线；译文
    // 同步填充覆盖唱到处。角标/尘埃/配色/律动原样不变。
    // 翻译开关关 = 译文列不渲染（罗马音也不顶替译文列，
    // captain 实报关了还显示）；罗马音只在横排附属行显示。
    const translationText = (p.fullscreenLyricTranslation && activeLine?.translation) || '';
    const translationChars = verticalTranslationChars(translationText);
    const nextChars = nextLine ? [...nextLine.text] : [];
    const activeWord = activeLine ? activeWordIndex(activeLine, tMs) : -1;
    const charStates: { ch: string; state: 'sung' | 'current' | 'todo'; start: number; end: number }[] = [];
    if (activeLine) {
      const words = activeLine.words.length
        ? activeLine.words
        : [{ start: activeLine.start, end: activeLine.end, text: activeLine.text }];
      words.forEach((w, wi) => {
        const cs = [...w.text];
        const curCi = wi === activeWord && tMs < w.end
          ? Math.min(cs.length - 1, Math.floor(((tMs - w.start) / Math.max(1, w.end - w.start)) * cs.length))
          : -1;
        cs.forEach((ch, ci) => {
          const start = w.start + ((w.end - w.start) * ci) / Math.max(1, cs.length);
          const end = w.start + ((w.end - w.start) * (ci + 1)) / Math.max(1, cs.length);
          const state = wi < activeWord || (wi === activeWord && tMs >= w.end) || (wi === activeWord && ci < curCi)
            ? 'sung'
            : ci === curCi ? 'current' : 'todo';
          charStates.push({ ch, state, start, end });
        });
      });
    }
    const mainCount = Math.max(1, charStates.length);
    const spacingEm = p.fullscreenLyricStyle.letterSpacing / 100;
    // 整列装进可用高度（captain 纠正：遮字是竖列上下端被
    // 画面/控件裁掉；2026-12-16 截图底部仍裁）：可用高按
    // 可视高（visualViewport，任务栏占位时比 innerHeight
    // 小）算，扣顶栏 84px + 底边 150px（律动条 46px+
    // 律动开关/自动隐藏任务栏唤出区，与有底栏版式
    // padding-bottom 同口径，旧只扣 84 底部字落进任务栏
    // 区被裁）+ fs-vertical 上下 padding 5vh + 16px 余量，
    // 再与旧 72vh 预算取小保大屏定版观感；歌词上下偏移
    // 时预算再扣 2×|偏移|，移了也不顶控件。
    // extraEm 计入译文/下一句 padding-top .7em、原文角标
    // 与当前字放大占高；下一句字槽按真实行高+字距
    // 1.15+.55+spacing=1.70+spacing（旧 1.55 少算 .15/字，
    // 长下一句必然超高上下裁）。
    const fsH = typeof window !== 'undefined'
      ? Math.min(window.innerHeight, window.visualViewport?.height || window.innerHeight)
      : 1080;
    const vAvailPx = Math.max(120, Math.min(
      fsH * 0.72,
      fsH - 84 - 150 - fsH * 0.05 - 16 - Math.abs(p.fullscreenLyricOffset.y) * 2,
    ));
    // B 版保底跟唱滚动（captain 选）：长句字号保底中文
    // 34/英文 30（1080p 基准按屏高换算），列超可用高随
    // 演唱进度滚动当前字居中；短句与旧版一致不滚动。
    const mainSlotEm = Math.max(1.2, 1.55 + spacingEm);
    const curCharIdx = charStates.findIndex((c) => c.state === 'current');
    const sungCount = charStates.filter((c) => c.state === 'sung').length;
    const progressIndex = curCharIdx >= 0
      ? curCharIdx + fsCharFillFrac(tMs, charStates[curCharIdx].start, charStates[curCharIdx].end)
      : Math.min(mainCount - 1, sungCount);
    const vScroll = fsVerticalScrollLayout({
      charCount: mainCount, slotEm: mainSlotEm, availablePx: vAvailPx,
      screenHeightPx: fsH, latin: fsVerticalIsLatin(activeLine?.text ?? ''),
      capPx: 50 * p.fullscreenLyricFontScale / 100, progressIndex,
    });
    const mainFont = `${vScroll.fontPx.toFixed(1)}px`;
    // 译文字号 captain 可调（设置页/顶栏步进），长译文按
    // 列高再缩不溢出；下一句字号保持原 24px 上限不变。
    // 两列都不大于主列（旧长句主列缩小时译文反比主列大）。
    const transCount = Math.max(1, translationChars.length);
    const transFont = `${Math.min(p.fullscreenLyricTranslationFontSize, vScroll.fontPx, fsVerticalFontPx(transCount, 1.67, vAvailPx, 0.7)).toFixed(1)}px`;
    const nextCount = Math.max(1, nextChars.length);
    const nextFont = `${Math.min(24 * p.fullscreenLyricFontScale / 100, vScroll.fontPx, fsVerticalFontPx(nextCount, Math.max(1.3, 1.7 + spacingEm), vAvailPx, 0.7)).toFixed(1)}px`;
    // 译文填充与原文同步：整行时长均分到译文字符，
    // 唱到哪覆盖到哪（同原文双层 clip+mask 羽化）。
    const transSpan = activeLine ? Math.max(1, activeLine.end - activeLine.start) : 1;
    // 640 字质感：全屏字体为默认等线时原文楷体、译文/下一句
    // 宋体（fs-v640-font）；用户自选字体不覆盖。填充/角标统一
    // 走 palette.accent：未自选是版式定版纯白（captain 拍板
    // 字要白），自选才覆盖，与顶栏高亮圆点同一来源。
    const v640Font = p.fullscreenLyricStyle.font === 'dengxian';
    const vFill = palette.accent;
    body = (
      <>
        <div className="fs-body fs-vertical-body">
          <div className="fs-cover-col fs-vertical-cover-col fs-chrome">
            {coverImg('fs-cover')}
            {meta}
            {controls}
            {progress}
          </div>
          <div className={`fs-vertical${v640Font ? ' fs-v640-font' : ''}`}>
            <SilverDust playing={p.playing && !p.reduceMotion} />
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {translationChars.length > 0 && (
              <div className="fs-vcol translation" style={{ fontSize: transFont }}>
                {translationChars.map((ch, i) => {
                  if (ch === ' ') return <span key={i} className="fs-vtrans-gap" aria-hidden="true" />;
                  const start = (activeLine?.start ?? 0) + (transSpan * i) / transCount;
                  const end = (activeLine?.start ?? 0) + (transSpan * (i + 1)) / transCount;
                  const clip = fsFillClip(fsCharFillFrac(tMs, start, end), 'y', 14);
                  return (
                    <span key={i} className={`fs-vchar fs-vtrans-char${tMs >= start ? ' on' : ''}`} style={{ color: palette.body }}>
                      {ch}
                      <span
                        className="fs-vchar-top"
                        aria-hidden="true"
                        style={{
                          color: vFill,
                          clipPath: clip.clipPath,
                          WebkitMaskImage: clip.maskImage,
                          maskImage: clip.maskImage,
                        } as CSSProperties}
                      >
                        {ch}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
            {activeLine && (
              <div
                className={`fs-vcol lead${vScroll.scrolling ? ' fs-vscroll' : ''}`}
                style={vScroll.scrolling
                  ? { fontSize: mainFont, height: vAvailPx }
                  : { fontSize: mainFont }}
                onClick={() => seekLine(activeLine)}
              >
                <div
                  className="fs-vcol-inner"
                  style={vScroll.scrolling
                    ? { transform: `translateY(${vScroll.offsetPx.toFixed(1)}px)` }
                    : undefined}
                >
                {charStates.map((c, i) => {
                  const clip = fsFillClip(fsCharFillFrac(tMs, c.start, c.end), 'y', 14);
                  const fill = duetColorOf(activeIdx, activeLine) ?? vFill;
                  // 644B 渐变柔光无阴影：当前字顶层字身渐变填充
                  // 缓慢流动，不用 text-shadow。默认白字走预览原画
                  // 白→冰蓝；自选/合唱色走白→该色→白，跟着变。
                  const vGrad = c.state === 'current'
                    ? (['#fff', '#ffffff', 'white'].includes(fill.toLowerCase())
                      ? 'linear-gradient(160deg,#ffffff 18%,#eaf6ff 42%,#a9d4ff 68%,#ffffff 92%)'
                      : `linear-gradient(160deg,#ffffff 18%,${fill} 55%,#ffffff 92%)`)
                    : undefined;
                  return (
                    <span
                      key={i}
                      className={`fs-vchar ${c.state}`}
                      style={{
                        color: palette.body,
                      }}
                    >
                      {c.ch}
                      <span
                        className="fs-vchar-top"
                        aria-hidden="true"
                        style={{
                          color: vGrad ? 'transparent' : fill,
                          backgroundImage: vGrad,
                          clipPath: clip.clipPath,
                          WebkitMaskImage: clip.maskImage,
                          maskImage: clip.maskImage,
                        } as CSSProperties}
                      >
                        {c.ch}
                      </span>
                      {c.state === 'current' && (
                        <span className="fs-vbadge" style={{ color: fill }}><BadgeMoon /></span>
                      )}
                    </span>
                  );
                })}
                </div>
              </div>
            )}
            {nextChars.length > 0 && (
              <div className="fs-vcol next" style={{ fontSize: nextFont, color: duetColorOf(activeIdx + 1, nextLine) }}>
                {nextChars.map((ch, i) => <span key={i}>{ch}</span>)}
              </div>
            )}
          </div>
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'karaoke') {
    // 143 电影片尾滚动（captain 定，替换旧卡拉OK）：胶片
    // 齿孔两侧滚动、暖色中心光晕、左右演唱/专辑字幕、
    // 当前句金色逐字填充，当前歌词下无横条。
    const sideLines = [lines[activeIdx - 2], prevLine, null, nextLine, lines[activeIdx + 2]];
    body = (
      <>
        <div className={`fs-karaoke fs-film ${p.playing ? 'playing' : ''}`}>
          {(['left', 'right'] as const).map((side) => (
            <div key={side} className={`fs-film-holes ${side}`} aria-hidden="true">
              <div className="fs-film-holes-track">
                {Array.from({ length: 18 }, (_, i) => <span key={i} />)}
              </div>
            </div>
          ))}
          <div className="fs-film-credit left"><span>歌名</span><strong>{song.name}</strong><span>演唱</span><strong>{song.artist}</strong></div>
          {albumName && <div className="fs-film-credit right"><span>专辑</span><strong>{albumName}</strong></div>}
          <div className="fs-film-lines">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && sideLines.map((line, i) => {
              if (i === 2) {
                const cur = activeLine ?? nextLine;
                return cur ? (
                  <SmoothLine
                    key="current"
                    line={cur} tMs={tMs} active={!!activeLine}
                    palette={paletteFor(activeLine ? activeIdx : 0, cur)}
                    className="fs-film-current"
                    style={fsFitStyle(cur.text, 42, 6.4, 78, 800, (fsW - 96) * 0.84)}
                    onClick={() => seekLine(cur)}
                    sub={subFor(cur)}
                  />
                ) : <div key="current" className="fs-film-current empty" aria-hidden="true" />;
              }
              return line ? (
                <div
                  key={i}
                  className={`fs-film-side ${Math.abs(i - 2) === 2 ? 'far' : ''}`}
                  style={{
                    color: i > 2 ? duetColorOf(activeIdx + (i - 2), line) : duetDim(activeIdx + (i - 2), line),
                    ...fsFitStyle(line.text, Math.abs(i - 2) === 2 ? 17 : 19, Math.abs(i - 2) === 2 ? 2.5 : 2.9, Math.abs(i - 2) === 2 ? 29 : 34, 600, (fsW - 96) * 0.84),
                  }}
                  onClick={() => seekLine(line)}
                >
                  {line.text}
                </div>
              ) : <div key={i} className="fs-film-side empty" aria-hidden="true" />;
            })}
          </div>
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'wordsea') {
    // 172 字海漫游：整首歌词铺成文章墙缓移，当前句中央
    // 放大金色逐字填充，上下句清晰，底部控件区压暗。
    // fit 可用宽须扣中央容器左右 padding 共 108px（旧公式
    // 多算 108，captain 实报 freeze 末字 e 被挤掉）。
    const wall = lines.map((l) => l.text).filter(Boolean);
    body = (
      <>
        <div className={`fs-wordsea ${p.playing ? 'playing' : ''}`}>
          <div className="fs-wordsea-wall" aria-hidden="true">
            {wall.length > 0 && Array.from({ length: 13 }, (_, r) => (
              <div key={r} className="fs-wordsea-row" style={{ animationDuration: `${46 + (r % 5) * 9}s` }}>
                {Array.from({ length: 6 }, (_, k) => (
                  <span key={k}>{wall[(r * 3 + k) % wall.length]}</span>
                ))}
              </div>
            ))}
          </div>
          <div className="fs-wordsea-center">
            {prevLine && <div className="fs-wordsea-side" style={{ color: duetDim(activeIdx - 1, prevLine), ...fsFitStyle(prevLine.text, 17, 2.3, 26, 600, (fsW - 96) * 0.92 - 108) }} onClick={() => seekLine(prevLine)}>{prevLine.text}</div>}
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {activeLine && (
              <SmoothLine
                line={activeLine} tMs={tMs} active palette={paletteFor(activeIdx, activeLine)}
                className="fs-wordsea-current"
                style={fsFitStyle(activeLine.text, 40, 6.2, 74, 800, (fsW - 96) * 0.92 - 108)}
                onClick={() => seekLine(activeLine)}
                sub={subFor(activeLine)}
              />
            )}
            {nextLine && <div className="fs-wordsea-side" style={{ color: duetColorOf(activeIdx + 1, nextLine), ...fsFitStyle(nextLine.text, 17, 2.3, 26, 600, (fsW - 96) * 0.92 - 108) }} onClick={() => seekLine(nextLine)}>{nextLine.text}</div>}
          </div>
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'bubble') {
    // 568 浮生若梦·聊天气泡群唱（captain 定）：一句一气泡
    // 左右随机接唱，头像圆圈放本句唱得最久的重音字，气泡
    // 外侧旁标该句开始时间 mm:ss，逐字点亮（未唱淡白、唱
    // 过白亮高亮），旧气泡上滚淡出，同屏最近 5 句。
    const center = activeIdx >= 0 ? activeIdx : 0;
    // 长句自适应：全长句时收可见句数+缩字号，当前句不被挤裁。
    const bubbleFit = fsBubbleFit(lines.slice(Math.max(0, center - 4), center + 1).map((l) => [...l.text].length));
    const chatLines = lines.map((line, i) => ({ line, i })).filter(({ i }) => i <= center && i > center - bubbleFit.visible);
    const singerColors = ['#8fd8ff', '#ffb3c8', '#c9b8ff', '#ffd9a0'];
    body = (
      <>
        <div className="fs-bubble">
          <div className="fs-bubble-head">
            <h1>{song.name}</h1>
            <p>{song.artist}{albumName ? ` · 专辑《${albumName}》` : ''}</p>
          </div>
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {lines.length > 0 && (
            <div className="fs-bubble-rows" style={{ ['--fs-bubble-fit' as string]: bubbleFit.fontScale } as React.CSSProperties}>
              {chatLines.map(({ line, i }) => {
                const side = fsBubbleSide(i, line.start);
                const isCurrent = i === activeIdx;
                const rowsBack = center - i;
                const units = timedLyricUnits(line.words.length ? line.words : [{ start: line.start, end: line.end, text: line.text }], true);
                const pal = paletteFor(i, line);
                return (
                  <div key={i} className={`fs-bubble-row ${side} ${isCurrent ? 'current' : ''}`}
                    style={{ opacity: Math.max(0.25, 1 - rowsBack * 0.22) }}>
                    <span className="fs-bubble-avatar" aria-hidden="true"
                      style={{ borderColor: singerColors[i % 4], color: singerColors[i % 4] }}>
                      {fsStressedChar(line)}
                    </span>
                    <div className={`fs-bubble-text ${side} ${isCurrent ? 'current' : ''}`} onClick={() => seekLine(line)}>
                      {units.map((u, j) => {
                        const prog = !isCurrent ? 1 : Math.max(0, Math.min(1, (tMs - u.start) / Math.max(1, u.end - u.start)));
                        const singing = isCurrent && tMs >= u.start && tMs < u.end;
                        return (
                          <span key={j} className="fs-bubble-unit" style={{
                            color: prog > 0.02 ? pal.accent : pal.body,
                            opacity: 0.34 + 0.66 * prog,
                            fontWeight: prog > 0.02 ? 700 : 500,
                            transform: singing ? `scale(${1 + 0.16 * Math.sin(prog * Math.PI)})` : undefined,
                          }}>{u.text === ' ' ? '\u00a0' : u.text}</span>
                        );
                      })}
                      {isCurrent && subFor(line)}
                    </div>
                    <span className="fs-bubble-time">{fsBubbleTimeLabel(line.start)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'tilt') {
    // 262 侧倾时光（captain 批准保留）：左唱片封面中心+
    // 进度/控制，右歌词一句一列整块 3D 透视内嵌（向右上
    // 斜、右端透视收），当前句最大最亮逐字填充，上下渐小
    // 渐淡，窗口行随当前句整块上滚。
    const center = activeIdx >= 0 ? activeIdx : 0;
    const tiltLines = lines
      .map((line, i) => ({ line, i }))
      .filter(({ i }) => Math.abs(i - center) <= 3);
    body = (
      <>
        <div className="fs-body fs-tilt-body">
          <div className="fs-cover-col fs-vinyl-col fs-chrome">
            <div className="fs-vinyl-wrap">
              <div className={`fs-vinyl ${p.playing ? 'spinning' : ''}`}>
                {coverSrc
                  ? <img src={coverSrc} alt="" className="fs-vinyl-center" onError={onCoverError} />
                  : <div className="fs-vinyl-center placeholder">♪</div>}
                <span className="fs-vinyl-hole" />
              </div>
              <div className={`fs-tonearm ${p.playing ? 'on' : ''}`} aria-hidden="true">
                <span className="fs-tonearm-pivot" />
                <span className="fs-tonearm-arm" />
              </div>
            </div>
            {meta}
            {controls}
            {progress}
          </div>
          <div className="fs-tilt">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && (
              <div className="fs-tilt-plane">
                {tiltLines.map(({ line, i }, pos) => {
                  const dist = Math.abs(i - center);
                  const isActive = i === activeIdx;
                  return (
                    <div
                      key={i}
                      className="fs-tilt-line"
                      style={{
                        opacity: Math.max(0.28, 1 - dist * 0.24),
                        transform: `scale(${Math.max(0.62, 1 - dist * 0.13)})`,
                      }}
                    >
                      <SmoothLine
                        line={line} tMs={tMs} active={isActive} palette={paletteFor(i, line)}
                        color={isActive ? undefined : duetDim(i, line)}
                        className={`fs-tilt-text ${isActive ? 'active' : ''}`}
                        onClick={() => seekLine(line)}
                        sub={isActive ? subFor(line) : undefined}
                      />
                      {pos === tiltLines.length - 1 && (
                        <div className="fs-tilt-reflection" aria-hidden="true">{line.text}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'tiltmirror') {
    // 268 镜面时光（captain 批准）：262 镜像——歌词左一句
    // 一列 3D 透视内嵌（向左下斜、左端透视收），右方形
    // 封面框+歌名歌手+进度/控制，当前句逐字填充。
    const center = activeIdx >= 0 ? activeIdx : 0;
    const mirrorLines = lines
      .map((line, i) => ({ line, i }))
      .filter(({ i }) => Math.abs(i - center) <= 3);
    body = (
      <>
        <div className="fs-body fs-tiltmirror-body">
          <div className="fs-tiltmirror">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && (
              <div className="fs-tiltmirror-plane">
                {mirrorLines.map(({ line, i }, pos) => {
                  const dist = Math.abs(i - center);
                  const isActive = i === activeIdx;
                  return (
                    <div
                      key={i}
                      className="fs-tilt-line"
                      style={{
                        opacity: Math.max(0.28, 1 - dist * 0.24),
                        transform: `scale(${Math.max(0.62, 1 - dist * 0.13)})`,
                      }}
                    >
                      <SmoothLine
                        line={line} tMs={tMs} active={isActive} palette={paletteFor(i, line)}
                        color={isActive ? undefined : duetDim(i, line)}
                        className={`fs-tilt-text ${isActive ? 'active' : ''}`}
                        onClick={() => seekLine(line)}
                        sub={isActive ? subFor(line) : undefined}
                      />
                      {pos === mirrorLines.length - 1 && (
                        <div className="fs-tilt-reflection" aria-hidden="true">{line.text}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="fs-cover-col fs-tiltmirror-col fs-chrome">
            {meta}
            <div className="fs-square-cover">
              {coverSrc
                ? <img src={coverSrc} alt="" onError={onCoverError} />
                : <div className="placeholder">♪</div>}
            </div>
            {controls}
            {progress}
          </div>
        </div>
        {spectrum()}
      </>
    );
  } else if (FS_NEW_LAYOUTS.includes(layout) || FS_PERSPECTIVE_LAYOUTS.includes(layout) || FS_TRIO_LAYOUTS.includes(layout)) {
    // 新版式+透视四版+霓虹/棱镜/对唱三版（captain 2026-12-15 定型）：逐字动画，
    // 译文底部小字，巨字水印浓度设置可调。
    body = (
      <>
        {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
        {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
        {lines.length > 0 && (
          <FullscreenNewLayout
            layout={layout}
            customBg={p.fullscreenBgEnabled && !!fsBgUrl}
            line={activeLine ?? nextLine}
            prevLine={activeLine ? prevLine : undefined}
            nextLine={activeLine ? nextLine : lines[1]}
            lineIndex={activeIdx >= 0 ? activeIdx : 0}
            tMs={tMs}
            palette={paletteFor(activeIdx >= 0 ? activeIdx : 0, activeLine ?? nextLine)}
            nextColor={duetColorOf(activeLine ? activeIdx + 1 : 1, activeLine ? nextLine : lines[1])}
            watermarkOpacity={p.fullscreenWatermark}
            sub={activeLine ? subFor(activeLine) : undefined}
            subFit={activeLine ? fsSubFit(
              [p.fullscreenLyricRoma ? activeLine.roma : '', p.fullscreenLyricTranslation ? activeLine.translation : '']
                .filter((t): t is string => !!t),
              p.fullscreenLyricTranslationFontSize,
              Math.min(fsW * 0.86, fsW - 96),
            ) : undefined}
            onSeek={() => { const l = activeLine ?? nextLine; if (l) seekLine(l); }}
          />
        )}
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'scatter') {
    // 284 漫天星词（captain 批准）：当前句全屏中间区域真
    // 随机位置（按句索引种子稳定不跳，容器在顶/底栏之间
    // 天然避开两栏），淡入轻上浮，关键词句内放大，冰蓝
    // 辉光逐字填充，译文附属行；长句 max-width 钳制不溢出。
    const curIdx = activeIdx >= 0 ? activeIdx : 0;
    const cur = lines[curIdx];
    const pos = fsScatterPos(curIdx);
    body = (
      <>
        <div className="fs-scatter">
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {cur && (
            <div
              key={curIdx}
              className="fs-scatter-line"
              style={{ left: `${pos.x}%`, top: `${pos.y}%`, maxWidth: `${96 - pos.x}%` }}
            >
              <ScatterLine
                line={cur} tMs={tMs} active={activeIdx >= 0} palette={paletteFor(curIdx, cur)}
                style={fsFitStyle(cur.text, 26, 3.6, 44, 700, (fsW * (92 - pos.x)) / 100, 0.55, 0.6)}
                onClick={() => seekLine(cur)}
                sub={subFor(cur)}
              />
            </div>
          )}
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else {
    // minimal 极简滚动
    body = (
      <>
        <p className={`fs-minimal-head fs-chrome${minimal650Font ? ' fs-minimal-650-font' : ''}`} style={{ color: minimalCustom.body ? palette.body : '#eef1f6' }}>{song.artist} · {song.name}</p>
        {lyricsColumn('fs-lyrics-minimal')}
        {bottomBar}
      </>
    );
  }

  // 背景拆独立层：透明度只作用背景氛围层（渐变底+封面模糊+
  // 遮罩），歌词文字/控件在上层保持可读。主窗口透明、全屏
  // 时 .app 根层透明且主界面隐藏，调透直接透出 Windows 桌面。
  const customBg = p.fullscreenBgEnabled && !!fsBgUrl;
  // 172/181 定版深底，不叠封面模糊（效果图原样）；
  // 自定义背景/透明度仍照常作用。
  const plainBg = layout === 'ambience' || layout === 'minimal' || layout === 'karaoke' || layout === 'wordsea' || layout === 'bubble' || layout === 'scatter' || FS_NEW_LAYOUTS.includes(layout) || FS_PERSPECTIVE_LAYOUTS.includes(layout) || FS_TRIO_LAYOUTS.includes(layout);
  const bgLayerStyle = {
    // 自定义背景启用时替代版式渐变+封面模糊；透明度滑杆
    // 同样作用于它（0% 全透看桌面），装饰层在其上不变。
    background: customBg ? 'transparent'
      : layout === 'wordsea' ? 'linear-gradient(160deg, #1b1838 0%, #100e26 78%)'
      : layout === 'bubble' ? 'radial-gradient(ellipse 90% 80% at 50% 42%, #282040 0%, #0f0c1c 78%)'
      : layout === 'scatter' ? 'linear-gradient(160deg, #0a1226 0%, #05070f 78%)'
      : layout === 'starletter' ? 'linear-gradient(160deg, #141a36 0%, #0a0e22 78%)'
      : layout === 'rainpoem' ? 'linear-gradient(180deg, #12202e 0%, #0a141f 78%)'
      : layout === 'fallflower' ? 'linear-gradient(160deg, #241428 0%, #120a18 78%)'
      : layout === 'deepspace' ? 'radial-gradient(ellipse 90% 80% at 50% 45%, #1c2448 0%, #05070f 78%)'
      : layout === 'starcluster' ? 'radial-gradient(ellipse 90% 80% at 50% 45%, #262052 0%, #070818 78%)'
      : layout === 'twilightrise' ? 'radial-gradient(ellipse 90% 80% at 50% 45%, #3a2040 0%, #0d0814 78%)'
      : layout === 'tidedust' ? 'radial-gradient(ellipse 90% 80% at 50% 45%, #14303e 0%, #050d12 78%)'
      : layout === 'neonblinds' ? 'linear-gradient(180deg, rgb(64,80,96) 0%, rgb(44,58,72) 28%, rgb(29,40,52) 68%, rgb(20,29,39) 100%)'
      : layout === 'prism' ? 'linear-gradient(180deg, #0c0d1c 0%, #090a14 55%, #0b0918 100%)'
      : layout === 'shadowduet' ? 'linear-gradient(180deg, #0e1024 0%, #0b0c1a 48%, #12102a 100%)'
      : layout === 'karaoke' ? 'radial-gradient(ellipse 58% 52% at 50% 46%, #3a2a14 0%, #171008 52%, #070503 100%)'
      : layout === 'ambience' ? 'linear-gradient(180deg, rgb(38,50,59) 0%, rgb(24,33,40) 46%, rgb(14,20,26) 100%)'
      : layout === 'minimal' ? '#050507'
      : `linear-gradient(160deg, ${colors.primary} 0%, ${colors.dark} 78%)`,
    opacity: p.fullscreenOpacity / 100,
  } as CSSProperties;
  // 只在版式未变的渲染里更新旧背景快照，切换那一帧保留
  // 旧版式背景给交叉淡化淡出（effect 在渲染后才跑）。
  if (layout === prevLayoutRef.current && typeof bgLayerStyle.background === 'string') {
    prevBgRef.current = bgLayerStyle.background;
  }
  const bgStyle = {
    // 版式主题色：功能按键高亮/激活色跟随 captain 改色
    // （fsThemeAccent：高亮优先、正文次之、默认樱粉）。
    '--fs-accent': palette.theme,
    '--fs-body': palette.body,
    // 字体间距与桌面歌词同一设置同步（百分之一 em）。
    '--fs-letter-spacing': `${p.fullscreenLyricStyle.letterSpacing / 100}em`,
    '--fs-translation-size': `${p.fullscreenLyricTranslationFontSize}px`,
    // 歌词字号缩放系数（100% = 1 定版），七版式歌词字号乘它。
    '--fs-font-scale': String(p.fullscreenLyricFontScale / 100),
    '--fs-font-family': dlFontFamily(p.fullscreenLyricStyle.font),
    // 花瓣/尘埃装饰跟背景一起透，0% 只剩歌词控件。
    '--fs-bg-opacity': String(p.fullscreenOpacity / 100),
    // 歌词位置偏移（居中基准，顶栏「位置」步进存设置）。
    '--fs-lyric-x': `${p.fullscreenLyricOffset.x}px`,
    '--fs-lyric-y': `${p.fullscreenLyricOffset.y}px`,
  } as CSSProperties;

  // 歌词海报：定格当前句（没唱到第一句时用下一句并明说），
  // canvas 画封面+歌词+歌名歌手，预览后保存/复制。
  const makePoster = async () => {
    const line = activeLine ?? nextLine;
    if (!line?.text.trim()) {
      setPosterState({ status: 'idle', msg: '这首歌没有歌词，做不了歌词海报', previewUrl: '' });
      return;
    }
    posterLineRef.current = line.text;
    setPosterState((st) => ({ ...st, status: 'making', msg: '生成中…' }));
    try {
      let cover: CanvasImageSource | null = null;
      let coverCleanup: (() => void) | null = null;
      let coverNote = '';
      // coverSrc 可能因显示重试失败被清掉，但歌本身有封面：
      // 重新拼代理地址取图，不因显示层失败就放弃海报封面。
      const coverUrl = coverSrc || (song.cover ? await api.coverUrl(song.cover) : '');
      if (coverUrl) {
        try {
          const loaded = await loadPosterCover(coverUrl);
          cover = loaded.img;
          coverCleanup = loaded.cleanup;
        } catch (e) {
          cover = null;
          coverNote = `封面没带上（${e instanceof Error ? e.message : '加载失败'}），海报用了占位图；`;
        }
      } else {
        coverNote = '这首歌没有封面，海报用了占位图；';
      }
      // 海报带当前装饰真版定格一帧（decorDraw 共用绘制，
      // 密度同全屏）；素心空集不画，提示里写明带了什么。
      const decorNote = effectiveDecor.length
        ? `带当前装饰：${decorLabelsOf(effectiveDecor)}`
        : '当前素心无装饰';
      const canvas = document.createElement('canvas');
      drawLyricPoster(canvas, {
        line: line.text,
        translation: p.fullscreenLyricTranslation ? line.translation : undefined,
        name: song.name,
        artist: song.artist,
        album: albumName,
        cover,
        primary: colors.primary,
        dark: colors.dark,
        accent: palette.accent,
        fontFamily: dlFontFamily(p.fullscreenLyricStyle.font),
        decor: effectiveDecor,
        decorScale: fsDecorDensityScale(p.fullscreenDecorDensity),
      });
      let blob: Blob | null = null;
      try {
        blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      } catch {
        blob = null; // canvas 被跨域封面污染时 toBlob 抛 SecurityError
      }
      if (!blob && cover) {
        // 退路：不用封面重画占位版，预览/保存/复制照常可用，明说原因。
        coverNote = '封面跨域带不上，海报用了占位图；';
        drawLyricPoster(canvas, {
          line: line.text,
          translation: p.fullscreenLyricTranslation ? line.translation : undefined,
          name: song.name, artist: song.artist, album: albumName,
          cover: null, primary: colors.primary, dark: colors.dark,
          accent: palette.accent, fontFamily: dlFontFamily(p.fullscreenLyricStyle.font),
          decor: effectiveDecor,
          decorScale: fsDecorDensityScale(p.fullscreenDecorDensity),
        });
        blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      }
      coverCleanup?.();
      if (!blob) throw new Error('海报图片生成失败（canvas 转 PNG 失败）');
      posterBlobRef.current = blob;
      setPosterState((st) => {
        if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
        return {
          status: 'ready',
          previewUrl: canvas.toDataURL('image/png'),
          msg: `${activeLine ? '已定格当前句' : '还没唱到第一句，已用第一句'}：${line.text}（${decorNote}${coverNote ? `；${coverNote}` : ''}）`,
        };
      });
    } catch (e) {
      setPosterState({
        status: 'idle', previewUrl: '',
        msg: e instanceof Error ? e.message : '海报生成失败',
      });
    }
  };

  const savePoster = async () => {
    const blob = posterBlobRef.current;
    if (!blob) { setPosterState((st) => ({ ...st, msg: '先生成海报再保存' })); return; }
    const filename = posterFilename(song.artist, song.name);
    try {
      const saved = await api.savePosterPng(blob, filename);
      setPosterState((st) => ({ ...st, msg: `已保存 PNG：${saved.path}` }));
    } catch (e) {
      // sidecar 落盘失败退浏览器下载，并明说走了退路。
      try {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        setPosterState((st) => ({
          ...st,
          msg: `存下载目录失败（${e instanceof Error ? e.message : '未知错误'}），已改走浏览器下载`,
        }));
      } catch {
        setPosterState((st) => ({
          ...st,
          msg: `保存失败：${e instanceof Error ? e.message : '未知错误'}`,
        }));
      }
    }
  };

  const copyPoster = async () => {
    const blob = posterBlobRef.current;
    if (!blob) { setPosterState((st) => ({ ...st, msg: '先生成海报再复制' })); return; }
    const result = await copyPngToClipboard(blob);
    setPosterState((st) => ({
      ...st,
      msg: result.ok
        ? '海报图片已复制到剪贴板，可直接粘贴'
        : `复制图片失败：${result.error ?? '未知错误'}。可以先保存 PNG 再发`,
    }));
  };

  // 复制一句：当前句 + 歌名歌手，失败明说。
  const copyCurrentLine = async () => {
    if (!lines.length) { showFsToast('这首歌没有歌词，没法复制'); return; }
    if (!activeLine?.text.trim()) { showFsToast('还没唱到第一句，等唱到再复制'); return; }
    const result = await copyTextToClipboard(
      formatLyricShare(activeLine.text, song.name, song.artist),
    );
    showFsToast(result.ok
      ? `已复制：${activeLine.text}`
      : `复制失败：${result.error ?? '未知错误'}`);
  };

  // 高潮段一键跳：复用进度条的歌词重复估算，跳下一段起点；
  // 过了最后一段绕回第一段并明说，估算不出也明说。
  const jumpNextClimax = () => {
    const segments = estimateClimaxSegments(lines, p.duration);
    const next = nextClimaxStart(segments, p.currentTime);
    if (!next) {
      showFsToast('这首歌没估算出高潮段（歌词重复估算），没法跳');
      return;
    }
    p.seek(next.start);
    showFsToast(next.wrapped
      ? `后面没有高潮段了，已回到第一段 ${formatDuration(next.start)}（歌词重复估算）`
      : `已跳到高潮段 ${formatDuration(next.start)}（歌词重复估算）`);
  };

  // 顶栏可自定义（captain 定）：常用按钮留在顶栏，其余收进
  // 「更多」菜单；菜单里勾选决定谁留在顶栏，存设置重启恢复。
  const topItems: { id: string; label: string; node: ReactNode }[] = [
    { id: 'volume', label: '音量', node: (<><VolumeControl volume={p.volume} setVolume={p.setVolume} toggleMute={p.toggleMute} className="fs-volume" /></>) },
    { id: 'desktopLyric', label: '桌面歌词', node: (<><button
            className={`icon-btn light sm ${p.desktopLyric ? 'active' : ''}`}
            disabled={p.desktopLyricPending}
            onClick={() => void p.setDesktopLyric(!p.desktopLyric)}
            title={p.desktopLyricPending ? '桌面歌词：处理中…' : p.desktopLyric ? '桌面歌词：开（点击关闭）' : '桌面歌词：关（点击开启）'}
          >
            词
          </button>
          {/* 桌面歌词锁定/解锁（captain 2026-12-16 补充全屏也加）：
              与播放栏/迷你/设置页/托盘同一状态同一入口，锁定后
              歌词窗鼠标穿透；跟「词」同组常驻，不占新顶栏项。 */}
          <button
            className="icon-btn light sm fs-desktop-lock"
            aria-pressed={p.desktopLyricLocked}
            onClick={() => void p.setDesktopLyricLocked(!p.desktopLyricLocked)}
            title={p.desktopLyricLocked ? '桌面歌词已锁定（鼠标穿透），点击解锁' : '锁定桌面歌词（鼠标穿透，不挡桌面操作）'}
            aria-label={p.desktopLyricLocked ? '解锁桌面歌词' : '锁定桌面歌词'}
          >
            <LockIcon locked={p.desktopLyricLocked} size={15} />
          </button></>) },
    { id: 'queue', label: '播放列表', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${queueOpen ? 'active' : ''}`}
              title="播放列表"
              aria-label="播放列表"
              aria-expanded={queueOpen}
              onClick={() => { const v = !queueOpen; closeMenus(true); setQueueOpen(v); }}
            >
              ☰
            </button>
            {queueOpen && (
              <QueuePanel
                queue={p.queue} index={p.index}
                onPick={(i) => void p.playAt(i)}
                onClose={() => setQueueOpen(false)}
                panelClassName="fs-queue-panel"
                overlayClassName="fs-layout-overlay"
              />
            )}
          </span></>) },
    { id: 'layout', label: '版式', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${menuOpen || layoutRandomMode ? 'active' : ''}`}
              title={layoutRandomMode
                ? `切换全屏版式（版式随机开：本首「${layoutLabelOf(layout)}」，不改歌曲记忆）`
                : '切换全屏版式'}
              onClick={() => { const v = !menuOpen; closeMenus(true); setMenuOpen(v); }}
            >
              {layoutRandomMode ? '版式·随机' : '版式'}
            </button>
            {menuOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setMenuOpen(false)} />
                <span className="fs-layout-menu fs-layout-grid-menu">
                  <button
                    className={layoutRandomMode ? 'active' : ''}
                    aria-pressed={layoutRandomMode}
                    title="版式随机：每切一首随机抽一个版式显示，不改歌曲记忆"
                    onClick={toggleLayoutRandomMode}
                  >
                    {layoutRandomMode ? '✓ ' : ''}版式随机：{layoutRandomMode ? '开' : '关'}
                  </button>
                  <span className="fs-color-title">
                    {layoutRandomMode
                      ? `本首随机抽到「${layoutLabelOf(layout)}」，原本版式「${layoutLabelOf(p.fullscreenLayout)}」；每切一首重抽，不改歌曲记忆/全局版式，关随机恢复原版式。手动选版式或套预设会关随机；按 L 换一个随机版式。本次打开期间有效，重启失效。`
                      : '开后每切一首从全部版式随机抽一个显示（只影响全屏，桌面歌词不跟），不改歌曲记忆/全局版式；本次打开期间有效，重启失效。'}
                  </span>
                  <span className="fs-layout-grid">
                  {orderedFsLayouts(p.layoutFavorites, p.layoutRecent).map((l) => {
                    const fav = p.layoutFavorites.includes(l.id);
                    const recent = !fav && p.layoutRecent.includes(l.id);
                    return (
                      <span key={l.id} className="fs-layout-card-wrap">
                        <button
                          className={`fs-layout-card ${l.id === layout ? 'active' : ''}`}
                          title={`${l.label}${fav ? '（已收藏）' : recent ? '（最近使用）' : ''}`}
                          onClick={() => {
                            // 手动选版式即关随机，选的版式照常记入这首歌。
                            if (layoutRandomMode) { setLayoutRandomMode(false); setLayoutRandomPick(null); }
                            p.setFullscreenLayout(l.id); setMenuOpen(false);
                          }}
                        >
                          <LayoutPreview layout={l.id} />
                          <span>{l.id === layout ? '✓ ' : ''}{l.label}{recent ? ' · 最近' : ''}</span>
                        </button>
                        <button
                          className={`fs-layout-star ${fav ? 'active' : ''}`}
                          title={fav ? `取消收藏「${l.label}」` : `收藏「${l.label}」（收藏排在菜单前面）`}
                          aria-label={fav ? `取消收藏${l.label}` : `收藏${l.label}`}
                          aria-pressed={fav}
                          onClick={() => p.toggleLayoutFavorite(l.id)}
                        >
                          {fav ? '★' : '☆'}
                        </button>
                      </span>
                    );
                  })}
                  </span>
                  <span className="fs-color-title">点右上角星标收藏版式；收藏与最近使用排在前面</span>
                  <span className="fs-color-title">巨字水印浓度 · {p.fullscreenWatermark}%</span>
                  <input
                    type="range" min={0} max={60} step={2} value={p.fullscreenWatermark}
                    className="fs-opacity-range" title="巨字水印浓度（新版式）"
                    onChange={(e) => p.setFullscreenWatermark(parseInt(e.target.value, 10))}
                  />
                </span>
              </>
            )}
          </span></>) },
    { id: 'preset', label: '氛围预设', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${presetOpen ? 'active' : ''}`}
              title="氛围预设：版式+装饰+背景+双色一键套用"
              onClick={() => { const v = !presetOpen; closeMenus(true); setPresetOpen(v); }}
            >
              预设
            </button>
            {presetOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setPresetOpen(false)} />
                <span className="fs-layout-menu fs-preset-menu">
                  <span className="fs-color-title">氛围预设（一键套用，记入当前歌）</span>
                  {p.fullscreenPresets.map((preset) => (
                    <span key={preset.id} className="fs-preset-row">
                      <button
                        className="fs-preset-apply"
                        onClick={() => {
                          // 套预设即关版式/装饰随机，免得预设的版式
                          // 与装饰被随机覆盖看不见。
                          if (layoutRandomMode) { setLayoutRandomMode(false); setLayoutRandomPick(null); }
                          if (decorRandomMode !== 'off') { setDecorRandomMode('off'); setDecorRandomPick(null); }
                          const note = p.applyFullscreenPreset(preset);
                          const randomOffNote = [layoutRandomMode ? '版式随机已关' : '', decorRandomMode !== 'off' ? '装饰随机已关' : ''].filter(Boolean).join('，');
                          setPresetMsg(note || `已套用「${preset.name}」${randomOffNote ? `（${randomOffNote}）` : ''}`);
                        }}
                      >
                        {preset.name}
                        <small>{FS_LAYOUTS.find((l) => l.id === preset.layout)?.label}</small>
                      </button>
                      {!preset.builtin && (
                        <button
                          className="fs-preset-del" title={`删除预设「${preset.name}」`}
                          onClick={() => p.deleteFullscreenPreset(preset.id)}
                        >✕</button>
                      )}
                    </span>
                  ))}
                  <span className="fs-preset-save">
                    <input
                      value={presetName} maxLength={24} placeholder="预设名"
                      onChange={(e) => setPresetName(e.target.value)}
                    />
                    <button
                      onClick={() => {
                        if (!presetName.trim()) { setPresetMsg('先给预设起个名'); return; }
                        p.saveCurrentAsPreset(presetName);
                        setPresetMsg(`已保存当前为「${presetName.trim()}」`);
                        setPresetName('');
                      }}
                    >保存当前</button>
                  </span>
                  {presetMsg && <span className="fs-bg-note">{presetMsg}</span>}
                </span>
              </>
            )}
          </span></>) },
    { id: 'poster', label: '歌词海报', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${posterOpen ? 'active' : ''}`}
              title="歌词海报：当前句+封面+当前装饰生成图片，可保存 PNG 或复制"
              onClick={() => {
                const v = !posterOpen;
                closeMenus(true);
                setPosterOpen(v);
                if (v) void makePoster();
              }}
            >
              歌词海报
            </button>
            {posterOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setPosterOpen(false)} />
                <span className="fs-layout-menu fs-poster-menu">
                  <span className="fs-color-title">歌词海报（当前句定格）</span>
                  {posterState.previewUrl
                    ? <img className="fs-poster-preview" src={posterState.previewUrl} alt="歌词海报预览" onError={() => setPosterState((st) => ({ ...st, previewUrl: '', msg: '预览图显示失败，可直接保存 PNG 查看' }))} />
                    : <span className="fs-poster-empty">{posterState.status === 'making' ? '生成中…' : '暂无预览'}</span>}
                  <span className="fs-poster-actions">
                    <button disabled={posterState.status !== 'ready'} onClick={() => void savePoster()}>保存 PNG</button>
                    <button disabled={posterState.status !== 'ready'} onClick={() => void copyPoster()}>复制图片</button>
                    <button disabled={posterState.status === 'making'} onClick={() => void makePoster()}>重新定格当前句</button>
                  </span>
                  <span className="fs-bg-note">{posterState.msg || '带当前装饰定格一帧；保存到下载目录，或复制图片直接粘贴分享。'}</span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'copyLine', label: '复制一句', node: (<><button
            className="icon-btn light sm"
            title="复制当前句歌词（带歌名歌手）"
            onClick={() => void copyCurrentLine()}
          >
            复制一句
          </button></>) },
    { id: 'climax', label: '高潮', node: (<><button
            className="icon-btn light sm"
            title="跳到下一高潮段（歌词重复估算，过了最后一段绕回第一段）"
            onClick={jumpNextClimax}
          >
            高潮 ⏭
          </button></>) },
    { id: 'colors', label: '正文/高亮色', node: (<>{(['body', 'highlight'] as const).map((kind) => {
            const isBody = kind === 'body';
            const custom = fsCustomColors(p.fullscreenLyricStyle);
            const isCustom = isBody ? custom.body
              : fsHighlightCustomEffective(layout, p.fullscreenLyricStyle, custom);
            const layoutDefault = isBody
              ? FS_LAYOUT_DEFAULT_COLORS[layout].body
              : FS_LAYOUT_DEFAULT_COLORS[layout].highlight;
            // 圆点/色板显示当前实际颜色：未自定义显示版式定版色，
            // 自定义显示自定义色；切版式随版式变。
            const current = isBody ? palette.body : palette.accent;
            const stored = isBody ? p.fullscreenLyricStyle.color : p.fullscreenLyricStyle.highlightColor;
            const swatches = (isBody ? DL_COLOR_SWATCHES : DL_HIGHLIGHT_SWATCHES)
              .filter((c) => c !== layoutDefault);
            const apply = (c: string) => p.setFullscreenLyricStyle(isBody ? { color: c } : { highlightColor: c });
            // 点版式默认色块清自定义标记，恢复定版配色/流动；
            // 白色/蓝色色块本身是主动选色，真生效。
            const applyLayoutDefault = () => p.setFullscreenLyricStyle(isBody
              ? { color: DL_DEFAULT_STYLE.color, colorCustom: false }
              : { highlightColor: DL_DEFAULT_STYLE.highlightColor, highlightCustom: false });
            return (
              <span key={kind} className="fs-layout-wrap">
                <button
                  className={`fs-color-dot ${colorOpen === kind ? 'active' : ''}`}
                  style={{ background: current }}
                  title={`${isBody ? '正文颜色' : '高亮颜色'} ${current}${isCustom ? '（自定义）' : '（版式默认）'}，与桌面歌词分开`}
                  onClick={() => { const v = colorOpen === kind ? null : kind; closeMenus(true); setColorOpen(v); }}
                />
                {colorOpen === kind && (
                  <>
                    <span className="fs-layout-overlay" onClick={() => setColorOpen(null)} />
                    <span className="fs-layout-menu fs-color-menu">
                      <span className="fs-color-title">
                        {isBody ? '正文颜色' : '高亮颜色'} · {isCustom ? `自定义 ${current}` : `版式默认 ${current}`}
                      </span>
                      <span className="fs-color-swatches">
                        <button
                          className={`fs-color-swatch ${!isCustom ? 'selected' : ''}`}
                          style={{ background: layoutDefault }}
                          title={`版式默认 ${layoutDefault}`}
                          onClick={() => { applyLayoutDefault(); setColorOpen(null); }}
                        />
                        {swatches.map((c) => (
                          <button
                            key={c}
                            className={`fs-color-swatch ${isCustom && stored === c ? 'selected' : ''}`}
                            style={{ background: c }}
                            title={c}
                            onClick={() => { apply(c); setColorOpen(null); }}
                          />
                        ))}
                        <input
                          type="color"
                          className="fs-color-input"
                          value={current}
                          title="自定义颜色"
                          onChange={(e) => apply(e.target.value)}
                        />
                      </span>
                    </span>
                  </>
                )}
              </span>
            );
          })}</>) },
    { id: 'fontSize', label: '歌词字号', node: (<><span className="fs-spacing" title={`歌词字号 ${p.fullscreenLyricFontScale}%（100% 定版，与桌面歌词分开）`}>
            <button
              className="icon-btn light sm"
              title="歌词字号减小"
              onClick={() => p.setFullscreenLyricFontScale(p.fullscreenLyricFontScale - 10)}
            >
              A−
            </button>
            <button
              className="icon-btn light sm"
              title="歌词字号增大"
              onClick={() => p.setFullscreenLyricFontScale(p.fullscreenLyricFontScale + 10)}
            >
              A+
            </button>
          </span></>) },
    { id: 'spacing', label: '字距', node: (<><span className="fs-spacing" title={`字体间距 ${(p.fullscreenLyricStyle.letterSpacing / 100).toFixed(2)}em，与桌面歌词分开`}>
            <button
              className="icon-btn light sm"
              title="字距减小"
              onClick={() => p.setFullscreenLyricStyle({ letterSpacing: p.fullscreenLyricStyle.letterSpacing - 2 })}
            >
              距−
            </button>
            <button
              className="icon-btn light sm"
              title="字距增大"
              onClick={() => p.setFullscreenLyricStyle({ letterSpacing: p.fullscreenLyricStyle.letterSpacing + 2 })}
            >
              距+
            </button>
          </span></>) },
    { id: 'opacity', label: '透明', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${opacityOpen ? 'active' : ''}`}
              title={`背景透明度 ${p.fullscreenOpacity}%（透出桌面，歌词保持可读）`}
              onClick={() => { const v = !opacityOpen; closeMenus(true); setOpacityOpen(v); }}
            >
              透明
            </button>
            {opacityOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setOpacityOpen(false)} />
                <span className="fs-layout-menu fs-opacity-menu">
                  <span className="fs-color-title">背景透明度 · {p.fullscreenOpacity}%</span>
                  <input
                    type="range" min={0} max={100} step={5} value={p.fullscreenOpacity}
                    className="fs-opacity-range"
                    title="背景透明度"
                    onChange={(e) => p.setFullscreenOpacity(parseInt(e.target.value, 10))}
                  />
                  <span className="fs-opacity-scale"><span>0% 全透</span><span>100%</span></span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'decor', label: '装饰', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${decorOpen || effectiveDecor.length || decorRandomMode !== 'off' ? 'active' : ''}`}
              title={decorRandomMode !== 'off'
                ? `透明装饰（装饰随机开：本首「${decorLabelsOf(effectiveDecor)}」，不改歌曲记忆）`
                : '透明装饰：可多选叠加，素心清空直接看桌面；全屏按 Shift+D 轮换单装饰/素心'}
              onClick={() => { const v = !decorOpen; closeMenus(true); setDecorOpen(v); }}
            >
              {decorRandomMode !== 'off' ? '装饰·随机' : '装饰'}
            </button>
            {decorOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setDecorOpen(false)} />
                <span className="fs-layout-menu">
                  <span className="fs-color-title">装饰随机（每切一首重抽，不改歌曲记忆）</span>
                  <span className="fs-decor-density">
                    {([['off', '关'], ['single', '随机一个'], ['multi', '随机多个']] as ['off' | DecorRandomMode, string][]).map(([v, label]) => (
                      <button
                        key={v}
                        className={decorRandomMode === v ? 'active' : ''}
                        aria-pressed={decorRandomMode === v}
                        title={v === 'off'
                          ? '关装饰随机，恢复每首歌原本的装饰'
                          : v === 'single'
                            ? '每切一首随机抽一个装饰显示，不改歌曲记忆/全局装饰'
                            : '每切一首随机抽 2–3 个装饰叠加显示，不改歌曲记忆/全局装饰'}
                        onClick={() => toggleDecorRandomMode(v)}
                      >{decorRandomMode === v ? '✓ ' : ''}{label}</button>
                    ))}
                  </span>
                  <span className="fs-color-title">
                    {decorRandomMode !== 'off'
                      ? `本首抽到「${decorLabelsOf(effectiveDecor)}」，切歌重抽，按 Shift+D 换一组，关随机恢复原装饰，重启失效。`
                      : '开启后每切一首随机抽装饰、不改歌曲记忆，重启失效；不开时按 Shift+D 轮换单装饰/素心。'}
                  </span>
                  {FS_DECORS.map((d) => {
                    const checked = d.id === 'plain' ? !effectiveDecor.length : effectiveDecor.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        className={checked ? 'active' : ''}
                        aria-pressed={checked}
                        onClick={() => {
                          // 手动勾装饰即关随机，在当前显示的这组上
                          // 增减并照常记入这首歌，不跳回原装饰。
                          if (decorRandomMode !== 'off') { setDecorRandomMode('off'); setDecorRandomPick(null); }
                          p.setFullscreenDecor(toggleFsDecor(effectiveDecor, d.id));
                        }}
                      >
                        {checked ? '✓ ' : ''}{d.label}
                      </button>
                    );
                  })}
                  <span className="fs-color-title">装饰密度</span>
                  <span className="fs-decor-density">
                    {FS_DECOR_DENSITIES.map((d) => (
                      <button
                        key={d.id}
                        className={p.fullscreenDecorDensity === d.id ? 'active' : ''}
                        aria-pressed={p.fullscreenDecorDensity === d.id}
                        onClick={() => p.setFullscreenDecorDensity(d.id)}
                      >{d.label}</button>
                    ))}
                  </span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'bg', label: '背景', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${bgOpen || p.fullscreenBgEnabled ? 'active' : ''}`}
              title="全屏自定义背景：上传图片或视频"
              onClick={() => { const v = !bgOpen; closeMenus(true); setBgOpen(v); }}
            >
              背景
            </button>
            {bgOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setBgOpen(false)} />
                <span className="fs-layout-menu fs-bg-menu">
                  <span className="fs-color-title">全屏背景{p.fullscreenBgName ? ` · ${p.fullscreenBgName}` : ''}</span>
                  <label className="fs-bg-upload">
                    上传图片/视频
                    <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setBgMsg('上传中…');
                        void p.uploadFullscreenBg(f)
                          .then(() => setBgMsg('背景已更新'))
                          .catch((err) => setBgMsg(err instanceof Error ? err.message : '上传失败'));
                      }} />
                  </label>
                  {p.fullscreenBgType && (
                    <button onClick={() => p.setFullscreenBgEnabled(!p.fullscreenBgEnabled)}>
                      {p.fullscreenBgEnabled ? '✓ 已开启（点击关闭）' : '已关闭（点击开启）'}
                    </button>
                  )}
                  {p.fullscreenBgType && (
                    <button onClick={() => { void p.clearFullscreenBg().then(() => setBgMsg('背景已清除')).catch(() => setBgMsg('清除失败')); }}>
                      清除背景
                    </button>
                  )}
                  <span className="fs-bg-note">替代版式渐变/封面底；透明度滑杆控制它透桌面程度，装饰仍叠在上面。{bgMsg}</span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'pos', label: '位置', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${posOpen ? 'active' : ''}`}
              title={`歌词位置偏移 ${p.fullscreenLyricOffset.x}, ${p.fullscreenLyricOffset.y}`}
              onClick={() => { const v = !posOpen; closeMenus(true); setPosOpen(v); }}
            >
              位置
            </button>
            {posOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setPosOpen(false)} />
                <span className="fs-layout-menu fs-pos-menu">
                  <span className="fs-color-title">歌词位置 · {p.fullscreenLyricOffset.x}, {p.fullscreenLyricOffset.y}</span>
                  <span className="fs-pos-grid">
                    <span />
                    <button title="歌词上移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x, p.fullscreenLyricOffset.y - 20)}>↑</button>
                    <span />
                    <button title="歌词左移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x - 20, p.fullscreenLyricOffset.y)}>←</button>
                    <button title="重置居中" onClick={() => p.setFullscreenLyricOffset(0, 0)}>居中</button>
                    <button title="歌词右移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x + 20, p.fullscreenLyricOffset.y)}>→</button>
                    <span />
                    <button title="歌词下移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x, p.fullscreenLyricOffset.y + 20)}>↓</button>
                    <span />
                  </span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'window', label: '窗口', node: (<><button
            className={`icon-btn light sm ${p.windowFullscreen ? 'active' : ''}`}
            title={p.windowFullscreen ? '窗口：全屏铺满中（点击回窗口模式）' : '窗口：窗口模式（点击全屏铺满屏幕）'}
            onClick={() => { closeMenus(); p.toggleWindowFullscreen(); }}
          >
            窗口
          </button></>) },
    { id: 'songMemory', label: '歌曲记忆', node: (<><button
            className={`icon-btn light sm ${p.songMemory && !p.globalMode ? 'active' : ''}`}
            title={p.globalMode ? '歌曲记忆：全局模式开着，暂不套用（关全局模式后恢复）' : p.songMemory ? '歌曲记忆：开（这首歌的配置自动记，下次播套用；点击关闭）' : '歌曲记忆：关（点击开启）'}
            onClick={() => p.setSongMemory(!p.songMemory)}
          >
            歌曲记忆
          </button></>) },
    { id: 'globalMode', label: '全局模式', node: (<><button
            className={`icon-btn light sm ${p.globalMode ? 'active' : ''}`}
            title={p.globalMode ? '全局模式：开（所有歌都用当前选定的版式/装饰/背景，不被歌曲记忆覆盖；点击关闭）' : '全局模式：关（点击开启，当前选定整套变全局、所有歌都用）'}
            onClick={() => p.setGlobalMode(!p.globalMode)}
          >
            全局模式
          </button></>) },
    { id: 'minimize', label: '最小化', node: (<><button
            className="icon-btn light sm"
            title="最小化到任务栏，播放继续"
            onClick={() => {
              void (async () => {
                try {
                  const { getCurrentWindow } = await import('@tauri-apps/api/window');
                  await getCurrentWindow().minimize();
                } catch { /* 非 Tauri 环境忽略 */ }
              })();
            }}
          >
            最小化
          </button></>) },
    { id: 'hideChrome', label: '隐藏组件', node: (<><button
            className="icon-btn light sm"
            title="隐藏组件：隐藏顶栏/封面/控制，只剩歌词"
            onClick={() => { closeMenus(); setChromeHidden(true); }}
          >
            隐藏组件
          </button></>) },
    { id: 'translation', label: '翻译', node: (<><button
            className={`icon-btn light sm ${p.fullscreenLyricTranslation ? 'active' : ''}`}
            title={p.fullscreenLyricTranslation ? '歌词翻译：开（点击关闭）' : '歌词翻译：关（点击开启）'}
            onClick={() => p.setFullscreenLyricTranslation(!p.fullscreenLyricTranslation)}
          >
            译
          </button></>) },
    { id: 'roma', label: '罗马音', node: (<><button
            className={`icon-btn light sm ${p.fullscreenLyricRoma ? 'active' : ''}`}
            title={p.fullscreenLyricRoma ? '罗马音：开（点击关闭）' : '罗马音：关（点击开启）'}
            onClick={() => p.setFullscreenLyricRoma(!p.fullscreenLyricRoma)}
          >
            音
          </button></>) },
    { id: 'pinyin', label: '拼音注音', node: (<><button
            className={`icon-btn light sm ${p.fullscreenPinyin ? 'active' : ''}`}
            title={p.fullscreenPinyin ? '拼音注音：开（点击关闭）' : '拼音注音：关（点击开启，汉字上方标拼音）'}
            aria-pressed={p.fullscreenPinyin}
            onClick={() => p.setFullscreenPinyin(!p.fullscreenPinyin)}
          >
            拼
          </button></>) },
    { id: 'transSize', label: '译文字号', node: (<><span className="fs-spacing" title={`译文字号 ${p.fullscreenLyricTranslationFontSize}px`}>
            <button
              className="icon-btn light sm"
              title="译文字号减小"
              onClick={() => p.setFullscreenLyricTranslationFontSize(p.fullscreenLyricTranslationFontSize - 2)}
            >
              译−
            </button>
            <button
              className="icon-btn light sm"
              title="译文字号增大"
              onClick={() => p.setFullscreenLyricTranslationFontSize(p.fullscreenLyricTranslationFontSize + 2)}
            >
              译+
            </button>
          </span></>) },
    { id: 'subMove', label: '移动译文', node: (<><button
            className={`icon-btn light sm ${subMoveMode ? 'active' : ''}`}
            title={subMoveMode ? '移动译文：开（拖翻译/罗马音位置，双击复位；点击退出）' : '移动译文：点开后拖翻译/罗马音到不挡正文的位置，按版式记住'}
            aria-pressed={subMoveMode}
            onClick={toggleSubMoveMode}
          >
            移动译文
          </button></>) },
    { id: 'duet', label: '合唱模式', node: (<><button
            className={`icon-btn light sm ${p.duetMode ? 'active' : ''}`}
            title={p.duetMode ? '合唱模式：开（双人分色，点击关闭）' : '合唱模式：关（点击开启双人分色）'}
            aria-pressed={p.duetMode}
            onClick={() => p.setDuetMode(!p.duetMode)}
          >
            合唱
          </button></>) },
    { id: 'lyricOffset', label: '歌词微调', node: (<><span
            className="fs-spacing"
            title={`歌词时间微调 ${formatLyricTimeOffsetMs(p.lyricTimeOffsetMs)}（+ 提前 / − 延后，步进 0.1 秒，记歌曲记忆，桌面歌词同步）`}
          >
            <button
              className="icon-btn light sm"
              title="歌词延后 0.1 秒"
              onClick={() => p.setLyricTimeOffsetMs(stepLyricTimeOffsetMs(p.lyricTimeOffsetMs, -1))}
            >
              −0.1
            </button>
            <span className="fs-offset-value">{formatLyricTimeOffsetMs(p.lyricTimeOffsetMs)}</span>
            <button
              className="icon-btn light sm"
              title="歌词提前 0.1 秒"
              onClick={() => p.setLyricTimeOffsetMs(stepLyricTimeOffsetMs(p.lyricTimeOffsetMs, 1))}
            >
              +0.1
            </button>
            {p.lyricTimeOffsetMs !== 0 && (
              <button
                className="icon-btn light sm"
                title="歌词微调归零"
                onClick={() => p.setLyricTimeOffsetMs(0)}
              >
                归零
              </button>
            )}
          </span></>) },
    { id: 'multiLyric', label: '多屏歌词', node: (<><button
            className={`icon-btn light sm ${p.multiLyric ? 'active' : ''}`}
            disabled={p.multiLyricPending}
            title={p.multiLyricPending ? '多屏歌词：处理中…' : p.multiLyric ? '多屏歌词：开（点击关闭）' : '多屏歌词：关（点击在第二块屏打开，选屏在设置页）'}
            onClick={() => void p.setMultiLyric(!p.multiLyric)}
          >
            多屏
          </button></>) },
    { id: 'focus', label: '专注计时', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${focusOpen || p.focus.status === 'running' ? 'active' : ''}`}
              title="专注计时（番茄钟 25/45/60 分钟）"
              aria-expanded={focusOpen}
              onClick={() => { const v = !focusOpen; closeMenus(true); setFocusOpen(v); }}
            >
              {p.focus.status === 'running' && p.focusRemaining !== null
                ? `专注 ${Math.ceil(p.focusRemaining / 60000)}分`
                : p.focus.status === 'paused' ? '专注 已暂停' : '专注'}
            </button>
            {focusOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setFocusOpen(false)} />
                <span className="fs-layout-menu batch4-focus-pop">
                  <FocusMenu />
                </span>
              </>
            )}
          </span></>) },
    { id: 'story', label: '歌曲故事卡', node: (<><button
            className={`icon-btn light sm ${storyOpen ? 'active' : ''}`}
            title="歌曲故事卡：作词/作曲/编曲/专辑/发行年份"
            onClick={() => { closeMenus(); setStoryOpen(true); }}
          >
            故事卡
          </button></>) },
    { id: 'quality', label: '音质', node: (<><span className="fs-quality">
            {qualityText ? `音质：${qualityText}` : ''}
            {resolvedOpt?.vip ? ' · VIP' : ''}
          </span>
          <span className="fs-quality-row fs-quality-top">
            <Dropdown value={selectedQuality} title="切换音质" ariaLabel="切换音质" align="right"
              options={[
                { value: 'auto', label: '自动（VIP 优先）' },
                ...qualityOptions.map((q) => ({ value: q.value, label: qualityLabel(q.value), badge: q.vip ? 'VIP' : undefined })),
              ]}
              onChange={(val) => void p.changeQuality(val)} />
          </span></>) },
  ];

  return (
    <div
      ref={fsRootRef}
      className={`fullscreen fs-layout-${layout}${chromeHidden ? ' chrome-hidden' : ''}${cursorHidden ? ' fs-cursor-hidden' : ''}${p.duetMode ? ' fs-duet' : ''}${p.reduceMotion ? ' fs-reduce-motion' : ''}${winFsFading ? ' fs-window-fading' : ''}`}
      style={bgStyle}
      onMouseMove={() => { wakeCursor(); if (chromeHidden) wakeRestore(); }}
    >
      <div className="fs-bg-layer" style={bgLayerStyle} aria-hidden="true">
        {customBg
          ? (p.fullscreenBgType === 'video'
            ? <video src={fsBgUrl} className="fs-custom-bg" autoPlay loop muted playsInline aria-hidden="true" />
            : <img src={fsBgUrl} alt="" className="fs-custom-bg" aria-hidden="true" />)
          : !plainBg && coverSrc && (
            <img src={coverSrc} alt="" className="fs-bg-cover" aria-hidden="true" onError={onCoverError} />
          )}
        {(customBg || !plainBg) && <div className={`fs-bg-shade${customBg ? ' fs-custom-shade' : ''}`} aria-hidden="true" />}
      </div>
      {leavingBg && <div className="fs-layout-leaving" style={{ background: leavingBg }} aria-hidden="true" />}
      {layout === 'ambience' && <MistFlowerCanvas customBg={customBg} reduceMotion={p.reduceMotion} />}
      {layout === 'petals' && !p.reduceMotion && <Petals playing={p.playing} />}
      {!p.reduceMotion && (
        <FullscreenDecor decor={effectiveDecor} density={p.fullscreenDecorDensity} playing={p.playing} />
      )}
      <div className="fs-top fs-chrome" data-tauri-drag-region>
        <button className="icon-btn light" onClick={() => p.setFullscreen(false)}>﹀ 收起</button>
        <span className="fs-top-right">
          {topItems.filter((it) => pinned.includes(it.id)).map((it) => <span key={it.id} className="fs-top-item">{it.node}</span>)}
          <span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${moreOpen ? 'active' : ''}`}
              title="更多：收进菜单的按钮，里面可自定义哪些留在顶栏"
              aria-expanded={moreOpen}
              onClick={() => { const v = !moreOpen; closeMenus(); setMoreOpen(v); }}
            >
              更多 ▾
            </button>
            {moreOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setMoreOpen(false)} />
                <span className="fs-layout-menu fs-more-menu">
                  {FS_MORE_GROUPS.map((g) => {
                    const items = g.ids
                      .map((id) => topItems.find((it) => it.id === id))
                      .filter((it) => it && !pinned.includes(it.id));
                    if (!items.length) return null;
                    return (
                      <span key={g.title} className="fs-more-group">
                        <span className="fs-more-group-title">{g.title}</span>
                        <span className="fs-more-grid">
                          {items.map((it) => (
                            <span key={it!.id} className={`fs-top-item${FS_MORE_WIDE.has(it!.id) ? ' fs-more-wide' : ''}`}>{it!.node}</span>
                          ))}
                        </span>
                      </span>
                    );
                  })}
                  {topItems.every((it) => pinned.includes(it.id)) && <span className="fs-more-empty">全部都在顶栏了</span>}
                  <button
                    className="fs-more-custom-toggle"
                    aria-expanded={moreCustomOpen}
                    onClick={() => setMoreCustomOpen(!moreCustomOpen)}
                  >
                    <span>自定义顶栏</span>
                    <span aria-hidden="true">{moreCustomOpen ? '⌄' : '›'}</span>
                  </button>
                  {moreCustomOpen && (
                    <>
                      <span className="fs-color-title">勾选 = 留在顶栏</span>
                      <span className="fs-more-custom">
                        {topItems.map((it) => (
                          <label key={it.id} className="fs-more-check">
                            <input type="checkbox" checked={pinned.includes(it.id)} onChange={() => togglePinned(it.id)} />
                            {it.label}
                          </label>
                        ))}
                      </span>
                      <button onClick={resetPinned}>恢复默认顶栏</button>
                    </>
                  )}
                </span>
              </>
            )}
          </span>
        </span>
      </div>
      {(layout === 'wordsea' || layout === 'scatter' || FS_NEW_LAYOUTS.includes(layout) || FS_PERSPECTIVE_LAYOUTS.includes(layout) || FS_TRIO_LAYOUTS.includes(layout)) && (
        <div className="fs-title-chip fs-chrome" aria-label={`${song.name} ${song.artist}`}>
          <strong>{song.name}</strong><span>{song.artist}</span>
        </div>
      )}
      <div key={layout} className="fs-layout-enter">{body}</div>
      {/* 睡前渐暗遮罩：z-index 3 盖住装饰层（z 1）与歌词层
          （z 2），装饰随歌词一起渐暗；顶栏/底栏/菜单在
          遮罩之上仍可操作。层序断言在 test-sleep-timer。 */}
      {p.sleep.bedtime && p.sleepRemaining !== null && (
        <div
          className="fs-bedtime-dim"
          aria-hidden="true"
          style={{ opacity: bedtimeDimRatio(p.sleepRemaining, p.sleep.totalMs ?? 0) }}
        />
      )}
      <button
        className={`fs-spectrum-toggle fs-chrome ${p.fullscreenSpectrum ? 'active' : ''}`}
        title={p.fullscreenSpectrum ? '律动条：开（点击关闭）' : '律动条：关（点击开启）'}
        onClick={() => p.setFullscreenSpectrum(!p.fullscreenSpectrum)}
      >
        律动 {p.fullscreenSpectrum ? '开' : '关'}
      </button>
      {chromeHidden && (
        <button
          className={`fs-chrome-restore ${restoreVisible ? '' : 'faded'}`}
          title="显示组件"
          onClick={() => setChromeHidden(false)}
        >
          显示组件
        </button>
      )}
      {fsToast && (
        <div className="fs-layout-notice fs-toast" role="status">
          <span>{fsToast}</span>
          <button title="关闭提示" onClick={() => setFsToast('')}>×</button>
        </div>
      )}
      {p.layoutNotice && p.layoutNotice.songId === (p.current?.id ?? '') && (
        <div className="fs-layout-notice" role="status">
          <span>{p.layoutNotice.text}</span>
          <button title="关闭提示" onClick={p.dismissLayoutNotice}>×</button>
        </div>
      )}
      {storyOpen && <StoryCard song={song} onClose={() => setStoryOpen(false)} />}
      {p.focus.status === 'done' && (
        <div className="fs-layout-notice fs-toast" role="status">
          <span>专注计时结束，休息一下吧。</span>
          <button title="关闭提示" onClick={p.dismissFocusDone}>×</button>
        </div>
      )}
      <ErrorBanner variant="fs" />
    </div>
  );
}
