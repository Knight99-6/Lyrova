// 漫天星词（captain 2026-12-27 批准预览43）：多行歌词分散
// 全屏随机位置匀速漂移，花瓣按字形笔画采样聚成歌词、唱完
// 歌词散成花瓣落下；满屏稀疏樱吹雪落瓣；高亮柔樱粉单层
// 只到当前句唱字，等待句全白。背景开关：开=当前封面清楚
// 压暗，关=落樱缤纷旧背景（主题渐变+封面强模糊+紫色遮罩，
// captain 2026-12-27 定，不用樱花树照片）；自定义背景开启
// 时画布透明不盖图。
import { useEffect, useRef } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import { fsCharCells, fsSeededRandom } from '../../lib/fullscreenLayout';

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// 樱吹雪花瓣原画（decorDraw 409）：瓣尖缺口、淡粉渐变、
// 翻转明暗。s 为半长 px（装饰原尺寸 3–7.5）。
function drawPetal(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  rot: number, s: number, alpha: number, flip: number,
) {
  if (alpha <= 0.01) return;
  const squash = 0.3 + 0.7 * Math.abs(flip);
  const light = 0.75 + 0.25 * flip;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(squash, 1);
  const g = ctx.createLinearGradient(0, -s, 0, s);
  g.addColorStop(0, `rgba(255,228,238,${(alpha * light).toFixed(3)})`);
  g.addColorStop(1, `rgba(246,170,200,${(alpha * light).toFixed(3)})`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, s);
  ctx.bezierCurveTo(s * 0.85, s * 0.45, s * 0.8, -s * 0.55, s * 0.28, -s * 0.92);
  ctx.lineTo(0, -s * 0.62);
  ctx.lineTo(-s * 0.28, -s * 0.92);
  ctx.bezierCurveTo(-s * 0.8, -s * 0.55, -s * 0.85, s * 0.45, 0, s);
  ctx.fill();
  ctx.restore();
}

interface GlyphPetal {
  dx: number; dy: number; // 字形笔画落点（相对行左上，px@基准字号）
  ox: number; oy: number; // 聚字出发偏移
  sx: number; sy: number; // 散瓣去向偏移
  rot: number; vr: number; s: number; ph: number; delay: number;
}
interface LinePlan {
  idx: number;
  zoneX: number; zoneY: number; // 0–1 区域中心
  dirX: number; dirY: number; // 漂移方向（随机，有的往中间有的往四周）
  tilt: number;
  petals: GlyphPetal[];
  baseFont: number;
  textW: number; // 基准字号下行宽
}

// 字形采样：离屏画整行，取笔画像素点作花瓣落点，花瓣
// 聚到笔画上拼出字形、散时从笔画散开（预览43 感觉）。
function sampleGlyph(text: string, font: string, fontPx: number, rnd: () => number): { pts: { x: number; y: number }[]; w: number } {
  const c = document.createElement('canvas');
  const m = c.getContext('2d');
  if (!m) return { pts: [], w: text.length * fontPx };
  m.font = font;
  const w = Math.ceil(m.measureText(text).width) + 8;
  c.width = w; c.height = Math.ceil(fontPx * 1.5);
  const ctx = c.getContext('2d');
  if (!ctx) return { pts: [], w };
  ctx.font = font;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 4, c.height / 2);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  const all: { x: number; y: number }[] = [];
  const step = 3;
  for (let y = 0; y < c.height; y += step) {
    for (let x = 0; x < c.width; x += step) {
      if (data[(y * c.width + x) * 4 + 3] > 120) all.push({ x: x - 4, y: y - c.height / 2 });
    }
  }
  // 封顶约 260 片/行，均匀抽稀保字形。
  const cap = 260;
  const pts = all.length <= cap ? all
    : Array.from({ length: cap }, (_, i) => all[Math.floor((i / cap) * all.length)]);
  pts.forEach((p) => { p.x += (rnd() - 0.5) * 2; p.y += (rnd() - 0.5) * 2; });
  return { pts, w: w - 8 };
}

const ZONES: [number, number][] = [
  [0.26, 0.22], [0.74, 0.20], [0.24, 0.52], [0.76, 0.50], [0.28, 0.80], [0.72, 0.82],
];

