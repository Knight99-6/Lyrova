// 导出歌词视频 · 新版式+三版 canvas 真绘制（captain
// 2026-12-16 报导出各样式都有问题、英文 Wonder 重叠）：
// 星轨折信/雨落成诗/落花化蝶此前只是 fsNewLayoutPositions
// 简化逐字（坐标按字数均分，英文整词宽却只占一格必然
// 重叠），窗棂流光/七色归一/影随声至直接降级居中。
// 本模块按定版组件逐项移植到 canvas：
// - StarLetter.tsx：四幕路径（折痕/公转/丝带/螺旋）+
//   天文钟几何线+星尘+巨字水印+前后句交织；
// - RainPoem.tsx：雨滴坠入凝结+字后水痕+42 雨丝+水印；
// - FallFlower.tsx：花瓣聚字、唱完化蝶/落水涟漪+水面+水印；
// - TrioLayouts.tsx：610 百叶光栅自然叠影、611 七色光谱
//   影合拢无实体棱镜、608 影字翻正相遇+细长透镜光一闪即退。
// 与组件的刻意差异（导出画幅与 captain 要求）：
// 1. 排版按 measureText 真实字宽：英文整词为一个单位
//    （fsCharCells 已按单词切），路径参数 u 按累计字宽
//    推进，长句按字宽折行分带，再做 AABB 推开保底，
//    横屏 1280x720 / 竖屏 720x1280 都不出界、不重叠；
// 2. 无字阴影：shadowBlur 恒 0，组件的 textShadow 辉光/
//    叠影改多层同字低透明度偏移绘制（连续衰减、无硬边）；
// 3. 颜色切换全部连续插值（组件里 active>0.55 跳色、
//    影字状态跳变在导出里会闪），透明度全是 tMs/nowSec
//    的连续函数；上一句退场封顶在当前句开始后 0.6–0.8s
//    内退干净，不再按原画延留 2.2s 压住当前句；
// 4. 环境粒子用种子确定性生成（组件 Math.random 一次），
//    同一帧重绘结果一致，seek 不跳。
// 颜色口径与组件一致：雨落字色/译文跟 bodyColor/
// accentColor；星轨四幕配色、落花粉、窗棂三色、七色光谱、
// 影随声至暖白/影紫是定版色不跟自定义色（全屏同此）。
// 水印只星轨/雨落/落花有（三版组件本就不用水印滑杆）。
// 本模块只画版式本体+译文/罗马音，不画背景/装饰/歌名
// 落款（导出器已有）；集成方对这六版不要再叠 drawSub /
// 下一句小字，否则译文重复。
import { fsCharCells, fsLongestChar, fsSeededRandom } from './fullscreenLayout.js';
import type { LyricLine } from './lyrics.js';

export type ExportNewLayout =
  | 'starletter' // 星轨折信
  | 'rainpoem' // 雨落成诗
  | 'fallflower' // 落花化蝶
  | 'neonblinds' // 窗棂流光
  | 'prism' // 七色归一
  | 'shadowduet'; // 影随声至

export const EXPORT_NEW_LAYOUTS: readonly ExportNewLayout[] = [
  'starletter', 'rainpoem', 'fallflower', 'neonblinds', 'prism', 'shadowduet',
];

export function isExportNewLayout(layout: string): layout is ExportNewLayout {
  return (EXPORT_NEW_LAYOUTS as readonly string[]).includes(layout);
}

export interface ExportNewLayoutOptions {
  ctx: CanvasRenderingContext2D;
  W: number; // 画布宽（横屏 1280 / 竖屏 720）
  H: number; // 画布高（横屏 720 / 竖屏 1280）
  layout: ExportNewLayout;
  lines: readonly LyricLine[]; // 全曲歌词行（取 lineIndex 前后句做交织/退场）
  lineIndex: number; // 当前句下标；-1 表示还没唱到第一句（按预兆画第一句）
  tMs: number; // 歌词时间 ms（逐字进度只跟它，暂停即静止）
  nowSec: number; // 墙钟秒（雨丝/浮尘/呼吸等环境动画，暂停照动，同组件）
  bodyColor: string; // 正文色（雨落字色与译文/罗马音）
  accentColor: string; // 高亮色（雨落唱到色）
  fontFamily: string;
  watermark: number; // 巨字水印浓度百分比 0–60（0 关）
  showTranslation: boolean;
  showRoma: boolean;
}

// ---- 基础数学（与组件 Ease 同口径） ----
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const inQuad = (t: number) => t * t;
const inOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outQuart = (t: number) => 1 - Math.pow(1 - t, 4);

