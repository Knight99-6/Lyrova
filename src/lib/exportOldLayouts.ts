// 导出歌词视频旧版式真绘制（captain 截图实报：侧倾时光
// 导出成平面居中、Wonder 英文词重叠、各样式都有问题）。
// 此前 exportVideo 对这十三版降级居中逐字，且按每 cell
// 等宽排字，英文整词宽度远超一格必然重叠。本模块按
// FullscreenPlayer 对应分支 + index.css 定版观感，用
// canvas 逐版重绘：封面/黑胶/竖排/电影胶片/字海墙/光河
// 带/聊天气泡/侧倾镜面 32° 内嵌+倒影/漫天随机位置等。
// 排字一律 ctx.measureText 实测宽度：英文整词一个单位、
// 长句按词折行、放不下缩字号，横屏 1280×720 与竖屏
// 720×1280 都不出界、不重叠、不裁切（竖屏封面列改顶部
// 横排、歌词区下移，是导出画幅适配，全屏横屏观感不变）。
// 背景渐变/自定义背景/装饰由调用方先画（与 exportVideo
// 现顺序一致），本模块只画版式本体 + 当前句译文/罗马音
// 附属行，不画落款：底部预留落款带，调用方照旧画歌名/
// 歌手小字不会与歌词/译文重叠，也不要再叠画一遍附属行。
import {
  fsBubbleFit, fsBubbleSide, fsBubbleTimeLabel, fsKeywordChar,
  fsScatterPos, fsStressedChar,
} from './fullscreenLayout.js';
import type { FsLayout } from './fullscreenLayout.js';
import { lyricTextUnits, timedLyricUnits, verticalTranslationChars } from './lyrics.js';
import type { LyricLine } from './lyrics.js';

// 本模块负责的十三版旧版式（新版式/透视/三版不在此列）。
export type ExportOldLayout =
  | 'ambience' | 'bigline' | 'petals' | 'vinyl' | 'vertical'
  | 'karaoke' | 'minimal' | 'wordsea' | 'lightriver' | 'bubble'
  | 'tilt' | 'tiltmirror' | 'scatter';

export const EXPORT_OLD_LAYOUTS: readonly ExportOldLayout[] = [
  'ambience', 'bigline', 'petals', 'vinyl', 'vertical', 'karaoke',
  'minimal', 'wordsea', 'lightriver', 'bubble', 'tilt', 'tiltmirror',
  'scatter',
];

export function isExportOldLayout(layout: FsLayout): layout is ExportOldLayout {
  return (EXPORT_OLD_LAYOUTS as readonly string[]).includes(layout);
}

export interface ExportOldLayoutOptions {
  ctx: CanvasRenderingContext2D;
  W: number; // 画布宽（横屏 1280 / 竖屏 720）
  H: number; // 画布高（横屏 720 / 竖屏 1280）
  layout: ExportOldLayout;
  lines: readonly LyricLine[];
  lineIndex: number; // 当前句索引，未到首句可传 -1（按首句未唱画）
  tMs: number; // 当前歌词时间（ms，含偏移后的有效时间）
  nowSec: number; // 动画时钟（秒，粒子/旋转/滚动用）
  bodyColor: string; // 正文色（版式定版或 captain 自定义）
  accentColor: string; // 高亮/填充色
  fontFamily: string;
  title: string;
  artist: string;
  album?: string;
  coverImage?: CanvasImageSource | null; // 无封面画 ♪ 占位，同全屏
  showTranslation: boolean;
  showRoma: boolean; // 竖排同全屏只显译文列，罗马音不顶替
  playing?: boolean; // 缺省 true；false 时粒子/唱片/胶片冻结
  fontScale?: number; // 全屏歌词字号倍率（0.6–1.6，缺省 1）
  translationFontSize?: number; // 译文字号 px（720 短边基准，缺省 16）
  letterSpacingEm?: number; // 全屏字距（em，缺省 0；极简自带 .14）
}

// 画一帧旧版式。调用方顺序：背景 → 装饰 → 本函数 → 落款。
export function drawExportOldLayout(opts: ExportOldLayoutOptions): void {
  if (!(opts.W > 0) || !(opts.H > 0)) return;
  new OldLayoutDrawer(opts).draw();
}

interface Rect { x: number; y: number; w: number; h: number }

// 排字单位：英文整词/中文单字一个 unit，unit 内可含多段
// （漫天星词关键词放大段），每段带自己的起止时间做填充。
interface Seg { text: string; start: number; end: number; scale: number; weight?: number }
interface Unit { segs: Seg[]; start: number; end: number; space: boolean; slotScale: number }
interface RowItem { unit: Unit; x: number; width: number; segWidths: number[] }
interface Row { items: RowItem[]; width: number }
interface PlainLayout {
  px: number; rows: Row[]; height: number; rowH: number;
  weight: number; lsEm: number;
}
interface TimedLayout {
  px: number; rows: Row[]; height: number; mainHeight: number;
  rowH: number; weight: number; lsEm: number;
  sub: PlainLayout[]; subHeight: number; subGap: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const frac = (v: number) => v - Math.floor(v);
// 确定性伪随机（粒子/星点位置同帧稳定，不用 Math.random
// 免得导出逐帧跳位）。
const hash01 = (i: number, salt = 0) => frac(Math.sin(i * 127.1 + salt * 311.7) * 43758.5453);

function colorWithAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const s = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    const n = parseInt(s, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(color.trim());
  if (rgb) {
    const parts = rgb[1].split(',').map((p) => p.trim());
    return `rgba(${parts[0]},${parts[1]},${parts[2]},${alpha})`;
  }
  return color;
}

class OldLayoutDrawer {
  private o: ExportOldLayoutOptions;
  private ctx: CanvasRenderingContext2D;
  private W: number;
  private H: number;
  private u: number; // 短边基准倍率：1280×720 与 720×1280 都是 1
  private portrait: boolean;
  private margin: number;
  private top: number;
  private bottom: number; // 内容下限，之下是调用方落款带
  private animSec: number;
  private active: number; // 已开始唱的当前句，-1 = 未到首句
  private center: number; // 版面中心句（未到首句时为首句）
  private body: string;
  private accent: string;
  private fontFamily: string;
  private fontScale: number;
  private lsEm: number;
  private transPx: number;

  constructor(opts: ExportOldLayoutOptions) {
    this.o = {
      ...opts,
      tMs: Number.isFinite(opts.tMs) ? opts.tMs : 0,
      nowSec: Number.isFinite(opts.nowSec) ? opts.nowSec : 0,
    };
    this.ctx = opts.ctx;
    this.W = opts.W;
    this.H = opts.H;
    this.u = Math.min(opts.W, opts.H) / 720;
    this.portrait = opts.H > opts.W;
    this.margin = Math.max(26 * this.u, opts.W * 0.04);
    this.top = opts.H * 0.045;
    // 落款带：调用方歌名/歌手在底部约 0.92H 以下，内容
    // 收到 0.895H 之上，译文/下一句不与落款重叠。
    this.bottom = opts.H * 0.895;
    this.animSec = opts.playing === false ? 0 : Math.max(0, opts.nowSec || 0);
    const n = opts.lines.length;
    this.center = n ? clamp(Math.floor(opts.lineIndex) || 0, 0, n - 1) : 0;
    this.active = n && opts.lineIndex >= 0 && opts.tMs >= opts.lines[this.center].start
      ? this.center : -1;
    this.body = opts.bodyColor || '#ffffff';
    this.accent = opts.accentColor || '#4da3ff';
    this.fontFamily = opts.fontFamily || 'sans-serif';
    this.fontScale = clamp(opts.fontScale ?? 1, 0.6, 1.6);
    this.lsEm = clamp(opts.letterSpacingEm ?? 0, -0.2, 0.6);
    this.transPx = clamp(opts.translationFontSize ?? 16, 10, 32) * this.u;
  }

