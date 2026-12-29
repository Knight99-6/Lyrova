import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCharCells, fsSubContainerStyle } from '../../lib/fullscreenLayout';
import type { FsSubFit } from '../../lib/fullscreenLayout';

// 心弦微光（captain 2026-12-28 定名，v10 原版移植）：
// 近黑底 #070709、斜向绯红/银白光丝带、上下暗红微光收边、
// 42 颗漂浮微尘、顶部歌名歌手角标（随歌变）、银白心电线
// 在主歌词正下方 cy+12（不挡字，captain 确认）、中央大字
// 逐字加粗高亮（中文逐字等距、英文逐词）、绯红呼吸横线、
// 半截透明渐隐倒影（只露上半截，captain 定）、上下句淡影、
// 四角取景标。底部进度细线不移植：全屏底栏已有进度条，
// 再画一条会重复。逐字进度按真实时间戳（原版演示循环
// 改接播放时间），长句缩字号装下不溢出。
// 自定义/封面背景时画布不铺不透明底、丝带融合叠加不盖图；
// 背景透明度滑杆乘自铺底与丝带（只透底不透歌词，同樱雨/
// 深空口径，captain 2026-12-28 实报新版式透明度不管用）。

interface HeartGlowProps {
  line?: LyricLine;
  prevLine?: LyricLine;
  nextLine?: LyricLine;
  lineIndex: number;
  tMs: number;
  palette: { accent: string; body: string; theme: string };
  sub?: ReactNode;
  subFit?: FsSubFit;
  onSeek?: () => void;
  customBg?: boolean;
  bgOpacity?: number;
  songTitle?: string;
  songArtist?: string;
}

function hexRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (c: [number, number, number], a: number) =>
  `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
// 正文色→高亮色按焦点平滑混色：当前字字面本身就是高亮色，
// 与色板/主题色同源（captain 2026-12-28 实报高亮颜色对不上：
// 此前当前字写死暖白、绯红只在光晕里，字面与定版色对不上）。
const mixRgb = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// 丰富多变的心电图（v10 原样）
function ecgSample(u: number, tWorld: number): number {
  const rawPhase = u * 1.95 - tWorld * 0.25;
  const beatIdx = Math.floor(rawPhase);
  const f = rawPhase - beatIdx;
  const r1 = hash(beatIdx * 1.37);
  const r2 = hash(beatIdx * 3.91);
  const r3 = hash(beatIdx * 7.13);
  const r4 = hash(beatIdx * 11.71);
  const centerOffset = (r4 - 0.5) * 0.09;
  const fc = f - centerOffset;
  const morph = 0.65 + 0.52 * Math.sin(tWorld * 0.85 + beatIdx * 2.1);
  const amp = (0.30 + r1 * 1.65) * morph;
  let val = Math.sin(u * 34 + tWorld * 1.1) * 0.9
    + Math.sin(u * 79 - tWorld * 1.6) * 0.45
    + Math.sin(u * 4.1 + tWorld * 0.48) * 2.2;
  if (r2 < 0.15) {
    val -= (4 + r3 * 6) * Math.exp(-Math.pow((fc - 0.42) / 0.045, 2));
    return val;
  }
  const pAmp = 3 + r4 * 4;
  val -= pAmp * Math.exp(-Math.pow((fc - 0.16) / (0.026 + r3 * 0.015), 2));
  val += (6 + r3 * 12) * Math.exp(-Math.pow((fc - 0.285) / 0.0085, 2));
  const rWidth = 0.0068 + r4 * 0.0032;
  val -= (54 * amp) * Math.exp(-Math.pow((fc - 0.315) / rWidth, 2));
  if (r2 > 0.48) {
    const secondGap = 0.042 + r3 * 0.028;
    val -= (26 * amp * (0.45 + r1 * 0.65)) * Math.exp(-Math.pow((fc - (0.315 + secondGap)) / 0.0088, 2));
  }
  if (r2 > 0.80) {
    val -= (14 * amp) * Math.exp(-Math.pow((fc - 0.43) / 0.0095, 2));
  }
  val += (12 + r1 * 18) * Math.exp(-Math.pow((fc - 0.348) / (0.009 + r2 * 0.004), 2));
  val -= (7 + r2 * 10) * Math.exp(-Math.pow((fc - (0.50 + r4 * 0.06)) / (0.038 + r3 * 0.024), 2));
  return val;
}

interface Particle { x: number; y: number; r: number; vx: number; vy: number; a: number; phase: number }

export default function HeartGlow(props: HeartGlowProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // 离屏小画布：透明通道渐隐倒影，不产生黑块分层（v10 原样）
    const refCanvas = document.createElement('canvas');
    const refCtx = refCanvas.getContext('2d');
    if (!refCtx) return;

    const particles: Particle[] = [];
    for (let i = 0; i < 42; i++) {
      particles.push({
        x: Math.random(), y: Math.random(),
        r: 0.6 + Math.random() * 1.4,
        vx: (Math.random() - 0.5) * 0.008,
        vy: -0.004 - Math.random() * 0.01,
        a: 0.14 + Math.random() * 0.30,
        phase: Math.random() * Math.PI * 2,
      });
    }

    let w = 1; let h = 1; let dpr = 1;
    let fontFamily = '"Noto Serif SC", "PingFang SC", "Inter", serif';
    let fontScale = 1; let letterSpacingEm = 0;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, wrap.clientWidth || 1);
      h = Math.max(1, wrap.clientHeight || 1);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      refCanvas.width = Math.max(1, Math.floor(w * dpr));
      refCanvas.height = Math.max(1, Math.floor(120 * dpr));
      const cs = getComputedStyle(wrap);
      fontFamily = cs.getPropertyValue('--fs-font-family').trim() || fontFamily;
      fontScale = parseFloat(cs.getPropertyValue('--fs-font-scale')) || 1;
      letterSpacingEm = parseFloat(cs.getPropertyValue('--fs-letter-spacing')) || 0;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const startTime = performance.now();
    let raf = 0;
    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      try {
        const p = propsRef.current;
        const bgOpacity = Math.max(0, Math.min(1, p.bgOpacity ?? 1));
        const accent = hexRgb(p.palette.accent, [235, 58, 82]);
        const bodyCustom = p.palette.body.toLowerCase() !== '#ffffff';
        const body = bodyCustom ? hexRgb(p.palette.body, [238, 232, 236]) : [238, 232, 236] as [number, number, number];
        const tWorld = (now - startTime) * 0.001;
        const cx = w * 0.5;
        const cy = h * 0.5;
        const breath = 0.5 + 0.5 * Math.sin(tWorld * 0.85);
        const beatPhase = (tWorld * 0.42) % 1;
        const beatKick = Math.pow(Math.max(0, 1 - beatPhase * 5.2), 2.5);

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        // 1. 纯净暗夜炭黑底色（自定义/封面背景时不铺，融合不盖图）
        if (!p.customBg) {
          ctx.fillStyle = `rgba(7, 7, 9, ${bgOpacity.toFixed(3)})`;
          ctx.fillRect(0, 0, w, h);
        }

        // 2. 斜向流动暗光丝带
        ctx.save();
        const drift1 = Math.sin(tWorld * 0.18) * w * 0.08;
        const gRibbon1 = ctx.createLinearGradient(drift1, 0, w * 0.72 + drift1, h);
        gRibbon1.addColorStop(0, rgba(accent, 0));
        gRibbon1.addColorStop(0.45, rgba(accent, (0.032 + breath * 0.02) * bgOpacity));
        gRibbon1.addColorStop(0.55, rgba(accent, (0.024 + breath * 0.015) * bgOpacity));
        gRibbon1.addColorStop(1, rgba(accent, 0));
        ctx.fillStyle = gRibbon1;
        ctx.fillRect(0, 0, w, h);
        const drift2 = Math.cos(tWorld * 0.14) * w * 0.06;
        const gRibbon2 = ctx.createLinearGradient(w + drift2, 0, w * 0.25 + drift2, h);
        gRibbon2.addColorStop(0, 'rgba(210, 218, 232, 0)');
        gRibbon2.addColorStop(0.5, `rgba(210, 218, 232, ${((0.024 + breath * 0.016) * bgOpacity).toFixed(4)})`);
        gRibbon2.addColorStop(1, 'rgba(210, 218, 232, 0)');
        ctx.fillStyle = gRibbon2;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();

        // 3. 上下暗红微光收边
        const topEdge = ctx.createLinearGradient(0, 0, 0, 48);
        topEdge.addColorStop(0, rgba(accent, (0.055 + breath * 0.025) * bgOpacity));
        topEdge.addColorStop(1, rgba(accent, 0));
        ctx.fillStyle = topEdge;
        ctx.fillRect(0, 0, w, 48);
        const botEdge = ctx.createLinearGradient(0, h - 48, 0, h);
        botEdge.addColorStop(0, rgba(accent, 0));
        botEdge.addColorStop(1, rgba(accent, (0.055 + breath * 0.025) * bgOpacity));
        ctx.fillStyle = botEdge;
        ctx.fillRect(0, h - 48, w, 48);

        // 4. 漂浮微尘粒子
        ctx.save();
        for (const pt of particles) {
          pt.x += pt.vx * 0.016;
          pt.y += pt.vy * 0.016;
          if (pt.y < -0.02) { pt.y = 1.02; pt.x = Math.random(); }
          if (pt.x < -0.02) pt.x = 1.02;
          if (pt.x > 1.02) pt.x = -0.02;
          const twinkle = 0.55 + 0.45 * Math.sin(tWorld * 1.1 + pt.phase);
          ctx.fillStyle = `rgba(242, 238, 240, ${(pt.a * twinkle).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x * w, pt.y * h, pt.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 5. 顶部曲目与歌手角标（随歌变，长名缩字装下；y=90/116 躲开全屏顶栏，captain 2026-12-28 实报排版不对字大点）
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const songTitle = p.songTitle ?? '';
        const songArtist = p.songArtist ?? '';
        let titlePx = 17;
        ctx.font = `500 ${titlePx}px "Inter", "PingFang SC", sans-serif`;
        const titleW0 = songTitle ? ctx.measureText(songTitle).width : 0;
        if (titleW0 > w * 0.7) {
          titlePx = Math.max(12, Math.floor(titlePx * (w * 0.7) / titleW0));
          ctx.font = `500 ${titlePx}px "Inter", "PingFang SC", sans-serif`;
        }
        ctx.fillStyle = 'rgba(242, 238, 240, 0.72)';
        if (songTitle) {
          ctx.fillText(songTitle, cx, 90);
          const titleW = ctx.measureText(songTitle).width;
          ctx.fillStyle = rgba(accent, 0.45);
          ctx.fillRect(cx - titleW * 0.5 - 30, 90, 18, 1);
          ctx.fillRect(cx + titleW * 0.5 + 12, 90, 18, 1);
        }
        ctx.font = '400 13px "Inter", "PingFang SC", sans-serif';
        ctx.fillStyle = 'rgba(235, 230, 234, 0.36)';
        if (songArtist) ctx.fillText(songArtist, cx, 116);
        ctx.restore();

        // 6. 纤细银白心电图（主歌词正下方 cy + 12，原样）
        const ecgY = cy + Math.round(Math.max(20, Math.min(52, w * 0.045)) * fontScale * 0.38);
        const ecgAlpha = 0.14 + breath * 0.46 + beatKick * 0.28;
        const ecgGlow = 2 + breath * 7 + beatKick * 6;
        ctx.save();
        ctx.lineWidth = 1.05 + breath * 0.35 + beatKick * 0.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = `rgba(242, 238, 240, ${Math.min(0.7, 0.18 + breath * 0.3 + beatKick * 0.22).toFixed(3)})`;
        ctx.shadowBlur = ecgGlow;
        const gEcg = ctx.createLinearGradient(0, ecgY, w, ecgY);
        gEcg.addColorStop(0, 'rgba(245, 242, 245, 0)');
        gEcg.addColorStop(0.18, `rgba(245, 242, 245, ${(ecgAlpha * 0.48).toFixed(3)})`);
        gEcg.addColorStop(0.5, `rgba(255, 252, 253, ${Math.min(0.95, ecgAlpha).toFixed(3)})`);
        gEcg.addColorStop(0.82, `rgba(245, 242, 245, ${(ecgAlpha * 0.48).toFixed(3)})`);
        gEcg.addColorStop(1, 'rgba(245, 242, 245, 0)');
        ctx.strokeStyle = gEcg;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 2) {
          const u = x / Math.max(1, w);
          const y = ecgY + ecgSample(u, tWorld);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        // 7. 当前歌词（逐字进度接真实时间戳）
        const line = p.line;
        const cells = line ? fsCharCells(line) : [];
        const tokens = cells.map((c) => c.ch);
        let activeFloat = -1;
        if (line && cells.length) {
          activeFloat = 0;
          for (let i = 0; i < cells.length; i++) {
            const c = cells[i];
            if (p.tMs >= c.end) activeFloat = i + 1;
            else if (p.tMs > c.start && c.end > c.start) {
              activeFloat = i + (p.tMs - c.start) / (c.end - c.start);
              break;
            } else { activeFloat = i - 0.001; break; }
          }
          if (p.tMs < line.start) activeFloat = -1;
        }
        let baseSize = Math.max(28, Math.min(52, w * 0.045)) * fontScale;
        // 按每个单位的实际宽度排（captain 2026-12-28 截图
        // 《One Last Kiss》心弦歌词重叠）：此前整行只要含一个
        // 汉字就按汉字等距 1.08em 排，英文词 One/Last/Kiss
        // 实际宽远超间距、逐个叠到下一个字上。现统一量宽：
        // 相邻两个单宽字（汉字/假名/谚文/全角）间距 0.08em，
        // 与原汉字等距 1.08em 中心距一致，纯中文观感不变；
        // 其余相邻单位（英文词与词、词与汉字）间距 0.32em。
        // 量宽用 600 字重，当前字加粗也不挤邻字。
        const isWideChar = (t: string) => [...t].length === 1
          && /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(t);
        const gapOf = (a: string, b: string, size: number) =>
          ((isWideChar(a) && isWideChar(b) ? 0.08 : 0.32) + letterSpacingEm) * size;
        const widthsOf = (size: number) => {
          ctx.font = `600 ${size}px ${fontFamily}`;
          return tokens.map((t) => ctx.measureText(t).width);
        };
        const totalOf = (size: number, widths: number[]) => {
          let sum = widths.reduce((a, b) => a + b, 0);
          for (let i = 1; i < tokens.length; i++) sum += gapOf(tokens[i - 1], tokens[i], size);
          return sum;
        };

        // 长句缩字号装下（原版演示短句不触发，观感不变）
        const total0 = tokens.length ? totalOf(baseSize, widthsOf(baseSize)) : 0;
        if (total0 > w * 0.92) baseSize = Math.max(13, baseSize * (w * 0.92) / total0);
        const tokenWidths = widthsOf(baseSize);
        const lyricTotalW = totalOf(baseSize, tokenWidths);

        const sideLine = (text: string | undefined, y: number) => {
          if (!text) return;
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          let px = Math.round(baseSize * 0.46);
          ctx.font = `300 ${px}px "Inter", "PingFang SC", sans-serif`;
          const tw = ctx.measureText(text).width;
          if (tw > w * 0.92) {
            px = Math.max(10, Math.floor(px * (w * 0.92) / tw));
            ctx.font = `300 ${px}px "Inter", "PingFang SC", sans-serif`;
          }
          ctx.fillStyle = 'rgba(235, 230, 234, 0.30)';
          ctx.fillText(text, cx, y);
          ctx.restore();
        };
        sideLine(p.prevLine?.text, cy - Math.max(84, baseSize * 1.9));

        const positions: number[] = [];
        {
          let cursor = cx - lyricTotalW * 0.5;
          for (let i = 0; i < tokens.length; i++) {
            positions.push(cursor + tokenWidths[i] * 0.5);
            cursor += tokenWidths[i] + (i + 1 < tokens.length ? gapOf(tokens[i], tokens[i + 1], baseSize) : 0);
          }
        }

        const focusOf = (i: number) => {
          const dist = Math.abs(i - activeFloat);
          return Math.exp(-dist * dist * 1.4);
        };

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < tokens.length; i++) {
          const focus = focusOf(i);
          const scale = 1 + focus * 0.06 + beatKick * 0.02;
          const yOff = -focus * 3;
          const alpha = 0.62 + focus * 0.38;
          ctx.save();
          ctx.translate(positions[i], cy + yOff);
          ctx.scale(scale, scale);
          ctx.font = `${focus > 0.45 ? '600 ' : '400 '}${baseSize}px ${fontFamily}`;
          const tint = Math.max(0, Math.min(1, (focus - 0.35) / 0.65));
          ctx.fillStyle = rgba(mixRgb(body, accent, tint), alpha);
          if (focus > 0.35) {
            ctx.shadowColor = rgba(accent, focus * 0.38);
            ctx.shadowBlur = 14 * focus;
          }
          ctx.fillText(tokens[i], 0, 0);
          ctx.restore();
        }
        ctx.restore();

        // 绯红呼吸横线（主歌词与倒影之间，原样）
        const breathLineW = Math.min(w * 0.42, lyricTotalW + 28) * (0.94 + breath * 0.08);
        const lineY = cy + Math.round(baseSize * 0.78);
        ctx.save();
        const gLine = ctx.createLinearGradient(cx - breathLineW * 0.5, lineY, cx + breathLineW * 0.5, lineY);
        gLine.addColorStop(0, rgba(accent, 0));
        gLine.addColorStop(0.5, rgba(accent, 0.35 + breath * 0.35));
        gLine.addColorStop(1, rgba(accent, 0));
        ctx.fillStyle = gLine;
        ctx.fillRect(cx - breathLineW * 0.5, lineY, breathLineW, 1.1);
        ctx.restore();

        // 半截透明渐隐倒影（离屏 + destination-in，原样）
        const refHeight = Math.round(baseSize * 0.46);
        refCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        refCtx.save();
        refCtx.clearRect(0, 0, w, 120);
        refCtx.textAlign = 'center';
        refCtx.textBaseline = 'middle';
        refCtx.fillStyle = 'rgba(238, 232, 236, 0.28)';
        const localRefCenterY = Math.round(baseSize * 0.42);
        for (let i = 0; i < tokens.length; i++) {
          const focus = focusOf(i);
          const scale = 1 + focus * 0.06 + beatKick * 0.02;
          const yOff = focus * 3;
          refCtx.save();
          refCtx.translate(positions[i], localRefCenterY + yOff);
          refCtx.scale(scale, -scale * 0.78);
          refCtx.font = `${focus > 0.45 ? '600 ' : '400 '}${baseSize}px ${fontFamily}`;
          refCtx.fillText(tokens[i], 0, 0);
          refCtx.restore();
        }
        refCtx.globalCompositeOperation = 'destination-in';
        const maskGrad = refCtx.createLinearGradient(0, 0, 0, refHeight);
        maskGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
        maskGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0.35)');
        maskGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        refCtx.fillStyle = maskGrad;
        refCtx.fillRect(0, 0, w, 120);
        refCtx.restore();
        if (refCanvas.width > 0 && refCanvas.height > 0 && w > 0 && refHeight > 0) {
          ctx.drawImage(
            refCanvas,
            0, 0, refCanvas.width, Math.min(refCanvas.height, Math.floor(refHeight * dpr)),
            0, lineY + 1, w, refHeight,
          );
        }

        sideLine(p.nextLine?.text, cy + Math.max(112, baseSize * 2.4));

        // 8. 四角取景标（原样）
        ctx.save();
        ctx.strokeStyle = 'rgba(235, 230, 234, 0.24)';
        ctx.lineWidth = 1;
        const pad = 22; const len = 12;
        ctx.beginPath();
        ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
        ctx.moveTo(w - pad - len, pad); ctx.lineTo(w - pad, pad); ctx.lineTo(w - pad, pad + len);
        ctx.moveTo(pad, h - pad - len); ctx.lineTo(pad, h - pad); ctx.lineTo(pad + len, h - pad);
        ctx.moveTo(w - pad - len, h - pad); ctx.lineTo(w - pad, h - pad); ctx.lineTo(w - pad, h - pad - len);
        ctx.stroke();
        ctx.restore();
      } catch {
        // 单帧异常不中断动画（原版 try/catch 同口径）
      }
    };
    raf = requestAnimationFrame(render);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return (
    <div
      ref={wrapRef}
      onClick={props.onSeek}
      style={{
        position: 'relative', zIndex: 2, flex: 1, minHeight: 0,
        overflow: 'hidden', background: 'transparent',
        userSelect: 'none',
        cursor: props.onSeek ? 'pointer' : undefined,
      }}
    >
      <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }} aria-hidden="true" />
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
