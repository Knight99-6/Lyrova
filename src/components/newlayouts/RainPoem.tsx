import { useEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCharCells, fsEstimateTextWidthEm, fsLongestChar, fsSeededRandom, fsSubContainerStyle } from '../../lib/fullscreenLayout';
import type { FsSubFit } from '../../lib/fullscreenLayout';

// 雨落成诗（356 定型原画逐项移植）。
// 原画机制：每句所有字同台，rel = 当前时刻 - 句首（秒）；
// 字在唱到前 0.85s 起从上方雨滴式坠入落点（outCubic），
// 句尾前 0.15s 起逐字错开 0.06s 向下滑出（inQuad，1.3s）；
// 上一句滑出、当前句坠入、下一句预坠入三者交叠，巨字水印
// （唱得最久的字，blur 2px + screen 混合）句首前 0.6s 淡入、
// 句尾后 0.7s 淡出并缓慢下漂；42 条雨丝与字后水痕在 canvas
// 逐帧绘制。原画每句固定 4s，下面的锚点全部以句长 durSec
// 表达（durSec=4 时与原画数值逐项相同）：水印淡出
// [durSec-0.6, durSec+0.7]、下漂分母 durSec+1.3、字滑出起点
// durSec-0.15+i*0.06。背景透明（不画原画深色底），叠自定义
// 背景/透桌面；歌词进度只跟 tMs，雨丝用 performance.now
// 继续（暂停时歌词静止、雨照下，与原画环境动画一致）。