  draw(): void {
    const { ctx } = this;
    ctx.save();
    try {
      if (!this.o.lines.length) {
        this.drawEmpty();
        return;
      }
      switch (this.o.layout) {
        case 'ambience': this.drawCoverColumnLayout('ambience'); break;
        case 'petals': this.drawCoverColumnLayout('petals'); break;
        case 'vinyl': this.drawCoverColumnLayout('vinyl'); break;
        case 'bigline': this.drawBigline(); break;
        case 'vertical': this.drawVertical(); break;
        case 'karaoke': this.drawKaraoke(); break;
        case 'minimal': this.drawMinimal(); break;
        case 'wordsea': this.drawWordsea(); break;
        case 'lightriver': this.drawLightriver(); break;
        case 'bubble': this.drawBubble(); break;
        case 'tilt': this.drawTilt(false); break;
        case 'tiltmirror': this.drawTilt(true); break;
        case 'scatter': this.drawScatter(); break;
      }
    } finally {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px';
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  private drawEmpty(): void {
    const { ctx, W, H } = this;
    ctx.fillStyle = this.body;
    ctx.globalAlpha = 0.85;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(30 * this.u)}px ${this.fontFamily}`;
    ctx.fillText('这首歌没有歌词', W / 2, H * 0.46);
    ctx.globalAlpha = 1;
  }

  // ---- 基础排字：实测宽度、按词折行、缩字号适配 ----

  private setFont(weight: number, px: number, lsEm = 0): void {
    this.ctx.font = `${weight} ${px.toFixed(1)}px ${this.fontFamily}`;
    // 字距走 canvas letterSpacing（WebView2 支持）；测宽时
    // 另留一份字距预算，引擎测宽口径不同也不重叠。
    (this.ctx as unknown as { letterSpacing: string }).letterSpacing =
      `${(lsEm * px).toFixed(2)}px`;
  }

  private measure(text: string, weight: number, px: number, lsEm = 0): number {
    this.setFont(weight, px, lsEm);
    return this.ctx.measureText(text).width + Math.abs(lsEm) * px * [...text].length;
  }

  private segWidths(unit: Unit, weight: number, px: number, lsEm: number): number[] {
    return unit.segs.map((s) => this.measure(s.text, s.weight ?? weight, px * s.scale, lsEm));
  }

  private unitWidth(unit: Unit, weight: number, px: number, lsEm: number): number {
    return this.segWidths(unit, weight, px, lsEm).reduce((a, b) => a + b, 0) * unit.slotScale;
  }

  // 带时间单位：中文逐字、英文整词（timedLyricUnits 同全屏
  // 口径），空格保留占位。关键词版把关键词所在单位拆段放大。
  private timedUnits(line: LyricLine, keyword = false): Unit[] {
    const words = line.words.length
      ? line.words : [{ start: line.start, end: line.end, text: line.text }];
    const units: Unit[] = timedLyricUnits(words, true).map((u) => ({
      segs: [{ text: u.text, start: u.start, end: u.end, scale: 1 }],
      start: u.start, end: u.end, space: u.text.trim() === '', slotScale: 1,
    }));
    if (keyword) {
      const key = fsKeywordChar(line.text);
      const at = units.findIndex((u) => !u.space && u.segs[0].text.includes(key));
      if (at >= 0) {
        const u = units[at];
        const text = u.segs[0].text;
        const chars = [...text];
        const ki = chars.indexOf(key);
        const span = Math.max(0, u.end - u.start);
        const seg = (from: number, to: number, scale: number): Seg => ({
          text: chars.slice(from, to).join(''),
          start: u.start + span * from / chars.length,
          end: u.start + span * to / chars.length,
          scale, weight: scale > 1 ? 800 : undefined,
        });
        u.segs = [
          ...(ki > 0 ? [seg(0, ki, 1)] : []),
          seg(ki, ki + 1, 1.9), // .fs-scatter-key 1.9em
          ...(ki + 1 < chars.length ? [seg(ki + 1, chars.length, 1)] : []),
        ];
      }
    }
    return units;
  }

  private plainUnits(text: string): Unit[] {
    return lyricTextUnits(text).map((t) => ({
      segs: [{ text: t, start: 0, end: 0, scale: 1 }],
      start: 0, end: 0, space: t.trim() === '', slotScale: 1,
    }));
  }

  // 单个单位比整行还宽（超长英文词）才拆字，平时整词不拆。
  private splitUnit(unit: Unit, maxW: number, weight: number, px: number, lsEm: number): Unit[] {
    if (unit.space || this.unitWidth(unit, weight, px, lsEm) <= maxW) return [unit];
    const out: Unit[] = [];
    for (const seg of unit.segs) {
      const chars = [...seg.text];
      chars.forEach((ch, i) => {
        const start = seg.start + (seg.end - seg.start) * i / chars.length;
        const end = seg.start + (seg.end - seg.start) * (i + 1) / chars.length;
        out.push({
          segs: [{ text: ch, start, end, scale: seg.scale, weight: seg.weight }],
          start, end, space: ch.trim() === '', slotScale: unit.slotScale,
        });
      });
    }
    return out;
  }

  private wrap(units: Unit[], maxW: number, weight: number, px: number, lsEm: number): Row[] {
    const rows: Row[] = [];
    let items: RowItem[] = [];
    let width = 0;
    const pushRow = () => {
      while (items.length && items[items.length - 1].unit.space) {
        width -= items[items.length - 1].width;
        items.pop();
      }
      if (items.length) rows.push({ items, width });
      items = [];
      width = 0;
    };
    for (const raw of units) {
      for (const unit of this.splitUnit(raw, maxW, weight, px, lsEm)) {
        if (unit.space && !items.length) continue;
        const segWidths = this.segWidths(unit, weight, px, lsEm);
        const w = segWidths.reduce((a, b) => a + b, 0) * unit.slotScale;
        if (items.length && width + w > maxW && !unit.space) pushRow();
        if (unit.space && !items.length) continue;
        items.push({ unit, x: width, width: w, segWidths });
        width += w;
      }
    }
    pushRow();
    return rows.length ? rows : [{ items: [], width: 0 }];
  }

  private fitPlain(
    text: string, w: number, h: number, basePx: number,
    opts: { weight?: number; lsEm?: number; minPx?: number; maxRows?: number; lineHeight?: number } = {},
  ): PlainLayout {
    const weight = opts.weight ?? 600;
    const lsEm = opts.lsEm ?? this.lsEm;
    const minPx = opts.minPx ?? 12 * this.u;
    const lineHeight = opts.lineHeight ?? 1.4;
    const units = this.plainUnits(text);
    let px = basePx;
    let rows = this.wrap(units, w, weight, px, lsEm);
    const tooBig = () => rows.length * px * lineHeight > h
      || (opts.maxRows !== undefined && rows.length > opts.maxRows);
    while (tooBig() && px > minPx) {
      px = Math.max(minPx, px * 0.92);
      rows = this.wrap(units, w, weight, px, lsEm);
    }
    // 极端长句：宁可字小也不裁切，继续缩到放得下为止。
    while (tooBig() && px > 9 * this.u) {
      px = Math.max(9 * this.u, px * 0.9);
      rows = this.wrap(units, w, weight, px, lsEm);
    }
    return { px, rows, height: rows.length * px * lineHeight, rowH: px * lineHeight, weight, lsEm };
  }

  private subTexts(line: LyricLine): string[] {
    return [
      this.o.showRoma ? line.roma?.trim() : '',
      this.o.showTranslation ? line.translation?.trim() : '',
    ].filter(Boolean) as string[];
  }

  // 当前句排版：先给译文/罗马音留位再排主句，主句与附属
  // 行高度互不侵占。subScale 对应各版式 .lyric-sub 倍率。
  private layoutTimed(
    line: LyricLine, w: number, h: number, basePx: number,
    opts: {
      weight?: number; lsEm?: number; minPx?: number; lineHeight?: number;
      subScale?: number; keyword?: boolean; maxSubFrac?: number;
    } = {},
  ): TimedLayout {
    const weight = opts.weight ?? 700;
    const lsEm = opts.lsEm ?? this.lsEm;
    const lineHeight = opts.lineHeight ?? 1.35;
    const subs = this.subTexts(line);
    const subGap = subs.length ? 6 * this.u : 0;
    const subBudget = subs.length ? h * (opts.maxSubFrac ?? 0.34) : 0;
    const sub = subs.map((s) => this.fitPlain(s, w, subBudget / subs.length,
      this.transPx * (opts.subScale ?? 1), { weight: 500, minPx: 11 * this.u, maxRows: 3 }));
    const subHeight = sub.reduce((a, s) => a + s.height, 0);
    const mainH = Math.max(24 * this.u, h - subHeight - subGap);
    const units = this.timedUnits(line, opts.keyword);
    const minPx = opts.minPx ?? 16 * this.u;
    let px = basePx * this.fontScale;
    let rows = this.wrap(units, w, weight, px, lsEm);
    while (rows.length * px * lineHeight > mainH && px > minPx) {
      px = Math.max(minPx, px * 0.92);
      rows = this.wrap(units, w, weight, px, lsEm);
    }
    while (rows.length * px * lineHeight > mainH && px > 9 * this.u) {
      px = Math.max(9 * this.u, px * 0.9);
      rows = this.wrap(units, w, weight, px, lsEm);
    }
    const mainHeight = rows.length * px * lineHeight;
    return {
      px, rows, height: mainHeight + subGap + subHeight, mainHeight,
      rowH: px * lineHeight, weight, lsEm, sub, subHeight, subGap,
    };
  }

  // 平滑填充一段：底层正文色，顶层高亮色按该段演唱进度
  // clip 扫过 + 羽化边，同全屏双层 clip+mask 口径；进度按
  // 段自己的起止时间，词间停顿停在词界不前进。
  private drawSeg(
    seg: Seg, x: number, y: number, segW: number, px: number,
    weight: number, lsEm: number, active: boolean, alpha: number, bodyColor: string,
  ): void {
    const { ctx } = this;
    const size = px * seg.scale;
    this.setFont(seg.weight ?? weight, size, lsEm);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = bodyColor;
    ctx.fillText(seg.text, x, y);
    if (!active) return;
    const prog = seg.end > seg.start
      ? clamp((this.o.tMs - seg.start) / (seg.end - seg.start), 0, 1)
      : (this.o.tMs >= seg.end ? 1 : 0);
    if (prog <= 0) return;
    const progW = segW * prog;
    const feather = Math.min(26 * this.u, progW);
    const clipDraw = (clipX: number, clipW: number, style: string | CanvasGradient) => {
      if (clipW <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipX, y - size * 0.85, clipW, size * 1.7);
      ctx.clip();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = style;
      ctx.fillText(seg.text, x, y);
      ctx.restore();
    };
    clipDraw(x, progW - feather, this.accent);
    if (feather > 0) {
      const g = ctx.createLinearGradient(x + progW - feather, 0, x + progW, 0);
      g.addColorStop(0, colorWithAlpha(this.accent, 1));
      g.addColorStop(1, colorWithAlpha(this.accent, 0));
      clipDraw(x + progW - feather, feather, g);
    }
  }

  private drawRows(
    rows: Row[], px: number, weight: number, lsEm: number,
    x: number, y: number, w: number, align: 'left' | 'center' | 'right',
    active: boolean, alpha: number, bodyColor: string, rowH: number,
  ): void {
    rows.forEach((row, ri) => {
      const startX = align === 'center' ? x + (w - row.width) / 2
        : align === 'right' ? x + w - row.width : x;
      const cy = y + rowH * (ri + 0.5);
      for (const item of row.items) {
        if (item.unit.space) continue;
        const visualW = item.segWidths.reduce((a, b) => a + b, 0);
        let segX = startX + item.x + (item.width - visualW) / 2;
        item.unit.segs.forEach((seg, si) => {
          this.drawSeg(seg, segX, cy, item.segWidths[si], px, weight, lsEm,
            active, alpha, bodyColor);
          segX += item.segWidths[si];
        });
      }
    });
    this.ctx.globalAlpha = 1;
  }

  private drawPlainLayout(
    layout: PlainLayout, x: number, y: number, w: number,
    align: 'left' | 'center' | 'right', color: string, alpha: number,
  ): void {
    this.drawRows(layout.rows, layout.px, layout.weight, layout.lsEm,
      x, y, w, align, false, alpha, color, layout.rowH);
  }

  private drawTimedLayout(
    layout: TimedLayout, x: number, y: number, w: number,
    align: 'left' | 'center' | 'right', active: boolean, alpha: number,
    bodyColor = this.body,
  ): void {
    this.drawRows(layout.rows, layout.px, layout.weight, layout.lsEm,
      x, y, w, align, active, alpha, bodyColor, layout.rowH);
    let subY = y + layout.mainHeight + layout.subGap;
    for (const s of layout.sub) {
      this.drawPlainLayout(s, x, subY, w, align, bodyColor, alpha * 0.92);
      subY += s.height;
    }
  }

  // 单行小字（歌名/歌手/字幕）：缩字号，实在放不下省略号
  // 截断实测宽度内，不溢出不裁切。
  private drawSingleLine(
    text: string, x: number, cy: number, maxW: number, basePx: number,
    opts: {
      weight?: number; align?: 'left' | 'center' | 'right'; color?: string;
      alpha?: number; lsEm?: number; minPx?: number;
    } = {},
  ): void {
    const t = text.trim();
    if (!t || maxW <= 0) return;
    const weight = opts.weight ?? 600;
    const lsEm = opts.lsEm ?? 0;
    const minPx = opts.minPx ?? 11 * this.u;
    let px = basePx;
    while (px > minPx && this.measure(t, weight, px, lsEm) > maxW) {
      px = Math.max(minPx, px * 0.92);
    }
    let shown = t;
    if (this.measure(shown, weight, px, lsEm) > maxW) {
      const chars = [...t];
      while (chars.length > 1
        && this.measure(`${chars.join('')}…`, weight, px, lsEm) > maxW) chars.pop();
      shown = `${chars.join('')}…`;
    }
    const w = this.measure(shown, weight, px, lsEm);
    const align = opts.align ?? 'left';
    const drawX = align === 'center' ? x + (maxW - w) / 2
      : align === 'right' ? x + maxW - w : x;
    const { ctx } = this;
    this.setFont(weight, px, lsEm);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = opts.alpha ?? 1;
    ctx.fillStyle = opts.color ?? this.body;
    ctx.fillText(shown, drawX, cy);
    ctx.globalAlpha = 1;
  }

  private roundRectPath(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  private imageSize(img: CanvasImageSource): { w: number; h: number } {
    const anyImg = img as unknown as Record<string, number | undefined>;
    return {
      w: anyImg.naturalWidth || anyImg.videoWidth || anyImg.width || 0,
      h: anyImg.naturalHeight || anyImg.videoHeight || anyImg.height || 0,
    };
  }

  // 封面 cover 裁切画进矩形（调用方先 clip 形状）。
  private drawCoverInto(x: number, y: number, w: number, h: number): void {
    const img = this.o.coverImage;
    const { ctx } = this;
    if (!img) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `${Math.round(Math.min(w, h) * 0.34)}px ${this.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♪', x + w / 2, y + h / 2);
      return;
    }
    const { w: iw, h: ih } = this.imageSize(img);
    try {
      if (iw > 0 && ih > 0) {
        const scale = Math.max(w / iw, h / ih);
        const sw = w / scale;
        const sh = h / scale;
        ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
      } else {
        ctx.drawImage(img, x, y, w, h);
      }
    } catch {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x, y, w, h);
    }
  }