function buildPlan(line: LyricLine, idx: number, fontFamily: string): LinePlan {
  const rnd = fsSeededRandom(`${line.text}#scatter#${idx}`);
  const baseFont = 34;
  const font = `700 ${baseFont}px ${fontFamily}`;
  const { pts, w } = sampleGlyph(line.text, font, baseFont, rnd);
  const zone = ZONES[Math.floor(rnd() * ZONES.length)];
  const ang = rnd() * Math.PI * 2;
  return {
    idx,
    zoneX: clamp(zone[0] + (rnd() - 0.5) * 0.14, 0.16, 0.84),
    zoneY: clamp(zone[1] + (rnd() - 0.5) * 0.12, 0.14, 0.88),
    dirX: Math.cos(ang), dirY: Math.sin(ang) * 0.6,
    tilt: (rnd() - 0.5) * 0.09,
    baseFont,
    textW: Math.max(w, 1),
    petals: pts.map((p) => {
      const a = rnd() * Math.PI * 2;
      const d = 90 + rnd() * 170;
      return {
        dx: p.x, dy: p.y,
        ox: Math.cos(a) * d, oy: Math.sin(a) * d * 0.7 - 40,
        sx: (rnd() - 0.5) * 130, sy: 60 + rnd() * 150,
        rot: rnd() * Math.PI * 2, vr: (rnd() - 0.5) * 2.4,
        s: 3 + rnd() * 4.5, ph: rnd() * Math.PI * 2,
        delay: rnd() * 0.35,
      };
    }),
  };
}

