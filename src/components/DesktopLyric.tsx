import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { DesktopLyricUpdate } from '../lib/types';
import { DL_COLOR_SWATCHES, DL_DEFAULT_STYLE, DL_HIGHLIGHT_SWATCHES, DL_VARIANTS, dlChromeVisible, dlFlowChars, dlLaserCharColor, dlLaserUnifiedColor, dlFontFamily, dlFontMaxWeight, dlHighlightClip, dlHighlightClipVertical, dlIsVerticalVariant, dlLaserCharMotion, dlLineSungWidth, dlCustomColors, dlDisplayColors, DL_VARIANT_DEFAULT_COLORS, dlNeonCharMotion, dlNeonChars, dlVariantColors, dlVerticalCharColor, dlVerticalLayout, dlVerticalTheme, dlWindowSize, normalizeDlStyle, resolveDlLocked } from '../lib/desktopLyricStyle';
import type { DlVerticalTheme } from '../lib/desktopLyricStyle';
import { verticalSubTokens } from '../lib/lyrics';
import { loadAndRegisterCustomFonts } from '../lib/customFonts';
import { pressHandlers } from '../lib/pressAction';

// 桌面歌词窗渲染：主窗口每 200ms 推一次当前行（含逐字时间戳）
// 和推送时刻的播放位置；这里用本地时钟插值（rAF 刷新），
// 逐字高亮不依赖推送频率，暂停时停在推送位置。
// 整窗可拖（data-tauri-drag-region），不做鼠标穿透——
// 穿透了就拖不动也关不掉；关闭走悬停出现的 × 或主窗口开关。
// 工具条图标：统一内联 SVG（currentColor、16px、线宽 2），
// 不用 emoji——各平台渲染大小/配色不一，混在符号里格格不入。
function Icon({ children, filled }: { children: React.ReactNode; filled?: boolean }) {
  return (
    <svg
      width="16" height="16" viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const IconPrev = () => (
  <Icon filled><path d="M6 5v14" stroke="none" /><path d="M19 5v14L9 12z" stroke="none" /></Icon>
);
const IconNext = () => (
  <Icon filled><path d="M18 5v14" stroke="none" /><path d="M5 5v14l10-7z" stroke="none" /></Icon>
);
const IconPlay = () => (
  <Icon filled><path d="M7 4.5v15l13-7.5z" stroke="none" /></Icon>
);
const IconPause = () => (
  <Icon filled><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" stroke="none" /></Icon>
);
const IconHeart = ({ filled }: { filled?: boolean }) => (
  <Icon filled={filled}>
    <path d="M12 20.5C7 16.5 3.5 13.3 3.5 9.6 3.5 7 5.4 5 7.8 5c1.7 0 3.2.9 4.2 2.3C13 5.9 14.5 5 16.2 5c2.4 0 4.3 2 4.3 4.6 0 3.7-3.5 6.9-8.5 10.9z" />
  </Icon>
);
const IconShuffle = () => (
  <Icon>
    <path d="M3 6h4.5c4 0 5.5 12 9.5 12H21" />
    <path d="M17.5 14.5L21 18l-3.5 3.5" />
    <path d="M3 18h4.5c1.7 0 3-2.2 4.2-4.8" />
    <path d="M14.8 10.2C15.9 8 17.2 6 19 6h2" />
    <path d="M17.5 2.5L21 6l-3.5 3.5" />
  </Icon>
);
// 循环图标与全屏/播放条同款（captain 嫌丑全换）：顺序=
// 列表线+右箭头，列表循环=圆角回环，单曲=回环+「1」。
const IconRepeat = ({ mode }: { mode?: string }) => mode === 'all' || mode === 'one' ? (
  <Icon>
    <path d="M17.2 3.2 20.4 6.4l-3.2 3.2" />
    <path d="M20.4 6.4H8.2a4.4 4.4 0 0 0-4.4 4.4v1" />
    <path d="M6.8 20.8 3.6 17.6l3.2-3.2" />
    <path d="M3.6 17.6h12.2a4.4 4.4 0 0 0 4.4-4.4v-1" />
    {mode === 'one' && <path d="M10.6 9.6 12.4 8.3v7.4" strokeWidth="1.8" />}
  </Icon>
) : (
  <Icon>
    <path d="M4 6.5h10.5" />
    <path d="M4 12h10.5" />
    <path d="M4 17.5h6" />
    <path d="M14.5 15.2 17.8 17.5l-3.3 2.3" />
  </Icon>
);
const IconLockOpen = () => (
  <Icon>
    <rect x="4.5" y="11" width="15" height="9.5" rx="2" />
    <path d="M8 11V7.5a4 4 0 0 1 7.8-1.2" />
    <circle cx="12" cy="15.7" r="1.4" fill="currentColor" stroke="none" />
  </Icon>
);


// 定版角标 SVG：144·四角星芒（镭射，captain 2026-12-12
// 挑定）/樱花瓣/小月亮/精细雪花。星芒为粉白四角星+
// 白芯+右上小伴星点，颜色跟镭射统一色/自定义高亮色。
// 雪花六角主枝+分叉小枝+中心六边形，细线描绘不糊。
const BadgeSparkle = () => (
  <svg viewBox="0 0 28 24" aria-hidden="true">
    <path d="M11 1 C11.8 6.4 13.6 9.4 20 12 C13.6 14.6 11.8 17.6 11 23 C10.2 17.6 8.4 14.6 2 12 C8.4 9.4 10.2 6.4 11 1 Z" fill="currentColor" />
    <circle cx="11" cy="12" r="1.7" fill="#ffffff" opacity="0.95" />
    <circle cx="23.5" cy="4.5" r="1.5" fill="currentColor" opacity="0.8" />
    <circle cx="25.5" cy="10" r="0.9" fill="currentColor" opacity="0.55" />
  </svg>
);
const BadgePetal = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 C15 6 19 8 19 13 C19 18 15.5 21.5 12 21.5 C8.5 21.5 5 18 5 13 C5 8 9 6 12 2 Z M12 2 L10.6 5.4 L12 7 L13.4 5.4 Z" fill="currentColor" fillRule="evenodd" /></svg>
);
const BadgeMoon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M19.5 15.5 A8.5 8.5 0 1 1 8.5 4.5 A6.8 6.8 0 1 0 19.5 15.5 Z" fill="currentColor" />
    <path d="M19 2 L19.7 4.3 L22 5 L19.7 5.7 L19 8 L18.3 5.7 L16 5 L18.3 4.3 Z" fill="currentColor" />
  </svg>
);
const BadgeSnow = () => {
  const branches = [0, 60, 120, 180, 240, 300].map((deg) => {
    const a = (deg * Math.PI) / 180;
    const x = 12 + Math.cos(a) * 10, y = 12 + Math.sin(a) * 10;
    const twigs = [0.45, 0.68, 0.88].map((f, j) => {
      const bx = 12 + Math.cos(a) * 10 * f, by = 12 + Math.sin(a) * 10 * f;
      const len = 3.4 - j * 0.9;
      return [35, -35].map((off) => {
        const ta = a + (off * Math.PI) / 180;
        return `M${bx.toFixed(1)} ${by.toFixed(1)} L${(bx + Math.cos(ta) * len).toFixed(1)} ${(by + Math.sin(ta) * len).toFixed(1)}`;
      }).join(' ');
    }).join(' ');
    return `M12 12 L${x.toFixed(1)} ${y.toFixed(1)} ${twigs}`;
  }).join(' ');
  const hex = [0, 60, 120, 180, 240, 300].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return `${(12 + Math.cos(a) * 2.6).toFixed(1)},${(12 + Math.sin(a) * 2.6).toFixed(1)}`;
  }).join(' ');
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round">
      <path d={branches} /><polygon points={hex} />
    </svg>
  );
};

