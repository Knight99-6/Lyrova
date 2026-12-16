// 导出视频通用层修复工具（2026-12-16 审计，captain 报
// 各样式导出都有问题）：供 exportVideo.ts 集成时调用，
// 本文件不改现有导出流程，只提供与全屏一致的背景计划、
// 真实测宽的文字排版与底部文字区布局。
//
// 审计结论（与全屏 FullscreenPlayer 对照）：
// 1. bgOpacity 误用：fullscreenOpacity 是「背景层透桌面
//    程度」，全屏里作用于整个背景层（渐变+封面/自定义图
//    +遮罩一起透，歌词不透）。导出旧代码把它当图片
//    alpha 叠在渐变上：透明度 50% 时自定义背景被洗淡
//    一半、0% 时图片整张消失只剩渐变，与全屏所见完全
//    不是一回事。视频透不了桌面，正确口径是按不透明
//    背景导出（自定义图 alpha=1、封面 alpha=0.5+模糊），
//    透明度 <100 时在完成提示里明说（exportOpacityNote）。
// 2. cover/custom 不分：全屏自定义背景替代渐变、无模糊、
//    遮罩浅（0.18→0.45）；封面底是渐变上叠 blur(60px)
//    saturate(1.2) opacity .5、inset -6% 过扫描、遮罩深
//    （0.35→0.78）。导出旧代码两种都按原图 alpha=bgOpacity
//    + 平涂 rgba(5,6,12,0.42)，封面不模糊会抢歌词、
//    自定义图被压暗。planExportBackground 按 kind 分开。
// 3. 背景渐变与全屏不一致：透视四版/气泡/卡拉OK 全屏是
//    radial ellipse，导出旧代码全是线性对角；霓虹/棱镜/
//    对唱三段色标被压成两段；侧倾/镜面等封面版式渐变
//    缺失落默认色，且缺封面取色 primary/dark。本文件
//    逐版式照 FullscreenPlayer bgLayerStyle 复刻。
// 4. 译文/下一句/落款重叠：旧代码译文固定 0.80/0.845H、
//    下一句 0.88H、歌名 0.945H、歌手 0.978H，长译文/
//    长下一句/长歌名不测宽不折行直接出界，竖屏字号还
//    随 H 膨胀 1.78 倍。layoutExportBottomText 自下而上
//    堆叠、测宽缩字/折行/省略，并返回 reservePx 供
//    透视 safeBottomPx / 其他版式避让底部文字区。
// 5. 英文词宽：居中降级版按「每单元一个字宽」排 x、
//    新版式导出按字数定字号，英文单词真实宽度是中文
//    字的 2–4 倍，必然重叠。packCenteredRows /
//    exportCellFontPx 按 measureText 真实宽度排。
import { FS_NEW_LAYOUTS, FS_PERSPECTIVE_LAYOUTS, FS_TRIO_LAYOUTS } from './fullscreenLayout.js';
import type { FsLayout } from './fullscreenLayout.js';
import { perspectiveEstimateWidthEm } from './perspective.js';

export { resolvePerspectiveOverlaps } from './perspective.js';
export type { PerspectiveBox } from './perspective.js';

// ---- 背景计划 ----

export type ExportBgKind = 'custom' | 'cover' | 'none';

export interface ExportGradientStop { at: number; color: string }
export type ExportGradient =
  | { kind: 'linear'; angleDeg: number; stops: ExportGradientStop[] }
  | { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; stops: ExportGradientStop[] }
  | { kind: 'solid'; color: string };

export interface ExportBackgroundPlan {
  gradient: ExportGradient | null; // custom 时为 null（全屏自定义替代渐变）
  baseColor: string; // 渐变/图片之下的不透明底（视频透不了桌面）
  imageAlpha: number;
  imageBlurPx: number;
  imageSaturate: number;
  imageOverscan: number; // 1.12 = inset -6%（封面模糊过扫描）
  shade: { angleDeg: number; stops: ExportGradientStop[] } | null;
}

// plainBg 版式（与 FullscreenPlayer 同表）：定版深底，
// 不叠封面模糊；自定义背景仍可覆盖。
export function exportLayoutUsesCoverBg(layout: FsLayout): boolean {
  return !(layout === 'minimal' || layout === 'karaoke' || layout === 'wordsea'
    || layout === 'lightriver' || layout === 'bubble' || layout === 'scatter'
    || FS_NEW_LAYOUTS.includes(layout) || FS_PERSPECTIVE_LAYOUTS.includes(layout)
    || FS_TRIO_LAYOUTS.includes(layout));
}

