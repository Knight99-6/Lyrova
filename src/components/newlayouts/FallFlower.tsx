// 落花化蝶：百分百复刻预览原画 layout-380（Gemini 原画适配版）。
// 花瓣聚拢凝字 -> 唱完散成小蝶飞离 / 落水起涟漪；字位置大小
// 随机一大一小、字间距保底推开不挨近、无阴影；巨字水印取唱得
// 最久的字 screen 混合。全部参数/缓动/颜色/字号/位置按原画
// JS/CSS 原样移植（hex 已去掉误加的类名前缀），只把原画写死的
// 四句 4 秒轮换换成真实逐字时间：上句散蝶、本句聚字唱字、
// 下句花瓣预聚，三句交叠方式与原画一致。背景透明。
import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCharCells, fsEstimateTextWidthEm, fsLongestChar, fsSeededRandom, fsSubContainerStyle } from '../../lib/fullscreenLayout';
import type { FsSubFit } from '../../lib/fullscreenLayout';

// ---- 原画 Ease 原样 ----
const Ease = {
  clamp: (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)),
  lerp: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (e0: number, e1: number, x: number) => {
    const t = Ease.clamp((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  },
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
};

interface PetalSeed { inAngle: number; inDistF: number; rot0: number; size: number }
interface CharLayout {
  ch: string;
  tOn: number; // 相对句首秒（原画 tOn）
  dur: number; // 秒（原画 dur）
  x: number; // 相对中心，W 的分数（原画 x，钳 ±0.40）
  y: number; // 相对 0.45H，H 的分数（原画 y，钳 ±0.30）
  size: number; // minDim 的分数（原画 size）
  bScale: number; // 蝶大小随机（原画 bScale）
  fate: 'butterfly' | 'ripple';
  petals: PetalSeed[];
}
interface Verse {
  key: string;
  startMs: number;
  period: number; // 原画每句 4.0s 的对应量：句长秒
  scatterBase: number; // 原画 scatterStart 基数 3.75 = 周期 - 0.25
  longest: string;
  chars: CharLayout[];
}

// 原画四句手写坐标的规律：横向等距铺开（步长约 0.096，8 字
// 跨度 -0.32..0.35），纵向上下交错（偶字约 -0.11、奇字约
// -0.01），唱得久的字更大（dur 0.30->约 0.044、0.85->约
// 0.074、1.05->0.080），久字化蝶、短字落水。之后完全按原画
// 做随机错落 + 字间距保底推开 + 钳位。长句分行并等比缩小
// 字号与保底距离，保证不溢出、不挨近（原画只有 7-8 字一句）。
function buildVerse(line: LyricLine, idx: number): Verse {
  const cells = fsCharCells(line);
  const n = cells.length;
  const rnd = fsSeededRandom(`${line.text}#${idx}`);
  const rows = n <= 9 ? 1 : n <= 18 ? 2 : 3;
  const perRow = Math.max(1, Math.ceil(n / rows));
  // 字号缩放按有效宽度：英文整词宽 >1em，只按单元数长
  // 英文句字太大挤边；中文 effEm=字数与原口径一致。
  const effEm = Math.max(n, cells.reduce((a, c) => a + fsEstimateTextWidthEm(c.ch), 0));
  const sizeScale = effEm <= 8 ? 1 : Math.sqrt(8 / effEm);
  const chars: CharLayout[] = cells.map((c, i) => {
    const tOn = (c.start - line.start) / 1000;
    const dur = Math.max(0, (c.end - c.start) / 1000);
    const row = Math.floor(i / perRow);
    const col = i - row * perRow;
    const rowCount = Math.min(perRow, n - row * perRow);
    const spacing = rowCount > 1 ? Math.min(0.096, 0.68 / (rowCount - 1)) : 0;
    const rowY = rows === 1 ? 0 : (row - (rows - 1) / 2) * (rows === 2 ? 0.26 : 0.2);
    let x = (col - (rowCount - 1) / 2) * spacing;
    let y = -0.06 + (i % 2 ? 0.05 : -0.05) + rowY;
    let size = Ease.clamp(0.032 + dur * 0.046, 0.038, 0.08) * sizeScale;
    // 字位置随机错落（每字独立偏移与大小微调）：原画原样，
    // 随机源换文本种子，同句形状固定、重播不重排。
    x += (rnd() - 0.5) * 0.14;
    y += (rnd() - 0.5) * 0.1;
    size *= 0.62 + rnd() * 0.85;
    const bScale = 0.55 + rnd() * 0.8;
    return {
      ch: c.ch, tOn, dur, x, y, size, bScale,
      fate: dur >= 0.45 ? 'butterfly' : 'ripple',
      // 每字 3 片聚拢花瓣：原画公式（vIdx 用句序号）。
      petals: Array.from({ length: 3 }, (_, pIdx) => ({
        inAngle: (pIdx * 2.1 + i * 1.3 + idx) % (Math.PI * 2),
        inDistF: 0.16 + pIdx * 0.06,
        rot0: (pIdx - 1) * 1.1,
        size: 8 + pIdx * 3,
      })),
    };
  });
  // 字间距保底：任意两字推开到最小距离，不挨太近（原画原样，
  // 长句保底距离随字号等比缩小）。
  const minD = 0.13 * sizeScale;
  for (let iter = 0; iter < 60; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = chars[i], b = chars[j];
      let dx = b.x - a.x, dy = (b.y - a.y) * 1.6;
      const d = Math.hypot(dx, dy);
      if (d < minD && d > 0.0001) {
        const push = (minD - d) / 2; dx /= d; dy /= d;
        a.x -= dx * push; a.y -= dy * push / 1.6;
        b.x += dx * push; b.y += dy * push / 1.6;
        moved = true;
      }
    }
    if (!moved) break;
  }
  chars.forEach((c) => {
    c.x = Math.max(-0.4, Math.min(0.4, c.x));
    c.y = Math.max(-0.3, Math.min(0.3, c.y));
  });
  const contentEnd = chars.reduce((m, c) => Math.max(m, c.tOn + c.dur), 0);
  const lastTOn = chars.reduce((m, c) => Math.max(m, c.tOn), 0);
  const lineDur = line.end > line.start ? (line.end - line.start) / 1000 : 4.0;
  // 原画：周期 4.0、末字唱完约 4.2、散开基数 3.75。
  const period = Math.max(lineDur, contentEnd - 0.2, 0.6);
  const scatterBase = Math.max(period - 0.25, lastTOn + 0.35);
  return {
    key: `${idx}@${line.start}`,
    startMs: line.start,
    period,
    scatterBase,
    longest: fsLongestChar(line),
    chars,
  };
}