type RGB = [number, number, number];
function parseColor(c: string): RGB {
  const s = (c ?? '').trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((x) => x + x).join('') : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const fn = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(s);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  return [255, 255, 255];
}
const rgba = (c: RGB, a: number) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${clamp(a).toFixed(3)})`;
const lerpRgb = (a: RGB, b: RGB, t: number): RGB =>
  [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** 确定性哈希 0–1（环境粒子种子，代替组件 Math.random）。 */
function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ---- 排版：真实字宽、按宽折行、AABB 推开保底 ----
interface Unit {
  ch: string;
  start: number;
  end: number;
  tOn: number; // 相对句首秒
  dur: number; // 秒
  emW: number; // 1em 字号下的真实宽度（measureText 量得）
  sizeF: number; // 字号系数（随唱的时长/随机，版式定版规律）
  row: number;
  u: number; // 行内累计字宽位置 0–1（路径参数）
  x: number; // 静止位中心（散布版式为绝对坐标，三版为相对块中心）
  y: number;
  rot: number; // 度
  // 版式私有种子参数（雨落落点抖动/坠入、落花花瓣/蝶等）
  seed: number[];
}

interface Plan {
  units: Unit[];
  basePx: number; // 基准字号 px（unit 实际字号 = basePx*sizeF）
  rows: number;
  rowH: number;
  durSec: number;
  longest: string;
  startMs: number;
  absIndex: number;
  y0: number; // 行带纵向范围（多行时围绕中心收拢，不铺满舞台）
  y1: number;
}

interface Area { x0: number; x1: number; y0: number; y1: number }
const areaW = (a: Area) => a.x1 - a.x0;
const areaH = (a: Area) => a.y1 - a.y0;

/** 量真实字宽（em）：英文整词、CJK 全宽都以字体实测为准。 */
function measureEm(ctx: CanvasRenderingContext2D, text: string, fontFamily: string): number {
  ctx.font = `600 100px ${fontFamily}`;
  return Math.max(0.18, ctx.measureText(text).width / 100);
}

/** 按真实字宽贪心折行：整词不拆，单行总宽（含字距）不超 capW。 */
function wrapRows(units: Unit[], basePx: number, gapEm: number, capW: number): number {
  let row = 0;
  let used = 0;
  for (const un of units) {
    const w = un.emW * un.sizeF * basePx;
    const gap = used > 0 ? gapEm * basePx : 0;
    if (used > 0 && used + gap + w > capW) {
      row++;
      used = w;
    } else {
      used += gap + w;
    }
    un.row = row;
  }
  return row + 1;
}

/**
 * 选基准字号：从版式定版上限起，长句先折行、行数/总高
 * 超出舞台再等比缩字，直到放得下（保底 15px，再长也
 * 靠折行+推开兜底不出界）。单字/单词本身超宽直接缩到放得下。
 */
function fitBasePx(
  units: Unit[], capPx: number, gapEm: number, capW: number,
  maxRows: number, availH: number, rowFactor: number,
): { basePx: number; rows: number } {
  let basePx = capPx;
  const widest = Math.max(...units.map((u) => u.emW * u.sizeF), 0.2);
  basePx = Math.min(basePx, capW / widest);
  let rows = wrapRows(units, basePx, gapEm, capW);
  while (basePx > 15 && (rows > maxRows || rows * rowFactor * basePx > availH)) {
    basePx *= 0.92;
    rows = wrapRows(units, basePx, gapEm, capW);
  }
  return { basePx, rows };
}

/** 行内累计字宽 -> u 与静止 x（居中排布，字距 gapEm）。 */
function layoutRowX(units: Unit[], basePx: number, gapEm: number, cx: number): void {
  const byRow = new Map<number, Unit[]>();
  for (const un of units) {
    const list = byRow.get(un.row) ?? [];
    list.push(un);
    byRow.set(un.row, list);
  }
  for (const list of byRow.values()) {
    const widths = list.map((u) => u.emW * u.sizeF * basePx);
    const total = widths.reduce((a, b) => a + b, 0) + gapEm * basePx * Math.max(0, list.length - 1);
    let cursor = cx - total / 2;
    list.forEach((un, i) => {
      un.x = cursor + widths[i] / 2;
      un.u = total > 0 ? (cursor + widths[i] / 2 - (cx - total / 2)) / total : 0.5;
      cursor += widths[i] + gapEm * basePx;
    });
  }
}

/** 旋转后 AABB 半宽/半高（含放大余量，唱到放大也不压邻字）。 */
function halfExtents(un: Pick<Unit, 'emW' | 'sizeF' | 'rot'>, basePx: number, grow = 1.16): { hw: number; hh: number } {
  const w = (un.emW * un.sizeF * basePx * grow) / 2;
  const h = (un.sizeF * basePx * grow) / 2;
  const r = (Math.abs(un.rot) * Math.PI) / 180;
  return {
    hw: Math.abs(Math.cos(r)) * w + Math.abs(Math.sin(r)) * h,
    hh: Math.abs(Math.sin(r)) * w + Math.abs(Math.cos(r)) * h,
  };
}

/**
 * AABB 推开保底：任意两字（含旋转/放大余量）不重叠，
 * 并钳回舞台。确定性迭代，同一句每帧结果一致不抖。
 */
function separate(
  units: { x: number; y: number; rot: number; emW: number; sizeF: number }[],
  basePx: number, area: Area, gapPx = 5,
): void {
  const ext = units.map((u) => halfExtents(u, basePx));
  const clampIn = (un: { x: number; y: number }, e: { hw: number; hh: number }) => {
    un.x = areaW(area) > 2 * e.hw ? clamp(un.x, area.x0 + e.hw, area.x1 - e.hw) : (area.x0 + area.x1) / 2;
    un.y = areaH(area) > 2 * e.hh ? clamp(un.y, area.y0 + e.hh, area.y1 - e.hh) : (area.y0 + area.y1) / 2;
  };
  units.forEach((un, i) => clampIn(un, ext[i]));
  for (let iter = 0; iter < 240; iter++) {
    let moved = false;
    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        const a = units[i];
        const b = units[j];
        const needX = ext[i].hw + ext[j].hw + gapPx;
        const needY = ext[i].hh + ext[j].hh + gapPx;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = needX - Math.abs(dx);
        const oy = needY - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        // 沿穿透更浅的轴推开；同位时按下标定方向，不随机。
        if (ox < oy) {
          const push = ox * 0.6 * (dx >= 0 ? 1 : -1);
          a.x -= push; b.x += push;
        } else {
          const push = oy * 0.6 * (dy >= 0 ? 1 : -1);
          a.y -= push; b.y += push;
        }
        clampIn(a, ext[i]);
        clampIn(b, ext[j]);
      }
    }
    if (!moved) break;
  }
}

/** 画一个字（中心对齐、无阴影）；glow 为同字低透明度放大层，代替 textShadow。 */
function drawGlyph(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions,
  text: string, x: number, y: number, fontPx: number, rotDeg: number,
  scaleX: number, scaleY: number, color: string, alpha: number,
  glow?: { color: RGB; alpha: number; grow: number },
): void {
  if (alpha <= 0.004 || fontPx <= 1) return;
  // 钳回画布内：动画偏移（坠入/聚拢/散开）再大也不把字推出画面被裁。
  const hw = (measureEmCached(ctx, text, opts.fontFamily) * fontPx * Math.abs(scaleX)) / 2;
  const hh = (fontPx * Math.abs(scaleY)) / 2;
  const cxp = opts.W > 2 * hw ? clamp(x, hw + 2, opts.W - hw - 2) : opts.W / 2;
  const cyp = opts.H > 2 * hh ? clamp(y, hh + 2, opts.H - hh - 2) : opts.H / 2;
  ctx.save();
  ctx.translate(cxp, cyp);
  if (rotDeg) ctx.rotate((rotDeg * Math.PI) / 180);
  ctx.scale(scaleX, scaleY);
  ctx.font = `600 ${fontPx.toFixed(1)}px ${opts.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (glow && glow.alpha > 0.004) {
    ctx.globalAlpha = clamp(glow.alpha);
    ctx.fillStyle = rgba(glow.color, 1);
    ctx.save();
    ctx.scale(glow.grow, glow.grow);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = clamp(alpha);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// 字宽缓存：drawGlyph 每帧钳位要量宽，缓存免得反复 measureText。
const emCache = new Map<string, number>();
function measureEmCached(ctx: CanvasRenderingContext2D, text: string, fontFamily: string): number {
  const key = `${fontFamily}|${text}`;
  let v = emCache.get(key);
  if (v === undefined) {
    v = measureEm(ctx, text, fontFamily);
    if (emCache.size > 600) emCache.clear();
    emCache.set(key, v);
  }
  return v;
}

// 排版计划缓存：同句同画幅每帧复用，位置稳定不抖。
const planCache = new Map<string, Plan>();
function cachedPlan(key: string, build: () => Plan | null): Plan | null {
  let plan = planCache.get(key);
  if (!plan) {
    const built = build();
    if (!built) return null;
    plan = built;
    if (planCache.size > 32) {
      const first = planCache.keys().next().value;
      if (first !== undefined) planCache.delete(first);
    }
    planCache.set(key, plan);
  }
  return plan;
}

/** 句 -> 单位（英文整词、CJK 逐字，fsCharCells 口径）。 */
function baseUnits(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, line: LyricLine,
): { units: Unit[]; durSec: number } {
  const cells = fsCharCells(line);
  const units: Unit[] = cells.map((c) => ({
    ch: c.ch,
    start: c.start,
    end: c.end,
    tOn: (c.start - line.start) / 1000,
    dur: Math.max(0, (c.end - c.start) / 1000),
    emW: measureEmCached(ctx, c.ch, opts.fontFamily),
    sizeF: 1,
    row: 0,
    u: 0.5,
    x: 0,
    y: 0,
    rot: 0,
    seed: [],
  }));
  let durSec = (line.end - line.start) / 1000;
  if (!(durSec > 0)) {
    const lastEnd = cells.length ? cells[cells.length - 1].end : line.start;
    durSec = Math.max(0.001, (lastEnd - line.start) / 1000);
  }
  return { units, durSec };
}

/** 宽词转角收敛：英文整词转大角度 AABB 膨胀易压邻字，按词宽收小。 */
const rotForWidth = (rot: number, emW: number) => rot * clamp(1.25 / Math.max(1, emW), 0.22, 1);

// ---- 译文/罗马音：底部独立区，先算占高再给主舞台留位，不与歌词重叠 ----
interface SubBlock { rows: { text: string; y: number }[]; fontPx: number; top: number }

function wrapSubText(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, text: string, fontPx: number, capW: number,
): string[] {
  // CJK 逐字、拉丁按词切，整词不拆。
  const tokens = text.match(/[A-Za-z0-9'’-]+|\s+|./gu) ?? [];
  const rows: string[] = [];
  let cur = '';
  ctx.font = `500 ${fontPx}px ${opts.fontFamily}`;
  for (const tok of tokens) {
    if (cur && ctx.measureText(cur + tok).width > capW && tok.trim()) {
      rows.push(cur.trim());
      cur = tok.trimStart();
    } else {
      cur += tok;
    }
  }
  if (cur.trim()) rows.push(cur.trim());
  return rows.length ? rows : [text];
}

function planSubs(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, line: LyricLine | undefined,
): SubBlock | null {
  if (!line) return null;
  const texts = [
    opts.showRoma ? line.roma : '',
    opts.showTranslation ? line.translation : '',
  ].filter((s): s is string => Boolean(s && s.trim()));
  if (!texts.length) return null;
  const minDim = Math.min(opts.W, opts.H);
  let fontPx = clamp(minDim * 0.028, 15, 23);
  const capW = opts.W - Math.max(56, opts.W * 0.09);
  // 每条至多 2 行：超了先缩字号再折，底部区高度封顶。
  let wrapped = texts.map((t) => wrapSubText(ctx, opts, t, fontPx, capW));
  while (fontPx > 12 && wrapped.some((r) => r.length > 2)) {
    fontPx *= 0.9;
    wrapped = texts.map((t) => wrapSubText(ctx, opts, t, fontPx, capW));
  }
  const rowH = fontPx * 1.45;
  const totalRows = wrapped.reduce((a, r) => a + Math.min(2, r.length), 0);
  const bottom = opts.H * 0.925; // 给导出器歌名落款（0.945H）留位
  const rows: { text: string; y: number }[] = [];
  let y = bottom - (totalRows - 0.5) * rowH;
  for (const r of wrapped) {
    for (const text of r.slice(0, 2)) {
      rows.push({ text, y });
      y += rowH;
    }
  }
  return { rows, fontPx, top: bottom - totalRows * rowH };
}

function drawSubs(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, subs: SubBlock | null,
): void {
  if (!subs) return;
  ctx.save();
  ctx.font = `500 ${subs.fontPx.toFixed(1)}px ${opts.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = opts.bodyColor;
  for (const row of subs.rows) ctx.fillText(row.text, opts.W / 2, row.y);
  ctx.restore();
}

/** 主舞台：顶部留白、底部给译文区（无译文留到 0.90H，避开落款）。 */
function mainArea(opts: ExportNewLayoutOptions, subs: SubBlock | null): Area {
  const marginX = Math.max(28, opts.W * 0.045);
  return {
    x0: marginX,
    x1: opts.W - marginX,
    y0: opts.H * 0.07,
    y1: subs ? subs.top - 14 : opts.H * 0.9,
  };
}

// ---- 三句同台的公共帧信息 ----
interface Frame {
  curIdx: number;
  cur: LyricLine | undefined;
  prev: LyricLine | undefined;
  next: LyricLine | undefined;
  area: Area;
  subs: SubBlock | null;
  minDim: number;
  s: number; // minDim/720，定版 px 参数的缩放比
}

/** 上一句退场封顶：当前句开始后 tail 秒内退干净，不压当前句。 */
function prevCap(opts: ExportNewLayoutOptions, frame: Frame, tailSec: number): number {
  if (!frame.cur) return 1;
  const relCur = (opts.tMs - frame.cur.start) / 1000;
  return 1 - smoothstep(-0.05, tailSec, relCur);
}

interface Slot { line: LyricLine; absIndex: number; kind: 'prev' | 'cur' | 'next' }
function slotsOf(frame: Frame): Slot[] {
  const list: Slot[] = [];
  if (frame.prev) list.push({ line: frame.prev, absIndex: frame.curIdx - 1, kind: 'prev' });
  if (frame.next) list.push({ line: frame.next, absIndex: frame.curIdx + 1, kind: 'next' });
  if (frame.cur) list.push({ line: frame.cur, absIndex: frame.curIdx, kind: 'cur' });
  return list; // 当前句最后画，压在交织的上下句之上
}

function planKey(
  opts: ExportNewLayoutOptions, frame: Frame, slot: Slot,
): string {
  const a = frame.area;
  return [opts.layout, opts.W, opts.H, slot.absIndex, slot.line.start, slot.line.text,
    opts.fontFamily, Math.round(a.x0), Math.round(a.y0), Math.round(a.x1), Math.round(a.y1)].join('|');
}

function rowWidths(plan: Plan, gapEm: number): Map<number, number> {
  const map = new Map<number, number>();
  for (const un of plan.units) {
    map.set(un.row, (map.get(un.row) ?? 0) + un.emW * un.sizeF * plan.basePx + gapEm * plan.basePx);
  }
  for (const [k, v] of map) map.set(k, v - gapEm * plan.basePx);
  return map;
}

const bandCenterY = (area: Area, rows: number, row: number) =>
  area.y0 + (areaH(area) / rows) * (row + 0.5);

/**
 * 多行行带围绕舞台中心收拢：单行用满舞台保定版路径幅度，
 * 长句折多行时行带不铺满全高（竖屏尤其散），行距约
 * factor 倍字号，路径形状在带内缩放。
 */
function clusterBand(area: Area, rows: number, basePx: number, factor: number): Area {
  if (rows <= 1) return area;
  const h = Math.min(areaH(area), rows * basePx * factor + basePx);
  const cy = (area.y0 + area.y1) / 2;
  return { ...area, y0: cy - h / 2, y1: cy + h / 2 };
}

// ================= 星轨折信（StarLetter 345 定版） =================
const STAR_STYLE: { wmPos: { x: number; y: number; size: number; baseRot: number }; accent: RGB; muted: RGB }[] = [
  { wmPos: { x: -0.22, y: -0.05, size: 0.62, baseRot: -8 }, accent: [232, 195, 145], muted: [130, 138, 175] },
  { wmPos: { x: 0.18, y: -0.04, size: 0.66, baseRot: 6 }, accent: [155, 225, 220], muted: [115, 155, 170] },
  { wmPos: { x: -0.15, y: 0.08, size: 0.64, baseRot: -5 }, accent: [238, 178, 188], muted: [165, 130, 145] },
  { wmPos: { x: 0.0, y: 0.0, size: 0.68, baseRot: 0 }, accent: [236, 206, 162], muted: [152, 138, 158] },
];

function starPlan(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame, slot: Slot,
): Plan | null {
  return cachedPlan(planKey(opts, frame, slot), () => {
    const { units, durSec } = baseUnits(ctx, opts, slot.line);
    if (!units.length) return null;
    for (const un of units) {
      un.sizeF = clamp(0.032 + 0.048 * un.dur, 0.038, 0.082) / 0.082;
    }
    const capW = areaW(frame.area) * 0.94;
    const { basePx, rows } = fitBasePx(
      units, 0.082 * frame.minDim, 0.34, capW,
      opts.H > opts.W ? 3 : 2, areaH(frame.area), 1.9,
    );
    layoutRowX(units, basePx, 0.34, (frame.area.x0 + frame.area.x1) / 2);
    const band = clusterBand(frame.area, rows, basePx, 2.45);
    for (const un of units) un.y = bandCenterY(band, rows, un.row);
    return {
      units, basePx, rows, rowH: areaH(band) / rows, durSec,
      longest: fsLongestChar(slot.line), startMs: slot.line.start, absIndex: slot.absIndex,
      y0: band.y0, y1: band.y1,
    };
  });
}

function drawStarLetter(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { area, minDim, s } = frame;
  const cx = W / 2;
  const cy = (area.y0 + area.y1) / 2;
  const elapsed = opts.tMs / 1000;
  const curMode = ((frame.curIdx % 4) + 4) % 4;
  const curRel = frame.cur ? (opts.tMs - frame.cur.start) / 1000 : 0;
  const curDur = frame.cur ? Math.max(0.001, (frame.cur.end - frame.cur.start) / 1000) : 4;
  const localT = clamp(curRel / curDur);
  // 四幕配色句尾 35% 向下一幕柔和过渡（原画 getPalette）。
  const blend = inOutSine(clamp((localT - 0.65) / 0.35));
  const accent = lerpRgb(STAR_STYLE[curMode].accent, STAR_STYLE[(curMode + 1) % 4].accent, blend);
  const muted = lerpRgb(STAR_STYLE[curMode].muted, STAR_STYLE[(curMode + 1) % 4].muted, blend);

  // 1. 呼吸星云光晕。
  const nebX = cx + Math.cos(elapsed * 0.25) * W * 0.15;
  const nebY = cy + Math.sin(elapsed * 0.2) * H * 0.12;
  const neb = ctx.createRadialGradient(nebX, nebY, 0, nebX, nebY, minDim * 0.65);
  neb.addColorStop(0, rgba(accent, 0.09));
  neb.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = neb;
  ctx.fillRect(0, 0, W, H);

  // 2. 65 颗慢速公转星尘（种子确定性，参数范围同原画）。
  for (let i = 0; i < 65; i++) {
    const angle = hash01(i * 3 + 1) * Math.PI * 2;
    const radiusRatio = 0.12 + hash01(i * 3 + 2) * 0.45;
    const speed = (0.015 + hash01(i * 5 + 3) * 0.025) * (hash01(i * 7 + 4) > 0.5 ? 1 : -1);
    const size = (0.8 + hash01(i * 11 + 5) * 1.5) * s;
    const phase = hash01(i * 13 + 6) * Math.PI * 2;
    const a = angle + elapsed * speed;
    const alpha = 0.15 + 0.15 * Math.sin(elapsed * 1.2 + phase);
    ctx.fillStyle = rgba(accent, alpha);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * radiusRatio * W, cy + Math.sin(a) * radiusRatio * H, size, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. 天文钟几何细线，随当前幕改变局部亮度。
  ctx.save();
  ctx.lineWidth = Math.max(1, s);
  ctx.strokeStyle = rgba(accent, curMode === 0 ? 0.18 : 0.04);
  ctx.beginPath(); // (a) V 形信封盖折线（不补信封轮廓）
  ctx.moveTo(cx - W * 0.36, cy - H * 0.24);
  ctx.lineTo(cx - W * 0.04, cy + H * 0.12);
  ctx.lineTo(cx + W * 0.36, cy - H * 0.2);
  ctx.stroke();
  ctx.save(); // (b) 倾斜椭圆星轨 + 巡航小星点
  ctx.translate(cx + W * 0.12, cy + H * 0.02);
  ctx.rotate(-0.34);
  ctx.strokeStyle = rgba(accent, curMode === 1 ? 0.22 : 0.05);
  ctx.beginPath();
  ctx.ellipse(0, 0, minDim * 0.46, minDim * 0.21, 0, 0, Math.PI * 2);
  ctx.stroke();
  const markerA = Math.PI * 1.15 - localT * Math.PI * 1.05;
  ctx.fillStyle = rgba(accent, (curMode === 1 ? 0.22 : 0.05) * 2.5);
  ctx.beginPath();
  ctx.arc(Math.cos(markerA) * minDim * 0.46, Math.sin(markerA) * minDim * 0.21, 2.5 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = rgba(accent, curMode === 2 ? 0.2 : 0.04);
  ctx.beginPath(); // (c) 正弦气流轨迹线
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const wx = cx + lerp(-0.42, 0.42, t) * W;
    const wy = cy + Math.sin(t * Math.PI * 2.2 - elapsed * 1.6) * minDim * 0.09 - t * H * 0.08;
    if (i === 0) ctx.moveTo(wx, wy);
    else ctx.lineTo(wx, wy);
  }
  ctx.stroke();
  for (let rIdx = 0; rIdx < 3; rIdx++) { // (d) 回声同心圆涟漪
    const phase = ((elapsed * 0.22 + rIdx / 3) % 1 + 1) % 1;
    ctx.strokeStyle = rgba(accent, (curMode === 3 ? 0.18 : 0.04) * (1 - phase));
    ctx.beginPath();
    ctx.arc(cx, cy, minDim * (0.08 + phase * 0.36), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const slotPlans = slotsOf(frame)
    .map((slot) => ({ slot, plan: starPlan(ctx, opts, frame, slot) }))
    .filter((x): x is { slot: Slot; plan: Plan } => x.plan !== null);

  // 4. 巨字水印（唱得最久的字，screen 融进背景，随句苏醒退潮）。
  if (opts.watermark > 0) {
    for (const { slot, plan } of slotPlans) {
      if (!plan.longest) continue;
      const rel = (opts.tMs - plan.startMs) / 1000;
      const style = STAR_STYLE[((slot.absIndex % 4) + 4) % 4];
      const wake = smoothstep(-0.8, 0.8, rel)
        * (1 - smoothstep(plan.durSec - 0.6, plan.durSec + 1.0, rel));
      let opacity = (0.025 + wake * 0.075) * (opts.watermark / 18);
      if (slot.kind === 'prev') opacity *= prevCap(opts, frame, 0.65);
      if (opacity <= 0.004) continue;
      const scale = 0.96 + wake * 0.08 + Math.sin(elapsed * 0.6 + ((slot.absIndex % 4) + 4) % 4) * 0.015;
      const rot = style.wmPos.baseRot + Math.sin(elapsed * 0.4 + (((slot.absIndex % 4) + 4) % 4) * 1.5) * 3;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = clamp(opacity);
      ctx.translate(cx + style.wmPos.x * W, cy + style.wmPos.y * H);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.scale(scale, scale);
      ctx.font = `700 ${(style.wmPos.size * minDim).toFixed(1)}px ${opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rgba(accent, 1);
      ctx.fillText(plan.longest, 0, 0);
      ctx.restore();
    }
  }

  // 5. 三句同台逐字：四幕路径，u 按累计字宽推进。
  for (const { slot, plan } of slotPlans) {
    const mode = ((slot.absIndex % 4) + 4) % 4;
    const rel = (opts.tMs - plan.startMs) / 1000;
    const enterAlpha = smoothstep(-2.2, -0.3, rel);
    const exitAlpha = 1 - smoothstep(plan.durSec + 0.2, plan.durSec + 2.2, rel);
    let lifeAlpha = enterAlpha * exitAlpha;
    if (slot.kind === 'prev') lifeAlpha *= prevCap(opts, frame, 0.65);
    if (lifeAlpha <= 0.005) continue;
    const drift = inOutCubic(clamp((rel - plan.durSec) / 2.2));
    const gather = 1 - outQuart(clamp((rel + 2.2) / 2.4));
    const widths = rowWidths(plan, 0.34);
    const bandH = plan.rowH;
    const items = plan.units.map((un, i) => {
      const u = un.u;
      const rowCy = bandCenterY({ ...area, y0: plan.y0, y1: plan.y1 }, plan.rows, un.row);
      let x = un.x;
      let y = rowCy;
      let rot = 0;
      let scale = 1;
      if (mode === 0) { // 折信：V 形折痕收拢
        const fold = inOutSine(clamp(rel / (plan.durSec + 0.2)));
        const depth = Math.min(bandH * 0.95, H * 0.72);
        y = rowCy + clamp((Math.abs(u - 0.42) - 0.22) * depth, -bandH * 0.4, bandH * 0.4)
          * (1 - fold * 0.45);
        x += gather * (u - 0.5) * 180 * s + drift * 160 * s;
        y += -gather * 120 * s - drift * 190 * s;
        rot = (u < 0.5 ? -0.45 : 0.42) * (180 / Math.PI) * (1 - fold * 0.7)
          + gather * (i % 2 ? 25 : -25);
        scale = 1 - drift * 0.35;
      } else if (mode === 1) { // 星轨：椭圆公转
        const rowW = widths.get(un.row) ?? areaW(area) * 0.6;
        const rx = Math.min(areaW(area) * 0.44, Math.max(minDim * 0.46, rowW * 0.58));
        const ry = Math.min(bandH * 0.34, minDim * 0.21);
        const ocx = cx + clamp(W * 0.12, area.x0 + rx - cx, area.x1 - rx - cx);
        const uArc = u - 0.05 * Math.sin(2 * Math.PI * (u - 0.5));
        const orbitAngle = Math.PI * 1.15 - uArc * Math.PI * 1.05
          - rel * 0.14 - gather * 0.5 - drift * 0.4;
        const growF = 1 + gather * 0.35 + drift * 0.3;
        const lx = Math.cos(orbitAngle) * rx * growF;
        const ly = Math.sin(orbitAngle) * ry * growF;
        const tilt = -0.34;
        x = ocx + lx * Math.cos(tilt) - ly * Math.sin(tilt);
        y = rowCy + H * 0.02 + lx * Math.sin(tilt) + ly * Math.cos(tilt);
        scale = (0.88 + Math.sin(orbitAngle) * 0.22) * (1 - drift * 0.25);
        rot = Math.sin(orbitAngle) * 8;
      } else if (mode === 2) { // 风拂：正弦气流丝带
        const flow = clamp((rel - plan.durSec * 0.45) * 0.022, -0.035, 0.035) * W;
        const wavePhase = u * Math.PI * 2.2 - elapsed * 1.6;
        const waveAmp = Math.min(bandH * (plan.rows > 1 ? 0.25 : 0.34),
          minDim * (0.09 + 0.04 * Math.sin(elapsed * 0.9)));
        x += flow - gather * 160 * s + drift * 260 * s;
        y = rowCy + Math.sin(wavePhase) * waveAmp - u * Math.min(bandH * 0.16, H * 0.08)
          - drift * 110 * s;
        rot = Math.cos(wavePhase) * 14 + drift * 18;
        scale = 1 - drift * 0.3;
      } else { // 回声：螺旋同心声波
        const angle = -Math.PI * 0.85 + u * Math.PI * 2 * 1.15 + elapsed * 0.12;
        const rMax = Math.min(areaW(area) * 0.46, bandH * 0.46);
        const radius = Math.min(
          minDim * lerp(0.36, 0.09, u), rMax * lerp(1, 0.3, u),
        ) * (1 + gather * 0.45 + drift * 0.65);
        x = cx + Math.cos(angle) * radius;
        y = rowCy + Math.sin(angle) * radius * 0.85;
        rot = ((angle + Math.PI / 2) * (180 / Math.PI)) * 0.22;
        scale = (1.05 - u * 0.12) * (1 + drift * 0.15);
      }
      y += Math.sin(elapsed * 1.3 + i * 0.9 + mode) * 4 * s; // 呼吸漂浮
      const sing = smoothstep(un.tOn - 0.35, un.tOn + 0.15, rel);
      const afterGlow = 1 - smoothstep(un.tOn + 0.35, un.tOn + 1.6, rel);
      const pulse = sing * (0.45 + 0.55 * afterGlow);
      return {
        un, x, y,
        rot: rotForWidth(rot, un.emW),
        emW: un.emW, sizeF: un.sizeF,
        scale: scale * (0.92 + pulse * 0.22),
        alpha: lifeAlpha * (0.22 + pulse * 0.78),
        color: rgba(lerpRgb(muted, [255, 252, 245], pulse), 1),
        glow: pulse > 0.5
          ? { color: accent, alpha: (pulse - 0.5) * 0.3, grow: 1.1 }
          : undefined,
      };
    });
    separate(items, plan.basePx,
      { ...area, y0: Math.max(area.y0, plan.y0 - plan.basePx * 0.6), y1: Math.min(area.y1, plan.y1 + plan.basePx * 0.6) });
    for (const it of items) {
      drawGlyph(ctx, opts, it.un.ch, it.x, it.y,
        plan.basePx * it.un.sizeF, it.rot, it.scale, it.scale,
        it.color, it.alpha, it.glow);
    }
  }
}

// ================= 雨落成诗（RainPoem 356 定版） =================
function rainPlan(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame, slot: Slot,
): Plan | null {
  return cachedPlan(planKey(opts, frame, slot), () => {
    const { units, durSec } = baseUnits(ctx, opts, slot.line);
    if (!units.length) return null;
    const n = units.length;
    const rnd = fsSeededRandom(`${slot.absIndex}:${slot.line.text}`);
    const jitterScale = Math.min(1, 8 / Math.max(1, n));
    for (const un of units) {
      un.sizeF = clamp(0.027 + 0.04 * un.dur, 0.032, 0.068) / 0.068;
      // seed: [rx 抖动(W 分数), ry 带内位置, rDelay, rDrop]
      un.seed = [
        (rnd() - 0.5) * 0.11 * jitterScale,
        rnd(),
        (rnd() - 0.5) * 0.36,
        0.32 + rnd() * 0.16,
      ];
    }
    const { basePx, rows } = fitBasePx(
      units, 0.068 * frame.minDim, 0.3, areaW(frame.area) * 0.94,
      opts.H > opts.W ? 3 : 2, areaH(frame.area), 1.9,
    );
    layoutRowX(units, basePx, 0.3, (frame.area.x0 + frame.area.x1) / 2);
    const bandH = areaH(frame.area) / rows;
    for (const un of units) {
      un.x += un.seed[0] * opts.W;
      un.y = frame.area.y0 + bandH * un.row + bandH * (0.18 + un.seed[1] * 0.64);
    }
    separate(units, basePx, frame.area);
    return {
      units, basePx, rows, rowH: bandH, durSec,
      longest: fsLongestChar(slot.line), startMs: slot.line.start, absIndex: slot.absIndex,
      y0: frame.area.y0, y1: frame.area.y1,
    };
  });
}

function drawRainPoem(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { area, minDim, s } = frame;
  const body = parseColor(opts.bodyColor);
  const accent = parseColor(opts.accentColor);

  // 环境雨丝 42 条（nowSec 驱动，暂停照下，同组件）。
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, s);
  for (let i = 0; i < 42; i++) {
    const rx = hash01(i * 3 + 21) * W;
    const y0 = hash01(i * 5 + 22);
    const len = (28 + hash01(i * 7 + 23) * 65) * s;
    const speed = 0.13 + hash01(i * 11 + 24) * 0.11;
    const alpha = 0.06 + hash01(i * 13 + 25) * 0.07;
    const ry = (((y0 + speed * opts.nowSec) % 1.15) - 0.1) * H;
    const grad = ctx.createLinearGradient(rx, ry - len, rx, ry);
    grad.addColorStop(0, 'rgba(210,230,255,0)');
    grad.addColorStop(1, `rgba(210,230,255,${alpha.toFixed(3)})`);
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.moveTo(rx, ry - len);
    ctx.lineTo(rx, ry);
    ctx.stroke();
  }
  ctx.restore();

  const slotPlans = slotsOf(frame)
    .map((slot) => ({ slot, plan: rainPlan(ctx, opts, frame, slot) }))
    .filter((x): x is { slot: Slot; plan: Plan } => x.plan !== null);

  // 玻璃雾气巨字水印（blur 2px + screen，缓慢下漂）。
  if (opts.watermark > 0) {
    for (const { slot, plan } of slotPlans) {
      if (!plan.longest) continue;
      const rel = (opts.tMs - plan.startMs) / 1000;
      const fade = smoothstep(-0.6, 0.7, rel)
        * (1 - smoothstep(plan.durSec - 0.6, plan.durSec + 0.7, rel));
      let opacity = fade * (opts.watermark / 100);
      if (slot.kind === 'prev') opacity *= prevCap(opts, frame, 0.55);
      if (opacity <= 0.004) continue;
      const driftY = lerp(-18, 18, clamp((rel + 0.6) / (plan.durSec + 1.3))) * s;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = clamp(opacity);
      try { ctx.filter = 'blur(2px)'; } catch { /* 不支持就无模糊，不报错 */ }
      ctx.font = `700 ${(minDim * 0.68).toFixed(1)}px ${opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#dce8ff';
      ctx.fillText(plan.longest, W / 2, (area.y0 + area.y1) / 2 + driftY);
      ctx.restore();
    }
  }

  // 雨滴字：唱到前坠入凝结，句尾逐字向下滑出，字后水痕。
  for (const { slot, plan } of slotPlans) {
    const rel = (opts.tMs - plan.startMs) / 1000;
    const cap = slot.kind === 'prev' ? prevCap(opts, frame, 0.55) : 1;
    if (cap <= 0.004) continue;
    plan.units.forEach((un, i) => {
      const enter = smoothstep(un.tOn - 0.85 + un.seed[2], un.tOn + un.seed[2], rel);
      const exitStart = plan.durSec - 0.15 + i * 0.06;
      const exit = 1 - smoothstep(exitStart, exitStart + 1.3, rel);
      const alpha = enter * exit * cap;
      if (alpha <= 0.005) return;
      const dropIn = (1 - outCubic(enter)) * (-H * un.seed[3]);
      const slideOut = inQuad(clamp((rel - exitStart) / 1.3)) * (H * 0.45);
      const x = un.x + Math.sin(rel * 1.2 + i) * 3 * s;
      const y = un.y + dropIn + slideOut;
      const fontPx = plan.basePx * un.sizeF;
      // 字后水痕（凝结水痕，顶端透明渐变）。
      const tailLen = Math.min(140 * s, Math.abs(dropIn) * 0.35 + slideOut * 0.55 + 24 * s);
      const grad = ctx.createLinearGradient(x, y - tailLen, x, y);
      grad.addColorStop(0, 'rgba(210,232,255,0)');
      grad.addColorStop(1, `rgba(210,232,255,${(alpha * 0.22).toFixed(3)})`);
      ctx.save();
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(x, y - tailLen);
      ctx.lineTo(x, y - fontPx * 0.45);
      ctx.stroke();
      ctx.restore();
      const sing = smoothstep(un.tOn - 0.2, un.tOn + 0.12, rel);
      const active = sing
        * (0.48 + 0.52 * (1 - smoothstep(un.tOn + un.dur, un.tOn + un.dur + 0.8, rel)));
      const scale = 0.94 + active * 0.16;
      drawGlyph(ctx, opts, un.ch, x, y, fontPx, 0, scale, scale,
        rgba(lerpRgb(body, accent, clamp(active)), 1),
        alpha * (0.35 + 0.65 * active),
        active > 0.55
          ? { color: [170, 215, 255] as RGB, alpha: (active - 0.55) * 0.22, grow: 1.09 }
          : undefined);
    });
  }
}

// ================= 落花化蝶（FallFlower 380 定版） =================
function fallPlan(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame, slot: Slot,
): Plan | null {
  return cachedPlan(planKey(opts, frame, slot), () => {
    const { units, durSec } = baseUnits(ctx, opts, slot.line);
    if (!units.length) return null;
    const n = units.length;
    const rnd = fsSeededRandom(`${slot.line.text}#${slot.absIndex}`);
    units.forEach((un, i) => {
      const jitterX = (rnd() - 0.5) * 0.14 * Math.min(1, 7 / Math.max(1, n));
      const jitterY = (rnd() - 0.5) * 0.1;
      const sizeRnd = 0.62 + rnd() * 0.85; // 一大一小
      const bScale = 0.55 + rnd() * 0.8;
      un.sizeF = Math.min(1.3,
        (clamp(0.032 + un.dur * 0.046, 0.038, 0.08) / 0.08) * sizeRnd);
      // seed: [x 抖动, y 抖动, bScale, fate(1 蝶/0 涟漪), 交错方向]
      un.seed = [jitterX, jitterY, bScale, un.dur >= 0.45 ? 1 : 0, i % 2 ? 1 : -1];
    });
    const { basePx, rows } = fitBasePx(
      units, 0.08 * frame.minDim, 0.34, areaW(frame.area) * 0.92,
      opts.H > opts.W ? 3 : 2, areaH(frame.area), 2.0,
    );
    layoutRowX(units, basePx, 0.34, (frame.area.x0 + frame.area.x1) / 2);
    const band = clusterBand(frame.area, rows, basePx, 2.5);
    const bandH = areaH(band) / rows;
    for (const un of units) {
      un.x += un.seed[0] * opts.W;
      un.y = bandCenterY(band, rows, un.row)
        + un.seed[4] * bandH * 0.13 + un.seed[1] * bandH * 1.6;
    }
    separate(units, basePx, band);
    return {
      units, basePx, rows, rowH: bandH, durSec,
      longest: fsLongestChar(slot.line), startMs: slot.line.start, absIndex: slot.absIndex,
      y0: band.y0, y1: band.y1,
    };
  });
}

function drawPetal(
  ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, len: number, alpha: number,
): void {
  if (alpha <= 0.005) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(-len * 0.4, 0);
  ctx.quadraticCurveTo(0, -len * 0.42, len * 0.55, 0);
  ctx.quadraticCurveTo(0, len * 0.42, -len * 0.4, 0);
  ctx.closePath();
  ctx.fillStyle = `rgba(246,196,210,${(alpha * 0.34).toFixed(3)})`;
  ctx.fill();
  ctx.restore();
}

/** 真实凤蝶剪影（前翅+后翅贝塞尔轮廓+纵轴 3D 开合，原画移植）。 */
function drawButterfly(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  heading: number, flapAngle: number, scale: number, alpha: number,
): void {
  if (alpha <= 0.005) return;
  const s = 8 * scale;
  const pitch = 0.42;
  const cosF = Math.cos(flapAngle);
  const sinF = Math.sin(flapAngle);
  const project = (wx: number, wy: number, side: number): [number, number] => {
    const x3 = side * wx * cosF;
    const z3 = wx * sinF;
    return [x3 + side * z3 * 0.18, wy - z3 * Math.sin(pitch)];
  };
  const traceSide = (side: number) => {
    const f = [
      project(0, -s * 0.18, side), project(s * 0.55, -s * 0.92, side),
      project(s * 1.28, -s * 0.78, side), project(s * 1.18, -s * 0.16, side),
      project(s * 0.72, s * 0.06, side), project(0, s * 0.04, side),
    ];
    ctx.beginPath();
    ctx.moveTo(f[0][0], f[0][1]);
    ctx.bezierCurveTo(f[1][0], f[1][1], f[2][0], f[2][1], f[3][0], f[3][1]);
    ctx.quadraticCurveTo(f[4][0], f[4][1], f[5][0], f[5][1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const h = [
      project(0, s * 0.02, side), project(s * 0.88, s * 0.08, side),
      project(s * 0.92, s * 0.62, side), project(s * 0.56, s * 0.98, side),
      project(s * 0.36, s * 0.76, side), project(s * 0.08, s * 0.56, side),
      project(0, s * 0.34, side),
    ];
    ctx.beginPath();
    ctx.moveTo(h[0][0], h[0][1]);
    ctx.bezierCurveTo(h[1][0], h[1][1], h[2][0], h[2][1], h[3][0], h[3][1]);
    ctx.quadraticCurveTo(h[4][0], h[4][1], h[5][0], h[5][1]);
    ctx.quadraticCurveTo(h[6][0], h[6][1], h[0][0], h[0][1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading + Math.PI * 0.5);
  ctx.fillStyle = `rgba(248,206,220,${(alpha * 0.36).toFixed(3)})`;
  ctx.strokeStyle = `rgba(255,228,236,${(alpha * 0.32).toFixed(3)})`;
  ctx.lineWidth = 0.7;
  traceSide(-1);
  traceSide(1);
  ctx.strokeStyle = `rgba(245,200,215,${(alpha * 0.45).toFixed(3)})`;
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

function drawRipple(
  ctx: CanvasRenderingContext2D, minDim: number,
  x: number, waterY: number, prog: number, alpha: number,
): void {
  if (prog <= 0 || prog >= 1 || alpha <= 0.005) return;
  ctx.save();
  ctx.lineWidth = 1;
  const rX = outCubic(prog) * (minDim * 0.085);
  ctx.strokeStyle = `rgba(235,210,225,${((1 - prog) * alpha * 0.35).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(x, waterY, rX, rX * 0.32, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (prog > 0.22) {
    const p2 = (prog - 0.22) / 0.78;
    const rX2 = outCubic(p2) * (minDim * 0.06);
    ctx.strokeStyle = `rgba(235,210,225,${((1 - p2) * alpha * 0.25).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(x, waterY, rX2, rX2 * 0.32, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFallFlower(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { area, minDim, s } = frame;
  const elapsed = opts.tMs / 1000;
  const waterY = Math.min(H * 0.8, area.y1 + H * 0.015);

  // 底部极淡静谧水面微光。
  const waterGrad = ctx.createLinearGradient(0, waterY, 0, H);
  waterGrad.addColorStop(0, 'rgba(245,205,218,0.05)');
  waterGrad.addColorStop(1, 'rgba(245,205,218,0)');
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, waterY, W, H - waterY);

  const slotPlans = slotsOf(frame)
    .map((slot) => ({ slot, plan: fallPlan(ctx, opts, frame, slot) }))
    .filter((x): x is { slot: Slot; plan: Plan } => x.plan !== null);

  const verseTiming = (plan: Plan) => {
    const contentEnd = plan.units.reduce((m, u) => Math.max(m, u.tOn + u.dur), 0);
    const lastTOn = plan.units.reduce((m, u) => Math.max(m, u.tOn), 0);
    const period = Math.max(plan.durSec, contentEnd - 0.2, 0.6);
    return { period, scatterBase: Math.max(period - 0.25, lastTOn + 0.35) };
  };

  // 巨字水印（随花冠呼吸开合，screen 混合）。
  if (opts.watermark > 0) {
    for (const { slot, plan } of slotPlans) {
      if (!plan.longest) continue;
      const rel = (opts.tMs - plan.startMs) / 1000;
      const { period } = verseTiming(plan);
      const fade = smoothstep(-0.6, 0.9, rel)
        * (1 - smoothstep(period - 0.5, period + 1.1, rel));
      let opacity = fade * (opts.watermark / 100);
      if (slot.kind === 'prev') opacity *= prevCap(opts, frame, 0.8);
      if (opacity <= 0.004) continue;
      const breathe = 0.92 + Math.sin(clamp(rel / (period + 0.2)) * Math.PI) * 0.12;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = clamp(opacity);
      ctx.translate(W / 2, (area.y0 + area.y1) / 2);
      ctx.scale(breathe, breathe);
      ctx.font = `700 ${(minDim * 0.64).toFixed(1)}px ${opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2ccd7';
      ctx.fillText(plan.longest, 0, 0);
      ctx.restore();
    }
  }

  // 花瓣聚字 / 化蝶 / 涟漪（canvas 层在字之下，同组件）。
  interface FallGlyph { un: Unit; plan: Plan; rel: number; scatterT: number; wordOp: number }
  const glyphs: FallGlyph[] = [];
  for (const { slot, plan } of slotPlans) {
    const rel = (opts.tMs - plan.startMs) / 1000;
    const { scatterBase } = verseTiming(plan);
    const cap = slot.kind === 'prev' ? prevCap(opts, frame, 0.8) : 1;
    if (cap <= 0.004) continue;
    plan.units.forEach((un, i) => {
      const gatherProg = outCubic(smoothstep(un.tOn - 0.75, un.tOn + 0.05, rel));
      const wordAppear = smoothstep(un.tOn - 0.25, un.tOn + 0.12, rel);
      const scatterStart = scatterBase + i * 0.06;
      const scatterT = clamp((rel - scatterStart) / 1.75);
      const wordFadeOut = 1 - smoothstep(scatterStart, scatterStart + 0.65, rel);
      const lifeAlpha = smoothstep(un.tOn - 0.75, un.tOn - 0.3, rel)
        * (1 - smoothstep(scatterStart + 1.0, scatterStart + 1.75, rel)) * cap;
      if (lifeAlpha <= 0.005) return;
      const petalOp = (1 - wordAppear * 0.85)
        * smoothstep(un.tOn - 0.75, un.tOn - 0.2, rel) * cap;
      if (petalOp > 0.01) {
        for (let pIdx = 0; pIdx < 3; pIdx++) {
          const inAngle = (pIdx * 2.1 + i * 1.3 + slot.absIndex) % (Math.PI * 2);
          const dist = (0.16 + pIdx * 0.06) * minDim * (1 - gatherProg);
          drawPetal(ctx,
            un.x + Math.cos(inAngle + gatherProg * 1.4) * dist,
            un.y + Math.sin(inAngle + gatherProg * 1.4) * dist,
            (pIdx - 1) * 1.1 + gatherProg * 2.0,
            (8 + pIdx * 3) * s, petalOp);
        }
      }
      if (scatterT > 0.01) {
        if (un.seed[3] === 1) { // 久字化蝶飞离
          const flyEase = inOutSine(scatterT);
          const dirX = i % 2 === 0 ? 1 : -0.75;
          const flapWave = Math.sin(elapsed * 7.5 + i * 2.1);
          const flapAngle = 0.22 + (flapWave * 0.5 + 0.5) * 0.98;
          const bx = un.x + flyEase * dirX * minDim * 0.24
            + Math.sin(scatterT * 5.2 + i) * 14 * s;
          const by = un.y - flyEase * H * 0.28 - flapWave * 3.2 * s;
          const heading = Math.atan2(-H * 0.28, dirX * minDim * 0.24)
            + Math.cos(scatterT * 5.2 + i) * 0.18;
          drawButterfly(ctx, bx, by, heading, flapAngle,
            (0.85 + un.sizeF * 0.08 * 4.5) * un.seed[2] * s, lifeAlpha);
        } else { // 短字落水起涟漪
          const dropT = clamp(scatterT / 0.55);
          const rippleT = clamp((scatterT - 0.48) / 0.52);
          const dropX = un.x + Math.sin(dropT * Math.PI * 1.5 + i) * 16 * s;
          const dropY = lerp(un.y, waterY, inOutSine(dropT));
          if (dropT < 0.98) {
            drawPetal(ctx, dropX, dropY, dropT * 2.2, 11 * s, lifeAlpha * (1 - rippleT));
          }
          if (rippleT > 0) drawRipple(ctx, minDim, dropX, waterY, rippleT, lifeAlpha);
        }
      }
      glyphs.push({ un, plan, rel, scatterT, wordOp: wordAppear * wordFadeOut * cap });
    });
  }
  // 字层（无阴影，定版粉->暖白连续插值）。
  for (const g of glyphs) {
    if (g.wordOp <= 0.005) continue;
    const { un, plan, rel } = g;
    const gatherProg = outCubic(smoothstep(un.tOn - 0.75, un.tOn + 0.05, rel));
    const singIn = smoothstep(un.tOn - 0.18, un.tOn + 0.12, rel);
    const singOut = 1 - smoothstep(un.tOn + un.dur * 0.75, un.tOn + un.dur + 0.4, rel);
    const singingNow = singIn * singOut;
    const active = clamp(singIn * 0.45 + singingNow * 0.55);
    const scale = lerp(0.84, 1.0, gatherProg) + singingNow * 0.14 - g.scatterT * 0.25;
    drawGlyph(ctx, opts, un.ch, un.x, un.y - g.scatterT * 18 * s,
      plan.basePx * un.sizeF, 0, scale, scale,
      rgba(lerpRgb([238, 198, 212], [255, 247, 250], active), 1),
      g.wordOp * (0.35 + 0.65 * active));
  }
}

// ================= 三版共用（TrioLayouts 610/611/608） =================
const cellProgress = (un: Unit, tMs: number): number =>
  un.end > un.start ? clamp((tMs - un.start) / (un.end - un.start)) : (tMs >= un.end ? 1 : 0);

function trioPlan(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame, slot: Slot,
): Plan | null {
  return cachedPlan(planKey(opts, frame, slot), () => {
    const { units, durSec } = baseUnits(ctx, opts, slot.line);
    if (!units.length) return null;
    const neon = opts.layout === 'neonblinds';
    const gapEm = neon ? 0.24 : 0.14; // 组件 padding .12em / .07em 两侧
    const capPx = (neon ? 62 : 58) * frame.s;
    // 给上下句小字+间距预留，影随声至主块是双行（正文+影子）。
    const reserve = 2 * 52 * frame.s;
    const availH = opts.layout === 'shadowduet'
      ? Math.max(80, (areaH(frame.area) - reserve - 56 * frame.s) / 2)
      : Math.max(80, areaH(frame.area) - reserve);
    const { basePx, rows } = fitBasePx(
      units, capPx, gapEm, areaW(frame.area) * 0.96,
      opts.H > opts.W ? 6 : 4, availH, 1.45,
    );
    layoutRowX(units, basePx, gapEm, opts.W / 2);
    const rowH = basePx * 1.38;
    for (const un of units) un.y = (un.row - (rows - 1) / 2) * rowH;
    return {
      units, basePx, rows, rowH, durSec,
      longest: fsLongestChar(slot.line), startMs: slot.line.start, absIndex: slot.absIndex,
      y0: frame.area.y0, y1: frame.area.y1,
    };
  });
}

interface SidePlan { rows: string[]; fontPx: number; height: number }
function sidePlan(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
  line: LyricLine | undefined,
): SidePlan | null {
  if (!line?.text.trim()) return null;
  let fontPx = 17 * frame.s;
  const capW = areaW(frame.area) * 0.96;
  let rows = wrapSubText(ctx, opts, line.text.trim(), fontPx, capW);
  while (fontPx > 10 && rows.length > 2) {
    fontPx *= 0.9;
    rows = wrapSubText(ctx, opts, line.text.trim(), fontPx, capW);
  }
  rows = rows.slice(0, 2);
  return { rows, fontPx, height: rows.length * fontPx * 1.5 };
}

function drawSide(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions,
  side: SidePlan | null, centerY: number, color: RGB, alpha: number,
): void {
  if (!side || alpha <= 0.004) return;
  ctx.save();
  ctx.font = `600 ${side.fontPx.toFixed(1)}px ${opts.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = clamp(alpha);
  ctx.fillStyle = rgba(color, 1);
  side.rows.forEach((text, i) => {
    const y = centerY + (i - (side.rows.length - 1) / 2) * side.fontPx * 1.5;
    ctx.fillText(text, opts.W / 2, y);
  });
  ctx.restore();
}

/** 三版块布局：上下句小字+主块整体居中，超高时整体等比收。 */
interface TrioBlock {
  plan: Plan;
  prevSide: SidePlan | null;
  nextSide: SidePlan | null;
  prevY: number;
  nextY: number;
  mainTop: number; // 主块顶（影随声至为正文块顶）
  mainH: number;
  scale: number; // 整体收放（<=1）
  enter: number; // 入场包络 0–1（fs-trio-in .55s）
  yOff: number;
}
function trioBlock(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
  mainExtraH: number | ((plan: Plan) => number),
): TrioBlock | null {
  if (!frame.cur) return null;
  const plan = trioPlan(ctx, opts, frame, { line: frame.cur, absIndex: frame.curIdx, kind: 'cur' });
  if (!plan) return null;
  const prevSide = sidePlan(ctx, opts, frame, frame.prev);
  const nextSide = sidePlan(ctx, opts, frame, frame.next);
  const gap = clamp(opts.H * 0.045, 18, 44) * (opts.H > opts.W ? 1.4 : 1);
  const mainH = plan.rows * plan.rowH
    + (typeof mainExtraH === 'function' ? mainExtraH(plan) : mainExtraH);
  const totalH = (prevSide ? prevSide.height + gap : 0) + mainH
    + (nextSide ? gap + nextSide.height : 0);
  const scale = Math.min(1, areaH(frame.area) / Math.max(1, totalH));
  const top = (frame.area.y0 + frame.area.y1) / 2 - (totalH * scale) / 2;
  const rel = (opts.tMs - frame.cur.start) / 1000;
  const enter = rel >= 0 ? smoothstep(0, 0.55, rel) : smoothstep(-0.55, 0, rel) * 0.9;
  return {
    plan, prevSide, nextSide,
    prevY: top + (prevSide ? prevSide.height * scale / 2 : 0),
    nextY: top + totalH * scale - (nextSide ? nextSide.height * scale / 2 : 0),
    mainTop: top + (prevSide ? (prevSide.height + gap) * scale : 0),
    mainH: mainH * scale,
    scale,
    enter,
    yOff: (1 - enter) * 10 * frame.s,
  };
}

/** 三版字位：计划相对坐标 -> 块内绝对坐标。 */
function trioPos(opts: ExportNewLayoutOptions, block: TrioBlock, un: Unit, blockTop: number) {
  return {
    x: opts.W / 2 + (un.x - opts.W / 2) * block.scale,
    y: blockTop + block.plan.rows * block.plan.rowH * block.scale / 2
      + un.y * block.scale + block.yOff,
    fontPx: block.plan.basePx * block.scale,
  };
}

// ---- 窗棂流光 610 ----
const NEON: RGB[] = [[255, 92, 150], [72, 214, 255], [255, 196, 92]];

/** 斜切百叶光带（112deg 光栅 / 68deg 反向宽光带交织，screen 叠加）。 */
function drawNeonBands(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
  kind: 'bands' | 'lines' | 'weave' | 'fore',
): void {
  const { W, H } = opts;
  const s = frame.s;
  const diag = Math.hypot(W, H);
  const driftPhase = Math.sin(opts.nowSec * Math.PI / (kind === 'weave' ? 26 : 18));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(W / 2 + driftPhase * 11 * s, H / 2 + driftPhase * 4 * s);
  // CSS 112deg 方向向量 (sin112,-cos112)=(.927,.375)；68deg 为 (.927,-.375)。
  ctx.rotate(kind === 'weave' ? Math.atan2(-0.375, 0.927) : Math.atan2(0.375, 0.927));
  if (kind === 'weave') {
    const period = 700 * s;
    const peaks = [0.038, 0.034, 0.03];
    const offs = [0, 300, 540];
    for (let start = -diag - period; start < diag; start += period) {
      offs.forEach((off, k) => {
        const x = start + off * s;
        const w = 230 * s;
        const grad = ctx.createLinearGradient(x, 0, x + w, 0);
        grad.addColorStop(0, rgba(NEON[k], 0));
        grad.addColorStop(0.5, rgba(NEON[k], peaks[k]));
        grad.addColorStop(1, rgba(NEON[k], 0));
        ctx.fillStyle = grad;
        ctx.fillRect(x, -diag, w, diag * 2);
      });
    }
  } else {
    const period = 252 * s;
    const peaks = kind === 'fore' ? [0.2, 0.19, 0.18] : [0.21, 0.2, 0.19];
    const alphaScale = kind === 'fore' ? 0.16 : kind === 'lines' ? 0.62 : 1;
    for (let start = -diag - period; start < diag; start += period) {
      for (let k = 0; k < 3; k++) {
        if (kind === 'lines') {
          const x = start + (16 + k * 84) * s;
          const grad = ctx.createLinearGradient(x - 2 * s, 0, x + 2 * s, 0);
          const lineColors: RGB[] = [[255, 150, 190], [150, 232, 255], [255, 222, 150]];
          grad.addColorStop(0, rgba(lineColors[k], 0));
          grad.addColorStop(0.5, rgba(lineColors[k], 0.17 * alphaScale));
          grad.addColorStop(1, rgba(lineColors[k], 0));
          ctx.fillStyle = grad;
          ctx.fillRect(x - 2 * s, -diag, 4 * s, diag * 2);
        } else {
          const x = start + k * 84 * s;
          const w = 52 * s;
          const grad = ctx.createLinearGradient(x, 0, x + w, 0);
          grad.addColorStop(0, rgba(NEON[k], 0));
          grad.addColorStop(0.48, rgba(NEON[k], peaks[k] * alphaScale));
          grad.addColorStop(0.75, rgba(NEON[k], peaks[k] * 0.9 * alphaScale));
          grad.addColorStop(1, rgba(NEON[k], 0));
          ctx.fillStyle = grad;
          ctx.fillRect(x, -diag, w, diag * 2);
        }
      }
    }
  }
  ctx.restore();
}

function drawNeonBlinds(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { s } = frame;
  // 三色径向光晕底。
  const glows: [number, number, number, RGB, number][] = [
    [-0.04, 0.3, 0.46, NEON[0], 0.13],
    [1.04, 0.62, 0.46, NEON[1], 0.12],
    [0.72, 1.08, 0.52, NEON[2], 0.055],
  ];
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const [fx, fy, fr, color, peak] of glows) {
    const grad = ctx.createRadialGradient(fx * W, fy * H, 0, fx * W, fy * H, fr * W);
    grad.addColorStop(0, rgba(color, peak));
    grad.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  drawNeonBands(ctx, opts, frame, 'weave');
  drawNeonBands(ctx, opts, frame, 'bands');
  drawNeonBands(ctx, opts, frame, 'lines');

  const block = trioBlock(ctx, opts, frame, 0);
  if (!block) return;
  drawSide(ctx, opts, block.prevSide, block.prevY, [232, 236, 255], 0.46 * block.enter);
  // 字拖同色自然叠影：多层同字连续衰减（无阴影、无硬轮廓末端），
  // 唱到影收短贴回字身提亮。
  block.plan.units.forEach((un, i) => {
    const c = NEON[i % 3];
    const p = cellProgress(un, opts.tMs);
    let faceA: number; let shadowLen: number; let shadowA: number;
    let tint: number; let glow = 0; let scale = 1;
    if (p <= 0) {
      const near = clamp(1 - (un.start - opts.tMs) / 700);
      faceA = lerp(0.55, 0.72, near); shadowLen = lerp(1.05, 0.92, near);
      shadowA = 0.9; tint = 0.14;
    } else if (p < 1) {
      const t = smoothstep(0, 1, p);
      faceA = lerp(0.72, 1, t); shadowLen = lerp(0.92, 0.28, t);
      shadowA = lerp(0.9, 0.55, t); tint = lerp(0.14, 0.3, t);
      glow = Math.sin(t * Math.PI) * 0.2; scale = 1 + Math.sin(t * Math.PI) * 0.05;
    } else {
      const settle = smoothstep(0, 1, clamp((opts.tMs - un.end) / 600));
      faceA = 0.94; shadowLen = lerp(0.28, 0.38, settle);
      shadowA = 0.6; tint = 0.24;
    }
    const pos = trioPos(opts, block, un, block.mainTop);
    const len = pos.fontPx * 1.25 * shadowLen;
    if (len > 2) {
      for (let step = 10; step >= 1; step--) {
        const t = step / 10;
        const a = shadowA * Math.pow(1 - t, 1.9) * 0.3 * block.enter;
        if (a < 0.003) continue;
        const grow = 1 + t * 0.05; // 代替模糊：越远略放大越淡
        drawGlyph(ctx, opts, un.ch,
          pos.x + 0.82 * len * t, pos.y + 0.57 * len * t,
          pos.fontPx, 0, grow, grow, rgba(c, 1), a);
      }
    }
    const face = lerpRgb([246, 248, 255], c, tint);
    drawGlyph(ctx, opts, un.ch, pos.x, pos.y, pos.fontPx, 0, scale, scale,
      rgba(face, 1), faceA * block.enter,
      glow > 0.01 ? { color: c, alpha: glow * 0.55, grow: 1.12 } : undefined);
  });
  drawSide(ctx, opts, block.nextSide, block.nextY, [232, 236, 255], 0.46 * block.enter);

  // 浮尘只在光带内显形（与 112deg 光栅同相位，带外隐去）。
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 80; i++) {
    const h = (n: number) => hash01(n * 149.3 + 31.7);
    const speed = 0.004 + h(i * 23) * 0.009;
    const x = ((h(i * 3) + opts.nowSec * speed) % 1.04) - 0.02;
    const y = ((h(i * 7) + opts.nowSec * speed * 0.7) % 1.04) - 0.02;
    const n = x * W * 0.927 + y * H * 0.375 + Math.sin(opts.nowSec * 0.07) * 25 * s;
    const period = 84 * s;
    const phase = ((n % period) + period) % period;
    const strength = phase < 52 * s
      ? Math.min(smoothstep(0, 17 * s, phase), smoothstep(0, 17 * s, 52 * s - phase))
      : 0;
    const c = NEON[((Math.floor(n / period) % 3) + 3) % 3];
    const a = 0.62 * strength * (0.6 + 0.4 * Math.sin(opts.nowSec * 0.55 + h(i * 17) * Math.PI * 6.2));
    if (a < 0.012) continue;
    const r = (0.8 + h(i * 11) * 1.7) * s;
    ctx.fillStyle = rgba(c, a * 0.35); // 柔光圈代替 boxShadow
    ctx.beginPath();
    ctx.arc(x * W, y * H, r * 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(c, a * 0.92);
    ctx.beginPath();
    ctx.arc(x * W, y * H, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  drawNeonBands(ctx, opts, frame, 'fore'); // 前景光带压字一层，交织感
  // 暗角。
  const vig = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.3, W / 2, H * 0.46, Math.max(W, H) * 0.72);
  vig.addColorStop(0, 'rgba(6,8,18,0)');
  vig.addColorStop(1, 'rgba(6,8,18,0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
}

// ---- 七色归一 611（无实体棱镜） ----
const SPECTRUM: RGB[] = [
  [242, 112, 112], [242, 166, 90], [236, 208, 106], [111, 213, 152],
  [92, 196, 232], [125, 131, 232], [176, 127, 224],
];

function drawPrism(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { s } = frame;
  const bg = ctx.createRadialGradient(W / 2, H * 0.48, 0, W / 2, H * 0.48, W * 0.52);
  bg.addColorStop(0, 'rgba(185,200,255,0.10)');
  bg.addColorStop(1, 'rgba(9,10,20,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const spectrumGap = 34 * s; // 光谱线占高（线+上下距）
  const block = trioBlock(ctx, opts, frame, spectrumGap);
  if (!block) return;
  drawSide(ctx, opts, block.prevSide, block.prevY, [214, 220, 245], 0.46 * block.enter);
  block.plan.units.forEach((un, i) => {
    const p = cellProgress(un, opts.tMs);
    const settled = clamp((opts.tMs - un.end) / Math.max(300, un.end - un.start));
    const gather = smoothstep(0, 1, p);
    const spread = (1 - gather) + settled * 0.16;
    const lift = Math.sin(gather * Math.PI) * (1 - settled);
    const bright = 0.42 + gather * 0.58;
    const pos = trioPos(opts, block, un, block.mainTop);
    // 未唱七色光谱影散开慢呼吸，唱到合拢，唱过留 16% 色边。
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    SPECTRUM.forEach((color, k) => {
      const step = k - 3;
      const breathe = 1 + Math.sin(opts.nowSec * 1.5 + i * 0.7 + k * 0.45) * 0.14 * (1 - gather);
      const edge = 0.22 + Math.abs(step) * 0.05;
      const op = (edge * (1 - gather) + settled * 0.14) * block.enter;
      if (op <= 0.004) return;
      drawGlyph(ctx, opts, un.ch,
        pos.x + step * 2.6 * s * spread * breathe,
        pos.y - lift * 4 * s + step * 1.7 * s * spread * breathe,
        pos.fontPx, 0, 1, 1, rgba(color, 1), op);
    });
    ctx.restore();
    drawGlyph(ctx, opts, un.ch, pos.x, pos.y - lift * 4 * s, pos.fontPx, 0,
      1 + lift * 0.06, 1 + lift * 0.06, 'rgba(255,255,255,1)', bright * block.enter,
      gather > 0.02
        ? { color: [255, 255, 255] as RGB, alpha: (0.16 + lift * 0.3) * 0.4, grow: 1.09 }
        : undefined);
  });
  // 底部一条细光谱线压淡。
  const lineW = Math.min(W * 0.64, 520 * s);
  const lineY = block.mainTop + block.mainH - spectrumGap * block.scale / 2 + block.yOff;
  const grad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
  grad.addColorStop(0, 'rgba(255,90,90,0)');
  const stops = ['#ff5a5a', '#ff9a3c', '#ffd93c', '#4ade80', '#38bdf8', '#6366f1', '#a855f7'];
  stops.forEach((c, i) => grad.addColorStop(0.08 + (i / (stops.length - 1)) * 0.84, c));
  grad.addColorStop(1, 'rgba(168,85,247,0)');
  ctx.save();
  ctx.globalAlpha = 0.18 * block.enter;
  ctx.fillStyle = grad;
  ctx.fillRect(W / 2 - lineW / 2, lineY, lineW, Math.max(1, 1.5 * s));
  ctx.restore();
  drawSide(ctx, opts, block.nextSide, block.nextY, [214, 220, 245], 0.46 * block.enter);
}

// ---- 影随声至 608 ----
function drawShadowDuet(
  ctx: CanvasRenderingContext2D, opts: ExportNewLayoutOptions, frame: Frame,
): void {
  const { W, H } = opts;
  const { s } = frame;
  const glows: [number, RGB, number][] = [
    [0.38, [255, 226, 196], 0.06],
    [0.64, [167, 139, 250], 0.07],
  ];
  for (const [fy, color, peak] of glows) {
    const grad = ctx.createRadialGradient(W / 2, H * fy, 0, W / 2, H * fy, W * 0.44);
    grad.addColorStop(0, rgba(color, peak));
    grad.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  const midGap = clamp(H * 0.075, 38, 64) * (H > W ? 1.3 : 1);
  // 主块高 = 正文块 + 中线距 + 影子块，整体参与居中/收放。
  const block = trioBlock(ctx, opts, frame,
    (plan) => plan.rows * plan.rowH + midGap);
  if (!block) return;
  const rowsH = block.plan.rows * block.plan.rowH * block.scale;
  const mainTop = block.mainTop;
  const midY = mainTop + rowsH + (midGap * block.scale) / 2 + block.yOff;
  const shadowTop = mainTop + rowsH + midGap * block.scale;
  drawSide(ctx, opts, block.prevSide, block.prevY,
    [205, 212, 242], 0.46 * block.enter);

  // 当前相遇字（正在唱或刚唱完 450ms 内，透镜光只此时亮）。
  let current = -1;
  block.plan.units.forEach((un, i) => {
    if (current < 0 && opts.tMs >= un.start && opts.tMs < un.end + 450) current = i;
  });

  block.plan.units.forEach((un) => {
    const durMs = Math.max(1, un.end - un.start);
    const rise = smoothstep(un.start - 100, un.start + Math.min(320, Math.max(160, durMs * 0.7)), opts.tMs);
    const settle = smoothstep(un.end, un.end + 450, opts.tMs);
    const meet = rise * (1 - settle);
    const sung = Math.max(smoothstep(un.start, un.end, opts.tMs), settle);
    const pos = trioPos(opts, block, un, mainTop);
    // 正文：逐字点亮，相遇时微沉向中线。
    const mainColor = lerpRgb(
      lerpRgb([226, 232, 255], [250, 247, 240], sung), [255, 253, 246], meet,
    );
    const mainAlpha = lerp(lerp(0.52, 0.94, sung), 1, meet) * block.enter;
    drawGlyph(ctx, opts, un.ch, pos.x, pos.y + 4 * s * meet, pos.fontPx, 0, 1, 1,
      rgba(mainColor, 1), mainAlpha,
      meet > 0.03
        ? { color: [255, 228, 196] as RGB, alpha: meet * 0.3, grow: 1.1 }
        : undefined);
    // 影子：镜像倒映，唱到翻正上浮相遇，唱过站正落定。
    const shadowPos = trioPos(opts, block, un, shadowTop);
    const shadowColor = lerpRgb(
      lerpRgb([178, 156, 255], [203, 186, 255], settle), [244, 238, 255], meet,
    );
    const shadowAlpha = lerp(lerp(0.5, 0.62, settle), 0.98, meet) * block.enter;
    let scaleY = lerp(-1, 1, rise);
    if (Math.abs(scaleY) < 0.06) scaleY = scaleY < 0 ? -0.06 : 0.06; // 翻正瞬间不消失
    drawGlyph(ctx, opts, un.ch, shadowPos.x,
      shadowPos.y - 20 * s * rise + 11 * s * settle,
      shadowPos.fontPx, 0, 1, scaleY,
      rgba(shadowColor, 1), shadowAlpha,
      meet > 0.03
        ? { color: [216, 196, 255] as RGB, alpha: meet * 0.3, grow: 1.1 }
        : undefined);
  });

  // 中线 + 进度段 + 细长透镜光（一闪即退，不常驻成团）。
  const lineW = Math.min(W * 0.78, 580 * s);
  const lineGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 + lineW / 2, 0);
  lineGrad.addColorStop(0, 'rgba(190,170,255,0)');
  lineGrad.addColorStop(0.5, 'rgba(205,190,255,0.28)');
  lineGrad.addColorStop(1, 'rgba(190,170,255,0)');
  ctx.save();
  ctx.globalAlpha = block.enter;
  ctx.fillStyle = lineGrad;
  ctx.fillRect(W / 2 - lineW / 2, midY, lineW, Math.max(1, s));
  const frac = block.plan.units.reduce((a, un) => a + cellProgress(un, opts.tMs), 0)
    / Math.max(1, block.plan.units.length);
  if (frac > 0) {
    const progGrad = ctx.createLinearGradient(W / 2 - lineW / 2, 0, W / 2 - lineW / 2 + lineW * frac, 0);
    progGrad.addColorStop(0, 'rgba(255,226,196,0)');
    progGrad.addColorStop(1, 'rgba(255,232,205,0.75)');
    ctx.fillStyle = progGrad;
    ctx.fillRect(W / 2 - lineW / 2, midY, lineW * frac, Math.max(1, s));
  }
  if (current >= 0) {
    const un = block.plan.units[current];
    const pos = trioPos(opts, block, un, mainTop);
    const fracNow = clamp((opts.tMs - un.start) / Math.max(1, un.end - un.start));
    const pulse = Math.sin(fracNow * Math.PI);
    const fade = smoothstep(un.start - 100, un.start + 100, opts.tMs)
      * (1 - smoothstep(un.end + 150, un.end + 450, opts.tMs));
    const lensAlpha = (0.12 + pulse * 0.5) * fade * block.enter;
    if (lensAlpha > 0.004) {
      const lensW = 76 * s * (0.72 + pulse * 0.38);
      const lensH = 20 * s;
      ctx.save();
      ctx.translate(pos.x, midY);
      ctx.scale(1, lensH / Math.max(1, lensW));
      const lens = ctx.createRadialGradient(0, 0, 0, 0, 0, lensW / 2);
      lens.addColorStop(0, `rgba(255,244,224,${(lensAlpha * 0.85).toFixed(3)})`);
      lens.addColorStop(0.42, `rgba(255,238,214,${(lensAlpha * 0.32).toFixed(3)})`);
      lens.addColorStop(0.78, 'rgba(216,196,255,0)');
      ctx.fillStyle = lens;
      ctx.beginPath();
      ctx.arc(0, 0, lensW / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const core = ctx.createLinearGradient(pos.x - lensW * 0.44, 0, pos.x + lensW * 0.44, 0);
      core.addColorStop(0, 'rgba(255,238,214,0)');
      core.addColorStop(0.5, `rgba(255,244,224,${(lensAlpha * 1.2).toFixed(3)})`);
      core.addColorStop(1, 'rgba(216,196,255,0)');
      ctx.fillStyle = core;
      ctx.fillRect(pos.x - lensW * 0.44, midY, lensW * 0.88, Math.max(1, s));
    }
  }
  ctx.restore();
  drawSide(ctx, opts, block.nextSide, block.nextY,
    [205, 212, 242], 0.46 * block.enter);
}

// ================= 入口 =================
/**
 * 画一帧六版式之一（含译文/罗马音）。背景/装饰/歌名落款
 * 由导出器画，本函数不画底、不清屏。返回是否画了内容。
 */
export function drawExportNewLayout(opts: ExportNewLayoutOptions): boolean {
  const { ctx, W, H, lines } = opts;
  if (!ctx || W <= 0 || H <= 0 || !lines.length || !isExportNewLayout(opts.layout)) {
    return false;
  }
  const curIdx = clamp(opts.lineIndex, 0, lines.length - 1);
  const cur = lines[curIdx];
  const subs = planSubs(ctx, opts, cur);
  const area = mainArea(opts, subs);
  if (opts.layout === 'fallflower') {
    area.y1 = Math.min(area.y1, H * 0.82); // 水面以下不排字
  }
  const frame: Frame = {
    curIdx,
    cur,
    prev: opts.lineIndex > 0 ? lines[curIdx - 1] : undefined,
    next: lines[curIdx + 1],
    area,
    subs,
    minDim: Math.min(W, H),
    s: Math.min(W, H) / 720,
  };
  ctx.save();
  // 无字阴影铁律：入场清零，出场 restore 还原导出器状态。
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  try { ctx.filter = 'none'; } catch { /* 老 WebView 无 filter 属性也无妨 */ }
  switch (opts.layout) {
    case 'starletter': drawStarLetter(ctx, opts, frame); break;
    case 'rainpoem': drawRainPoem(ctx, opts, frame); break;
    case 'fallflower': drawFallFlower(ctx, opts, frame); break;
    case 'neonblinds': drawNeonBlinds(ctx, opts, frame); break;
    case 'prism': drawPrism(ctx, opts, frame); break;
    case 'shadowduet': drawShadowDuet(ctx, opts, frame); break;
  }
  drawSubs(ctx, opts, subs);
  ctx.restore();
  return true;
}