const lin = (angleDeg: number, stops: [number, string][]): ExportGradient => ({
  kind: 'linear', angleDeg, stops: stops.map(([at, color]) => ({ at, color })),
});
const rad = (
  cx: number, cy: number, rx: number, ry: number, stops: [number, string][],
): ExportGradient => ({
  kind: 'radial', cx, cy, rx, ry, stops: stops.map(([at, color]) => ({ at, color })),
});

// 逐版式复刻 FullscreenPlayer bgLayerStyle（2026-12-16 核对）。
export function exportLayoutGradient(
  layout: FsLayout,
  coverColors?: { primary: string; dark: string },
): ExportGradient {
  switch (layout) {
    case 'wordsea': return lin(160, [[0, '#1b1838'], [0.78, '#100e26']]);
    case 'lightriver': return lin(180, [[0, '#061426'], [0.78, '#030b18']]);
    case 'bubble': return rad(0.5, 0.42, 0.9, 0.8, [[0, '#282040'], [0.78, '#0f0c1c']]);
    case 'scatter': return lin(160, [[0, '#0a1226'], [0.78, '#05070f']]);
    case 'starletter': return lin(160, [[0, '#141a36'], [0.78, '#0a0e22']]);
    case 'rainpoem': return lin(180, [[0, '#12202e'], [0.78, '#0a141f']]);
    case 'fallflower': return lin(160, [[0, '#241428'], [0.78, '#120a18']]);
    case 'deepspace': return rad(0.5, 0.45, 0.9, 0.8, [[0, '#1c2448'], [0.78, '#05070f']]);
    case 'starcluster': return rad(0.5, 0.45, 0.9, 0.8, [[0, '#262052'], [0.78, '#070818']]);
    case 'twilightrise': return rad(0.5, 0.45, 0.9, 0.8, [[0, '#3a2040'], [0.78, '#0d0814']]);
    case 'tidedust': return rad(0.5, 0.45, 0.9, 0.8, [[0, '#14303e'], [0.78, '#050d12']]);
    case 'neonblinds': return lin(155, [[0, '#090c1a'], [0.55, '#0c1022'], [1, '#121126']]);
    case 'prism': return lin(180, [[0, '#0c0d1c'], [0.55, '#090a14'], [1, '#0b0918']]);
    case 'shadowduet': return lin(180, [[0, '#0e1024'], [0.48, '#0b0c1a'], [1, '#12102a']]);
    case 'karaoke': return rad(0.5, 0.46, 0.58, 0.52, [[0, '#3a2a14'], [0.52, '#171008'], [1, '#070503']]);
    case 'minimal': return { kind: 'solid', color: '#050507' };
    default: {
      // ambience/bigline/petals/vinyl/vertical/tilt/tiltmirror：
      // 封面取色渐变，缺省与 FullscreenPlayer 初始 colors 一致。
      const primary = coverColors?.primary ?? 'rgb(38,42,58)';
      const dark = coverColors?.dark ?? 'rgb(16,18,28)';
      return lin(160, [[0, primary], [0.78, dark]]);
    }
  }
}

// kind 由调用方按全屏同口径判定：customBg→'custom'，
// !plainBg 且有封面→'cover'，其余 'none'。fullscreenOpacity
// 故意不进计划：它是透桌面程度，视频里只能落不透明底。
export function planExportBackground(
  layout: FsLayout,
  kind: ExportBgKind,
  coverColors?: { primary: string; dark: string },
): ExportBackgroundPlan {
  if (kind === 'custom') {
    return {
      gradient: null,
      baseColor: '#05070f',
      imageAlpha: 1,
      imageBlurPx: 0,
      imageSaturate: 1,
      imageOverscan: 1,
      // .fs-custom-shade
      shade: {
        angleDeg: 160,
        stops: [
          { at: 0, color: 'rgba(10,12,22,0.18)' },
          { at: 0.8, color: 'rgba(8,10,18,0.45)' },
        ],
      },
    };
  }
  if (kind === 'cover' && exportLayoutUsesCoverBg(layout)) {
    return {
      gradient: exportLayoutGradient(layout, coverColors),
      baseColor: '#05070f',
      imageAlpha: 0.5, // .fs-bg-cover opacity .5
      imageBlurPx: 60, // blur(60px) saturate(1.2)
      imageSaturate: 1.2,
      imageOverscan: 1.12, // inset -6%
      // .fs-bg-shade（petals 版式有专属色）
      shade: {
        angleDeg: 160,
        stops: layout === 'petals'
          ? [{ at: 0, color: 'rgba(46,20,52,0.4)' }, { at: 0.8, color: 'rgba(14,10,26,0.8)' }]
          : [{ at: 0, color: 'rgba(10,12,22,0.35)' }, { at: 0.8, color: 'rgba(8,10,18,0.78)' }],
      },
    };
  }
  return {
    gradient: exportLayoutGradient(layout, coverColors),
    baseColor: '#05070f',
    imageAlpha: 0,
    imageBlurPx: 0,
    imageSaturate: 1,
    imageOverscan: 1,
    shade: null,
  };
}

