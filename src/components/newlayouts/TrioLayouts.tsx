import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCanvasTextMeasurer, fsCharCells, fsFitScale, fsSubContainerStyle } from '../../lib/fullscreenLayout';
import type { FsCharCell, FsSubFit } from '../../lib/fullscreenLayout';

// 七色归一 611 / 影随声至 608
// （captain 2026-12-16 定留，预览原画移植；窗棂流光
// 2026-12-28 captain 定删）：
// - 七色归一：无实体棱镜（611 去碍眼），未唱七色光谱影
//   散开慢呼吸，唱到合拢成白字浮起，唱过留 16% 色边，
//   底部一条细光谱线压淡。
// - 影随声至：正文在上逐字点亮，影子在下镜像倒映，
//   唱到影字翻正上浮在中线相遇，细长透镜光一闪即退
//   （608 光晕定版，不常驻成团），唱过影子站正落定。
// 逐字进度按真实时间戳连续插值（中文逐字、外文按单词），
// 上下句淡显，译文底部小字，背景透明叠版式渐变/自定义
// 背景/透桌面。

interface TrioProps {
  line?: LyricLine;
  prevLine?: LyricLine;
  nextLine?: LyricLine;
  lineIndex: number;
  tMs: number;
  palette: { accent: string; body: string; theme: string };
  sub?: ReactNode;
  subFit?: FsSubFit;
  onSeek?: () => void;
  nextColor?: string;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (t: number) => { const x = clamp01(t); return x * x * (3 - 2 * x); };

// 字宽单位：CJK 全宽 1，拉丁按字符数折算，长句缩字不溢出。
function cellUnits(cells: FsCharCell[]): number[] {
  return cells.map((c) => {
    let u = 0;
    for (const ch of c.ch) u += /[\u1100-\u9fff\uf900-\ufaff]/.test(ch) ? 1 : 0.55;
    return Math.max(0.4, u);
  });
}
function fontPx(cells: FsCharCell[], cap: number): number {
  const units = cellUnits(cells).reduce((a, b) => a + b, 0) || 1;
  // 舞台约 92vw 可用，每单位含字距约 1.24em。
  return Math.max(20, Math.min(cap, (92 / (units * 1.24)) * 10));
}
const fontSizeCss = (px: number) =>
  `calc(clamp(20px, ${px / 10}vw, ${px * 1.6}px) * var(--fs-font-scale, 1))`;

// 长句 fit（captain 实报影随声至英文长句贴边顶出）：旧
// fontPx 只按字符数估算，没算用户字距/字号缩放/真实字宽。
// 从祖先 CSS 变量读字距、字号缩放、字体，canvas 真实测宽
// + 单元 padding 算缩放，目标左右各留约 4%（92% 宽）；
// 短句 scale=1 走原 fontSizeCss 定版观感零变化，影子与
// 正文共用同一 fitted 字号同缩放。
interface FsEnv { w: number; spacingEm: number; fontScale: number; fontFamily: string }
const FS_ENV_DEFAULT: FsEnv = {
  w: typeof window !== 'undefined' ? window.innerWidth : 1280,
  spacingEm: 0, fontScale: 1,
  fontFamily: "'Noto Serif SC','Songti SC','SimSun',serif",
};
function useFsEnv(): { ref: React.RefObject<HTMLDivElement | null>; env: FsEnv } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [env, setEnv] = useState<FsEnv>(FS_ENV_DEFAULT);
  useLayoutEffect(() => {
    const read = () => {
      const el = ref.current;
      if (!el) return;
      const cs = getComputedStyle(el);
      const next: FsEnv = {
        w: el.clientWidth || window.innerWidth,
        spacingEm: parseFloat(cs.getPropertyValue('--fs-letter-spacing')) || 0,
        fontScale: parseFloat(cs.getPropertyValue('--fs-font-scale')) || 1,
        fontFamily: cs.getPropertyValue('--fs-font-family').trim() || FS_ENV_DEFAULT.fontFamily,
      };
      setEnv((prev) => (
        prev.w === next.w && prev.spacingEm === next.spacingEm
        && prev.fontScale === next.fontScale && prev.fontFamily === next.fontFamily
          ? prev : next
      ));
    };
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  });
  return { ref, env };
}
function fittedFont(
  cells: FsCharCell[], cap: number, padEmPerCell: number, env: FsEnv,
): { css: string; shadowPx: number } {
  const basePx = fontPx(cells, cap);
  const actualPx = Math.min(Math.max(20, (basePx / 10 / 100) * env.w), basePx * 1.6) * env.fontScale;
  const text = cells.map((c) => c.ch).join('');
  const scale = fsFitScale(text, actualPx, env.w * 0.92, fsCanvasTextMeasurer(env.fontFamily, 600), {
    letterSpacingEm: env.spacingEm,
    extraEm: padEmPerCell * cells.length,
  });
  if (scale >= 1) return { css: fontSizeCss(basePx), shadowPx: basePx };
  return { css: `${(actualPx * scale).toFixed(1)}px`, shadowPx: basePx * scale };
}