// 绘制单片花瓣（原画原样）。
function drawSinglePetal(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, len: number, alpha: number) {
  if (alpha <= 0.005) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(-len * 0.4, 0);
  ctx.quadraticCurveTo(0, -len * 0.42, len * 0.55, 0);
  ctx.quadraticCurveTo(0, len * 0.42, -len * 0.4, 0);
  ctx.closePath();
  ctx.fillStyle = `rgba(246, 196, 210, ${(alpha * 0.34).toFixed(3)})`;
  ctx.fill();
  ctx.restore();
}

// 绘制真实凤蝶剪影（前翅 + 后翅分体自然贝塞尔轮廓 + 绕身体
// 纵轴的 3D 透视旋转开合，原画原样）。
function drawRealisticButterfly(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  heading: number, flapAngle: number, scale: number, alpha: number,
) {
  if (alpha <= 0.005) return;
  const s = 8 * scale;
  const pitch = 0.42;
  const cosF = Math.cos(flapAngle);
  const sinF = Math.sin(flapAngle);
  function projectWing(wx: number, wy: number, side: number): [number, number] {
    const x3 = side * wx * cosF;
    const z3 = wx * sinF;
    const y3 = wy;
    const px = x3 + side * z3 * 0.18;
    const py = y3 - z3 * Math.sin(pitch);
    return [px, py];
  }
  function traceWingSide(side: number) {
    const f0 = projectWing(0, -s * 0.18, side);
    const f1 = projectWing(s * 0.55, -s * 0.92, side);
    const f2 = projectWing(s * 1.28, -s * 0.78, side);
    const f3 = projectWing(s * 1.18, -s * 0.16, side);
    const f4 = projectWing(s * 0.72, s * 0.06, side);
    const f5 = projectWing(0, s * 0.04, side);
    ctx.beginPath();
    ctx.moveTo(f0[0], f0[1]);
    ctx.bezierCurveTo(f1[0], f1[1], f2[0], f2[1], f3[0], f3[1]);
    ctx.quadraticCurveTo(f4[0], f4[1], f5[0], f5[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const h0 = projectWing(0, s * 0.02, side);
    const h1 = projectWing(s * 0.88, s * 0.08, side);
    const h2 = projectWing(s * 0.92, s * 0.62, side);
    const h3 = projectWing(s * 0.56, s * 0.98, side);
    const h4 = projectWing(s * 0.36, s * 0.76, side);
    const h5 = projectWing(s * 0.08, s * 0.56, side);
    const h6 = projectWing(0, s * 0.34, side);
    ctx.beginPath();
    ctx.moveTo(h0[0], h0[1]);
    ctx.bezierCurveTo(h1[0], h1[1], h2[0], h2[1], h3[0], h3[1]);
    ctx.quadraticCurveTo(h4[0], h4[1], h5[0], h5[1]);
    ctx.quadraticCurveTo(h6[0], h6[1], h0[0], h0[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading + Math.PI * 0.5);
  ctx.fillStyle = `rgba(248, 206, 220, ${(alpha * 0.36).toFixed(3)})`;
  ctx.strokeStyle = `rgba(255, 228, 236, ${(alpha * 0.32).toFixed(3)})`;
  ctx.lineWidth = 0.7;
  traceWingSide(-1);
  traceWingSide(1);
  ctx.strokeStyle = `rgba(245, 200, 215, ${(alpha * 0.45).toFixed(3)})`;
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.32);
  ctx.lineTo(0, s * 0.36);
  ctx.moveTo(0, -s * 0.32);
  ctx.quadraticCurveTo(-s * 0.14, -s * 0.56, -s * 0.22, -s * 0.58);
  ctx.moveTo(0, -s * 0.32);
  ctx.quadraticCurveTo(s * 0.14, -s * 0.56, s * 0.22, -s * 0.58);
  ctx.stroke();
  ctx.restore();
}

// 绘制落花触水激起的椭圆水面涟漪（原画原样）。
function drawWaterRipple(
  ctx: CanvasRenderingContext2D, minDim: number,
  x: number, waterY: number, prog: number, alpha: number,
) {
  if (prog <= 0 || prog >= 1 || alpha <= 0.005) return;
  const rX = Ease.outCubic(prog) * (minDim * 0.085);
  const rY = rX * 0.32;
  const op = (1 - prog) * alpha * 0.35;
  ctx.save();
  ctx.strokeStyle = `rgba(235, 210, 225, ${op.toFixed(3)})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(x, waterY, rX, rY, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (prog > 0.22) {
    const p2 = (prog - 0.22) / 0.78;
    const rX2 = Ease.outCubic(p2) * (minDim * 0.06);
    ctx.strokeStyle = `rgba(235, 210, 225, ${((1 - p2) * alpha * 0.25).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(x, waterY, rX2, rX2 * 0.32, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export default function FallFlower(props: {
  line?: LyricLine;
  prevLine?: LyricLine;
  nextLine?: LyricLine;
  lineIndex: number;
  tMs: number;
  palette: { accent: string; body: string; theme: string };
  watermarkOpacity: number;
  sub?: ReactNode;
  subFit?: FsSubFit;
  onSeek?: () => void;
  nextColor?: string;
}) {
  const { line, prevLine, nextLine, lineIndex, sub, subFit, onSeek, palette } = props;
  const verses = useMemo(() => {
    const list: Verse[] = [];
    if (prevLine) list.push(buildVerse(prevLine, lineIndex - 1));
    if (line) list.push(buildVerse(line, lineIndex));
    if (nextLine) list.push(buildVerse(nextLine, lineIndex + 1));
    return list;
  }, [line, prevLine, nextLine, lineIndex]);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wmRefs = useRef(new Map<string, HTMLDivElement>());
  const charRefs = useRef(new Map<string, HTMLDivElement>());
  const sizeRef = useRef({ W: 0, H: 0 });
  const stateRef = useRef({ verses, tMs: props.tMs, watermarkOpacity: props.watermarkOpacity, accent: props.palette.accent });
  stateRef.current = { verses, tMs: props.tMs, watermarkOpacity: props.watermarkOpacity, accent: props.palette.accent };

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = root.clientWidth, H = root.clientHeight;
      sizeRef.current = { W, H };
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(root);

    let raf = 0;
    const render = () => {
      raf = requestAnimationFrame(render);
      const { W, H } = sizeRef.current;
      if (!W || !H) return;
      const minDim = Math.min(W, H);
      const { verses: vs, tMs, watermarkOpacity, accent } = stateRef.current;
      // 自选高亮跟随（captain 2026-12-16 修）：非定版樱粉
      // #ff9ec4 时唱到字/未唱字/水印跟自选色，默认原样。
      const customAccent = accent.toLowerCase() === '#ff9ec4' ? null : accent;
      const elapsed = tMs / 1000; // 歌词进度只跟 tMs（原画 elapsed）
      ctx.clearRect(0, 0, W, H);

      // 底部极淡静谧水面微光（背景本身透明）。captain 实报
      // 水面太高、异色层切画面：水面压到八成半以下，花瓣
      // 落点/涟漪随 waterLineY 一起下移；渐变顶部透明起
      // 不留硬边。
      const waterLineY = H * 0.86;
      const waterGrad = ctx.createLinearGradient(0, waterLineY, 0, H);
      waterGrad.addColorStop(0, 'rgba(245, 205, 218, 0)');
      waterGrad.addColorStop(0.4, 'rgba(245, 205, 218, 0.05)');
      waterGrad.addColorStop(1, 'rgba(245, 205, 218, 0)');
      ctx.fillStyle = waterGrad;
      ctx.fillRect(0, waterLineY, W, H - waterLineY);

      for (const verse of vs) {
        const rel = (tMs - verse.startMs) / 1000;
        // 1. 巨字水印（随花冠呼吸温柔开合，screen 混合模式）。
        // 原画 fade: smoothstep(-0.6,0.9,rel)*(1-smoothstep(3.5,5.1,rel))，
        // 3.5/5.1 即周期 4.0 的 -0.5/+1.1；breathe 分母 4.2 即周期+0.2。
        const wmEl = wmRefs.current.get(verse.key);
        if (wmEl) {
          const fade = Ease.smoothstep(-0.6, 0.9, rel)
            * (1 - Ease.smoothstep(verse.period - 0.5, verse.period + 1.1, rel));
          if (fade <= 0.005 || !verse.longest) {
            wmEl.style.display = 'none';
          } else {
            wmEl.style.display = 'block';
            wmEl.style.fontSize = `${(minDim * 0.64).toFixed(0)}px`;
            wmEl.style.opacity = (fade * (watermarkOpacity / 100)).toFixed(3);
            const breathe = 0.92 + Math.sin(Ease.clamp(rel / (verse.period + 0.2)) * Math.PI) * 0.12;
            wmEl.style.transform = `translate3d(-50%, -50%, 0) scale(${breathe.toFixed(3)})`;
          }
        }

        // 2. 花瓣聚成字 -> 唱完散成 3D 蝶影 / 落水起涟漪（原画原样）。
        verse.chars.forEach((c, cIdx) => {
          const el = charRefs.current.get(`${verse.key}:${cIdx}`);
          const gatherProg = Ease.outCubic(Ease.smoothstep(c.tOn - 0.75, c.tOn + 0.05, rel));
          const wordAppear = Ease.smoothstep(c.tOn - 0.25, c.tOn + 0.12, rel);
          const scatterStart = verse.scatterBase + cIdx * 0.06;
          const scatterT = Ease.clamp((rel - scatterStart) / 1.75);
          const wordFadeOut = 1 - Ease.smoothstep(scatterStart, scatterStart + 0.65, rel);
          const lifeAlpha = Ease.smoothstep(c.tOn - 0.75, c.tOn - 0.3, rel)
            * (1 - Ease.smoothstep(scatterStart + 1.0, scatterStart + 1.75, rel));
          if (lifeAlpha <= 0.005) {
            if (el) el.style.display = 'none';
            return;
          }
          // 窄屏时按字宽收紧钳位防溢出；16:9 时原画 ±0.40/±0.30 生效。
          // 英文整词按词宽算半宽，靠边词不顶出画面；中文不变。
          const halfGlyph = c.size * minDim * Math.max(0.5, fsEstimateTextWidthEm(c.ch) * 0.6);
          const maxX = Math.min(0.4, Math.max(0, 0.5 - halfGlyph / W));
          const cx = Math.max(-maxX, Math.min(maxX, c.x));
          const cy = Math.max(-0.3, Math.min(0.3, c.y));
          const baseX = W * (0.5 + cx);
          const baseY = H * (0.45 + cy);

          const petalGatherOp = (1 - wordAppear * 0.85) * Ease.smoothstep(c.tOn - 0.75, c.tOn - 0.2, rel);
          if (petalGatherOp > 0.01) {
            c.petals.forEach((p) => {
              const dist = p.inDistF * minDim * (1 - gatherProg);
              const px = baseX + Math.cos(p.inAngle + gatherProg * 1.4) * dist;
              const py = baseY + Math.sin(p.inAngle + gatherProg * 1.4) * dist;
              drawSinglePetal(ctx, px, py, p.rot0 + gatherProg * 2.0, p.size, petalGatherOp);
            });
          }

          if (scatterT > 0.01) {
            if (c.fate === 'butterfly') {
              const flyEase = Ease.inOutSine(scatterT);
              const dirX = cIdx % 2 === 0 ? 1 : -0.75;
              const flapFreq = 7.5;
              const flapWave = Math.sin(elapsed * flapFreq + cIdx * 2.1);
              const flapAngle = 0.22 + (flapWave * 0.5 + 0.5) * 0.98;
              const bx = baseX + flyEase * dirX * minDim * 0.24 + Math.sin(scatterT * 5.2 + cIdx) * 14;
              const by = baseY - flyEase * H * 0.28 - flapWave * 3.2;
              const heading = Math.atan2(-H * 0.28, dirX * minDim * 0.24) + Math.cos(scatterT * 5.2 + cIdx) * 0.18;
              drawRealisticButterfly(ctx, bx, by, heading, flapAngle, (0.85 + c.size * 4.5) * c.bScale, lifeAlpha);
            } else {
              const dropT = Ease.clamp(scatterT / 0.55);
              const rippleT = Ease.clamp((scatterT - 0.48) / 0.52);
              const dropX = baseX + Math.sin(dropT * Math.PI * 1.5 + cIdx) * 16;
              const dropY = Ease.lerp(baseY, waterLineY, Ease.inOutSine(dropT));
              if (dropT < 0.98) {
                drawSinglePetal(ctx, dropX, dropY, dropT * 2.2, 11, lifeAlpha * (1 - rippleT));
              }
              if (rippleT > 0) {
                drawWaterRipple(ctx, minDim, dropX, waterLineY, rippleT, lifeAlpha);
              }
            }
          }

          if (!el) return;
          const wordOp = wordAppear * wordFadeOut;
          if (wordOp <= 0.005) {
            el.style.display = 'none';
          } else {
            const singIn = Ease.smoothstep(c.tOn - 0.18, c.tOn + 0.12, rel);
            const singOut = 1 - Ease.smoothstep(c.tOn + c.dur * 0.75, c.tOn + c.dur + 0.4, rel);
            const singingNow = singIn * singOut;
            const active = Ease.clamp(singIn * 0.45 + singingNow * 0.55);
            const scale = Ease.lerp(0.84, 1.0, gatherProg) + singingNow * 0.14 - scatterT * 0.25;
            el.style.display = 'block';
            el.style.fontSize = `${(c.size * minDim).toFixed(1)}px`;
            el.style.opacity = (wordOp * (0.35 + 0.65 * active)).toFixed(3);
            el.style.color = customAccent
              ? (active > 0.55 ? customAccent : `color-mix(in srgb, ${customAccent} 55%, #ffffff)`)
              : (active > 0.55 ? '#fff7fa' : 'rgba(238, 198, 212, 0.85)');
            el.style.transform = `translate3d(calc(-50% + ${baseX.toFixed(1)}px), calc(-50% + ${(baseY - scatterT * 18).toFixed(1)}px), 0) scale(${scale.toFixed(3)})`;
          }
        });
      }
    };
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <div
      ref={rootRef}
      onClick={onSeek}
      style={{
        position: 'relative', zIndex: 2, flex: 1, minHeight: 0, overflow: 'hidden',
        background: 'transparent', userSelect: 'none',
        fontFamily: "'Noto Serif SC','Songti SC','SimSun',serif",
        cursor: onSeek ? 'pointer' : undefined,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 1, pointerEvents: 'none' }}
      />
      <div style={{ position: 'absolute', inset: 0, zIndex: 2, pointerEvents: 'none', overflow: 'hidden' }}>
        {verses.map((verse) => (
          <div
            key={`wm-${verse.key}`}
            ref={(el) => {
              if (el) wmRefs.current.set(verse.key, el);
              else wmRefs.current.delete(verse.key);
            }}
            aria-hidden="true"
            style={{
              position: 'absolute', top: '44%', left: '50%',
              fontWeight: 700, lineHeight: 1, color: palette.accent.toLowerCase() === '#ff9ec4' ? '#f2ccd7' : palette.accent,
              mixBlendMode: 'screen', textShadow: 'none',
              willChange: 'transform, opacity', pointerEvents: 'none', display: 'none',
            }}
          >
            {verse.longest}
          </div>
        ))}
        {verses.map((verse) => verse.chars.map((c, cIdx) => (
          <div
            key={`${verse.key}:${cIdx}`}
            ref={(el) => {
              const k = `${verse.key}:${cIdx}`;
              if (el) charRefs.current.set(k, el);
              else charRefs.current.delete(k);
            }}
            style={{
              position: 'absolute', top: 0, left: 0,
              fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap',
              textShadow: 'none', display: 'none',
              willChange: 'transform, opacity, color',
              transformOrigin: 'center center', pointerEvents: 'none',
            }}
          >
            {c.ch}
          </div>
        )))}
      </div>
      {sub != null && (
        <div
          style={{
            position: 'absolute', left: 0, right: 0, bottom: 'calc(4% + 118px)', zIndex: 3,
            textAlign: 'center', fontSize: 14, lineHeight: 1.4,
            color: palette.body, opacity: 0.85, pointerEvents: 'none',
            padding: '0 24px', ...fsSubContainerStyle(subFit),
          }}
        >
          {sub}
        </div>
      )}
    </div>
  );
}