// 背景透明度 <100 时给完成提示的一句明说（不静默假装
// 录到了透桌面效果）。
export function exportOpacityNote(fullscreenOpacity: number): string {
  if (!Number.isFinite(fullscreenOpacity) || fullscreenOpacity >= 100) return '';
  return `背景透明度 ${Math.round(fullscreenOpacity)}% 是透出桌面，视频透不了桌面，已按不透明背景导出`;
}

function linearEndpoints(W: number, H: number, angleDeg: number) {
  // CSS linear-gradient 角度：0deg 朝上、顺时针。
  const radA = angleDeg * Math.PI / 180;
  const dx = Math.sin(radA);
  const dy = -Math.cos(radA);
  const len = Math.abs(W * dx) + Math.abs(H * dy);
  return {
    x0: W / 2 - dx * len / 2, y0: H / 2 - dy * len / 2,
    x1: W / 2 + dx * len / 2, y1: H / 2 + dy * len / 2,
  };
}

function fillGradient(
  ctx: CanvasRenderingContext2D, W: number, H: number, g: ExportGradient,
) {
  if (g.kind === 'solid') {
    ctx.fillStyle = g.color;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (g.kind === 'linear') {
    const { x0, y0, x1, y1 } = linearEndpoints(W, H, g.angleDeg);
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of g.stops) grad.addColorStop(Math.min(1, Math.max(0, s.at)), s.color);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  // radial ellipse：缩放坐标系画圆渐变。rx/ry 为相对
  // 宽/高的比例（CSS ellipse 90% 80% 口径）。
  const rxPx = Math.max(1, g.rx * W);
  const ryPx = Math.max(1, g.ry * H);
  ctx.save();
  ctx.translate(g.cx * W, g.cy * H);
  ctx.scale(rxPx, ryPx);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const s of g.stops) grad.addColorStop(Math.min(1, Math.max(0, s.at)), s.color);
  ctx.fillStyle = grad;
  ctx.fillRect(-g.cx * W / rxPx, -g.cy * H / ryPx, W / rxPx, H / ryPx);
  ctx.restore();
}

function imageSize(img: CanvasImageSource): { iw: number; ih: number } {
  const anyImg = img as {
    naturalWidth?: number; naturalHeight?: number;
    videoWidth?: number; videoHeight?: number;
    width?: number; height?: number;
  };
  return {
    iw: anyImg.naturalWidth || anyImg.videoWidth || anyImg.width || 0,
    ih: anyImg.naturalHeight || anyImg.videoHeight || anyImg.height || 0,
  };
}

// 按计划画背景：底色→渐变→图片（cover 裁切、封面模糊
// 过扫描）→遮罩。图片缺失/尺寸为 0 时只画渐变+遮罩
// 不崩（调用方负责在提示里明说背景图没带上）。
export function drawExportBackground(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  plan: ExportBackgroundPlan,
  img?: CanvasImageSource | null,
) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = plan.baseColor;
  ctx.fillRect(0, 0, W, H);
  if (plan.gradient) fillGradient(ctx, W, H, plan.gradient);
  if (img && plan.imageAlpha > 0) {
    const { iw, ih } = imageSize(img);
    if (iw > 0 && ih > 0) {
      const boxW = W * plan.imageOverscan;
      const boxH = H * plan.imageOverscan;
      const scale = Math.max(boxW / iw, boxH / ih);
      ctx.globalAlpha = Math.min(1, plan.imageAlpha);
      if (plan.imageBlurPx > 0 || plan.imageSaturate !== 1) {
        try {
          ctx.filter = `blur(${plan.imageBlurPx}px) saturate(${plan.imageSaturate})`;
        } catch {
          // WebView 不支持 ctx.filter 时退无模糊，不崩。
        }
      }
      ctx.drawImage(
        img,
        (W - iw * scale) / 2, (H - ih * scale) / 2,
        iw * scale, ih * scale,
      );
      try { ctx.filter = 'none'; } catch { /* 同上 */ }
      ctx.globalAlpha = 1;
    }
  }
  if (plan.shade) {
    fillGradient(ctx, W, H, {
      kind: 'linear', angleDeg: plan.shade.angleDeg, stops: plan.shade.stops,
    });
  }
  ctx.restore();
}

