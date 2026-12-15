// 透视四版共用绘制（全屏组件与导出视频同源，captain
// 2026-12-15 定导出真绘制）：真三维投影、字朝向压扁剪切、
// 唱到放大1.35转正点亮无圈无光晕、130星尘、安全边距
// 软限位、暮光不提前淡出。改画法只改这里，两处自动一致。
import type { LyricLine } from './lyrics.js';
import { fsCharCells } from './fullscreenLayout.js';
import type { FsLayout } from './fullscreenLayout.js';

export type PerspectiveMode = 0 | 1 | 2 | 3;

export function perspectiveMode(layout: FsLayout): PerspectiveMode {
  switch (layout) {
    case 'starcluster': return 1;
    case 'twilightrise': return 2;
    case 'tidedust': return 3;
    default: return 0; // deepspace
  }
}

interface PreparedLine {
  absIndex: number;
  startMs: number;
  endMs: number;
  lastCellEndMs: number;
  cells: { ch: string; start: number; end: number }[];
}

function prepareLine(line: LyricLine | undefined, absIndex: number): PreparedLine | null {
  if (!line) return null;
  const cells = fsCharCells(line);
  if (!cells.length) return null;
  return {
    absIndex,
    startMs: line.start,
    endMs: line.end,
    lastCellEndMs: Math.max(...cells.map((c) => c.end)),
    cells,
  };
}

function hash(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// 句淡入淡出：0.6s 入、0.7s 出。淡出锚点取行尾与末字
// 结束的较晚者——当前句没唱完（末字未结束）绝不开始淡出，
// 行尾时间戳早于末字时也不提前（captain 2026-12-15 实测
// 暮光旋升长句末字提前淡出）。
export function perspectiveLineFade(
  startMs: number,
  endMs: number,
  lastCellEndMs: number,
  tMs: number,
): number {
  const fadeOutStart = Math.max(endMs, lastCellEndMs);
  return clamp((tMs - (startMs - 600)) / 600)
    * clamp((fadeOutStart + 700 - tMs) / 700);
}

// 暮光旋升（mode 2）字透明度：螺旋旋转会把未唱/已唱字
// 转到背面远处，旧口径未唱最低约 0.22、再叠横向压扁到
// 18% 宽，字等于淡没了，长句末字等得最久最明显。暮光
// 深度与三态都抬下限，句内字全程看得见；其他三版不变。
export function perspectiveCharAlpha(
  mode: PerspectiveMode,
  cur: boolean,
  on: boolean,
  depthA: number,
  fade: number,
): number {
  if (mode === 2) {
    return fade * Math.max(0.5, depthA) * (cur ? 1 : on ? 0.82 : 0.62);
  }
  return fade * depthA * (cur ? 1 : on ? 0.92 * 0.55 : 0.55 * 0.55);
}

// 朝向横向压扁下限：暮光螺旋整圈旋转，旧下限 0.18 会把
// 字压成细线；暮光保底 0.55，仍有转身感但不消失。
export function perspectiveSquishX(mode: PerspectiveMode, rotY: number): number {
  return Math.max(mode === 2 ? 0.55 : 0.18, Math.abs(Math.cos(rotY)));
}

// 安全边距软限位（captain 2026-12-15 实测：字上下空间不够
// 被挤出画面不显示）。投影坐标超出中心 72% 半幅后用 tanh
// 平滑压缩、渐近半幅 extent，保序不堆边；extent 已扣字
// 半宽，字形整体不出画布。72% 内原样不动，空间感不损。
export function softLimit(v: number, center: number, extent: number): number {
  if (extent <= 0) return center;
  const d = (v - center) / extent;
  const k = 0.72;
  if (Math.abs(d) <= k) return v;
  const over = (Math.abs(d) - k) / (1 - k);
  return center + Math.sign(d) * extent * (k + (1 - k) * Math.tanh(over));
}

// 连续演唱进度：唱到第几字（含字内小数）。句前为负、
// 句后越过末字，纵深飞掠靠它把字送过镜头。
function lineIdx(pl: PreparedLine, tMs: number): number {
  const { cells } = pl;
  if (tMs < cells[0].start) return -Math.min(2, (cells[0].start - tMs) / 1000);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (tMs < c.start) {
      // 字间停顿：停在上一字末尾不前进。
      return i - 1 + 1;
    }
    if (tMs < c.end) {
      return i + (c.end > c.start ? (tMs - c.start) / (c.end - c.start) : 1);
    }
  }
  const last = cells[cells.length - 1];
  return cells.length - 1 + Math.min(3, Math.max(0, (tMs - last.end) / 1000));
}


