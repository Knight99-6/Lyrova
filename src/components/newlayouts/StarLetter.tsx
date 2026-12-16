import { useEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCharCells, fsEstimateTextWidthEm, fsLongestChar, fsSubContainerStyle } from '../../lib/fullscreenLayout';
import type { FsSubFit } from '../../lib/fullscreenLayout';

// 星轨折信（345 定型原画逐项移植，captain 2026-12-15
// 13:59 确认用旧版原画、不补信封轮廓）。
// 原画机制：四幕按句轮换（0 折痕 V 形信封盖折线收拢、
// 1 椭圆星轨公转、2 正弦气流丝带、3 螺旋回声），每句
// 生命周期 rel∈[-2.2, 句长+2.2]，上一句退为星尘背景、
// 下一句提前在远景预兆，三句同台交织；四幕配色（暖羊
// 皮纸金/极光青/晚樱粉/琥珀金）在句尾 35% 柔和过渡；
// 背景天文钟几何细线（折痕/星轨+巡航星点/气流线/回声
// 同心圆）随当前幕改变局部亮度；65 颗星尘慢速公转呼吸；
// 巨字水印随句苏醒（残影 0.025、苏醒 +0.075）。
// 原画每句固定 4s，下面的锚点以句长 durSec 表达
// （durSec=4 时与原画数值逐项相同）：退场淡出
// [durSec+0.2, durSec+2.2]、退场散开自 durSec 起 2.2s、
// 折痕收拢分母 durSec+0.2、丝带流速锚点 durSec*0.45、
// 水印苏醒退潮 [durSec-0.6, durSec+1.0]、配色过渡句尾
// 35%。进场 -2.2s、逐字点亮窗等绝对秒数锚点原样。
// 背景透明：不画原画深色渐变底与暗角，叠自定义背景/
// 透桌面；星云光晕/几何线/星尘/水印保留原画定版色与
// 透明度，水印改 screen 混合融进背景、浓度随
// watermarkOpacity 滑杆（默认 18 时与原画浓度相同），
// 取字为每句唱得最久的字（原画为固定意象字）；字色
// muted→暖白与月晕微光原样，palette 只作用于译文色，
// nextColor 作用于下一句字色（合唱预告，同其他新版式）。
// 歌词进度只跟 tMs（暂停时环境动画随之静止，同原画）。