// ---- 真实测宽文字排版 ----

export type ExportTextMeasurer = (text: string, sizePx: number) => number;

// canvas 测宽器：真实字体测宽；measureText 不可用退估算。
export function canvasTextMeasurer(
  ctx: CanvasRenderingContext2D,
  fontFamily: string,
  weight = 600,
  letterSpacingEm = 0,
): ExportTextMeasurer {
  return (text, sizePx) => {
    if (!text) return 0;
    try {
      ctx.font = `${weight} ${sizePx}px ${fontFamily}`;
      const spacing = (ctx as { letterSpacing?: string }).letterSpacing;
      if (spacing !== undefined) {
        (ctx as { letterSpacing?: string }).letterSpacing = `${letterSpacingEm * sizePx}px`;
      }
      const w = ctx.measureText(text).width;
      if (Number.isFinite(w) && w > 0) return w;
    } catch {
      // 退估算
    }
    return perspectiveEstimateWidthEm(text) * sizePx
      + letterSpacingEm * sizePx * [...text].length;
  };
}

// 纯估算测宽器（测试/无 canvas 时）。
export function estimateTextMeasurer(letterSpacingEm = 0): ExportTextMeasurer {
  return (text, sizePx) => perspectiveEstimateWidthEm(text) * sizePx
    + letterSpacingEm * sizePx * [...text].length;
}

// 字号封顶到 maxWidth 内：长文本先缩字，缩到 minSize
// 还超宽就保持 minSize（调用方再折行/省略）。
export function fitExportTextSize(
  measure: ExportTextMeasurer,
  text: string,
  baseSize: number,
  maxWidth: number,
  minSize = baseSize * 0.7,
): number {
  if (!text || maxWidth <= 0) return baseSize;
  const w = measure(text, baseSize);
  if (w <= maxWidth || w <= 0) return baseSize;
  return Math.max(minSize, baseSize * maxWidth / w);
}

export function ellipsizeExportText(
  measure: ExportTextMeasurer,
  text: string,
  sizePx: number,
  maxWidth: number,
): string {
  if (measure(text, sizePx) <= maxWidth) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join('')}…`, sizePx) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${chars.slice(0, lo).join('')}…` : '…';
}

// 折行：按词（空格）优先、CJK 逐字可断；超 maxLines
// 末行省略。不出界、不丢字（省略明示）。
export function wrapExportText(
  measure: ExportTextMeasurer,
  text: string,
  sizePx: number,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (measure(trimmed, sizePx) <= maxWidth) return [trimmed];
  const tokens = trimmed.match(/[\u2e80-\u9fff\ua000-\ua4ff\uac00-\ud7af\uf900-\ufaff]|[^\s\u2e80-\u9fff\ua000-\ua4ff\uac00-\ud7af\uf900-\ufaff]+|\s+/g)
    ?? [trimmed];
  const lines: string[] = [];
  let cur = '';
  for (const tok of tokens) {
    const next = cur + tok;
    if (cur && measure(next.trim(), sizePx) > maxWidth) {
      lines.push(cur.trim());
      cur = tok.trimStart();
      if (lines.length >= maxLines) break;
    } else {
      cur = next;
    }
  }
  if (lines.length < maxLines && cur.trim()) lines.push(cur.trim());
  if (lines.length > maxLines) lines.length = maxLines;
  // 还有剩余没排下：末行省略明示。
  const joined = lines.join('').replace(/\s+/g, '');
  if (joined.length < trimmed.replace(/\s+/g, '').length && lines.length) {
    lines[lines.length - 1] = ellipsizeExportText(
      measure, `${lines[lines.length - 1]}${trimmed.slice(joined.length)}`, sizePx, maxWidth,
    );
  }
  return lines.filter(Boolean);
}