// 竖排主题粒子层：樱花瓣飘落/银粉尘埃/双层雪花，canvas
// rAF 驱动，粒子数克制；暂停只画一帧静止、隐藏不画。
function DlParticles({ theme, playing, highlightColor, highlightCustom }: { theme: DlVerticalTheme; playing: boolean; highlightColor: string; highlightCustom: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvas.clientWidth || 216, H = canvas.clientHeight || 560;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.scale(dpr, dpr);
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    // 高亮色主动选过（含蓝色）粒子主色跟高亮色，未选保持定版。
    const hiCustom = highlightCustom;
    const hiRgb = hiCustom
      ? [1, 3, 5].map((i) => parseInt(highlightColor.slice(i, i + 2), 16))
      : null;
    const rgba = (def: string, alpha: number) => hiRgb
      ? `rgba(${hiRgb[0]},${hiRgb[1]},${hiRgb[2]},${alpha})` : def.replace('A', String(alpha));
    const count = theme === 'sakura' ? 22 : theme === 'moon' ? 42 : 70;
    const ps = Array.from({ length: count }, () => ({
      x: rnd(0, W), y: rnd(0, H), r: rnd(1, theme === 'sakura' ? 4.5 : 2),
      vy: rnd(6, 20), sway: rnd(0.4, 1.4), ph: rnd(0, 6.28), rot: rnd(0, 6.28), vr: rnd(-0.6, 0.6),
    }));
    const flakes = theme === 'ice'
      ? Array.from({ length: 7 }, () => ({ x: rnd(10, W - 10), y: rnd(0, H), r: rnd(7, 13), vy: rnd(5, 11), rot: rnd(0, 6.28), vr: rnd(-0.25, 0.25), ph: rnd(0, 6.28) }))
      : [];
    let raf = 0; let last = performance.now();
    const drawFlake = (x: number, y: number, r: number, rot: number, alpha: number) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
      ctx.strokeStyle = rgba('rgba(190,225,255,A)', alpha); ctx.lineWidth = 1; ctx.lineCap = 'round';
      for (let k = 0; k < 6; k++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r);
        for (const f of [0.45, 0.7]) {
          const len = r * (0.42 - f * 0.2);
          ctx.moveTo(0, -r * f); ctx.lineTo(-len * 0.7, -r * f - len * 0.7);
          ctx.moveTo(0, -r * f); ctx.lineTo(len * 0.7, -r * f - len * 0.7);
        }
        ctx.stroke();
      }
      ctx.restore();
    };
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (!document.hidden) {
        ctx.clearRect(0, 0, W, H);
        for (const p of ps) {
          if (playing) { p.y += p.vy * dt; p.x += Math.sin(now / 900 * p.sway + p.ph) * 12 * dt; p.rot += p.vr * dt; }
          if (p.y > H + 8) { p.y = -8; p.x = rnd(0, W); }
          const tw = 0.55 + 0.45 * Math.sin(now / 700 + p.ph * 3);
          if (theme === 'sakura') {
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.fillStyle = rgba('rgba(255,183,213,A)', 0.34 * tw + 0.18);
            ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.62, 0, 0, 6.29); ctx.fill(); ctx.restore();
          } else if (theme === 'moon') {
            ctx.fillStyle = rgba('rgba(226,238,255,A)', 0.5 * tw);
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.7, 0, 6.29); ctx.fill();
          } else {
            ctx.fillStyle = rgba('rgba(205,232,255,A)', 0.55 * tw);
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.65, 0, 6.29); ctx.fill();
          }
        }
        for (const f of flakes) {
          if (playing) { f.y += f.vy * dt; f.x += Math.sin(now / 1100 + f.ph) * 8 * dt; f.rot += f.vr * dt; }
          if (f.y > H + 16) { f.y = -16; f.x = rnd(10, W - 10); }
          drawFlake(f.x, f.y, f.r, f.rot, 0.34);
        }
      }
      if (playing) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [theme, playing, highlightColor, highlightCustom]);
  return <canvas ref={ref} className="dl-particles" aria-hidden="true" />;
}