function cellProgress(cell: FsCharCell, tMs: number): number {
  if (!(cell.end > cell.start)) return tMs >= cell.end ? 1 : 0;
  return clamp01((tMs - cell.start) / (cell.end - cell.start));
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(performance.now()), 50);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function Shell(props: TrioProps & { children: ReactNode; shellRef?: React.RefObject<HTMLDivElement | null> }) {
  return (
    <div
      ref={props.shellRef}
      onClick={props.onSeek}
      style={{
        position: 'relative', zIndex: 2, flex: 1, minHeight: 0,
        overflow: 'hidden', background: 'transparent',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        fontFamily: "var(--fs-font-family, 'Noto Serif SC','Songti SC','SimSun',serif)",
        userSelect: 'none',
        cursor: props.onSeek ? 'pointer' : undefined,
      }}
    >
      {props.children}
      {props.sub ? (
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: 'calc(4% + 118px)', zIndex: 8,
          textAlign: 'center', fontSize: 14, lineHeight: 1.5,
          color: props.palette.body, opacity: 0.8,
          pointerEvents: 'none', padding: '0 24px', ...fsSubContainerStyle(props.subFit),
        }}>{props.sub}</div>
      ) : null}
    </div>
  );
}

function SideLine({ line, color, env }: { line?: LyricLine; color: string; env: FsEnv }) {
  if (!line?.text.trim()) return <div style={{ height: '1.6em', fontSize: 18 }} aria-hidden="true" />;
  const cells = fsCharCells(line);
  // 上下小句固定 0.3em 字距：长句同样按真实宽度缩字留边，
  // 不再 nowrap 顶到 96% 被裁；短句原字号不变。注意
  // maxWidth:96% 必须以整宽 Shell 为基准：外层若是收缩宽
  // 包裹，96% 会按小字自身宽算，末字右半被 overflow 裁掉
  // （captain 2026-12-17 截图《童话》下一句末字「你」），
  // 故各版小字包裹一律 width:100%+flex 居中。
  const basePx = fontPx(cells, 26) * 0.62;
  const actualPx = Math.min(Math.max(20, (basePx / 10 / 100) * env.w), basePx * 1.6) * env.fontScale;
  const scale = fsFitScale(line.text, actualPx, env.w * 0.92, fsCanvasTextMeasurer(env.fontFamily, 600), {
    letterSpacingEm: 0.3, extraEm: 0.3, // textIndent 补偿也占宽
  });
  return (
    <div aria-hidden="true" style={{
      position: 'relative', zIndex: 4, whiteSpace: 'nowrap',
      fontSize: scale >= 1 ? fontSizeCss(basePx) : `${(actualPx * scale).toFixed(1)}px`,
      letterSpacing: '0.3em', textIndent: '0.3em',
      color, opacity: 0.46, fontWeight: 600, lineHeight: 1.4,
      maxWidth: '96%', overflow: 'hidden',
    }}>{line.text}</div>
  );
}