// 居中降级版逐单元排版：按真实词宽打包折行（旧代码每
// 单元占一个字宽，英文词与邻居重叠）。返回每行单元的
// 中心 x 偏移（相对画布中心）与实际字号（单单元超宽
// 时先缩字号）。
export interface ExportCenteredCell { ch: string; start: number; end: number }
export function packExportCenteredRows(
  cells: ExportCenteredCell[],
  measure: ExportTextMeasurer,
  fontPx: number,
  maxWidth: number,
  gapPx = fontPx * 0.18,
): { fontPx: number; rows: { cell: ExportCenteredCell; xOffset: number; width: number }[][] } {
  let size = fontPx;
  for (const c of cells) {
    size = Math.min(size, fitExportTextSize(measure, c.ch, size, maxWidth, 10));
  }
  const gap = gapPx * (size / fontPx || 1);
  const rows: { cell: ExportCenteredCell; xOffset: number; width: number }[][] = [];
  let row: { cell: ExportCenteredCell; xOffset: number; width: number }[] = [];
  let rowW = 0;
  for (const cell of cells) {
    const width = Math.max(1, measure(cell.ch, size));
    const add = row.length ? gap + width : width;
    if (row.length && rowW + add > maxWidth) {
      rows.push(row);
      row = [];
      rowW = 0;
    }
    rowW += row.length ? gap + width : width;
    row.push({ cell, xOffset: 0, width });
  }
  if (row.length) rows.push(row);
  for (const r of rows) {
    const total = r.reduce((s, it) => s + it.width, 0) + gap * Math.max(0, r.length - 1);
    let x = -total / 2;
    for (const it of r) {
      it.xOffset = x + it.width / 2;
      x += it.width + gap;
    }
  }
  return { fontPx: size, rows };
}

// 新版式导出单元字号：英文词按真实宽度封顶（旧代码只
// 按单元数定字号，Wonder 以 62px 画宽约 205px 压邻居）。
export function exportCellFontPx(
  measure: ExportTextMeasurer,
  cellText: string,
  basePx: number,
  maxCellWidth: number,
): number {
  const byWidth = fitExportTextSize(measure, cellText, basePx, maxCellWidth, 10);
  // 单字/短词保持定版字号；长词额外封顶宽度 ≤1.7 倍字号，
  // 与中文单元占位量级一致。
  const w = measure(cellText, byWidth);
  if (w > byWidth * 1.7) return Math.max(10, byWidth * 1.7 / (w / byWidth));
  return byWidth;
}

// ---- 底部文字区（下一句/译文/落款） ----

export interface ExportBottomTextItem {
  kind: 'next' | 'roma' | 'translation' | 'title' | 'artist';
  text: string;
  x: number; // align=left 时左缘，center 时中心
  y: number; // 行中心
  size: number;
  align: 'left' | 'center';
  alpha: number;
}

export interface ExportBottomLayout {
  items: ExportBottomTextItem[];
  reservePx: number; // 底部文字区总高（含与歌词区间隔）
  topY: number; // 文字区顶缘 y
}