const Ease = {
  clamp: (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)),
  lerp: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (e0: number, e1: number, x: number) => {
    const t = Ease.clamp((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  },
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  outQuart: (t: number) => 1 - Math.pow(1 - t, 4),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

type RGB = [number, number, number];

// 原画四幕定版配色与水印位（逐项照抄）。
const VERSE_STYLE: {
  wmPos: { x: number; y: number; size: number; baseRot: number };
  accent: RGB;
  muted: RGB;
}[] = [
  { wmPos: { x: -0.22, y: -0.05, size: 0.62, baseRot: -8 }, accent: [232, 195, 145], muted: [130, 138, 175] },
  { wmPos: { x: 0.18, y: -0.04, size: 0.66, baseRot: 6 }, accent: [155, 225, 220], muted: [115, 155, 170] },
  { wmPos: { x: -0.15, y: 0.08, size: 0.64, baseRot: -5 }, accent: [238, 178, 188], muted: [165, 130, 145] },
  { wmPos: { x: 0.0, y: 0.0, size: 0.68, baseRot: 0 }, accent: [236, 206, 162], muted: [152, 138, 158] },
];

// 自选高亮跟随（captain 2026-12-16 修）：accent 非定版
// 星金 #ffd98a 时四幕统一用自选色，唱到字 muted→自选色；
// 默认时四幕轮换原画不变。
function hexRgb(hex: string): RGB | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpRgb(c1: RGB, c2: RGB, t: number): RGB {
  return [
    Math.round(Ease.lerp(c1[0], c2[0], t)),
    Math.round(Ease.lerp(c1[1], c2[1], t)),
    Math.round(Ease.lerp(c1[2], c2[2], t)),
  ];
}

interface PreparedChar {
  ch: string;
  tOn: number; // 相对句首秒（原画 c.tOn）
  size: number; // 字号占 minDim 比例（原画 c.size）
  widthEm: number; // 单元真实宽估算（英文整词 >1em，fit/钳位用）
}

interface PreparedLine {
  absIndex: number;
  mode: number; // 幕次 absIndex % 4
  startMs: number;
  durSec: number;
  longest: string;
  chars: PreparedChar[];
  charCount: number;
  effEm: number; // 整句有效宽度 em（中文=字数，英文按词宽）
}

// 原画 size 是逐字手写的，随唱的时长走（0.3s 的「的」
// 0.038、1.05s 的「星」0.084）。真实歌词按雨落成诗同一
// 规律推导：size = clamp(0.032+0.048*dur, 0.038, 0.082)。
function prepareLine(line: LyricLine | undefined, absIndex: number): PreparedLine | null {
  if (!line) return null;
  const cells = fsCharCells(line);
  const chars: PreparedChar[] = cells.map((c) => {
    const dur = Math.max(0, (c.end - c.start) / 1000);
    return {
      ch: c.ch,
      tOn: (c.start - line.start) / 1000,
      size: Ease.clamp(0.032 + 0.048 * dur, 0.038, 0.082),
      widthEm: fsEstimateTextWidthEm(c.ch),
    };
  });
  let durSec = (line.end - line.start) / 1000;
  if (!(durSec > 0)) {
    const lastEnd = cells.length ? cells[cells.length - 1].end : line.start;
    durSec = Math.max(0.001, (lastEnd - line.start) / 1000);
  }
  return {
    absIndex,
    mode: ((absIndex % 4) + 4) % 4,
    startMs: line.start,
    durSec,
    longest: fsLongestChar(line),
    chars,
    charCount: cells.length,
    effEm: Math.max(cells.length, chars.reduce((a, c) => a + c.widthEm, 0)),
  };
}

interface DustStar {
  angle: number;
  radiusRatio: number;
  speed: number;
  size: number;
  phase: number;
}

export default function StarLetter(props: {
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
  const { line, prevLine, nextLine, lineIndex, sub, subFit, onSeek } = props;

  // 上一句/当前句/下一句同台（原画全部 VERSES 同台渲染，
  // 靠 rel 决定谁可见）；absIndex 保证同一句换槽位时
  // DOM 节点不变。
  const slots = useMemo(
    () => [
      prepareLine(prevLine, lineIndex - 1),
      prepareLine(line, lineIndex),
      prepareLine(nextLine, lineIndex + 1),
    ],
    [prevLine, line, nextLine, lineIndex],
  );

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const charElsRef = useRef(new Map<string, HTMLDivElement>());
  const wmElsRef = useRef(new Map<number, HTMLDivElement>());
  const sizeRef = useRef({ W: 0, H: 0, minDim: 0, dpr: 1, fontScale: 1 });
  const fontScaleReadRef = useRef(0);
  // 原画星尘：65 颗，参数范围原样，Math.random 一次生成。
  const dustRef = useRef<DustStar[] | null>(null);
  if (dustRef.current === null) {
    dustRef.current = Array.from({ length: 65 }, () => ({
      angle: Math.random() * Math.PI * 2,
      radiusRatio: 0.12 + Math.random() * 0.45,
      speed: (0.015 + Math.random() * 0.025) * (Math.random() > 0.5 ? 1 : -1),
      size: 0.8 + Math.random() * 1.5,
      phase: Math.random() * Math.PI * 2,
    }));
  }

  // rAF 逐帧读最新 props/句数据，不靠 React 重渲染驱动动画。
  const latestRef = useRef({ props, slots });
  latestRef.current = { props, slots };

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = wrap.clientWidth;
      const H = wrap.clientHeight;
      sizeRef.current = { ...sizeRef.current, W, H, minDim: Math.min(W, H), dpr };
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const { W, H, minDim, dpr } = sizeRef.current;
      if (!W || !H) return;
      // 用户字号缩放（--fs-font-scale，默认 1 时与原画字号
      // 全同；节流 500ms 读，同其他新版式）。
      if (now - fontScaleReadRef.current > 500) {
        fontScaleReadRef.current = now;
        const v = parseFloat(getComputedStyle(wrap).getPropertyValue('--fs-font-scale'));
        if (Number.isFinite(v) && v > 0) sizeRef.current.fontScale = v;
      }
      const fontScale = sizeRef.current.fontScale;
      const { props: p, slots: lines } = latestRef.current;
      const elapsed = p.tMs / 1000; // 原画 globalTime
      const cx = W * 0.5;
      const cy = H * 0.5;

      // 当前幕与配色过渡（原画 getPalette：句尾 35% 向
      // 下一幕配色 inOutSine 过渡）。
      const curr = lines[1];
      const activeIdx = curr ? curr.mode : ((p.lineIndex % 4) + 4) % 4;
      const currRel = curr ? (p.tMs - curr.startMs) / 1000 : 0;
      const localT = curr ? Ease.clamp(currRel / curr.durSec) : 0;
      const blend = Ease.inOutSine(Ease.clamp((localT - 0.65) / 0.35));
      const palA = VERSE_STYLE[activeIdx];
      const palB = VERSE_STYLE[(activeIdx + 1) % 4];
      const customAccent = p.palette.accent.toLowerCase() === '#ffd98a'
        ? null : hexRgb(p.palette.accent);
      const accent = customAccent ?? lerpRgb(palA.accent, palB.accent, blend);
      const muted = lerpRgb(palA.muted, palB.muted, blend);
      const accentCss = (a: number) => `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${a})`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // 1. 呼吸星云光晕（原画逐项；深色底与暗角不画，
      // 背景透明叠自定义）。
      const nebX = cx + Math.cos(elapsed * 0.25) * W * 0.15;
      const nebY = cy + Math.sin(elapsed * 0.2) * H * 0.12;
      const nebGrad = ctx.createRadialGradient(nebX, nebY, 0, nebX, nebY, minDim * 0.65);
      nebGrad.addColorStop(0, accentCss(0.09));
      nebGrad.addColorStop(1, accentCss(0));
      ctx.fillStyle = nebGrad;
      ctx.fillRect(0, 0, W, H);

      // 2. 慢速公转的微弱星尘（原画逐项）。
      for (const s of dustRef.current ?? []) {
        const a = s.angle + elapsed * s.speed;
        const sx = cx + Math.cos(a) * s.radiusRatio * W;
        const sy = cy + Math.sin(a) * s.radiusRatio * H;
        const alpha = 0.15 + 0.15 * Math.sin(elapsed * 1.2 + s.phase);
        ctx.fillStyle = accentCss(Number(alpha.toFixed(3)));
        ctx.beginPath();
        ctx.arc(sx, sy, s.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. 天文钟几何细线（原画逐项，随当前幕改变局部亮度）。
      const strokeBase = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, `;
      ctx.save();
      ctx.lineWidth = 1;

      // (a) 信纸折痕几何线（V 形信封盖折线，不补信封轮廓）
      const foldAlpha = activeIdx === 0 ? 0.18 : 0.04;
      ctx.strokeStyle = `${strokeBase}${foldAlpha})`;
      ctx.beginPath();
      ctx.moveTo(cx - W * 0.36, cy - H * 0.24);
      ctx.lineTo(cx - W * 0.04, cy + H * 0.12);
      ctx.lineTo(cx + W * 0.36, cy - H * 0.2);
      ctx.stroke();

      // (b) 倾斜椭圆星轨 + 巡航小星点
      const orbitAlpha = activeIdx === 1 ? 0.22 : 0.05;
      ctx.save();
      ctx.translate(cx + W * 0.12, cy + H * 0.02);
      ctx.rotate(-0.34);
      ctx.strokeStyle = `${strokeBase}${orbitAlpha})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, minDim * 0.46, minDim * 0.21, 0, 0, Math.PI * 2);
      ctx.stroke();
      const markerA = Math.PI * 1.15 - localT * Math.PI * 1.05;
      const mx = Math.cos(markerA) * minDim * 0.46;
      const my = Math.sin(markerA) * minDim * 0.21;
      ctx.fillStyle = `${strokeBase}${orbitAlpha * 2.5})`;
      ctx.beginPath();
      ctx.arc(mx, my, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // (c) 微风正弦气流轨迹线
      const windAlpha = activeIdx === 2 ? 0.2 : 0.04;
      ctx.strokeStyle = `${strokeBase}${windAlpha})`;
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const wx = cx + Ease.lerp(-0.42, 0.42, t) * W;
        const wy = cy + Math.sin(t * Math.PI * 2.2 - elapsed * 1.6) * minDim * 0.09 - t * H * 0.08;
        if (i === 0) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      }
      ctx.stroke();

      // (d) 心事回声同心圆涟漪
      const echoAlpha = activeIdx === 3 ? 0.18 : 0.04;
      for (let rIdx = 0; rIdx < 3; rIdx++) {
        const phase = (elapsed * 0.22 + rIdx / 3) % 1;
        const radius = minDim * (0.08 + phase * 0.36);
        const ringOp = echoAlpha * (1 - phase);
        ctx.strokeStyle = `${strokeBase}${ringOp.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // 4. 三句同台：水印 + 逐字（原画 computePathPose 逐项）。
      lines.forEach((pl, slotIdx) => {
        if (!pl) return;
        const rel = (p.tMs - pl.startMs) / 1000;
        const style = VERSE_STYLE[pl.mode];

        // 巨字水印（原画：位置/字号/转角按幕，苏醒包络
        // smoothstep(-0.8,0.8)×退潮，残影 0.025、苏醒
        // +0.075；取字改唱得最久的字，screen 混合，浓度
        // 随滑杆、默认 18 时与原画相同）。
        const wm = wmElsRef.current.get(pl.absIndex);
        if (wm) {
          if (!pl.longest) {
            wm.style.display = 'none';
          } else {
            const wake = Ease.smoothstep(-0.8, 0.8, rel)
              * (1 - Ease.smoothstep(pl.durSec - 0.6, pl.durSec + 1.0, rel));
            const opacity = (0.025 + wake * 0.075) * (p.watermarkOpacity / 18);
            const scale = 0.96 + wake * 0.08 + Math.sin(elapsed * 0.6 + pl.mode) * 0.015;
            const rot = style.wmPos.baseRot + Math.sin(elapsed * 0.4 + pl.mode * 1.5) * 3;
            const wx = style.wmPos.x * W;
            const wy = style.wmPos.y * H;
            wm.style.display = 'block';
            wm.style.fontSize = `${(style.wmPos.size * minDim).toFixed(1)}px`;
            wm.style.opacity = opacity.toFixed(3);
            wm.style.color = `rgb(${accent[0]}, ${accent[1]}, ${accent[2]})`;
            wm.style.transform = `translate3d(calc(-50% + ${wx.toFixed(1)}px), calc(-50% + ${wy.toFixed(1)}px), 0) scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
          }
        }

        // 生命周期包络（原画：提前 2.2s 浮现入轨，唱完
        // 延留 2.2s 化作星尘淡出）。
        const enterAlpha = Ease.smoothstep(-2.2, -0.3, rel);
        const exitAlpha = 1 - Ease.smoothstep(pl.durSec + 0.2, pl.durSec + 2.2, rel);
        const lifeAlpha = enterAlpha * exitAlpha;
        // 退场散开 / 进场聚拢因子（原画逐项）。
        const driftFactor = Ease.inOutCubic(Ease.clamp((rel - pl.durSec) / 2.2));
        const gatherFactor = 1 - Ease.outQuart(Ease.clamp((rel + 2.2) / 2.4));

        // 长句缩字号：最大字（0.082*minDim）不超过路径
        // 间距的 0.9 倍；7/8 字 16:9 时系数为 1，不动原画。
        // 路径跨度：折痕/丝带 0.64W，星轨弧长约 1.1*minDim，
        // 螺旋约 1.6*minDim。
        const span = pl.mode === 1 ? 1.1 * minDim : pl.mode === 3 ? 1.6 * minDim : 0.64 * W;
        // fit 按有效宽度：英文整词宽 >1em，只按单元数会
        // 低估长英文句；中文 effEm=字数与原口径一致。
        const fit = pl.charCount > 1
          ? Math.min(1, (0.9 * span) / ((pl.effEm - 1) * 0.082 * minDim))
          : 1;
        // 短句 u 收窄（原画 7/8 字 u 步进 1/6–1/7；少于
        // 7 字按 1/6 步进居中，不硬撑到路径两端）。
        const uStep = pl.charCount > 1 ? Math.min(1 / (pl.charCount - 1), 1 / 6) : 0;

        pl.chars.forEach((c, cIdx) => {
          const el = charElsRef.current.get(`${pl.absIndex}:${cIdx}`);
          if (!el) return;
          if (lifeAlpha <= 0.005) {
            if (el.style.display !== 'none') el.style.display = 'none';
            return;
          }
          const u = 0.5 + (cIdx - (pl.charCount - 1) / 2) * uStep;

          // 演唱高亮（原画逐项）：唱到温柔浮起放大点亮，
          // 唱过保留 0.45 清晰度。
          const singProgress = Ease.smoothstep(c.tOn - 0.35, c.tOn + 0.15, rel);
          const afterGlow = 1 - Ease.smoothstep(c.tOn + 0.35, c.tOn + 1.6, rel);
          const activePulse = singProgress * (0.45 + 0.55 * afterGlow);

          let x = 0;
          let y = 0;
          let rot = 0;
          let scale = 1;

          if (pl.mode === 0) {
            // 第一幕折信：V 形折痕收拢（原画逐项）
            const foldProgress = Ease.inOutSine(Ease.clamp(rel / (pl.durSec + 0.2)));
            const spreadX = Ease.lerp(-0.32, 0.32, u);
            const foldAngle = u < 0.5 ? -0.45 : 0.42;
            const baseX = spreadX * W;
            const baseY = (Math.abs(u - 0.42) - 0.22) * H * 0.72 * (1 - foldProgress * 0.45);
            x = baseX + gatherFactor * (u - 0.5) * 180 + driftFactor * 160;
            y = baseY - gatherFactor * 120 - driftFactor * 190;
            rot = (foldAngle * (180 / Math.PI)) * (1 - foldProgress * 0.7)
              + gatherFactor * (cIdx % 2 ? 25 : -25);
            scale = 1 - driftFactor * 0.35;
          } else if (pl.mode === 1) {
            // 第二幕星轨：椭圆公转（原画逐项）
            const ocx = W * 0.12;
            const ocy = H * 0.02;
            const rx = minDim * 0.46;
            const ry = minDim * 0.21;
            const tilt = -0.34;
            const orbitAngle = Math.PI * 1.15 - u * Math.PI * 1.05
              - rel * 0.14 - gatherFactor * 0.5 - driftFactor * 0.4;
            const lx = Math.cos(orbitAngle) * rx * (1 + gatherFactor * 0.35 + driftFactor * 0.3);
            const ly = Math.sin(orbitAngle) * ry * (1 + gatherFactor * 0.35 + driftFactor * 0.3);
            x = ocx + lx * Math.cos(tilt) - ly * Math.sin(tilt);
            y = ocy + lx * Math.sin(tilt) + ly * Math.cos(tilt);
            const depth = Math.sin(orbitAngle);
            scale = (0.88 + depth * 0.22) * (1 - driftFactor * 0.25);
            rot = Math.sin(orbitAngle) * 8;
          } else if (pl.mode === 2) {
            // 第三幕风拂：正弦气流丝带（原画逐项）
            const flowX = Ease.lerp(-0.36, 0.36, u) + (rel - pl.durSec * 0.45) * 0.022;
            const wavePhase = u * Math.PI * 2.2 - elapsed * 1.6;
            const waveAmp = minDim * (0.09 + 0.04 * Math.sin(elapsed * 0.9));
            x = flowX * W - gatherFactor * 160 + driftFactor * 260;
            y = Math.sin(wavePhase) * waveAmp - u * H * 0.08 - driftFactor * 110;
            rot = Math.cos(wavePhase) * 14 + driftFactor * 18;
            scale = 1 - driftFactor * 0.3;
          } else {
            // 第四幕回声：螺旋同心声波（原画逐项）
            const spiralTurns = 1.15;
            const baseAngle = -Math.PI * 0.85 + u * Math.PI * 2 * spiralTurns + elapsed * 0.12;
            const baseRadius = minDim * Ease.lerp(0.36, 0.09, u)
              * (1 + gatherFactor * 0.45 + driftFactor * 0.65);
            x = Math.cos(baseAngle) * baseRadius;
            y = Math.sin(baseAngle) * baseRadius * 0.85;
            rot = ((baseAngle + Math.PI / 2) * (180 / Math.PI)) * 0.22;
            scale = (1.05 - u * 0.12) * (1 + driftFactor * 0.15);
          }

          // 全屏统一呼吸漂浮（原画逐项）
          y += Math.sin(elapsed * 1.3 + cIdx * 0.9 + pl.mode) * 4;

          const baseOpacity = 0.22 + activePulse * 0.78;
          const finalOpacity = lifeAlpha * baseOpacity;
          const finalScale = scale * (0.92 + activePulse * 0.22);
          const fontPx = c.size * minDim * fit * fontScale;

          // 字中心钳在容器内（原画固定画幅无此步，防小窗
          // 聚拢/散开偏移把字推出画面；同其他新版式）。
          const m = fontPx * 0.62;
          const mX = Math.max(m, c.widthEm * fontPx * 0.6);
          const px = W > 2 * mX ? Ease.clamp(cx + x, mX, W - mX) : cx;
          const py = H > 2 * m ? Ease.clamp(cy + y, m, H - m) : cy;

          el.style.display = 'block';
          el.style.fontSize = `${fontPx.toFixed(1)}px`;
          el.style.opacity = finalOpacity.toFixed(3);
          if (slotIdx === 2 && p.nextColor) {
            el.style.color = p.nextColor;
          } else {
            const sungRgb: RGB = customAccent ?? [255, 252, 245];
            const r = Math.round(Ease.lerp(muted[0], sungRgb[0], activePulse));
            const g = Math.round(Ease.lerp(muted[1], sungRgb[1], activePulse));
            const b = Math.round(Ease.lerp(muted[2], sungRgb[2], activePulse));
            el.style.color = `rgb(${r}, ${g}, ${b})`;
          }
          if (activePulse > 0.5) {
            const glowAlpha = (activePulse - 0.5) * 0.7;
            el.style.textShadow = `0 0 18px rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${glowAlpha.toFixed(2)})`;
          } else {
            el.style.textShadow = 'none';
          }
          el.style.transform = `translate3d(calc(-50% + ${px.toFixed(1)}px), calc(-50% + ${py.toFixed(1)}px), 0) scale(${finalScale.toFixed(3)}) rotate(${rot.toFixed(2)}deg)`;
        });
      });
    };
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const wmStyle: CSSProperties = {
    position: 'absolute',
    top: '50%',
    left: '50%',
    fontWeight: 700,
    lineHeight: 1,
    mixBlendMode: 'screen',
    willChange: 'transform, opacity, color',
    pointerEvents: 'none',
    display: 'none',
  };
  const charStyle: CSSProperties = {
    position: 'absolute',
    top: 0,
    left: 0,
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: 'nowrap',
    willChange: 'transform, opacity, color, filter',
    transformOrigin: 'center center',
    pointerEvents: 'none',
    display: 'none',
  };

  return (
    <div
      ref={wrapRef}
      onClick={onSeek}
      style={{
        position: 'relative', zIndex: 2,
        flex: 1,
        minHeight: 0,
        overflow: 'hidden',
        background: 'transparent',
        fontFamily: "'Noto Serif SC','Songti SC','STSong','PingFang SC','Microsoft YaHei',serif",
        userSelect: 'none',
        cursor: onSeek ? 'pointer' : undefined,
      }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          zIndex: 1,
          pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 2,
          pointerEvents: 'none',
          overflow: 'hidden',
        }}
      >
        {slots.map((pl) => (pl ? (
          <div
            key={`wm-${pl.absIndex}`}
            ref={(el) => {
              if (el) wmElsRef.current.set(pl.absIndex, el);
              else wmElsRef.current.delete(pl.absIndex);
            }}
            style={wmStyle}
          >
            {pl.longest}
          </div>
        ) : null))}
        {slots.map((pl) => (pl ? pl.chars.map((c, cIdx) => (
          <div
            key={`${pl.absIndex}:${cIdx}`}
            ref={(el) => {
              const k = `${pl.absIndex}:${cIdx}`;
              if (el) charElsRef.current.set(k, el);
              else charElsRef.current.delete(k);
            }}
            style={charStyle}
          >
            {c.ch}
          </div>
        )) : null))}
      </div>
      {sub ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 'calc(4% + 118px)',
            zIndex: 3,
            textAlign: 'center',
            fontSize: 14,
            lineHeight: 1.5,
            color: props.palette.body,
            opacity: 0.8,
            pointerEvents: 'none',
            padding: '0 24px',
            ...fsSubContainerStyle(subFit),
          }}
        >
          {sub}
        </div>
      ) : null}
    </div>
  );
}