/* ---------------- 七色归一 611 ---------------- */

const SPECTRUM = ['#f27070', '#f2a65a', '#ecd06a', '#6fd598', '#5cc4e8', '#7d83e8', '#b07fe0'];

export function Prism(props: TrioProps) {
  // 自选高亮跟随（captain 2026-12-16 修）：非定版靛蓝
  // #7d83e8 时光谱换自选色深浅七档、主字带自选色调，
  // 默认七色光谱原样。
  const customAccent = props.palette.accent.toLowerCase() === '#7d83e8'
    ? null : props.palette.accent;
  const spectrum = customAccent
    ? [35, 50, 65, 80, 100, 85, 70].map((pct) =>
      `color-mix(in srgb, ${customAccent} ${pct}%, ${pct < 100 ? '#ffffff' : '#000000'})`)
    : SPECTRUM;
  const now = useNow(true);
  const { ref: shellRef, env } = useFsEnv();
  const cells = useMemo(() => (props.line ? fsCharCells(props.line) : []), [props.line]);
  const fitted = fittedFont(cells, 58, 0.14, env);
  const t = now / 1000;
  return (
    <Shell {...props} shellRef={shellRef}>
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(52% 34% at 50% 48%, rgba(185,200,255,.10), rgba(9,10,20,0) 72%)' }} />
      <SideLine line={props.prevLine} color="rgba(214,220,245,1)" env={env} />
      <div key={props.lineIndex} className="fs-trio-line-in" style={{
        position: 'relative', zIndex: 2, display: 'flex', whiteSpace: 'nowrap',
        margin: 'clamp(22px,4.6vh,40px) 0 18px', maxWidth: '98%',
      }}>
        {cells.map((cell, i) => {
          const p = cellProgress(cell, props.tMs);
          const settled = clamp01((props.tMs - cell.end) / Math.max(300, cell.end - cell.start));
          const gather = smooth(p);
          const spread = (1 - gather) + settled * 0.16;
          const lift = Math.sin(gather * Math.PI) * (1 - settled);
          const bright = 0.42 + gather * 0.58;
          return (
            <span key={i} style={{
              position: 'relative', display: 'inline-block', fontWeight: 600,
              lineHeight: 1.3, fontSize: fitted.css, padding: '0 .07em',
              letterSpacing: 'var(--fs-letter-spacing, 0em)',
            }}>
              {spectrum.map((color, k) => {
                const step = k - 3;
                const breathe = 1 + Math.sin(t * 1.5 + i * 0.7 + k * 0.45) * 0.14 * (1 - gather);
                const edge = 0.22 + Math.abs(step) * 0.05;
                const op = edge * (1 - gather) + settled * 0.14;
                return (
                  <span key={k} aria-hidden="true" style={{
                    position: 'absolute', left: 0, top: 0, width: '100%',
                    textAlign: 'center', pointerEvents: 'none', zIndex: 1,
                  }}>
                    <i style={{
                      display: 'inline-block', fontStyle: 'normal', color,
                      mixBlendMode: 'screen', opacity: op.toFixed(3),
                      transform: `translate(${(step * 2.6 * spread * breathe).toFixed(2)}px, ${(step * 1.7 * spread * breathe).toFixed(2)}px)`,
                    }}>{cell.ch}</i>
                  </span>
                );
              })}
              <span style={{
                position: 'relative', zIndex: 2, display: 'inline-block',
                color: customAccent ? `color-mix(in srgb, ${customAccent} ${Math.round(bright * 100)}%, transparent)` : `rgba(255,255,255,${bright.toFixed(3)})`,
                textShadow: gather > 0.02
                  ? `0 0 ${(10 + lift * 14).toFixed(1)}px rgba(255,255,255,${(0.16 + lift * 0.30).toFixed(3)})`
                  : 'none',
                transform: `translateY(${(-lift * 4).toFixed(2)}px) scale(${(1 + lift * 0.06).toFixed(3)})`,
              }}>{cell.ch}</span>
            </span>
          );
        })}
      </div>
      <div aria-hidden="true" style={{
        position: 'relative', zIndex: 2, width: 'min(64%,520px)', height: 1,
        borderRadius: 2, opacity: 0.18, marginBottom: 'clamp(18px,4vh,34px)',
        background: customAccent ? `linear-gradient(90deg,transparent,${spectrum.join(',')},transparent)` : 'linear-gradient(90deg,transparent,#ff5a5a,#ff9a3c,#ffd93c,#4ade80,#38bdf8,#6366f1,#a855f7,transparent)',
      }} />
      <SideLine line={props.nextLine} color="rgba(214,220,245,1)" env={env} />
    </Shell>
  );
}