export interface PerspectiveDrawOptions {
  layout: FsLayout;
  prevLine?: LyricLine; line?: LyricLine; nextLine?: LyricLine;
  lineIndex: number; tMs: number; nowSec: number;
  accent: string; body: string; nextColor?: string;
  fontFamily?: string;
}
export function drawPerspectiveScene(ctx: CanvasRenderingContext2D, W: number, H: number, o: PerspectiveDrawOptions) {
  const MODE = perspectiveMode(o.layout);
  const t = o.nowSec;
  const p = { tMs: o.tMs, palette: { accent: o.accent, body: o.body }, nextColor: o.nextColor };
  const lines = [prepareLine(o.prevLine, o.lineIndex - 1), prepareLine(o.line, o.lineIndex), prepareLine(o.nextLine, o.lineIndex + 1)];
  const proj = (x: number, y: number, z: number, W2: number, H2: number) => {
    const f = H2 * 1.15; const sc = f / Math.max(60, f + z);
    return { x: W2 / 2 + x * sc, y: H2 / 2 + y * sc, s: sc };
  };
      // 三维星尘粒子（原画：透视投影，远小近大）。
      for (let i = 0; i < 130; i++) {
        const px = (hash(i) - 0.5) * W * 2.2;
        const py = (hash(i + 40) - 0.5) * H * 2.0;
        const pz = (((hash(i + 80) * 900 - t * (MODE === 0 ? 260 : 40)) % 900) + 900) % 900 - 120;
        const pp = proj(px, py, pz, W, H);
        if (pp.x < -20 || pp.x > W + 20 || pp.y < -20 || pp.y > H + 20) continue;
        ctx.fillStyle = `rgba(220,228,255,${(0.10 + pp.s * 0.30).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pp.x, pp.y, Math.max(0.6, 2.2 * pp.s), 0, 7);
        ctx.fill();
      }

      lines.forEach((pl, slotIdx) => {
        if (!pl) return;
        const idx = lineIdx(pl, p.tMs);
        // 句淡入淡出（原画 fade：0.6s 入、0.7s 出），
        // 淡出不早于末字结束，当前句没唱完不淡。
        const fade = perspectiveLineFade(pl.startMs, pl.endMs, pl.lastCellEndMs, p.tMs);
        if (fade <= 0.01) return;
        const si = pl.absIndex;
        const N = pl.cells.length;
        // 长句（>22 字）字号缓缩，环绕/螺旋不挤成一团。
        const fit = N > 22 ? Math.sqrt(22 / N) : 1;
        const accent = slotIdx === 2 && p.nextColor ? p.nextColor : p.palette.accent;

        interface Item {
          ch: string; gi: number; x: number; y: number; s: number;
          z: number; ry: number; rx: number;
        }
        const items: Item[] = [];
        pl.cells.forEach((cell, gi) => {
          const u = N === 1 ? 0.5 : gi / (N - 1);
          const rel = gi - idx;
          let x = 0; let y = 0; let z = 0; let ry = 0; let rx = 0;
          if (MODE === 0) { // 深空掠影：字从深处迎面飞来，掠过镜头两侧
            z = rel * 150 + 40;
            const side = gi % 2 ? 1 : -1;
            x = side * (W * 0.10 + hash(gi * 3 + si * 50) * W * 0.30) * (1 + Math.max(0, -rel) * 0.55);
            y = (hash(gi * 7 + si * 30) - 0.5) * H * 0.78 + Math.sin(t * 0.7 + gi) * H * 0.02;
            ry = side * Math.min(1.15, Math.abs(rel) * 0.16 + 0.25);
            rx = (hash(gi) - 0.5) * 0.5;
          } else if (MODE === 1) { // 星团环绕：字在倾斜轨道环上绕中心转
            const ang = u * Math.PI * 2 + t * 0.22;
            const rad = W * 0.34;
            x = Math.cos(ang) * rad;
            z = Math.sin(ang) * rad * 0.95 + 120;
            y = Math.sin(ang) * H * 0.10 + (hash(gi * 5) - 0.5) * H * 0.22 - Math.cos(ang) * H * 0.05;
            ry = -ang + Math.PI / 2;
            rx = 0.28 * Math.sin(ang);
          } else if (MODE === 2) { // 暮光旋升：字沿螺旋柱上升旋转
            const ang = u * Math.PI * 3.2 + t * 0.35;
            const rad = W * (0.16 + u * 0.20);
            x = Math.cos(ang) * rad;
            z = Math.sin(ang) * rad * 0.9 + 140;
            y = (0.5 - u) * H * 0.80 + Math.sin(t * 0.6 + gi * 0.5) * H * 0.015;
            ry = -ang + Math.PI / 2;
            rx = -0.22;
          } else { // 潮汐星尘：字散布三维空间随潮汐漂移，镜头横摇视差
            x = (hash(gi * 11 + si * 70) - 0.5) * W * 1.30 + Math.sin(t * 0.35 + gi * 0.8) * W * 0.05;
            y = (hash(gi * 13 + si * 20) - 0.5) * H * 0.86 + Math.cos(t * 0.28 + gi) * H * 0.045;
            z = hash(gi * 17) * 620 - 40 + Math.sin(t * 0.22 + gi * 1.3) * 70;
            ry = Math.sin(t * 0.4 + gi * 0.9) * 0.85;
            rx = Math.cos(t * 0.33 + gi) * 0.35;
            x += Math.sin(t * 0.18) * W * 0.10; // 镜头横摇，近层位移大（投影自然形成视差）
          }
          const pp = proj(x, y, z, W, H);
          items.push({ ch: cell.ch, gi, x: pp.x, y: pp.y, s: pp.s, z, ry, rx });
        });
        items.sort((a, b) => b.z - a.z); // 远先画，近遮挡远
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        items.forEach((it) => {
          const cur = Math.floor(idx) === it.gi && idx >= 0 && idx < N;
          const on = idx > it.gi;
          const depthA = Math.max(0.12, Math.min(1, it.s * 1.15));
          // 三态透明度见 perspectiveCharAlpha：暮光抬下限
          // 防螺旋背面字淡没，其他三版原画口径不变。
          let a = perspectiveCharAlpha(MODE, cur, on, depthA, fade);
          if (it.z < -90) a *= Math.max(0, 1 - (-it.z - 90) / 160); // 掠过镜头后淡出
          const unitLen = [...it.ch].length;
          // 字号封顶 H*0.20：超宽屏近字透视倍率过大时
          // 字形不撑爆画面（正常比例下够不到此上限）。
          const size = Math.min(H * 0.20, H * 0.085 * it.s * (cur ? 1.35 : 1) * fit
            / (unitLen > 1 ? Math.sqrt(unitLen) : 1));
          if (size < 7 || a < 0.02) return;
          // 安全边距：扣字半宽/半高软限位，字不被上下左右
          // 挤出画面。深空掠影横向是唱过飞出镜头两侧的
          // 设计动作，不拦 x，只保 y。
          const halfW = size * 0.62 * Math.sqrt(unitLen);
          const halfH = size * 0.62;
          const drawX = MODE === 0 ? it.x
            : softLimit(it.x, W / 2, W / 2 - halfW - 6);
          const drawY = softLimit(it.y, H / 2, H / 2 - halfH - 6);
          // 朝向压扁+剪切（原画 drawChar）；当前字转正。
          const rotY = cur ? 0 : it.ry;
          const rotX = cur ? 0 : it.rx;
          const sx = perspectiveSquishX(MODE, rotY);
          const sy = Math.max(0.35, Math.abs(Math.cos(rotX)));
          // 暮光压扁保底后剪切同步减半，免字斜成细线。
          const shear = MODE === 2 ? 0.5 : 1;
          ctx.save();
          ctx.translate(drawX, drawY);
          ctx.transform(sx, Math.sin(rotY) * 0.22 * shear, -Math.sin(rotY) * 0.10 * shear, sy, 0, 0);
          ctx.font = `600 ${size.toFixed(1)}px ${o.fontFamily ?? "'Noto Serif SC','Songti SC','SimSun',serif"}`;
          ctx.globalAlpha = clamp(a);
          ctx.fillStyle = cur ? accent : p.palette.body;
          ctx.fillText(it.ch, 0, 0);
          ctx.restore();
        });
        ctx.globalAlpha = 1;
      });

}