// 自下而上堆叠：歌手→歌名→译文/罗马音→下一句，行间
// 不重叠；长文本缩字/折行/省略不出界。字号基准
// ref=min(W,H)：竖屏与横屏同 px，不随高度膨胀。
// translationSizePx 传用户译文字号设置（全屏 px 口径，
// 按 ref/720 换算到导出画布）；缺省 ref*0.028。
export function layoutExportBottomText(opts: {
  W: number; H: number;
  measure: ExportTextMeasurer;
  title: string; artist: string; album?: string;
  nextText?: string;
  roma?: string; translation?: string;
  translationSizePx?: number;
  fontScale?: number;
}): ExportBottomLayout {
  const { W, H, measure } = opts;
  const ref = Math.min(W, H);
  const marginX = Math.max(20, W * 0.045);
  const maxW = W - marginX * 2;
  const bottomPad = Math.max(12, ref * 0.022);
  const items: ExportBottomTextItem[] = [];
  let cursor = H - bottomPad; // 自下而上的堆叠游标（行底）

  const push = (
    kind: ExportBottomTextItem['kind'],
    text: string,
    baseSize: number,
    align: 'left' | 'center',
    alpha: number,
    gapAfter: number,
    maxLines: number,
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const size = fitExportTextSize(measure, trimmed, baseSize, maxW, baseSize * 0.72);
    const lines = maxLines > 1
      ? wrapExportText(measure, trimmed, size, maxW, maxLines)
      : [ellipsizeExportText(measure, trimmed, size, maxW)];
    const lineH = size * 1.38;
    // 先占位整块，再自上而下填行，保证行序不变。
    const blockTop = cursor - lineH * lines.length;
    lines.forEach((line, i) => {
      items.push({
        kind, text: line,
        x: align === 'left' ? marginX : W / 2,
        y: blockTop + lineH * (i + 0.5),
        size, align, alpha,
      });
    });
    cursor = blockTop - gapAfter;
  };

  const artistLine = [opts.artist.trim(), opts.album?.trim()].filter(Boolean).join(' · ');
  push('artist', artistLine, ref * 0.021, 'left', 0.45, ref * 0.006, 1);
  push('title', opts.title, ref * 0.026, 'left', 0.72, ref * 0.02, 1);
  const subSize = opts.translationSizePx && opts.translationSizePx > 0
    ? Math.min(ref * 0.045, Math.max(ref * 0.018, opts.translationSizePx * ref / 720))
    : ref * 0.028;
  // 译文在下、罗马音在上（全屏 subFor 顺序：罗马音行在
  // 译文行之上），自下而上先推译文再推罗马音。
  push('translation', opts.translation ?? '', subSize, 'center', 0.78, ref * 0.004, 2);
  push('roma', opts.roma ?? '', subSize, 'center', 0.78, ref * 0.016, 2);
  const nextSize = ref * 0.03 * (opts.fontScale && opts.fontScale > 0
    ? Math.min(1.6, Math.max(0.6, opts.fontScale)) : 1);
  push('next', opts.nextText ?? '', nextSize, 'center', 0.42, ref * 0.02, 1);

  const topY = Math.max(0, cursor);
  return { items, reservePx: H - topY, topY };
}

// 按布局画底部文字：统一 textBaseline=middle（旧代码
// 依赖上一绘制残留的 baseline，落款位置随版式漂移）。
export function drawExportBottomText(
  ctx: CanvasRenderingContext2D,
  layout: ExportBottomLayout,
  fontFamily: string,
  bodyColor = 'rgba(255,255,255,1)',
) {
  ctx.save();
  ctx.textBaseline = 'middle';
  const spacing = (ctx as { letterSpacing?: string }).letterSpacing;
  if (spacing !== undefined) (ctx as { letterSpacing?: string }).letterSpacing = '0px';
  for (const it of layout.items) {
    ctx.font = `${it.kind === 'title' ? 600 : 500} ${it.size.toFixed(1)}px ${fontFamily}`;
    ctx.textAlign = it.align;
    ctx.globalAlpha = it.alpha;
    ctx.fillStyle = bodyColor;
    ctx.fillText(it.text, it.x, it.y);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ---- 巨字水印规格（新版式三版） ----

// 与全屏组件对照：雨落 minDim*0.68 #dce8ff、落花
// minDim*0.64 #f2ccd7、星轨尺寸随版式内定且浓度公式
// (0.025+wake*0.075)*(pct/18) 上限约 0.1*(pct/18)。
// 导出旧代码三版统一 H*0.78 + accent 色 + pct/100，
// 竖屏巨字撑满、颜色与全屏不一致。透视四版全屏无水印，
// 返回 null（导出也不应加）。
export interface ExportWatermarkSpec {
  sizePx: number; color: string; alpha: number;
  blurPx: number; yFrac: number;
}
export function exportWatermarkSpec(
  layout: FsLayout,
  W: number,
  H: number,
  watermarkPct: number,
  accent: string,
): ExportWatermarkSpec | null {
  if (!(watermarkPct > 0)) return null;
  const ref = Math.min(W, H);
  switch (layout) {
    case 'rainpoem':
      return { sizePx: ref * 0.68, color: '#dce8ff', alpha: watermarkPct / 100, blurPx: 2, yFrac: 0.46 };
    case 'fallflower':
      return { sizePx: ref * 0.64, color: '#f2ccd7', alpha: watermarkPct / 100, blurPx: 0, yFrac: 0.44 };
    case 'starletter':
      return {
        sizePx: ref * 0.62, color: accent,
        alpha: Math.min(0.6, 0.1 * watermarkPct / 18), blurPx: 0, yFrac: 0.46,
      };
    default:
      return null;
  }
}