/* ---------------- 影随声至 608 ---------------- */

export function ShadowDuet(props: TrioProps) {
  // 自选高亮跟随（captain 2026-12-16 修）：非定版影紫
  // #b39dff 时影行/相遇光/中线跟自选色，默认原样。
  const customAccent = props.palette.accent.toLowerCase() === '#b39dff'
    ? null : props.palette.accent;
  const mixA = (pct: number) => `color-mix(in srgb, ${customAccent} ${pct}%, transparent)`;
  const { ref: shellRef, env } = useFsEnv();
  const cells = useMemo(() => (props.line ? fsCharCells(props.line) : []), [props.line]);
  const units = cellUnits(cells);
  const totalUnits = units.reduce((a, b) => a + b, 0) || 1;
  // 正文与影子共用 fitted 字号，长句同缩放左右留边。
  const fitted = fittedFont(cells, 58, 0.14, env);
  // 当前相遇字：正在唱或刚唱完 450ms 内。
  let current = -1;
  let currentFrac = 0;
  cells.forEach((cell, i) => {
    if (current >= 0) return;
    if (props.tMs >= cell.start && props.tMs < cell.end + 450) {
      current = i;
      currentFrac = clamp01((props.tMs - cell.start) / Math.max(1, cell.end - cell.start));
    }
  });
  const glowLeft = current >= 0
    ? ((units.slice(0, current).reduce((a, b) => a + b, 0) + units[current] / 2) / totalUnits) * 100
    : 50;
  const pulse = current >= 0 ? Math.sin(Math.min(1, currentFrac) * Math.PI) : 0;
  const rowStyle: CSSProperties = {
    position: 'relative', zIndex: 2, display: 'flex', whiteSpace: 'nowrap',
    lineHeight: 1.3, maxWidth: '98%',
  };
  const charBase: CSSProperties = {
    display: 'inline-block', fontWeight: 600, fontSize: fitted.css,
    padding: '0 .07em', letterSpacing: 'var(--fs-letter-spacing, 0em)',
    transition: 'color .45s ease, text-shadow .45s ease, transform .6s cubic-bezier(.22,.8,.32,1), filter .5s ease',
  };
  return (
    <Shell {...props} shellRef={shellRef}>
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(44% 22% at 50% 38%, rgba(255,226,196,.06), rgba(11,12,26,0) 70%), radial-gradient(44% 22% at 50% 64%, rgba(167,139,250,.07), rgba(11,12,26,0) 70%)' }} />
      <div style={{ marginBottom: 'clamp(20px,5vh,44px)', width: '100%', display: 'flex', justifyContent: 'center' }}>
        <SideLine line={props.prevLine} color="rgba(205,212,242,1)" env={env} />
      </div>
      <div key={`m${props.lineIndex}`} className="fs-trio-line-in" style={rowStyle}>
        {cells.map((cell, i) => {
          const st = i === current ? 'now' : props.tMs >= cell.end ? 'done' : '';
          return (
            <span key={i} style={{
              ...charBase,
              color: customAccent ? (st === 'now' ? customAccent : st === 'done' ? mixA(88) : mixA(45)) : (st === 'now' ? '#fffdf6' : st === 'done' ? 'rgba(250,247,240,.94)' : 'rgba(226,232,255,.52)'),
              textShadow: st === 'now' ? '0 0 10px rgba(255,228,196,.42), 0 0 22px rgba(255,214,170,.14)' : 'none',
              transform: st === 'now' ? 'translateY(4px)' : 'none',
            }}>{cell.ch}</span>
          );
        })}
      </div>
      <div aria-hidden="true" style={{
        position: 'relative', zIndex: 2, width: 'min(78%,580px)', height: 1,
        margin: 'clamp(14px,3.4vh,26px) 0',
        background: customAccent ? `linear-gradient(90deg, transparent, ${mixA(28)}, transparent)` : 'linear-gradient(90deg, rgba(190,170,255,0), rgba(205,190,255,.28), rgba(190,170,255,0))',
      }}>
        <div style={{
          position: 'absolute', left: 0, top: 0, height: 1,
          width: `${(cells.reduce((a, c) => a + cellProgress(c, props.tMs), 0) / Math.max(1, cells.length)) * 100}%`,
          background: 'linear-gradient(90deg, rgba(255,226,196,0), rgba(255,232,205,.75))',
        }} />
        {/* 608 相遇光：细长透镜，只在相遇瞬间亮一下就退 */}
        <div style={{
          position: 'absolute', width: 76, height: 20, margin: '-10px 0 0 -38px',
          left: `${glowLeft}%`, top: 0, borderRadius: '50%',
          background: 'radial-gradient(50% 50% at 50% 50%, rgba(255,244,224,.5), rgba(255,238,214,.18) 42%, rgba(216,196,255,0) 78%)',
          opacity: current >= 0 ? (0.12 + pulse * 0.5).toFixed(3) : 0,
          transform: `scaleX(${(0.72 + pulse * 0.38).toFixed(3)})`,
          transition: 'left .42s cubic-bezier(.22,.8,.32,1)',
          pointerEvents: 'none',
        }}>
          <div style={{
            position: 'absolute', left: '6%', right: '6%', top: '50%', height: 1,
            background: 'linear-gradient(90deg, rgba(255,238,214,0), rgba(255,244,224,.75), rgba(216,196,255,0))',
          }} />
        </div>
      </div>
      <div key={`s${props.lineIndex}`} className="fs-trio-line-in" style={rowStyle} aria-hidden="true">
        {cells.map((cell, i) => {
          const st = i === current ? 'meet' : props.tMs >= cell.end ? 'done' : '';
          return (
            <span key={i} style={{
              ...charBase,
              color: customAccent ? (st === 'meet' ? mixA(98) : st === 'done' ? mixA(62) : mixA(50)) : (st === 'meet' ? 'rgba(244,238,255,.98)' : st === 'done' ? 'rgba(203,186,255,.62)' : 'rgba(178,156,255,.5)'),
              textShadow: st === 'meet' ? (customAccent ? `0 0 10px ${mixA(48)}, 0 0 22px ${mixA(16)}` : '0 0 10px rgba(216,196,255,.48), 0 0 22px rgba(190,164,255,.16)') : 'none',
              transform: st === 'meet' ? 'translateY(-20px) scaleY(1)' : st === 'done' ? 'translateY(-9px) scaleY(1)' : 'scaleY(-1)',
              filter: st ? 'blur(0)' : 'blur(.4px)',
            }}>{cell.ch}</span>
          );
        })}
      </div>
      <div style={{ marginTop: 'clamp(20px,5vh,44px)', width: '100%', display: 'flex', justifyContent: 'center' }}>
        <SideLine line={props.nextLine} color="rgba(205,212,242,1)" env={env} />
      </div>
    </Shell>
  );
}