  private drawCoverSquare(x: number, y: number, size: number, radius = 14): void {
    const { ctx } = this;
    ctx.save();
    this.roundRectPath(x, y, size, size, radius * this.u);
    ctx.clip();
    this.drawCoverInto(x, y, size, size);
    ctx.restore();
    ctx.save();
    this.roundRectPath(x, y, size, size, radius * this.u);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // 歌名/歌手·专辑（封面列 meta）：标题可两行，副行单行截断。
  private drawMeta(x: number, y: number, w: number, align: 'left' | 'center' = 'left'): number {
    const titleLayout = this.fitPlain(this.o.title || '未知歌曲', w, 76 * this.u,
      26 * this.u, { weight: 700, lsEm: 0, maxRows: 2, lineHeight: 1.3 });
    this.drawPlainLayout(titleLayout, x, y, w, align, this.body, 0.96);
    const sub = [this.o.artist, this.o.album?.trim()].filter(Boolean).join(' · ');
    if (sub) {
      this.drawSingleLine(sub, x, y + titleLayout.height + 14 * this.u, w,
        15 * this.u, { weight: 500, align, alpha: 0.75 });
    }
    return titleLayout.height + (sub ? 30 * this.u : 6 * this.u);
  }

  // 黑胶唱片：沟槽圆纹 + 封面中心 + 唱针，播放时 14s 一圈
  // 同全屏 fs-spin，暂停停在 0 度同全屏去 spinning 类。
  private drawVinyl(cx: number, cy: number, size: number): void {
    const { ctx } = this;
    const r = size / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#15151c';
    ctx.fill();
    ctx.clip();
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.24 + i * 0.029), 0, Math.PI * 2);
      ctx.strokeStyle = i % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
      ctx.lineWidth = Math.max(1, size * 0.006);
      ctx.stroke();
    }
    // 旋转的高光弧让转动看得见（沟槽本身旋转不可见）。
    const angle = this.o.playing === false ? 0 : this.animSec * Math.PI * 2 / 14;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, -0.5, 0.35);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = size * 0.035;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    // 封面中心圆（inset 31%）+ 中孔。
    const cr = r * 0.38;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.clip();
    this.drawCoverInto(cx - cr, cy - cr, cr * 2, cr * 2);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, size * 0.02), 0, Math.PI * 2);
    ctx.fillStyle = '#0c0c12';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 唱针：右上枢轴，播放 38° 落针、暂停 24° 同全屏。
    const px = cx + r * 0.92;
    const py = cy - r * 0.92;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((this.o.playing === false ? 24 : 38) * Math.PI / 180);
    ctx.fillStyle = '#9aa0b8';
    ctx.fillRect(-2 * this.u, 0, 4 * this.u, size * 0.62);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(px, py, 15 * this.u, 0, Math.PI * 2);
    ctx.fillStyle = '#b9bdd0';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px - 4 * this.u, py - 4 * this.u, 6 * this.u, 0, Math.PI * 2);
    ctx.fillStyle = '#e6e9f4';
    ctx.fill();
  }

  // ---- 装饰粒子（确定性位置 + animSec 推进，暂停冻结） ----

  // 落樱缤纷花瓣：30 片飘落旋转，同全屏 Petals 参数口径。
  private drawPetals(): void {
    const { ctx, W, H } = this;
    for (let i = 0; i < 30; i++) {
      const vy = 0.012 + hash01(i, 3) * 0.02;
      const y = frac(hash01(i, 1) + this.animSec * vy) * (H * 0.94) + H * 0.02;
      const x = (hash01(i, 2) + Math.sin(this.animSec * 0.6 + i) * 0.012) * W;
      const s = (5 + hash01(i, 4) * 8) * this.u * 1.6;
      ctx.save();
      ctx.translate(clamp(x, s, W - s), y);
      ctx.rotate(hash01(i, 5) * Math.PI * 2 + this.animSec * (hash01(i, 6) - 0.5) * 0.7);
      ctx.fillStyle = `rgba(247,168,197,${(0.25 + hash01(i, 7) * 0.5).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.bezierCurveTo(s * 0.9, -s * 0.3, s * 0.7, s * 0.8, 0, s);
      ctx.bezierCurveTo(-s * 0.7, s * 0.8, -s * 0.9, -s * 0.3, 0, -s);
      ctx.fill();
      ctx.restore();
    }
  }

  // 竖排银粉尘埃：42 点缓落闪烁，同全屏 SilverDust。
  private drawDust(rect: Rect): void {
    const { ctx } = this;
    for (let i = 0; i < 42; i++) {
      const vy = 0.008 + hash01(i, 13) * 0.016;
      const y = rect.y + frac(hash01(i, 11) + this.animSec * vy) * rect.h;
      const x = rect.x + (hash01(i, 12) + Math.sin(this.animSec * 0.5 + i) * 0.01) * rect.w;
      const alpha = (0.25 + hash01(i, 14) * 0.55)
        * (0.55 + 0.45 * Math.sin(this.animSec * 3 + i * 1.7));
      ctx.beginPath();
      ctx.arc(clamp(x, rect.x + 2, rect.x + rect.w - 2), y,
        (0.8 + hash01(i, 15) * 1.8) * this.u, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(214,232,255,${alpha.toFixed(3)})`;
      ctx.fill();
    }
  }

  // ---- 滚动列版式：雾里看花/落樱缤纷/岁月留声/素心如简 ----

  // 当前句居中、上下句按距离淡出；长句折行后先挤掉远句，
  // 当前句永远完整。附属行跟每句走同全屏 lyricsColumn。
  private drawLyricColumn(rect: Rect, opts: {
    activePx: number; inactivePx: number; lsEm?: number; minimal?: boolean;
  }): void {
    const lines = this.o.lines;
    const gap = 14 * this.u;
    const blocks = new Map<number, TimedLayout>();
    for (let i = Math.max(0, this.center - 6); i <= Math.min(lines.length - 1, this.center + 6); i++) {
      const isCenter = i === this.center;
      blocks.set(i, this.layoutTimed(lines[i], rect.w,
        rect.h * (isCenter ? 0.48 : 0.26),
        (isCenter ? opts.activePx : opts.inactivePx) * this.u,
        { weight: isCenter ? 700 : 600, lsEm: opts.lsEm ?? this.lsEm, lineHeight: 1.5 }));
    }
    const included = new Set([this.center]);
    let total = blocks.get(this.center)!.height;
    for (let dist = 1; dist <= 6; dist++) {
      for (const i of [this.center - dist, this.center + dist]) {
        const block = blocks.get(i);
        if (!block || included.has(i)) continue;
        if (total + gap + block.height <= rect.h) {
          included.add(i);
          total += gap + block.height;
        }
      }
    }
    let y = rect.y + (rect.h - total) / 2;
    for (const i of [...included].sort((a, b) => a - b)) {
      const block = blocks.get(i)!;
      const dist = Math.abs(i - this.center);
      const alpha = opts.minimal
        ? (i === this.active ? 1 : Math.max(0.38, 0.88 - dist * 0.1))
        : (dist === 0 ? 1 : Math.max(0.42, 0.86 - dist * 0.13));
      this.drawTimedLayout(block, rect.x, y, rect.w, 'center', i === this.active, alpha);
      y += block.height + gap;
    }
  }

  // 封面列 + 歌词列（横屏左右、竖屏封面顶部横排）。
  private drawCoverColumnLayout(kind: 'ambience' | 'petals' | 'vinyl'): void {
    if (kind === 'petals') this.drawPetals();
    const areaH = this.bottom - this.top;
    let rect: Rect;
    if (!this.portrait) {
      const size = Math.min(300 * this.u, this.W * 0.24);
      const coverX = this.margin;
      const coverY = this.top + Math.max(0, (areaH - size - 96 * this.u) / 2);
      if (kind === 'vinyl') this.drawVinyl(coverX + size / 2, coverY + size / 2, size);
      else this.drawCoverSquare(coverX, coverY, size);
      this.drawMeta(coverX, coverY + size + 16 * this.u, size);
      const x = coverX + size + 56 * this.u;
      // 右侧留 spacer 同全屏三栏，歌词列居中不贴右缘。
      rect = { x, y: this.top, w: this.W - this.margin - x - 150 * this.u, h: areaH };
    } else {
      const size = 205 * this.u;
      const coverX = this.margin;
      const coverY = this.top;
      if (kind === 'vinyl') this.drawVinyl(coverX + size / 2, coverY + size / 2, size);
      else this.drawCoverSquare(coverX, coverY, size);
      this.drawMeta(coverX + size + 24 * this.u, coverY + 18 * this.u,
        this.W - this.margin - coverX - size - 24 * this.u);
      const y = coverY + size + 30 * this.u;
      rect = { x: this.margin, y, w: this.W - this.margin * 2, h: this.bottom - y };
    }
    this.drawLyricColumn(rect, { activePx: 24, inactivePx: 24 });
  }

  // 素心如简：顶部歌手·歌名小字 + 极简滚动列（字距 .14em，
  // 当前句 32px、其余 26px 按距离淡，同全屏定版）。
  private drawMinimal(): void {
    const head = [this.o.artist, this.o.title].filter(Boolean).join(' · ');
    this.drawSingleLine(head, this.margin, this.top + 12 * this.u,
      this.W - this.margin * 2, 13 * this.u,
      { weight: 600, align: 'center', alpha: 0.85, lsEm: 0.22 });
    const y = this.top + 44 * this.u;
    const x = this.portrait ? this.margin : this.W * 0.14;
    this.drawLyricColumn(
      { x, y, w: this.W - x * 2, h: this.bottom - y },
      { activePx: 32, inactivePx: 26, lsEm: 0.14 + this.lsEm, minimal: true },
    );
  }

  // 对影成双：顶部歌手·歌名、当前句大字、下一句、左下
  // 小封面+歌名歌手（抬到落款带之上不重叠）。
  private drawBigline(): void {
    const head = [this.o.artist, this.o.title].filter(Boolean).join(' · ');
    this.drawSingleLine(head, this.margin, this.top + 16 * this.u,
      this.W - this.margin * 2, 14 * this.u,
      { weight: 600, align: 'center', alpha: 0.88, lsEm: 0.18 });
    const footH = 62 * this.u;
    const rect: Rect = {
      x: this.margin + 30 * this.u, y: this.top + 52 * this.u,
      w: this.W - (this.margin + 30 * this.u) * 2,
      h: this.bottom - footH - 18 * this.u - (this.top + 52 * this.u),
    };
    const next = this.o.lines[this.center + 1];
    const nextLayout = next
      ? this.fitPlain(next.text, rect.w, rect.h * 0.2, 26 * this.u, { weight: 600 })
      : null;
    const gap = nextLayout ? 22 * this.u : 0;
    const current = this.layoutTimed(this.o.lines[this.center], rect.w,
      rect.h - (nextLayout?.height ?? 0) - gap,
      (this.portrait ? 60 : 68) * this.u, { subScale: 1.25 });
    let y = rect.y + (rect.h - current.height - gap - (nextLayout?.height ?? 0)) / 2;
    this.drawTimedLayout(current, rect.x, y, rect.w, 'center', this.active >= 0, 1);
    y += current.height + gap;
    if (nextLayout) this.drawPlainLayout(nextLayout, rect.x, y, rect.w, 'center', this.body, 0.92);
    // 左下小封面 + meta（.fs-bigline-foot）。
    const footY = this.bottom - footH;
    const mini = 52 * this.u;
    this.drawCoverSquare(this.margin, footY + (footH - mini) / 2, mini, 8);
    const metaX = this.margin + mini + 12 * this.u;
    const metaW = Math.min(380 * this.u, this.W - this.margin - metaX);
    this.drawSingleLine(this.o.title || '未知歌曲', metaX, footY + 18 * this.u, metaW,
      16 * this.u, { weight: 700 });
    const sub = [this.o.artist, this.o.album?.trim()].filter(Boolean).join(' · ');
    if (sub) {
      this.drawSingleLine(sub, metaX, footY + 42 * this.u, metaW, 12 * this.u,
        { weight: 500, alpha: 0.75 });
    }
  }

  // ---- 竖琴诗行：左译文小列 / 中原文 / 右下一句 ----

  private verticalChars(line: LyricLine): { ch: string; start: number; end: number }[] {
    const words = line.words.length
      ? line.words : [{ start: line.start, end: line.end, text: line.text }];
    const out: { ch: string; start: number; end: number }[] = [];
    for (const w of words) {
      const chars = [...w.text];
      chars.forEach((ch, i) => {
        out.push({
          ch,
          start: w.start + (w.end - w.start) * i / Math.max(1, chars.length),
          end: w.start + (w.end - w.start) * (i + 1) / Math.max(1, chars.length),
        });
      });
    }
    return out;
  }

  // 竖列求解：先按定版字号单列，长句缩到下限字号后改
  // 多列（右起），宽度还不够再继续缩——不裁切。
  private verticalFit(count: number, basePx: number, minPx: number, maxH: number, maxW: number):
    { px: number; perCol: number; cols: number; width: number } {
    const slot = 1.57;
    let px = Math.min(basePx, maxH / Math.max(1, count) / slot);
    px = Math.max(Math.min(minPx, basePx), px);
    const solve = () => {
      const perCol = Math.max(1, Math.floor(maxH / (px * slot)));
      const cols = Math.max(1, Math.ceil(count / perCol));
      const width = cols * px * 1.3 + (cols - 1) * px * 0.6;
      return { px, perCol, cols, width };
    };
    let fit = solve();
    while (fit.width > maxW && px > 9 * this.u) {
      px = Math.max(9 * this.u, px * 0.92);
      fit = solve();
    }
    return fit;
  }

  private drawVerticalColumn(
    chars: { ch: string; start: number; end: number }[],
    x: number, y: number, maxH: number, maxW: number,
    basePx: number, minPx: number,
    opts: { fill: boolean; alpha: number; badge?: boolean; weight?: number },
  ): number {
    if (!chars.length) return 0;
    const fit = this.verticalFit(chars.length, basePx, minPx, maxH, maxW);
    const { ctx } = this;
    const slotH = fit.px * 1.57;
    const colW = fit.px * 1.3;
    const colGap = fit.px * 0.6;
    chars.forEach((c, i) => {
      const col = Math.floor(i / fit.perCol);
      const row = i % fit.perCol;
      // 多列右起：第一列在最右，续列向左。
      const cx = x + fit.width - colW / 2 - col * (colW + colGap);
      const cy = y + slotH * (row + 0.5);
      if (c.ch.trim() === '') return;
      const isCurrent = opts.badge && this.active >= 0
        && this.o.tMs >= c.start && this.o.tMs < c.end;
      ctx.save();
      ctx.translate(cx, cy);
      if (isCurrent) ctx.scale(1.16, 1.16); // 当前字放大提亮，无阴影
      this.setFont(opts.weight ?? 700, fit.px);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = opts.alpha;
      ctx.fillStyle = this.body;
      ctx.fillText(c.ch, 0, 0);
      if (opts.fill) {
        const prog = c.end > c.start
          ? clamp((this.o.tMs - c.start) / (c.end - c.start), 0, 1)
          : (this.o.tMs >= c.end ? 1 : 0);
        if (prog > 0) {
          const charW = this.measure(c.ch, opts.weight ?? 700, fit.px);
          ctx.save();
          ctx.beginPath();
          ctx.rect(-charW / 2 - 2, -fit.px * 0.575, charW + 4, fit.px * 1.15 * prog);
          ctx.clip();
          ctx.globalAlpha = opts.alpha;
          ctx.fillStyle = this.accent;
          ctx.fillText(c.ch, 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();
      if (isCurrent) this.drawMoonBadge(cx + fit.px * 0.62, cy - fit.px * 0.55, fit.px * 0.46);
    });
    ctx.globalAlpha = 1;
    return fit.width;
  }

  // 竖排当前字月亮角标（呼吸缩放同全屏 fs-vbadge）。
  private drawMoonBadge(cx: number, cy: number, size: number): void {
    const { ctx } = this;
    const breathe = 0.88 + 0.2 * (0.5 + 0.5 * Math.sin(this.animSec * Math.PI * 2 / 1.6));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(breathe, breathe);
    ctx.globalAlpha = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(this.animSec * Math.PI * 2 / 1.6));
    ctx.fillStyle = this.accent;
    ctx.beginPath();
    ctx.arc(0, 0, size / 2, Math.PI * 0.35, Math.PI * 1.65);
    ctx.arc(size * 0.22, -size * 0.08, size * 0.4, Math.PI * 1.55, Math.PI * 0.45, true);
    ctx.closePath();
    ctx.fill();
    // 右上四角星芒。
    const sx = size * 0.42;
    const sy = -size * 0.42;
    const sr = size * 0.22;
    ctx.beginPath();
    ctx.moveTo(sx, sy - sr);
    ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
    ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
    ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
    ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private drawVertical(): void {
    const areaH = this.bottom - this.top;
    let stage: Rect;
    if (!this.portrait) {
      const size = Math.min(300 * this.u, this.W * 0.24);
      const coverX = this.margin;
      const coverY = this.top + Math.max(0, (areaH - size - 96 * this.u) / 2);
      this.drawCoverSquare(coverX, coverY, size, 18);
      this.drawMeta(coverX, coverY + size + 16 * this.u, size);
      const x = coverX + size + 48 * this.u;
      stage = { x, y: this.top, w: this.W - this.margin - x - 120 * this.u, h: areaH };
    } else {
      const size = 185 * this.u;
      this.drawCoverSquare(this.margin, this.top, size, 18);
      this.drawMeta(this.margin + size + 24 * this.u, this.top + 16 * this.u,
        this.W - this.margin * 2 - size - 24 * this.u);
      const y = this.top + size + 26 * this.u;
      stage = { x: this.margin, y, w: this.W - this.margin * 2, h: this.bottom - y };
    }
    this.drawDust(stage);
    const line = this.o.lines[this.center];
    const next = this.o.lines[this.center + 1];
    // 译文列：翻译开关关就不画，罗马音不顶替（同全屏 102）。
    const translation = this.o.showTranslation ? line.translation?.trim() ?? '' : '';
    const transChars = verticalTranslationChars(translation).map((ch, i, arr) => {
      const span = Math.max(1, line.end - line.start);
      return {
        ch,
        start: line.start + span * i / Math.max(1, arr.length),
        end: line.start + span * (i + 1) / Math.max(1, arr.length),
      };
    });
    const mainChars = this.verticalChars(line);
    const nextChars = next ? [...next.text].map((ch) => ({ ch, start: 0, end: 0 })) : [];
    const colMaxH = stage.h - 24 * this.u;
    const gap = 52 * this.u;
    // 先量三列宽度再居中排布，列宽互不侵占。
    const transFit = transChars.length
      ? this.verticalFit(transChars.length, this.transPx, 12 * this.u, colMaxH, stage.w * 0.3)
      : null;
    const nextFit = nextChars.length
      ? this.verticalFit(nextChars.length, 24 * this.u * this.fontScale, 15 * this.u, colMaxH, stage.w * 0.3)
      : null;
    const mainMaxW = stage.w - (transFit ? transFit.width + gap : 0)
      - (nextFit ? nextFit.width + gap : 0);
    const mainFit = this.verticalFit(mainChars.length,
      50 * this.u * this.fontScale, 24 * this.u, colMaxH, Math.max(60 * this.u, mainMaxW));
    const totalW = (transFit?.width ?? 0) + mainFit.width + (nextFit?.width ?? 0)
      + gap * ((transFit ? 1 : 0) + (nextFit ? 1 : 0));
    let x = stage.x + Math.max(0, (stage.w - totalW) / 2);
    const y = stage.y + 12 * this.u;
    if (transFit) {
      this.drawVerticalColumn(transChars, x, y + 10 * this.u, colMaxH, transFit.width + 4,
        this.transPx, 12 * this.u, { fill: this.active >= 0, alpha: 0.95, weight: 600 });
      x += transFit.width + gap;
    }
    const mainX = x;
    this.drawVerticalColumn(mainChars, mainX, y, colMaxH, mainFit.width + 4,
      50 * this.u * this.fontScale, 24 * this.u,
      { fill: this.active >= 0, alpha: 1, badge: true });
    x += mainFit.width;
    if (nextFit) {
      // 原文与下一句间渐变细竖线（两端淡出中间亮）。
      const lineX = x + gap / 2;
      const g = this.ctx.createLinearGradient(0, stage.y, 0, stage.y + stage.h);
      g.addColorStop(0, 'rgba(165,216,255,0)');
      g.addColorStop(0.22, 'rgba(165,216,255,0.38)');
      g.addColorStop(0.78, 'rgba(165,216,255,0.38)');
      g.addColorStop(1, 'rgba(165,216,255,0)');
      this.ctx.save();
      this.ctx.strokeStyle = g;
      this.ctx.lineWidth = 1;
      this.ctx.beginPath();
      this.ctx.moveTo(lineX, stage.y + 6 * this.u);
      this.ctx.lineTo(lineX, stage.y + stage.h - 6 * this.u);
      this.ctx.stroke();
      this.ctx.restore();
      this.drawVerticalColumn(nextChars, x + gap, y + 10 * this.u, colMaxH, nextFit.width + 4,
        24 * this.u * this.fontScale, 15 * this.u, { fill: false, alpha: 0.72, weight: 600 });
    }
  }

  // ---- 电影片尾：胶片齿孔 + 左右字幕 + 五句滚动 ----

  private drawKaraoke(): void {
    const { ctx, W, H } = this;
    const holeW = (this.portrait ? 30 : 38) * this.u;
    const holeH = 44 * this.u;
    const cycle = 78 * this.u;
    const offset = this.o.playing === false ? 0 : frac(this.animSec / 2.6) * cycle;
    for (const sideX of [14 * this.u, W - 14 * this.u - holeW]) {
      for (let y = -offset + 12 * this.u; y < H; y += cycle) {
        this.roundRectPath(sideX, y, holeW, holeH, 9 * this.u);
        ctx.fillStyle = 'rgba(216,201,178,0.82)';
        ctx.fill();
      }
    }
    // 左右字幕：演唱/专辑，位于齿孔内侧顶部。
    const creditX = 14 * this.u + holeW + 26 * this.u;
    const creditW = W * (this.portrait ? 0.34 : 0.26);
    const credit = (label: string, value: string, x: number, align: 'left' | 'right') => {
      this.drawSingleLine(label, x, this.top + 14 * this.u, creditW, 13 * this.u,
        { weight: 500, align, color: 'rgba(222,208,182,0.9)', alpha: 0.72, lsEm: 0.3 });
      this.drawSingleLine(value, x, this.top + 42 * this.u, creditW,
        (this.portrait ? 20 : 27) * this.u,
        { weight: 600, align, color: 'rgba(222,208,182,0.95)' });
    };
    credit('演唱', this.o.artist, creditX, 'left');
    if (this.o.album?.trim()) {
      credit('专辑', this.o.album.trim(), W - creditX - creditW, 'right');
    }
    const rect: Rect = {
      x: creditX, y: this.top + 84 * this.u,
      w: W - creditX * 2, h: this.bottom - this.top - 84 * this.u,
    };
    const slots = [-2, -1, 0, 1, 2].map((d) => ({ d, i: this.center + d }));
    const gap = rect.h * 0.035;
    const heights = [0.13, 0.16, 0.34, 0.16, 0.13].map((f) => (rect.h - gap * 4) * f / 0.92);
    let y = rect.y;
    slots.forEach(({ d, i }, si) => {
      const slotH = heights[si];
      const line = this.o.lines[i];
      if (line) {
        if (d === 0) {
          const layout = this.layoutTimed(line, rect.w, slotH,
            (this.portrait ? 62 : 78) * this.u, { weight: 800, subScale: 1.125 });
          this.drawTimedLayout(layout, rect.x, y + (slotH - layout.height) / 2,
            rect.w, 'center', this.active >= 0, 1);
        } else {
          const far = Math.abs(d) === 2;
          const layout = this.fitPlain(line.text, rect.w, slotH,
            (far ? 29 : 34) * this.u * this.fontScale, { weight: 600 });
          this.drawPlainLayout(layout, rect.x, y + (slotH - layout.height) / 2,
            rect.w, 'center', 'rgba(205,192,168,0.9)', far ? 0.55 : 0.8);
        }
      }
      y += slotH + gap;
    });
  }

  // ---- 字海漫游 / 光河逐字：上下句 + 当前句居中 ----

  private drawCenterTrio(rect: Rect, currentPx: number, sidePx: number, gap: number): void {
    const prev = this.o.lines[this.center - 1];
    const next = this.o.lines[this.center + 1];
    const prevLayout = prev
      ? this.fitPlain(prev.text, rect.w, rect.h * 0.16, sidePx, { weight: 600 }) : null;
    const nextLayout = next
      ? this.fitPlain(next.text, rect.w, rect.h * 0.16, sidePx, { weight: 600 }) : null;
    const sideH = (prevLayout?.height ?? 0) + (nextLayout?.height ?? 0)
      + gap * ((prevLayout ? 1 : 0) + (nextLayout ? 1 : 0));
    const current = this.layoutTimed(this.o.lines[this.center], rect.w,
      rect.h - sideH, currentPx, { weight: 800, subScale: 1.125 });
    let y = rect.y + (rect.h - sideH - current.height) / 2;
    if (prevLayout) {
      this.drawPlainLayout(prevLayout, rect.x, y, rect.w, 'center', this.body, 0.8);
      y += prevLayout.height + gap;
    }
    this.drawTimedLayout(current, rect.x, y, rect.w, 'center', this.active >= 0, 1);
    y += current.height + gap;
    if (nextLayout) this.drawPlainLayout(nextLayout, rect.x, y, rect.w, 'center', this.body, 0.88);
  }

  // 字海墙：整首歌词铺满缓移（暂停停），当前句浮在墙上
  // 无黑框同 captain 定版。墙字按实测宽度逐单位排、到边
  // 换行，不像全屏 nowrap 把长句裁出画外。
  private drawWordsea(): void {
    const { ctx, W } = this;
    const rows = this.portrait ? 18 : 13;
    // 墙只铺到落款带之上，落款小字不被墙字压住。
    const rowH = this.bottom / rows;
    const fontPx = (this.portrait ? 25 : 30) * this.u;
    const tokens: { text: string; space: boolean }[] = [];
    for (const line of this.o.lines) {
      for (const t of lyricTextUnits(line.text)) tokens.push({ text: t, space: t.trim() === '' });
      tokens.push({ text: ' ', space: true });
    }
    let ti = 0;
    for (let r = 0; r < rows; r++) {
      const drift = this.o.playing === false ? 0
        : Math.sin(this.animSec * Math.PI * 2 / (46 + (r % 5) * 9) + r) * W * 0.022;
      let x = this.margin * 0.5 + drift + (r % 3) * 36 * this.u;
      const cy = rowH * (r + 0.5);
      ctx.globalAlpha = r % 2 ? 0.24 : 0.34;
      ctx.fillStyle = 'rgb(150,142,205)';
      let guard = 0;
      while (x < W - this.margin * 0.5 && guard++ < 400) {
        const tok = tokens[ti % tokens.length];
        ti++;
        const w = this.measure(tok.text, 600, fontPx);
        if (x + w > W - this.margin * 0.5) break;
        if (!tok.space) {
          this.setFont(600, fontPx);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tok.text, x, cy);
        }
        x += w + (tok.space ? fontPx * 1.6 : 0);
      }
    }
    ctx.globalAlpha = 1;
    const rect: Rect = {
      x: this.margin + 24 * this.u, y: this.top + 30 * this.u,
      w: W - (this.margin + 24 * this.u) * 2,
      h: this.bottom - this.top - 60 * this.u,
    };
    this.drawCenterTrio(rect, (this.portrait ? 62 : 74) * this.u, 26 * this.u, 26 * this.u);
  }

  // 光河：星空 + 倾斜光带（网格河面 + 漂移光点），当句
  // 冰蓝逐字点亮（颜色走传入 accent）。
  private drawLightriver(): void {
    const { ctx, W, H } = this;
    for (let i = 0; i < 70; i++) {
      const x = hash01(i, 21) * W;
      const y = hash01(i, 22) * H * 0.92;
      const tw = 0.7 + 0.65 * (0.5 + 0.5 * Math.sin(this.animSec * 1.7 + i * 0.9));
      ctx.beginPath();
      ctx.arc(clamp(x, 3, W - 3), clamp(y, 3, H - 3), 1.6 * this.u * tw, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(207,234,255,${(0.25 + hash01(i, 23) * 0.65).toFixed(3)})`;
      ctx.fill();
    }
    // 光带：旋转 -3.5° 的椭圆河面，径向柔光 + 网格线 +
    // 沿正弦漂移的光点，全部 clip 在椭圆内不出界。
    ctx.save();
    ctx.translate(W / 2, H * 0.47);
    ctx.rotate(-3.5 * Math.PI / 180);
    const bandW = W * 0.96;
    const bandH = (this.portrait ? 260 : 210) * this.u;
    ctx.beginPath();
    ctx.ellipse(0, 0, bandW / 2, bandH / 2, 0, 0, Math.PI * 2);
    ctx.clip();
    const g = ctx.createRadialGradient(0, 0, 10, 0, 0, bandW / 2);
    g.addColorStop(0, 'rgba(64,180,255,0.34)');
    g.addColorStop(0.58, 'rgba(64,180,255,0.08)');
    g.addColorStop(1, 'rgba(64,180,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-bandW / 2, -bandH / 2, bandW, bandH);
    ctx.strokeStyle = 'rgba(110,205,255,0.15)';
    ctx.lineWidth = 1;
    const flow = this.o.playing === false ? 0 : (this.animSec * 16 * this.u) % (14 * this.u);
    for (let x = -bandW / 2 + flow; x < bandW / 2; x += 14 * this.u) {
      ctx.beginPath(); ctx.moveTo(x, -bandH / 2); ctx.lineTo(x, bandH / 2); ctx.stroke();
    }
    for (let y = -bandH / 2; y < bandH / 2; y += 9 * this.u) {
      ctx.beginPath(); ctx.moveTo(-bandW / 2, y); ctx.lineTo(bandW / 2, y); ctx.stroke();
    }
    for (let i = 0; i < 46; i++) {
      const x = -bandW / 2 + (i / 45) * bandW;
      const y = (Math.sin(i * 0.55) * 0.26 + Math.sin(i * 1.7) * 0.09) * bandH
        + Math.sin(this.animSec * 1.8 + i) * 5 * this.u;
      ctx.beginPath();
      ctx.arc(x, y, 2.6 * this.u, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(174,230,255,0.9)';
      ctx.fill();
    }
    ctx.restore();
    const rect: Rect = {
      x: this.margin + 24 * this.u, y: this.top + 30 * this.u,
      w: W - (this.margin + 24 * this.u) * 2,
      h: this.bottom - this.top - 60 * this.u,
    };
    this.drawCenterTrio(rect, (this.portrait ? 62 : 74) * this.u, 26 * this.u, 30 * this.u);
  }

  // ---- 浮生若梦：聊天气泡群唱 ----

  // 气泡内逐字点亮：未唱淡、唱过白亮、正在唱的单位放大；
  // 槽宽预留 1.14 倍，放大不压邻字。英文整词一个单位。
  private layoutBubbleText(line: LyricLine, w: number, h: number, basePx: number):
    { px: number; rows: Row[]; height: number; rowH: number } {
    const units = this.timedUnits(line);
    for (const u of units) u.slotScale = 1.14;
    let px = basePx;
    let rows = this.wrap(units, w, 700, px, this.lsEm);
    while (rows.length * px * 1.45 > h && px > 11 * this.u) {
      px = Math.max(11 * this.u, px * 0.92);
      rows = this.wrap(units, w, 700, px, this.lsEm);
    }
    return { px, rows, height: rows.length * px * 1.45, rowH: px * 1.45 };
  }

  private drawBubble(): void {
    const { ctx, W } = this;
    // 头部歌名/歌手·专辑同全屏 fs-bubble-head。
    this.drawSingleLine(this.o.title || '未知歌曲', this.margin, this.top + 20 * this.u,
      W - this.margin * 2, 34 * this.u, { weight: 800, align: 'center' });
    const headSub = [this.o.artist,
      this.o.album?.trim() ? `专辑《${this.o.album.trim()}》` : ''].filter(Boolean).join(' · ');
    if (headSub) {
      this.drawSingleLine(headSub, this.margin, this.top + 52 * this.u,
        W - this.margin * 2, 15 * this.u,
        { weight: 500, align: 'center', color: 'rgba(220,215,240,0.85)' });
    }
    const areaY = this.top + 84 * this.u;
    const areaH = this.bottom - areaY;
    const rowW = Math.min(980 * this.u, W - this.margin * 2);
    const rowX = (W - rowW) / 2;
    const center = this.center;
    const fit = fsBubbleFit(this.o.lines
      .slice(Math.max(0, center - 4), center + 1).map((l) => [...l.text].length));
    const avatar = (this.portrait ? 48 : 52) * this.u;
    const timeW = this.measure('00:00', 500, 14 * this.u) + 10 * this.u;
    const padX = 26 * this.u;
    const padY = 16 * this.u;
    const gap = 16 * this.u;
    // 气泡最大宽 68% 行宽（同 CSS），且给头像+时间留位。
    const bubbleMaxW = Math.min(rowW * 0.68, rowW - avatar - timeW - gap * 2);
    const innerW = bubbleMaxW - padX * 2;
    interface BubbleRow {
      i: number; line: LyricLine; side: 'left' | 'right';
      text: ReturnType<OldLayoutDrawer['layoutBubbleText']>;
      sub: PlainLayout[]; height: number; bubbleW: number;
    }
    const build = (fontPx: number, visible: number): BubbleRow[] => {
      const out: BubbleRow[] = [];
      for (let i = Math.max(0, center - visible + 1); i <= center; i++) {
        const line = this.o.lines[i];
        const isCurrent = i === this.active;
        const sub = isCurrent
          ? this.subTexts(line).map((s) => this.fitPlain(s, innerW, 90 * this.u,
            this.transPx * 1.125, { weight: 600, maxRows: 2 }))
          : [];
        const subH = sub.reduce((a, s) => a + s.height, 0) + (sub.length ? 6 * this.u : 0);
        const text = this.layoutBubbleText(line, innerW, areaH * 0.6, fontPx);
        const contentW = Math.max(
          ...text.rows.map((r) => r.width),
          ...sub.map((s) => Math.max(...s.rows.map((r) => r.width))),
          40 * this.u,
        );
        out.push({
          i, line, side: fsBubbleSide(i, line.start), text, sub,
          height: text.height + subH + padY * 2,
          bubbleW: Math.min(bubbleMaxW, contentW + padX * 2),
        });
      }
      return out;
    };
    let fontPx = (this.portrait ? 28 : 30) * this.u * fit.fontScale * this.fontScale;
    let visible = fit.visible;
    let rows = build(fontPx, visible);
    const totalH = () => rows.reduce((a, r) => a + r.height, 0) + gap * Math.max(0, rows.length - 1);
    // 长句撑高时先缩字、再收旧气泡，当前句永远完整不裁。
    while (totalH() > areaH && fontPx > 15 * this.u) {
      fontPx = Math.max(15 * this.u, fontPx * 0.92);
      rows = build(fontPx, visible);
    }
    while (totalH() > areaH && visible > 1) {
      visible--;
      rows = build(fontPx, visible);
    }
    while (totalH() > areaH && fontPx > 10 * this.u) {
      fontPx = Math.max(10 * this.u, fontPx * 0.92);
      rows = build(fontPx, visible);
    }
    const singerColors = ['#8fd8ff', '#ffb3c8', '#c9b8ff', '#ffd9a0'];
    let y = areaY + Math.max(0, areaH - totalH());
    for (const row of rows) {
      const isCurrent = row.i === this.active;
      const rowsBack = center - row.i;
      let rowAlpha = Math.max(0.25, 1 - rowsBack * 0.22);
      if (isCurrent) {
        // 入场淡入（同全屏 .45s ease，只淡不移位免压上一行）。
        rowAlpha *= clamp((this.o.tMs - row.line.start) / 450, 0.15, 1);
      }
      const avatarX = row.side === 'left' ? rowX : rowX + rowW - avatar;
      const bubbleX = row.side === 'left'
        ? rowX + avatar + gap
        : rowX + rowW - avatar - gap - row.bubbleW;
      const bubbleY = y;
      // 气泡体 + 尾巴（左白透、右紫粉渐变同定版）。
      ctx.save();
      ctx.globalAlpha = rowAlpha;
      if (row.side === 'right') {
        const g = ctx.createLinearGradient(bubbleX, bubbleY, bubbleX + row.bubbleW, bubbleY + row.height);
        g.addColorStop(0, 'rgba(124,140,255,0.92)');
        g.addColorStop(1, 'rgba(232,130,190,0.92)');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.13)';
      }
      this.roundRectPath(bubbleX, bubbleY, row.bubbleW, row.height, 24 * this.u);
      ctx.fill();
      ctx.beginPath();
      const tailY = bubbleY + row.height - 20 * this.u;
      if (row.side === 'left') {
        ctx.moveTo(bubbleX + 2, tailY - 7 * this.u);
        ctx.lineTo(bubbleX - 10 * this.u, tailY + 2 * this.u);
        ctx.lineTo(bubbleX + 2, tailY + 9 * this.u);
      } else {
        ctx.moveTo(bubbleX + row.bubbleW - 2, tailY - 7 * this.u);
        ctx.lineTo(bubbleX + row.bubbleW + 10 * this.u, tailY + 2 * this.u);
        ctx.lineTo(bubbleX + row.bubbleW - 2, tailY + 9 * this.u);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // 头像圆圈：本句唱得最久的重音字，描边按句轮换色。
      const avatarCY = bubbleY + row.height - avatar / 2;
      ctx.save();
      ctx.globalAlpha = rowAlpha;
      ctx.beginPath();
      ctx.arc(avatarX + avatar / 2, avatarCY, avatar / 2 - 1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fill();
      ctx.strokeStyle = singerColors[row.i % 4];
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = singerColors[row.i % 4];
      ctx.font = `700 ${Math.round(26 * this.u)}px ${this.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fsStressedChar(row.line), avatarX + avatar / 2, avatarCY);
      ctx.restore();
      // 气泡内逐单位点亮。
      const innerX = bubbleX + padX;
      row.text.rows.forEach((r, ri) => {
        const cy = bubbleY + padY + row.text.rowH * (ri + 0.5);
        for (const item of r.items) {
          if (item.unit.space) continue;
          const seg = item.unit.segs[0];
          const prog = !isCurrent ? 1
            : clamp((this.o.tMs - seg.start) / Math.max(1, seg.end - seg.start), 0, 1);
          const singing = isCurrent && this.o.tMs >= seg.start && this.o.tMs < seg.end;
          const visualW = item.segWidths[0];
          const cx = innerX + item.x + item.width / 2;
          ctx.save();
          ctx.translate(cx, cy);
          if (singing) ctx.scale(1 + 0.16 * Math.sin(prog * Math.PI), 1 + 0.16 * Math.sin(prog * Math.PI));
          this.setFont(prog > 0.02 ? 700 : 500, row.text.px, this.lsEm);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.globalAlpha = rowAlpha * (0.34 + 0.66 * prog);
          ctx.fillStyle = prog > 0.02 ? this.accent : this.body;
          ctx.fillText(seg.text, -visualW / 2, 0);
          ctx.restore();
        }
      });
      let subY = bubbleY + padY + row.text.height + (row.sub.length ? 6 * this.u : 0);
      for (const s of row.sub) {
        this.drawPlainLayout(s, innerX, subY, innerW, 'left',
          'rgba(255,255,255,0.9)', rowAlpha * 0.85);
        subY += s.height;
      }
      // 旁标时间 mm:ss（气泡外侧，头像对侧）。
      const timeX = row.side === 'left'
        ? bubbleX + row.bubbleW + 8 * this.u
        : bubbleX - timeW;
      this.drawSingleLine(fsBubbleTimeLabel(row.line.start), timeX,
        bubbleY + row.height - 14 * this.u, timeW, 14 * this.u,
        { weight: 500, align: row.side === 'left' ? 'left' : 'right', alpha: rowAlpha * 0.62 });
      y += row.height + gap;
    }
    ctx.globalAlpha = 1;
  }

  // ---- 侧倾时光 / 镜面时光：32° 透视内嵌平面 + 倒影 ----

  private drawTilt(mirror: boolean): void {
    const areaH = this.bottom - this.top;
    let area: Rect;
    if (!this.portrait) {
      const size = Math.min(300 * this.u, this.W * 0.24);
      const coverY = this.top + Math.max(0, (areaH - size - 96 * this.u) / 2);
      if (!mirror) {
        const coverX = this.margin;
        this.drawVinyl(coverX + size / 2, coverY + size / 2, size);
        this.drawMeta(coverX, coverY + size + 16 * this.u, size);
        const x = coverX + size + 44 * this.u;
        area = { x, y: this.top, w: this.W - this.margin - x, h: areaH };
      } else {
        const coverX = this.W - this.margin - size;
        const metaH = this.drawMeta(coverX, coverY - 6 * this.u, size);
        this.drawCoverSquare(coverX, coverY + metaH + 8 * this.u, size, 6);
        area = { x: this.margin, y: this.top, w: coverX - 44 * this.u - this.margin, h: areaH };
      }
    } else {
      const size = 195 * this.u;
      if (!mirror) {
        this.drawVinyl(this.margin + size / 2, this.top + size / 2, size);
        this.drawMeta(this.margin + size + 24 * this.u, this.top + 16 * this.u,
          this.W - this.margin * 2 - size - 24 * this.u);
      } else {
        const coverX = this.W - this.margin - size;
        this.drawCoverSquare(coverX, this.top, size, 6);
        this.drawMeta(this.margin, this.top + 16 * this.u,
          coverX - this.margin - 24 * this.u);
      }
      const y = this.top + size + 28 * this.u;
      area = { x: this.margin, y, w: this.W - this.margin * 2, h: this.bottom - y };
    }
    // 平面坐标：宽 Pw，rotateY(∓32°) + perspective 投影。
    // 每单位按投影点 + 局部导数矩阵绘制，基线水平、远端
    // 收缩，同全屏 575 定版（内嵌 32°）。
    const Pw = area.w * 1.05;
    const gap = 23 * this.u;
    interface TiltBlock { i: number; layout: TimedLayout; alpha: number }
    const build = (basePx: number, range: number): { blocks: TiltBlock[]; total: number } => {
      const blocks: TiltBlock[] = [];
      for (let i = Math.max(0, this.center - range);
        i <= Math.min(this.o.lines.length - 1, this.center + range); i++) {
        const dist = Math.abs(i - this.center);
        const scale = Math.max(0.62, 1 - dist * 0.13);
        const src = this.o.lines[i];
        // 附属行只跟当前句（同全屏 sub 只给 active）。
        const line = i === this.active ? src : { ...src, translation: undefined, roma: undefined };
        const layout = this.layoutTimed(line, Pw, area.h * 0.52,
          basePx * scale / this.fontScale, { weight: 600, subScale: 1.125, lineHeight: 1.35 });
        blocks.push({ i, layout, alpha: Math.max(0.28, 1 - dist * 0.24) });
      }
      const reflection = blocks.length ? blocks[blocks.length - 1].layout.px * 0.62 : 0;
      const total = blocks.reduce((a, b) => a + b.layout.height, 0)
        + gap * Math.max(0, blocks.length - 1) + reflection + 8 * this.u;
      return { blocks, total };
    };
    let basePx = (this.portrait ? 34 : 36) * this.u * this.fontScale;
    let range = 3;
    let { blocks, total } = build(basePx, range);
    while (total > area.h && basePx > 17 * this.u) {
      basePx = Math.max(17 * this.u, basePx * 0.92);
      ({ blocks, total } = build(basePx, range));
    }
    while (total > area.h && range > 1) {
      range--;
      ({ blocks, total } = build(basePx, range));
    }
    while (total > area.h && basePx > 10 * this.u) {
      basePx = Math.max(10 * this.u, basePx * 0.92);
      ({ blocks, total } = build(basePx, range));
    }
    const angle = 32 * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const focal = 1200 * this.u;
    const projW = Pw * cos * focal / (focal + Pw * sin);
    const originX = mirror
      ? area.x + (area.w + projW) / 2
      : area.x + (area.w - projW) / 2;
    const cy = area.y + area.h / 2;
    const project = (planeX: number, planeY: number) => {
      const dx = mirror ? Pw - planeX : planeX;
      const s = focal / (focal + dx * sin);
      return {
        x: originX + (mirror ? -1 : 1) * dx * cos * s,
        y: cy + (planeY - cy) * s,
        s, dx,
      };
    };
    const drawPlaneRow = (
      row: Row, px: number, weight: number, lsEm: number, planeY: number,
      active: boolean, alpha: number, reflection = false,
    ) => {
      const rowStartX = (Pw - row.width) / 2;
      for (const item of row.items) {
        if (item.unit.space) continue;
        let segPlaneX = rowStartX + item.x;
        item.unit.segs.forEach((seg, si) => {
          const segW = item.segWidths[si];
          const wave = reflection ? Math.sin(this.animSec * Math.PI * 2 / 6.4) * 2.4 * this.u : 0;
          const p = project(segPlaneX + wave, planeY);
          const ds = -p.s * p.s * sin / focal;
          const a = cos * (p.s + p.dx * ds);
          const b = (planeY - cy) * ds * (mirror ? -1 : 1);
          this.ctx.save();
          this.ctx.transform(a, b, 0, reflection ? -p.s : p.s, p.x, p.y);
          this.drawSeg(seg, 0, 0, segW, px, weight, lsEm,
            active && !reflection, alpha, this.body);
          this.ctx.restore();
          segPlaneX += segW;
        });
      }
    };
    let cursorY = cy - total / 2;
    blocks.forEach((block, bi) => {
      const { layout } = block;
      layout.rows.forEach((row, ri) => {
        drawPlaneRow(row, layout.px, layout.weight, layout.lsEm,
          cursorY + layout.rowH * (ri + 0.5), block.i === this.active, block.alpha);
      });
      let subY = cursorY + layout.mainHeight + layout.subGap;
      for (const s of layout.sub) {
        s.rows.forEach((row, ri) => {
          drawPlaneRow(row, s.px, s.weight, s.lsEm,
            subY + s.rowH * (ri + 0.5), false, block.alpha * 0.92);
        });
        subY += s.height;
      }
      cursorY += layout.height;
      // 最下面一行倒影：镜像翻转、波纹横移、渐隐裁高 .62em
      // （captain 定 563/565，只加最下行）。
      if (bi === blocks.length - 1) {
        const reflectH = layout.px * 0.62;
        const reflectTop = cursorY + 4 * this.u;
        const topScreen = project(Pw / 2, reflectTop).y;
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.rect(area.x, topScreen, area.w, reflectH);
        this.ctx.clip();
        const lastRow = layout.rows[layout.rows.length - 1];
        if (lastRow) {
          drawPlaneRow(lastRow, layout.px, layout.weight, layout.lsEm,
            reflectTop + reflectH / 2, false, block.alpha * 0.42, true);
        }
        this.ctx.restore();
        cursorY += reflectH + 8 * this.u;
      } else {
        cursorY += gap;
      }
    });
    this.ctx.globalAlpha = 1;
  }

  // ---- 漫天星词：随机位置 + 关键词放大 ----

  private drawScatter(): void {
    const { ctx, W } = this;
    // 淡星点衬底（位置确定性，不抢歌词）。
    for (let i = 0; i < 56; i++) {
      ctx.beginPath();
      ctx.arc(hash01(i, 31) * W, hash01(i, 32) * this.bottom,
        (0.8 + hash01(i, 33) * 1.4) * this.u, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(200,220,255,${(0.12 + hash01(i, 34) * 0.3).toFixed(3)})`;
      ctx.fill();
    }
    const line = this.o.lines[this.center];
    const maxW = Math.min(W * 0.86, 980 * this.u);
    const maxH = this.bottom - this.top - 30 * this.u;
    const layout = this.layoutTimed(line, maxW, maxH,
      (this.portrait ? 40 : 44) * this.u,
      { weight: 700, subScale: 1.125, keyword: true, lineHeight: 1.85 });
    const blockW = Math.max(
      ...layout.rows.map((r) => r.width),
      ...layout.sub.map((s) => Math.max(...s.rows.map((r) => r.width))),
      60 * this.u,
    );
    // 种子随机位置同全屏 fsScatterPos，钳进安全区不裁切；
    // 入场淡入轻上浮 .55s 同全屏动画。
    const pos = fsScatterPos(this.center);
    const enter = this.active >= 0
      ? clamp((this.o.tMs - line.start) / 550, 0, 1) : 1;
    const x = clamp(pos.x / 100 * W, this.margin, W - this.margin - blockW);
    const y = clamp(pos.y / 100 * (this.bottom - this.top) + this.top
      + (1 - enter) * 16 * this.u,
    this.top, this.bottom - layout.height);
    this.drawTimedLayout(layout, x, y, blockW, 'left', this.active >= 0,
      0.25 + 0.75 * enter);
  }
}