const Ease = {
  clamp: (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)),
  lerp: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (e0: number, e1: number, x: number) => {
    const t = Ease.clamp((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  },
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inQuad: (t: number) => t * t,
};

interface PreparedChar {
  ch: string;
  tOn: number; // 相对句首秒（原画 c.tOn）
  dur: number; // 秒（原画 c.dur）
  size: number; // 字号占 minDim 比例（原画 c.size）
  rx: number; // 落点 x 占 W 比例（原画 node.rx）
  ry: number; // 落点 y 占 H 比例（原画 node.ry）
  rDelay: number; // 坠入随机延迟秒（原画 node.rDelay）
  rDrop: number; // 坠入高度占 H 比例（原画 node.rDrop）
  widthEm: number; // 单元真实宽估算（英文整词 >1em）
}

interface PreparedLine {
  absIndex: number;
  startMs: number;
  durSec: number;
  longest: string;
  chars: PreparedChar[];
  charCount: number;
  effEm: number; // 整句有效宽度 em（中文=字数，英文按词宽）
}

// 原画 lane/size 是逐字手写的。2026-12-15 captain 定太挤，
// 只调密度参数、机制不动，往全屏铺：lane 横向总宽
// 0.68→0.88、步进上限 0.11→0.15，size 整体下调约 17%
// （clamp 下限 0.038→0.032、上限 0.082→0.068，仍随唱
// 的时长走），ry 落点带 0.28–0.52→0.14–0.76 纵向铺开
// （底部留译文区），rx 钳制 0.08–0.92→0.04–0.96。微随机用句索引+文本种子代替
// Math.random，同一句换槽位落点不跳、seek 不变；长句
// rx 抖动按 8/n 收窄，免得字距小于抖动互相压。
function prepareLine(line: LyricLine | undefined, absIndex: number): PreparedLine | null {
  if (!line) return null;
  const cells = fsCharCells(line);
  const n = cells.length;
  const rnd = fsSeededRandom(`${absIndex}:${line.text}`);
  const step = n > 1 ? Math.min(0.88 / (n - 1), 0.15) : 0;
  const jitterScale = Math.min(1, 8 / Math.max(1, n));
  const chars: PreparedChar[] = cells.map((c, i) => {
    const dur = Math.max(0, (c.end - c.start) / 1000);
    const lane = 0.5 + (i - (n - 1) / 2) * step;
    return {
      ch: c.ch,
      tOn: (c.start - line.start) / 1000,
      dur,
      size: Ease.clamp(0.027 + 0.040 * dur, 0.032, 0.068),
      rx: Math.min(0.96, Math.max(0.04, lane + (rnd() - 0.5) * 0.11 * jitterScale)),
      ry: 0.14 + rnd() * 0.62,
      rDelay: (rnd() - 0.5) * 0.36,
      rDrop: 0.32 + rnd() * 0.16,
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
    startMs: line.start,
    durSec,
    longest: fsLongestChar(line),
    chars,
    charCount: n,
    effEm: Math.max(n, chars.reduce((a, c) => a + c.widthEm, 0)),
  };
}

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
}

export default function RainPoem(props: {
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
  // DOM 节点与微随机落点不变。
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
  const sizeRef = useRef({ W: 0, H: 0, minDim: 0, dpr: 1 });
  // 原画雨丝：42 条，参数范围原样，Math.random 一次生成。
  const rainRef = useRef<RainStreak[] | null>(null);
  if (rainRef.current === null) {
    rainRef.current = Array.from({ length: 42 }, () => ({
      x: Math.random(),
      y: Math.random(),
      len: 28 + Math.random() * 65,
      speed: 0.13 + Math.random() * 0.11,
      alpha: 0.06 + Math.random() * 0.07,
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
      sizeRef.current = { W, H, minDim: Math.min(W, H), dpr };
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    let lastT = performance.now();
    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const dt = Math.min((now - lastT) / 1000, 0.05);
      lastT = now;
      const { W, H, minDim, dpr } = sizeRef.current;
      if (!W || !H) return;
      const { props: p, slots: lines } = latestRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // 环境雨丝（原画逐项）：竖直下落，顶端透明渐变。
      ctx.lineCap = 'round';
      for (const r of rainRef.current ?? []) {
        r.y = (r.y + r.speed * dt) % 1.15;
        const rx = r.x * W;
        const ry = (r.y - 0.1) * H;
        const grad = ctx.createLinearGradient(rx, ry - r.len, rx, ry);
        grad.addColorStop(0, 'rgba(210, 230, 255, 0)');
        grad.addColorStop(1, `rgba(210, 230, 255, ${r.alpha})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rx, ry - r.len);
        ctx.lineTo(rx, ry);
        ctx.stroke();
      }

      lines.forEach((pl, slotIdx) => {
        if (!pl) return;
        const rel = (p.tMs - pl.startMs) / 1000;
        // 长句缩字号：最大字（0.068*minDim）不超过 lane
        // 间距的 0.85 倍，字距留白防挤；短句系数为 1。
        // fit 按有效宽度：英文整词宽 >1em，只按单元数会
        // 低估长英文句；中文 effEm=字数与原口径一致。
        const fit = pl.charCount > 1
          ? Math.min(1, (0.85 * 0.88 * W) / ((pl.effEm - 1) * 0.068 * minDim))
          : 1;

        // 1. 玻璃雾气巨字水印（原画：minDim*0.68、#dce8ff、
        // blur 2px、screen、浓度 fade*WATERMARK_OPACITY；
        // 这里浓度换 watermarkOpacity/100，颜色保留定版色）。
        const wm = wmElsRef.current.get(pl.absIndex);
        if (wm) {
          const fade = Ease.smoothstep(-0.6, 0.7, rel)
            * (1 - Ease.smoothstep(pl.durSec - 0.6, pl.durSec + 0.7, rel));
          if (fade <= 0.005 || !pl.longest) {
            wm.style.display = 'none';
          } else {
            wm.style.display = 'block';
            wm.style.fontSize = `${(minDim * 0.68).toFixed(0)}px`;
            wm.style.opacity = (fade * (p.watermarkOpacity / 100)).toFixed(3);
            const driftY = Ease.lerp(-18, 18, Ease.clamp((rel + 0.6) / (pl.durSec + 1.3)));
            wm.style.transform = `translate3d(-50%, calc(-50% + ${driftY.toFixed(1)}px), 0)`;
          }
        }

        // 2. 雨滴字轨迹（原画逐项）。颜色：正文/高亮对应
        // palette.body/accent（下一句高亮优先 nextColor，
        // 合唱预告色），水痕/雨丝/辉光保留原画定版色。
        const accent = slotIdx === 2 && p.nextColor ? p.nextColor : p.palette.accent;
        pl.chars.forEach((c, cIdx) => {
          const el = charElsRef.current.get(`${pl.absIndex}:${cIdx}`);
          const enter = Ease.smoothstep(c.tOn - 0.85 + c.rDelay, c.tOn + c.rDelay, rel);
          const exitStart = pl.durSec - 0.15 + cIdx * 0.06;
          const exit = 1 - Ease.smoothstep(exitStart, exitStart + 1.3, rel);
          const alpha = enter * exit;
          if (alpha <= 0.005) {
            if (el) el.style.display = 'none';
            return;
          }
          const dropIn = (1 - Ease.outCubic(enter)) * (-H * c.rDrop);
          const slideOut = Ease.inQuad(Ease.clamp((rel - exitStart) / 1.3)) * (H * 0.45);
          const restY = H * c.ry;
          const fontPx = c.size * minDim * fit;
          // 英文整词落点靠边时按词半宽钳回画面内不贴边；
          // 中文字半宽小于原钳位余量，落点不变。
          const halfW = Math.max(fontPx * 0.62, c.widthEm * fontPx * 0.6);
          const xRaw = W * c.rx + Math.sin(rel * 1.2 + cIdx) * 3;
          const x = W > 2 * halfW ? Math.min(W - halfW, Math.max(halfW, xRaw)) : W / 2;
          const y = restY + dropIn + slideOut;

          // 字后水痕（原画逐项）。
          const tailLen = Math.min(140, Math.abs(dropIn) * 0.35 + slideOut * 0.55 + 24);
          const lineGrad = ctx.createLinearGradient(x, y - tailLen, x, y);
          lineGrad.addColorStop(0, 'rgba(210, 232, 255, 0)');
          lineGrad.addColorStop(1, `rgba(210, 232, 255, ${(alpha * 0.22).toFixed(3)})`);
          ctx.strokeStyle = lineGrad;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, y - tailLen);
          ctx.lineTo(x, y - fontPx * 0.45);
          ctx.stroke();

          if (!el) return;
          const sing = Ease.smoothstep(c.tOn - 0.2, c.tOn + 0.12, rel);
          const active = sing
            * (0.48 + 0.52 * (1 - Ease.smoothstep(c.tOn + c.dur, c.tOn + c.dur + 0.8, rel)));
          el.style.display = 'block';
          el.style.fontSize = `${fontPx.toFixed(1)}px`;
          el.style.opacity = (alpha * (0.35 + 0.65 * active)).toFixed(3);
          el.style.color = active > 0.55 ? accent : p.palette.body;
          el.style.textShadow = active > 0.55 ? '0 0 8px rgba(170, 215, 255, 0.18)' : 'none';
          const scale = 0.94 + active * 0.16;
          el.style.transform = `translate3d(calc(-50% + ${x.toFixed(1)}px), calc(-50% + ${y.toFixed(1)}px), 0) scale(${scale.toFixed(3)})`;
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
    color: '#dce8ff',
    mixBlendMode: 'screen',
    filter: 'blur(2px)',
    willChange: 'transform, opacity',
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
    willChange: 'transform, opacity, color',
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
        fontFamily: "'Noto Serif SC','Songti SC','SimSun',serif",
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