export default function DesktopLyric() {
  const [update, setUpdate] = useState<DesktopLyricUpdate | null>(null);
  // 色块排当前给哪个颜色选：正文 color / 高亮 highlight，null 收起。
  const [paletteTarget, setPaletteTarget] = useState<'color' | 'highlight' | null>(null);
  // 工具条样式菜单开关：与色块排互斥，点选/移出/锁定即收起。
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  // 换行转场：旧行淡出浮层（新行靠 key 重挂载淡入上浮，
  // CSS 动画 320ms）。只留上一行，快速切歌不叠影。
  const [fading, setFading] = useState<{ id: number; text: string; vertical: boolean } | null>(null);
  const prevLineRef = useRef<{ key: string; text: string; variant: string } | null>(null);
  // 悬停状态自己跟踪，不靠 CSS :hover：锁定穿透后收不到
  // mouseleave，:hover 会卡住，工具条/深底挂着不消失。
  const [hover, setHover] = useState(false);
  // 点锁定的本地乐观值：当下立即隐藏，不等 200ms 推送；
  // 推送追上后清掉，之后以主窗口推送为准。
  const [localLocked, setLocalLocked] = useState<boolean | null>(null);
  const baseRef = useRef<{ tMs: number; at: number; playing: boolean }>({
    tMs: 0, at: performance.now(), playing: false,
  });
  // 双层纯色填充：底层正文色整行、顶层高亮色整行裁切。
  // 词宽在行/字号/字体变化时实测一次（不每帧测），rAF 每帧
  // 只改顶层的 clip-path/mask，不 setState 重渲染整窗。
  // 不用渐变裁字：离屏渲染字边更薄更毛（captain 说毛刺多）。
  const baseWordElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const hiLayerRef = useRef<HTMLDivElement | null>(null);
  const wordsRef = useRef<{ start: number; end: number }[]>([]);
  const widthsRef = useRef<number[]>([]);
  const fontSizeRef = useRef(DL_DEFAULT_STYLE.fontSize);
  const variantRef = useRef(DL_DEFAULT_STYLE.variant);
  const lastSungRef = useRef(-1);
  // 竖排主题逐字 ref 直改 DOM，不重渲染。
  const flowCharsRef = useRef<{ text: string; start: number; end: number }[]>([]);
  const flowStateRef = useRef({ baseColor: '#ffffff', colorCustom: false, highlightCustom: false });
  // 霓虹逐字动效：底层/顶层逐字 span 同步 transform 对齐，
  // 顶层当前字发光呼吸。ref 直改，不重渲染。
  const neonCharsRef = useRef<{ text: string; start: number; end: number }[]>([]);
  const highlightColorRef = useRef(DL_DEFAULT_STYLE.highlightColor);
  // 镭射角标/竖排主题逐字 ref（直改 DOM 不重渲染）。
  const laserCharElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const laserMainElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const laserReflectElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const laserSparkElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const vCharElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const vBadgeElsRef = useRef<(HTMLSpanElement | null)[]>([]);
  const themeRef = useRef<DlVerticalTheme | null>(null);

  // 镭射角标一帧（40 版）：整行统一色（已唱全浓度、未唱
  // 同色淡显，不再彩虹逐字变色）、当前字跳起 11px 放大
  // 1.12 发光呼吸、右上角四角星光最高点最亮落下淡出、
  // 镜面倒影同步+波纹横移；倒影/星光/光晕同统一色。
  const applyLaser = () => {
    const base = baseRef.current;
    const wall = performance.now();
    const tMs = base.playing ? base.tMs + (wall - base.at) : base.tMs;
    const st = flowStateRef.current;
    const chars = neonCharsRef.current;
    chars.forEach((c, i) => {
      const wrap = laserCharElsRef.current[i];
      const main = laserMainElsRef.current[i];
      const m = dlLaserCharMotion(tMs, c.start, c.end);
      const sung = tMs >= c.start;
      const color = dlLaserCharColor(sung,
        { color: st.baseColor, highlightColor: highlightColorRef.current, colorCustom: st.colorCustom, highlightCustom: st.highlightCustom });
      // 主字/倒影/星光各自独立判空：任一 ref 没挂上不连带
      // 跳过倒影（之前主字 ref 缺失整字 return，倒影有概率
      // 整行不刷新丢失，captain 实证）。
      if (main) {
        main.style.color = color;
        main.style.textShadow = m.glow > 0
          ? `0 0 ${(8 + 12 * m.glow).toFixed(0)}px color-mix(in srgb, ${color} ${Math.round((0.55 + 0.4 * m.glow) * 100)}%, transparent)`
          : sung ? `0 0 7px color-mix(in srgb, ${color} 45%, transparent)` : 'none';
      }
      if (wrap) {
        wrap.style.transform = m.glow > 0
          ? `translateY(${(-m.jumpPx).toFixed(1)}px) scale(${m.scale.toFixed(3)})` : '';
      }
      const refl = laserReflectElsRef.current[i];
      if (refl) {
        refl.style.color = color;
        const ripple = Math.sin(wall / 320 + i * 1.3) * 1.6;
        // 镜像同步：主字上跳，倒影下沉同等距离。
        refl.style.transform = `translate(${ripple.toFixed(1)}px, ${m.jumpPx.toFixed(1)}px) scaleY(-1)`;
      }
      const spark = laserSparkElsRef.current[i];
      if (spark) {
        spark.style.opacity = m.glow > 0.02 ? String(Math.min(1, m.glow * 1.15)) : '0';
        spark.style.color = color;
        // 144 星芒柔和呼吸：小幅摆动不整圈旋转。
        spark.style.transform = `scale(${(0.6 + 0.55 * m.glow).toFixed(2)}) rotate(${(Math.sin(wall / 420 + i) * 14).toFixed(0)}deg)`;
      }
    });
  };

  // 竖排主题一帧：逐字定版配色流动、当前字放大 1.16 提亮（无阴影）、
  // 角标（花瓣/月亮/雪花）呼吸显隐，雪花慢转。次行静止。
  const applyVerticalTheme = () => {
    const theme = themeRef.current;
    if (!theme) return;
    const base = baseRef.current;
    const wall = performance.now();
    const tMs = base.playing ? base.tMs + (wall - base.at) : base.tMs;
    const chars = flowCharsRef.current;
    chars.forEach((c, i) => {
      const el = vCharElsRef.current[i];
      if (!el) return;
      const m = dlNeonCharMotion(tMs, c.start, c.end);
      const isCurrent = tMs > c.start && tMs < c.end;
      el.style.color = dlVerticalCharColor(
        theme, chars.length > 1 ? i / (chars.length - 1) : 0, wall, tMs >= c.start, isCurrent,
        { color: flowStateRef.current.baseColor, highlightColor: highlightColorRef.current, colorCustom: flowStateRef.current.colorCustom, highlightCustom: flowStateRef.current.highlightCustom });
      el.style.transform = m.glow > 0 ? `scale(${(1 + 0.16 * m.glow).toFixed(3)})` : '';
      // 竖排不要阴影光晕（captain 截图字糊）：当前字只放大
      // +颜色提亮区分，不加 text-shadow。
      el.style.textShadow = 'none';
      const badge = vBadgeElsRef.current[i];
      if (badge) {
        // 角标跟高亮色（改过才跟，默认定版角标色走 CSS）。
        badge.style.color = flowStateRef.current.highlightCustom
          ? highlightColorRef.current : '';
        badge.style.opacity = m.glow > 0.02 ? String(Math.min(1, 0.25 + m.glow)) : '0';
        const rot = theme === 'ice' ? (wall / 55) % 360
          : theme === 'sakura' ? Math.sin(wall / 600 + i) * 16 : 0;
        badge.style.transform = `scale(${(0.7 + 0.45 * m.glow).toFixed(2)}) rotate(${rot.toFixed(0)}deg)`;
      }
    });
  };

  const applyProgress = () => {
    if (variantRef.current === 'neon') { applyLaser(); return; }
    if (themeRef.current) { applyVerticalTheme(); return; }
    const el = hiLayerRef.current;
    if (!el) return;
    const base = baseRef.current;
    const now = base.playing ? base.tMs + (performance.now() - base.at) : base.tMs;
    const sung = dlLineSungWidth(now, wordsRef.current, widthsRef.current);
    if (Math.abs(sung - lastSungRef.current) < 0.1) return;
    lastSungRef.current = sung;
    const total = widthsRef.current.reduce((a, b) => a + b, 0);
    // 羽化带约 1.5 个字宽，扫过边缘柔和不硬切。竖排同理
    // 换纵向裁切（widthsRef 存的是词高）。
    const clip = dlIsVerticalVariant(variantRef.current) ? dlHighlightClipVertical : dlHighlightClip;
    const { clipPath, maskImage } = clip(sung, total, fontSizeRef.current * 1.5);
    el.style.clipPath = clipPath;
    el.style.maskImage = maskImage;
    el.style.setProperty('-webkit-mask-image', maskImage);
  };

  // 自定义导入字体在本窗单独注册（FontFace 不跨窗共享）；
  // 选了新导入字体时 style.font 变，再拉一次列表注册。
  useEffect(() => {
    void loadAndRegisterCustomFonts();
  }, [update?.style?.font]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen<DesktopLyricUpdate>('desktop-lyric-update', (event) => {
          baseRef.current = {
            tMs: event.payload.tMs,
            at: performance.now(),
            playing: event.payload.playing,
          };
          setUpdate(event.payload);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境（浏览器调试）收不到推送，显示占位 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // 本地时钟：播放中用 rAF 推进高亮裁切（只改 DOM style，
  // 不重渲染）；暂停时不空转，填充停在推送位置。镭射/竖排
  // 主题暂停也要跑（星光旋转/倒影波纹），常开 rAF。
  useEffect(() => {
    if (!update?.playing && variantRef.current !== 'neon' && !themeRef.current) return;
    let raf = 0;
    const loop = () => {
      applyProgress();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // applyProgress 只读 ref，闭包稳定，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update?.playing, update?.style?.variant]);

  const close = async () => {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      // 通知主窗口同步开关状态并隐藏本窗（与 Alt+F4 同一条路）。
      await emit('desktop-lyric-closed');
    } catch { /* 忽略 */ }
  };

  // 工具条按钮：只 emit 动作名给主窗口，播放逻辑不在歌词窗重写；
  // 收藏/随机/循环/锁定状态随主窗口推送同步回来。
  const control = async (action: string) => {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('desktop-lyric-control', action);
    } catch { /* 忽略 */ }
  };

  const line = update?.line ?? null;
  // 自定义样式随推送到达（旧主窗口没带 style 时回默认外观）。
  const style = normalizeDlStyle(update?.style ?? DL_DEFAULT_STYLE);
  // 次行：翻译与罗马音各自开关、都开都显示（captain 定，
  // 罗马音之前被译文顶掉）；都没有时双行/竖排显示下一句。
  const subLines = [line?.translation ?? '', line?.roma ?? ''].filter(Boolean);
  const sub = subLines[0]
    || ((style.variant === 'double' || dlIsVerticalVariant(style.variant))
      ? (update?.nextLine ?? '')
      : '');
  const displaySubs = subLines.length ? subLines : (sub ? [sub] : []);
  const subTokens = verticalSubTokens(sub, subLines.length > 0);
  const subCount = (update?.translationOn ? 1 : 0) + (update?.romaOn ? 1 : 0);
  const locked = resolveDlLocked(localLocked, update?.locked);
  const chromeVisible = dlChromeVisible(hover, locked);
  const isVertical = dlIsVerticalVariant(style.variant);
  const vTheme = dlVerticalTheme(style.variant);
  // 竖排字号按比例缩放（横排 34→竖排 25，照动图 21 版）；
  // 长句按字数缩字号装进窗高，不裁字（dlVerticalLayout）。
  const mainChars = line ? [...line.words.map((w) => w.text).join('')].length : 0;
  const subChars = subTokens.length;
  const effFontSize = isVertical
    ? dlVerticalLayout(style.fontSize, mainChars, subChars, style.letterSpacing).fontSize
    : style.fontSize;

  // 词宽实测：行内容/字号/字体变化时测底层每词宽度并立即
  // 应用一次裁切（切行/暂停/拖进度不靠 rAF 也位置正确）。
  // 200ms 推送同行不重测。字体晚加载会改词宽，fonts.ready
  // 后再测一次。
  const lineKey = line ? line.words.map((w) => `${w.start}:${w.text}`).join('|') : '';
  const lineText = line ? line.words.map((w) => w.text).join('') : '';
  // 换行转场：旧行进淡出浮层 340ms，新行 key 重挂载淡入。
  // 切版式不转场（朝向不同浮层对不上），快速切歌只留最新
  // 一行旧影，不叠影卡死。
  useEffect(() => {
    const prev = prevLineRef.current;
    prevLineRef.current = { key: lineKey, text: lineText, variant: style.variant };
    if (!prev || prev.key === lineKey || !prev.text || !lineText || prev.variant !== style.variant) return;
    setFading({ id: Date.now(), text: prev.text, vertical: isVertical });
    const t = setTimeout(() => setFading(null), 340);
    return () => clearTimeout(t);
    // 只认行变化；variant/isVertical 读当下值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey]);
  useLayoutEffect(() => {
    wordsRef.current = line?.words ?? [];
    flowCharsRef.current = dlFlowChars(line?.words ?? []);
    neonCharsRef.current = dlNeonChars(line?.words ?? []);
    highlightColorRef.current = style.highlightColor;
    flowStateRef.current.baseColor = dlVariantColors(style).color;
    flowStateRef.current.colorCustom = style.colorCustom;
    flowStateRef.current.highlightCustom = style.highlightCustom;
    fontSizeRef.current = effFontSize;
    variantRef.current = style.variant;
    themeRef.current = dlVerticalTheme(style.variant);
    const measure = () => {
      // 横排测词宽、竖排测词高，折算已唱长度同一公式。
        widthsRef.current = (line?.words ?? []).map((_, i) => {
          const rect = baseWordElsRef.current[i]?.getBoundingClientRect();
          return (isVertical ? rect?.height : rect?.width) ?? 0;
        });
      lastSungRef.current = -1;
      applyProgress();
    };
    measure();
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) measure(); }).catch(() => {});
    return () => { cancelled = true; };
    // line 对象每推送都换引用，靠 lineKey 判行变化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey, style.font, style.fontSize, style.letterSpacing, style.variant, style.color, style.highlightColor, style.colorCustom, style.highlightCustom]);

  // 每次推送（暂停/拖进度/同行位置跳变）后同步位置应用一次。
  useEffect(() => {
    wordsRef.current = update?.line?.words ?? [];
    fontSizeRef.current = effFontSize;
    variantRef.current = style.variant;
    themeRef.current = dlVerticalTheme(style.variant);
    lastSungRef.current = -1;
    applyProgress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update]);

  // 推送追上本地乐观值就清掉本地值；主窗口锁定失败时推送
  // 永远不追上，2.5 秒后放弃乐观值回到推送真相，工具条恢复。
  useEffect(() => {
    if (localLocked === null) return;
    if (!!update?.locked === localLocked) {
      setLocalLocked(null);
      return;
    }
    const t = setTimeout(() => setLocalLocked(null), 2500);
    return () => clearTimeout(t);
  }, [localLocked, update?.locked]);

  // 锁定/解锁切换时重置悬停与色块排：锁定立即只剩歌词；
  // 解锁后等鼠标真正移入/移动再出工具条，不靠残留 hover。
  useEffect(() => {
    setHover(false);
    setPaletteTarget(null);
    setStyleMenuOpen(false);
  }, [locked]);

  // 窗尺寸随版式/字号：横排 900 宽自适应高，竖排窄高。
  // 切版式先通知 Rust 挪到该朝向记住的位置（横/竖位置分开
  // 存，免得竖排靠右切回横排 900 宽出屏、或横排贴底切竖排
  // 高窗伸出屏外），再 setSize，最后按显示器范围钳制位置。
  // 失败静默（权限/非 Tauri 环境），样式本身仍生效。
  const variant = style.variant;
  const fontSize = style.fontSize;
  const letterSpacing = style.letterSpacing;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_desktop_lyric_variant', { variant }).catch(() => undefined);
        const { getCurrentWindow, LogicalSize, LogicalPosition, currentMonitor } =
          await import('@tauri-apps/api/window');
        if (cancelled) return;
        const win = getCurrentWindow();
        const size = dlWindowSize(variant, fontSize, 16, 0, letterSpacing, Math.max(1, subCount)); // 固定窗高，换行不跳
        await win.setSize(new LogicalSize(size.width, size.height));
        // 钳制在当前显示器内：靠右/靠底时往回拉，别出屏。
        const monitor = await currentMonitor().catch(() => null);
        if (!monitor || cancelled) return;
        const scale = monitor.scaleFactor || 1;
        const pos = await win.outerPosition();
        const x = pos.x / scale;
        const y = pos.y / scale;
        const ox = monitor.position.x / scale;
        const oy = monitor.position.y / scale;
        const mw = monitor.size.width / scale;
        const mh = monitor.size.height / scale;
        const cx = Math.min(Math.max(x, ox), ox + Math.max(0, mw - size.width));
        const cy = Math.min(Math.max(y, oy), oy + Math.max(0, mh - size.height));
        if (Math.abs(cx - x) > 1 || Math.abs(cy - y) > 1) {
          await win.setPosition(new LogicalPosition(cx, cy));
        }
      } catch { /* 忽略 */ }
    })();
    return () => { cancelled = true; };
  }, [variant, fontSize, letterSpacing, subCount]); // 不随歌词行字数 resize，工具条稳定

  // 版式配色一律用设置双色，改色立即生效（dlVariantColors）。
  const colors = dlVariantColors(style);
  // 工具条圆点/色板显示当前实际颜色：未自定义显示样式定版色，
  // 自定义显示自定义色（同全屏，captain 实报都显示蓝色）。
  const displayColors = dlDisplayColors(style);
  const customColors = dlCustomColors(style);
  const wrapStyle = {
    '--dl-font-family': dlFontFamily(style.font),
    // 字重上限按所选字体真实字重钳制，防合成加粗糊边。
    '--dl-weight-cap': String(dlFontMaxWeight(style.font)),
    '--dl-font-size': `${effFontSize}px`,
    '--dl-letter-spacing': `${style.letterSpacing / 100}em`,
    '--dl-color': colors.color,
    '--dl-highlight': colors.highlightColor,
    // 镭射统一色：扫描光带/初始字色/次行跟它走，与逐字色同源。
    '--dl-laser-color': dlLaserUnifiedColor({
      color: style.color, highlightColor: style.highlightColor,
      colorCustom: style.colorCustom, highlightCustom: style.highlightCustom,
    }),
    '--dl-bg-opacity': String(style.opacity / 100),
  } as CSSProperties;

  return (
    <div
      className={`dl-wrap dl-variant-${style.variant}${isVertical ? ' dl-vertical-family' : ''}${locked ? ' dl-locked' : ''}${chromeVisible ? ' dl-hover' : ''}`}
      data-tauri-drag-region
      style={wrapStyle}
      onMouseEnter={() => { if (!locked) setHover(true); }}
      onMouseMove={() => { if (!locked) setHover(true); }}
      onMouseLeave={() => { setHover(false); setPaletteTarget(null); setStyleMenuOpen(false); }}
    >
      {style.variant === 'neon' ? (
        // 镭射角标（40 版定版）：整行统一色、镜面倒影、扫描
        // 光带、当前字跳起发光、右上角四角星光。
        <div className="dl-laser" data-tauri-drag-region>
          <div className="dl-scan" aria-hidden="true" />
          {/* stage 按行 key 重挂载做淡入转场；扫描光在
              stage 外不重启。倒影是独立一行常驻渲染（高度按
              字号预留、容器 mask 渐隐），不再绝对定位挂在每字
              下靠逐字 mask——那条路换行/重绘时有概率整行丢失。 */}
          <div key={lineKey} className="dl-laser-stage dl-line-enter" data-tauri-drag-region>
          <div className="dl-laser-line" data-tauri-drag-region>
            {line ? dlNeonChars(line.words).map((c, i) => (
              <span key={i} className="dl-laser-char" data-tauri-drag-region
                ref={(el) => { laserCharElsRef.current[i] = el; }}>
                <span className="dl-laser-main" data-tauri-drag-region
                  ref={(el) => { laserMainElsRef.current[i] = el; }}>{c.text === ' ' ? '\u00a0' : c.text}</span>
                <span className="dl-laser-spark" aria-hidden="true"
                  ref={(el) => { laserSparkElsRef.current[i] = el; }}><BadgeSparkle /></span>
              </span>
            )) : (
              <span className="dl-flow-idle" data-tauri-drag-region>
                {update?.title ? `${update.title}${update.artist ? ` - ${update.artist}` : ''}` : '♪ Lyrova'}
              </span>
            )}
          </div>
          {line && (
            <div className="dl-laser-reflect-row" aria-hidden="true">
              {dlNeonChars(line.words).map((c, i) => (
                <span key={i} className="dl-laser-reflect"
                  ref={(el) => { laserReflectElsRef.current[i] = el; }}>{c.text === ' ' ? '\u00a0' : c.text}</span>
              ))}
            </div>
          )}
          {displaySubs.map((s, i) => <div key={i} className="dl-sub" data-tauri-drag-region>{s}</div>)}
          </div>
        </div>
      ) : isVertical ? (
        // 竖排单列：当句一列在右、次行（译文优先，没有显示
        // 下一句）小字列在左，中间细竖线两端淡出。高亮双层
        // 纯色纵向裁切从上到下扫过，与横排同一套折算。
        <div className="dl-vertical" data-tauri-drag-region>
          {displaySubs.map((s, si) => (
            <div key={`${si}:${s}`} className="dl-vcol dl-vcol-sub dl-vsub-enter" data-tauri-drag-region
              style={vTheme && dlCustomColors(style).body ? { color: style.color } : undefined}>
              {verticalSubTokens(s, subLines.length > 0).map((tok, i) => <span key={i} data-tauri-drag-region>{tok}</span>)}
            </div>
          ))}
          {sub && <div className="dl-vdivider" data-tauri-drag-region />}
          {vTheme && <DlParticles theme={vTheme} playing={!!update?.playing} highlightColor={style.highlightColor} highlightCustom={style.highlightCustom} />}
          <div className="dl-vcol dl-vcol-main" data-tauri-drag-region>
            {line && vTheme ? (
              <div key={lineKey} className="dl-vline dl-vline-themed dl-vline-enter" data-tauri-drag-region>
                {dlFlowChars(line.words).map((c, i) => {
                  const corner = 1; // 月亮固定右上角（随机已删）
                  return (
                    <span key={i} className="dl-vchar-wrap" data-tauri-drag-region>
                      <span className="dl-vchar" data-tauri-drag-region
                        ref={(el) => { vCharElsRef.current[i] = el; }}>{c.text}</span>
                      <span className={`dl-vbadge dl-corner-${corner}`} aria-hidden="true"
                        ref={(el) => { vBadgeElsRef.current[i] = el; }}>
                        {vTheme === 'sakura' ? <BadgePetal /> : vTheme === 'moon' ? <BadgeMoon /> : <BadgeSnow />}
                      </span>
                    </span>
                  );
                })}
              </div>
            ) : line ? (
              <div key={lineKey} className="dl-vline dl-vline-enter" data-tauri-drag-region>
                <div className="dl-vlayer dl-layer-base" data-tauri-drag-region>
                  {line.words.map((w, i) => (
                    <span
                      key={i}
                      className="dl-vword"
                      data-tauri-drag-region
                      ref={(el) => { baseWordElsRef.current[i] = el; }}
                    >
                      {w.text}
                    </span>
                  ))}
                </div>
                <div
                  className="dl-vlayer dl-layer-hi"
                  aria-hidden="true"
                  ref={hiLayerRef}
                  style={{ clipPath: 'inset(0 0 100% 0)' }}
                >
                  {line.words.map((w, i) => (
                    <span key={i} className="dl-vword">{w.text}</span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="dl-vidle" data-tauri-drag-region>
                {[...(update?.title || 'Lyrova')].map((ch, i) => (
                  <span key={i} data-tauri-drag-region>{ch}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : line ? (
        <div key={lineKey} className="dl-lines dl-line-enter" data-tauri-drag-region>
          <div className="dl-text" data-tauri-drag-region>
            {/* 双层纯色文字：底层正文色、顶层高亮色裁切到
                已唱宽度。初始全裁，layout effect 绘制前应用。 */}
            <div className="dl-line" data-tauri-drag-region>
              <div className="dl-layer dl-layer-base" data-tauri-drag-region>
                {line.words.map((w, i) => (
                  <span key={i} data-tauri-drag-region
                    ref={(el) => { baseWordElsRef.current[i] = el; }}>
                    {w.text}
                  </span>
                ))}
              </div>
              <div
                className="dl-layer dl-layer-hi"
                aria-hidden="true"
                ref={hiLayerRef}
                style={{ clipPath: 'inset(0 100% 0 0)' }}
              >
                {line.words.map((w, i) => (
                  <span key={i}>{w.text}</span>
                ))}
              </div>
            </div>
          </div>
          {displaySubs.map((s, i) => <div key={i} className="dl-sub" data-tauri-drag-region>{s}</div>)}
        </div>
      ) : (
        <div className="dl-text dl-idle" data-tauri-drag-region>
          {update?.title
            ? `${update.title}${update.artist ? ` - ${update.artist}` : ''}`
            : '♪ Lyrova'}
        </div>
      )}
      {/* 换行转场旧行淡出浮层：与新行淡入交叉 320ms，
          不挡鼠标（pointer-events none），快速切歌只留一行。 */}
      {fading && (
        <div
          key={fading.id}
          className={`dl-prev-line${fading.vertical ? ' dl-prev-vertical' : ''}`}
          aria-hidden="true"
        >
          {fading.text}
        </div>
      )}
      {/* 悬停工具条：切歌/播放/喜欢/随机/循环/锁定。锁定后强制
          不渲染（只剩歌词、背景透明），解锁走设置页或托盘。 */}
      {chromeVisible && (
      <div className="dl-toolbar">
        <button title="上一首" {...pressHandlers(() => void control('prev'))}><IconPrev /></button>
        <button
          title={update?.playing ? '暂停' : '播放'}
          onClick={() => void control('toggle')}
        >
          {update?.playing ? <IconPause /> : <IconPlay />}
        </button>
        <button title="下一首" {...pressHandlers(() => void control('next'))}><IconNext /></button>
        <button
          title={update?.favorite ? '取消喜欢' : '喜欢'}
          className={update?.favorite ? 'active' : ''}
          onClick={() => void control('favorite')}
        >
          <IconHeart filled={!!update?.favorite} />
        </button>
        <button
          title={update?.shuffle ? '随机播放：开' : '随机播放：关'}
          className={update?.shuffle ? 'active' : ''}
          onClick={() => void control('shuffle')}
        >
          <IconShuffle />
        </button>
        <button
          title={update?.repeat === 'one' ? '单曲循环' : update?.repeat === 'all' ? '列表循环' : '顺序播放'}
          className={update?.repeat && update.repeat !== 'off' ? 'active' : ''}
          onClick={() => void control('repeat')}
        >
          <IconRepeat mode={update?.repeat} />
        </button>
        <button
          title="锁定（鼠标穿透，设置页或托盘解锁）"
          onClick={() => { setLocalLocked(true); void control('lock'); }}
        >
          <IconLockOpen />
        </button>
        <span className="dl-toolbar-sep" />
        <button title="字号减小" className="dl-font-btn" onClick={() => void control('font-dec')}>A−</button>
        <button title="字号增大" className="dl-font-btn" onClick={() => void control('font-inc')}>A+</button>
        <button title="字距减小" className="dl-font-btn" onClick={() => void control('spacing-dec')}>距−</button>
        <button title="字距增大" className="dl-font-btn" onClick={() => void control('spacing-inc')}>距+</button>
        <button title="歌词翻译开关" className={`dl-font-btn${update?.translationOn ? ' active' : ''}`}
          onClick={() => void control('translation')}>译</button>
        <button title="罗马音开关" className={`dl-font-btn${update?.romaOn ? ' active' : ''}`}
          onClick={() => void control('roma')}>音</button>
        <button
          title="切换样式"
          className={`dl-font-btn${styleMenuOpen ? ' active' : ''}`}
          onClick={() => { setStyleMenuOpen((v) => !v); setPaletteTarget(null); }}
        >式</button>
        <button
          title={`正文颜色 ${displayColors.body}${customColors.body ? '（自定义）' : '（样式默认）'}`}
          className={paletteTarget === 'color' ? 'active' : ''}
          onClick={() => { setPaletteTarget((v) => (v === 'color' ? null : 'color')); setStyleMenuOpen(false); }}
        >
          <span className="dl-color-dot" style={{ background: displayColors.body }} />
        </button>
        <button
          title={`高亮颜色 ${displayColors.highlight}${customColors.highlight ? '（自定义）' : '（样式默认）'}`}
          className={paletteTarget === 'highlight' ? 'active' : ''}
          onClick={() => { setPaletteTarget((v) => (v === 'highlight' ? null : 'highlight')); setStyleMenuOpen(false); }}
        >
          <span className="dl-color-dot" style={{ background: displayColors.highlight }} />
        </button>
      </div>
      )}
      {/* 样式菜单：工具条「式」点开列全部样式，当前打勾，
          点选即切换存设置（与设置页下拉同步）并自动收起；
          锁定后 chromeVisible 为假不渲染。 */}
      {chromeVisible && styleMenuOpen && (
        <div className="dl-style-menu">
          {DL_VARIANTS.map((v) => (
            <button
              key={v.id}
              className={style.variant === v.id ? 'selected' : ''}
              onClick={() => { void control(`variant:${v.id}`); setStyleMenuOpen(false); }}
            >
              {style.variant === v.id ? '✓ ' : ''}{v.label}
            </button>
          ))}
        </div>
      )}
      {/* 颜色色块排：点工具条正文/高亮圆点展开对应一组色块
          （与设置页同一组），当前色描金圈；选完收起，移出收起。
          锁定后 chromeVisible 为假，色块排一并不渲染。 */}
      {chromeVisible && paletteTarget && (
        <div className="dl-palette">
          {(() => {
            const isBody = paletteTarget === 'color';
            const isCustom = isBody ? customColors.body : customColors.highlight;
            const variantDefault = isBody
              ? DL_VARIANT_DEFAULT_COLORS[style.variant].body
              : DL_VARIANT_DEFAULT_COLORS[style.variant].highlight;
            const stored = isBody ? style.color : style.highlightColor;
            const swatches = (isBody ? DL_COLOR_SWATCHES : DL_HIGHLIGHT_SWATCHES)
              .filter((c) => c !== variantDefault);
            return (
              <>
                <button
                  title={`样式默认 ${variantDefault}`}
                  className={!isCustom ? 'dl-swatch-dot selected' : 'dl-swatch-dot'}
                  style={{ background: variantDefault }}
                  onClick={() => {
                    // 清自定义标记，恢复样式定版配色/流动；
                    // 白色/蓝色色块本身主动选色真生效。
                    void control(isBody ? 'color-default' : 'highlight-default');
                    setPaletteTarget(null);
                  }}
                />
                {swatches.map((c) => (
                  <button
                    key={c}
                    title={c}
                    className={isCustom && stored === c ? 'dl-swatch-dot selected' : 'dl-swatch-dot'}
                    style={{ background: c }}
                    onClick={() => {
                      void control(`${paletteTarget}:${c}`);
                      setPaletteTarget(null);
                    }}
                  />
                ))}
              </>
            );
          })()}
        </div>
      )}
      {chromeVisible && (
        <button className="dl-close" title="关闭桌面歌词" onClick={() => void close()}>
          ×
        </button>
      )}
    </div>
  );
}