export default function ScatterPetals(props: {
  lines: LyricLine[];
  activeIdx: number;
  tMs: number;
  playing: boolean;
  coverSrc: string;
  coverBg: boolean; // 开=封面背景，关=落樱缤纷旧背景
  bgPrimary: string; // 落樱缤纷旧背景主题渐变（封面取色）
  bgDark: string;
  customBg: boolean; // 自定义背景开启时画布不画底
  bgOpacity: number; // 背景透明度 0–1：只透画布自铺的底，落瓣/歌词不透
  reduceMotion: boolean;
  fontFamily: string;
  fontScale: number; // 百分比
  accent: string;
  body: string;
  onSeekLine: (line: LyricLine) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(props);
  stateRef.current = props;
  const plansRef = useRef(new Map<string, LinePlan>());
  const imagesRef = useRef(new Map<string, HTMLImageElement>());
  const hitRef = useRef<{ idx: number; x: number; y: number; w: number; h: number }[]>([]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let W = 0; let H = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = root.clientWidth; H = root.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(root);

    const getImage = (src: string) => {
      if (!src) return null;
      let img = imagesRef.current.get(src);
      if (!img) {
        img = new Image();
        img.src = src;
        imagesRef.current.set(src, img);
      }
      return img.complete && img.naturalWidth ? img : null;
    };
    // 落樱缤纷旧背景的封面强模糊层离屏缓存（blur 60px 每帧
    // 直画太贵），按图源+尺寸缓存一张。
    let blurCache: { src: string; w: number; h: number; c: HTMLCanvasElement } | null = null;
    const drawPetalsBg = (cover: HTMLImageElement | null, alpha: number) => {
      // 背景透明度（captain 2026-12-28 实报新版式滑杆不管用）：
      // 本版底是画布自铺、盖在带透明度的背景层之上，须自乘
      // 滑杆值；落瓣/聚散花瓣/歌词不在此函数内，不跟着透。
      ctx.save();
      ctx.globalAlpha = alpha;
      const grad = ctx.createLinearGradient(0, 0, W * 0.34, H);
      grad.addColorStop(0, stateRef.current.bgPrimary);
      grad.addColorStop(0.78, stateRef.current.bgDark);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      if (cover) {
        if (!blurCache || blurCache.src !== cover.src || blurCache.w !== W || blurCache.h !== H) {
          const c = document.createElement('canvas');
          c.width = Math.max(2, Math.round(W / 4)); c.height = Math.max(2, Math.round(H / 4));
          const bctx = c.getContext('2d');
          if (bctx) {
            const scale = Math.max(c.width / cover.naturalWidth, c.height / cover.naturalHeight) * 1.12;
            const dw = cover.naturalWidth * scale; const dh = cover.naturalHeight * scale;
            bctx.filter = 'blur(15px) saturate(1.2)';
            bctx.drawImage(cover, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
          }
          blurCache = { src: cover.src, w: W, h: H, c };
        }
        ctx.save();
        ctx.globalAlpha = 0.5 * alpha;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(blurCache.c, 0, 0, W, H);
        ctx.restore();
      }
      // 落樱缤纷紫色遮罩（旧 .fs-layout-petals .fs-bg-shade 原值）。
      const shade = ctx.createLinearGradient(0, 0, 0, H);
      const stops: [number, number][] = [[0,.58],[.04,.52],[.10,.42],[.18,.30],[.30,.22],[.50,.20],[.68,.26],[.80,.38],[.89,.54],[.95,.68],[1,.76]];
      for (const [o, a] of stops) shade.addColorStop(o, `rgba(30,14,40,${a})`);
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    };
    const drawCoverFit = (img: HTMLImageElement, brightness: number, alpha: number) => {
      // 封面完整不裁切（captain 2026-12-27）：先同图模糊铺满
      // 填充两侧，再 contain 整图居中显示。整底乘背景透明度。
      const fill = Math.max(W / img.naturalWidth, H / img.naturalHeight) * 1.12;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.filter = 'blur(40px) brightness(0.5) saturate(1.1)';
      ctx.drawImage(img, (W - img.naturalWidth * fill) / 2, (H - img.naturalHeight * fill) / 2, img.naturalWidth * fill, img.naturalHeight * fill);
      ctx.restore();
      const scale = Math.min(W / img.naturalWidth, H / img.naturalHeight);
      const dw = img.naturalWidth * scale; const dh = img.naturalHeight * scale;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.filter = `brightness(${brightness})`;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.restore();
    };

    // 满屏稀疏落瓣（42 片，樱吹雪原节奏慢飘）。
    const fallRnd = fsSeededRandom('scatter-fall');
    const fall = Array.from({ length: 42 }, () => ({
      x: fallRnd(), y: fallRnd(), s: 3 + fallRnd() * 4.5,
      v: 0.5 + fallRnd() * 0.8, ph: fallRnd() * Math.PI * 2,
      rot: fallRnd() * Math.PI * 2, vr: (fallRnd() - 0.5) * 0.8,
      a: 0.45 + fallRnd() * 0.5,
    }));

    let raf = 0;
    let lastWall = performance.now();
    let fallClock = 0;
    const render = (wall: number) => {
      raf = requestAnimationFrame(render);
      if (!W || !H || document.hidden) { lastWall = wall; return; }
      const p = stateRef.current;
      const dt = Math.min(0.05, (wall - lastWall) / 1000);
      lastWall = wall;
      if (p.playing && !p.reduceMotion) fallClock += dt;
      const t = p.tMs / 1000;
      ctx.clearRect(0, 0, W, H);

      // 背景：自定义背景不盖；封面开关开=封面清楚压暗（缺失
      // 回退落樱背景），关=落樱缤纷旧背景。
      if (!p.customBg) {
        const cover = getImage(p.coverSrc);
        const bgAlpha = clamp(p.bgOpacity);
        if (p.coverBg && cover) drawCoverFit(cover, 0.62, bgAlpha);
        else drawPetalsBg(cover, bgAlpha);
      }

      // 落瓣（背景之上、歌词之下）。
      for (const f of fall) {
        const yy = ((f.y + fallClock * 0.016 * f.v) % 1.08) - 0.04;
        const xx = f.x + Math.sin(fallClock * 0.7 * f.v + f.ph) * 0.03;
        drawPetal(ctx, xx * W, yy * H, f.rot + fallClock * f.vr, f.s, f.a * 0.85,
          Math.sin(fallClock * f.v + f.ph));
      }

      // 可见行：上一句散瓣 + 当前 + 后三句等待（同屏 3–5）。
      const start = Math.max(0, p.activeIdx - 1);
      const end = Math.min(p.lines.length, Math.max(p.activeIdx + 4, 4));
      const hits: typeof hitRef.current = [];
      const speed = p.reduceMotion ? 0 : 48; // px/s 匀速漂移
      for (let idx = start; idx < end; idx++) {
        const line = p.lines[idx];
        if (!line?.text) continue;
        const key = `${idx}@${line.start}@${line.text}`;
        let plan = plansRef.current.get(key);
        if (!plan) {
          plan = buildPlan(line, idx, p.fontFamily);
          plansRef.current.set(key, plan);
          if (plansRef.current.size > 24) {
            const first = plansRef.current.keys().next().value;
            if (first) plansRef.current.delete(first);
          }
        }
        const lineStart = line.start / 1000;
        const nextStart = idx + 1 < p.lines.length ? p.lines[idx + 1].start / 1000 : line.end / 1000 + 2;
        const lineEnd = Math.max(line.end / 1000, Math.min(nextStart, line.end / 1000 + 1.5));
        const gatherStart = lineStart - 1.25;
        const scatterStart = Math.max(lineEnd, nextStart - 0.15);
        if (t < gatherStart - 0.1 || t > scatterStart + 1.5) continue;

        // 字号：基准 34 随屏宽与用户缩放，长句缩到一行。
        let fontPx = plan.baseFont * clamp(W / 1280, 0.7, 1.5) * (p.fontScale / 100);
        const maxW = W * 0.62;
        const scaleW = (plan.textW / plan.baseFont) * fontPx;
        if (scaleW > maxW) fontPx *= maxW / scaleW;
        const k = fontPx / plan.baseFont;
        const lineW = plan.textW * k;

        // 漂移：自聚字起匀速，位置钳在屏内不出界、不相遇
        // 靠分区错开（同屏各句区域不同）。
        const age = Math.max(0, t - gatherStart);
        let cx = plan.zoneX * W + plan.dirX * speed * age * 0.55;
        let cy = plan.zoneY * H + plan.dirY * speed * age * 0.55;
        cx = clamp(cx, lineW / 2 + 24, Math.max(lineW / 2 + 24, W - lineW / 2 - 24));
        cy = clamp(cy, 70, Math.max(70, H - 90));
        const left = cx - lineW / 2;
        hits.push({ idx, x: left, y: cy - fontPx, w: lineW, h: fontPx * 2 });

        const gather = smooth(gatherStart, lineStart, t);
        const textIn = smooth(lineStart - 0.28, lineStart + 0.12, t);
        const scatter = smooth(scatterStart, scatterStart + 1.25, t);
        const textOut = 1 - smooth(scatterStart, scatterStart + 0.45, t);
        const isActive = idx === p.activeIdx;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(plan.tilt);

        // 花瓣：聚字时汇到笔画、散时从笔画散开落下；
        // 唱歌期间不画（字本身在）。
        const petalAlpha = Math.max(
          (1 - textIn) * smooth(gatherStart, gatherStart + 0.25, t),
          scatter > 0 ? (1 - scatter) : 0,
        );
        if (petalAlpha > 0.01 && !p.reduceMotion) {
          for (const pt of plan.petals) {
            let x: number; let y: number; let a = petalAlpha;
            if (scatter > 0) {
              const st = clamp((scatter - pt.delay * 0.4) / (1 - pt.delay * 0.4));
              const e = st * st * (3 - 2 * st);
              x = (pt.dx - plan.textW / 2) * k + pt.sx * e + Math.sin(fallClock * 2 + pt.ph) * 10 * e
                + plan.dirX * speed * 0.4 * e;
              y = pt.dy * k + pt.sy * e * e + plan.dirY * speed * 0.4 * e;
              a *= 1 - st * 0.6;
            } else {
              const gt = clamp((gather - pt.delay * 0.45) / (1 - pt.delay * 0.45));
              const e = 1 - Math.pow(1 - gt, 3);
              const arc = Math.sin(e * Math.PI) * 26;
              x = lerp(pt.ox, (pt.dx - plan.textW / 2) * k, e);
              y = lerp(pt.oy, pt.dy * k, e) - arc * 0.4;
            }
            drawPetal(ctx, x, y, pt.rot + fallClock * pt.vr * 0.4, pt.s, a * 0.95,
              Math.sin(fallClock * 1.6 + pt.ph));
          }
        }

        // 歌词字：单层逐字变色，高亮只到当前句唱字。
        const textAlpha = textIn * textOut;
        if (textAlpha > 0.01) {
          ctx.font = `700 ${fontPx}px ${p.fontFamily}`;
          ctx.textBaseline = 'middle';
          const cells = fsCharCells(line);
          let x = -lineW / 2;
          const totalW = cells.reduce((sum, c) => sum + ctx.measureText(c.ch).width, 0) || 1;
          const xScale = lineW / totalW;
          for (const cell of cells) {
            const cw = ctx.measureText(cell.ch).width * xScale;
            let color = p.body;
            if (isActive) {
              const frac = cell.end > cell.start
                ? clamp((p.tMs - cell.start) / (cell.end - cell.start))
                : (p.tMs >= cell.start ? 1 : 0);
              if (frac >= 1) color = p.accent;
              else if (frac > 0) color = mixColor(p.body, p.accent, frac);
            }
            ctx.globalAlpha = textAlpha * (isActive ? 1 : 0.92);
            ctx.fillStyle = color;
            ctx.fillText(cell.ch, x, 0);
            x += cw;
          }
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      }
      hitRef.current = hits;
    };
    raf = requestAnimationFrame(render);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return (
    <div
      ref={rootRef}
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', zIndex: 1 }}
      onClick={(e) => {
        const rect = rootRef.current?.getBoundingClientRect();
        if (!rect) return;
        const x = e.clientX - rect.left; const y = e.clientY - rect.top;
        const hit = hitRef.current.find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
        const line = hit ? props.lines[hit.idx] : undefined;
        if (line) props.onSeekLine(line);
      }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} aria-hidden="true" />
    </div>
  );
}

function mixColor(a: string, b: string, t: number): string {
  const pa = parseHex(a); const pb = parseHex(b);
  if (!pa || !pb) return b;
  const c = pa.map((v, i) => Math.round(lerp(v, pb[i], t)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function parseHex(s: string): number[] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
