// 导出歌词视频（captain 批准）：全屏界面是 DOM，浏览器没有
// 通用 DOM 录制 API，所以导出时用离屏 canvas 按当前版式/
// 装饰/背景/歌词逐帧重绘，再 canvas.captureStream +
// MediaRecorder 录制，音频轨从播放器 audio 元素抓流混入。
// 23 版式全部按各自定版机制重绘：旧十三版
// exportOldLayouts、新六版 exportNewLayouts、透视四版
// 与全屏共用 lib/perspective。WebView2 不支持
// MediaRecorder/captureStream 时如实报错，不出假文件。
import { FS_PERSPECTIVE_LAYOUTS, fsCharCells } from './fullscreenLayout.js';
import { drawExportNewLayout, isExportNewLayout } from './exportNewLayouts.js';
import { drawExportOldLayout, isExportOldLayout } from './exportOldLayouts.js';
import {
  canvasTextMeasurer, drawExportBackground, drawExportBottomText,
  exportLayoutUsesCoverBg, layoutExportBottomText, packExportCenteredRows,
  planExportBackground,
} from './exportPerspectiveFix.js';
import type { ExportBgKind } from './exportPerspectiveFix.js';
import type { FsDecorSet, FsLayout } from './fullscreenLayout.js';
import { activeLineIndex } from './lyrics.js';
import { drawPerspectiveScene } from './perspective.js';
import { DecorRenderer } from './decorDraw.js';
import type { LyricLine } from './lyrics.js';

export type ExportAspect = 'landscape' | 'portrait';
export function exportVideoSize(aspect: ExportAspect): { width: number; height: number } {
  return aspect === 'portrait' ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
}

export const EXPORT_MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];
export function pickExportMime(isSupported: (mime: string) => boolean): string {
  return EXPORT_MIME_CANDIDATES.find((m) => {
    try { return isSupported(m); } catch { return false; }
  }) ?? '';
}
export function exportExtForMime(mime: string): string {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}
export function exportVideoFilename(artist: string, name: string, ext: string): string {
  const clean = (s: string) => s.replace(/[<>:\"/\\\\|?*]/g, ' ').replace(/\s+/g, ' ').trim();
  const base = [clean(artist), clean(name)].filter(Boolean).join(' - ') || 'Lyrova 歌词视频';
  return `${base} 歌词视频.${ext}`;
}
// 23 版式导出说明（界面与完成提示共用）：全部按当前
// 版式机制重绘，不再有降级居中版。
export function exportLayoutNote(_layout: FsLayout): string {
  return '按当前版式重绘录制';
}
export { exportOpacityNote } from './exportPerspectiveFix.js';
export type { ExportBgKind } from './exportPerspectiveFix.js';

// 导出选片段：时长 15/30 秒两档；起点二选一——从当前
// 进度录，或从高潮段开始录（高潮段由 lib/climax 歌词
// 重复估算，界面明说估算口径）。选高潮时先 seek 到段首
// 再录，估算不出/seek 没跟上都明说失败，不静默改录
// 当前进度冒充高潮片段。
export const EXPORT_DURATIONS = [15, 30] as const;
export type ExportDuration = (typeof EXPORT_DURATIONS)[number];
export type ExportStartMode = 'current' | 'climax';

export interface ExportClipPlan {
  startSec: number; // 录制起点（歌词时间秒，调用方扣歌词偏移再 seek）
  durationSec: number; // 实际录制秒数（高潮靠后凑不满时缩短并明说）
  wrapped: boolean; // 高潮段都在身后，绕回第一段
  note: string; // 给界面的一句说明（起点/缩短原因）
}

// 按高潮段表算录制计划：正在某段高潮里就从这段段首录
// （回跳段首，不从半截开始）；还没到高潮录下一段；
// 高潮全在身后绕回第一段。没有高潮段返回 null，界面
// 明说估算不出。高潮段靠后、剩余时长凑不满所选秒数时
// 缩短实际录制时长并在 note 里明说，不提前起点凑数
// （提前就不是「从高潮段开始」了）。
export function planClimaxExportClip(
  segments: readonly { start: number; end: number }[],
  currentSec: number,
  durationSec: number,
  wantSec: ExportDuration,
): ExportClipPlan | null {
  const sorted = [...segments]
    .filter((s) => s.end > s.start && s.start >= 0)
    .sort((a, b) => a.start - b.start);
  if (!sorted.length) return null;
  const inside = sorted.find((s) => currentSec >= s.start && currentSec < s.end);
  const next = sorted.find((s) => s.start > currentSec);
  const seg = inside ?? next ?? sorted[0];
  const wrapped = !inside && !next;
  const remaining = durationSec > 0 ? durationSec - seg.start : wantSec;
  const actual = Math.max(0, Math.min(wantSec, Math.floor(remaining)));
  if (actual < 3) return null; // 段首离结尾太近，录出来没意义，界面明说
  const shortNote = actual < wantSec
    ? `高潮段靠后，剩余时长只够录 ${actual} 秒（选的是 ${wantSec} 秒）`
    : '';
  const where = wrapped
    ? '后面的高潮段没了，绕回第一段高潮'
    : inside
      ? '回到当前高潮段段首'
      : '跳到下一段高潮段首';
  return {
    startSec: seg.start,
    durationSec: actual,
    wrapped,
    note: [where, shortNote].filter(Boolean).join('；'),
  };
}

export interface ExportRenderOptions {
  width: number;
  height: number;
  layout: FsLayout;
  decor: FsDecorSet;
  decorScale: number; // 装饰密度倍率
  lines: LyricLine[];
  getTimeMs: () => number;
  bodyColor: string;
  accentColor: string;
  watermark: number; // 浓度百分比 0–60
  fontFamily: string;
  showTranslation: boolean;
  showRoma: boolean;
  title: string;
  artist: string;
  album?: string;
  // 背景口径与全屏一致：custom 替代渐变、cover 封面
  // 模糊叠渐变、none 定版渐变。fullscreenOpacity 是透
  // 桌面程度，视频透不了桌面，不再误当图片 alpha。
  bgKind?: ExportBgKind;
  customBgImage?: CanvasImageSource | null;
  coverImage?: CanvasImageSource | null; // 版式内封面/黑胶中心也用它
  bgImage?: CanvasImageSource | null; // 旧调用兼容：按 bgKind 解释
  bgOpacity?: number; // 旧字段兼容保留，不再参与绘制
  coverColors?: { primary: string; dark: string };
  fontScale?: number;
  letterSpacingEm?: number;
  translationSizePx?: number;
  playing?: boolean;
  reduceMotion?: boolean;
  nextColor?: string;
}

export class LyricVideoRenderer {
  private decorRenderer: DecorRenderer;
  private lastNow = 0;
  private lastTMs: number | null = null;
  private ambientSec = 0;

  private canvas: HTMLCanvasElement;
  private opts: ExportRenderOptions;

  constructor(canvas: HTMLCanvasElement, opts: ExportRenderOptions) {
    this.canvas = canvas;
    this.opts = opts;
    canvas.width = opts.width;
    canvas.height = opts.height;
    // 装饰与全屏共用真版绘制，密度倍率同全屏。
    this.decorRenderer = new DecorRenderer(opts.decor, opts.decorScale);
  }

  draw(now: number) {
    const { width: W, height: H } = this.opts;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const dt = this.lastNow ? Math.min(0.05, (now - this.lastNow) / 1000) : 0.016;
    this.lastNow = now;
    const tMs = this.opts.getTimeMs();
    // 环境动画只随媒体时间推进：暂停/缓冲时歌词冻住，
    // 装饰/粒子/唱片也一起冻，不再墙钟自顾自漂移。
    if (this.lastTMs !== null && this.opts.playing !== false && !this.opts.reduceMotion) {
      this.ambientSec += Math.min(0.05, Math.max(0, (tMs - this.lastTMs) / 1000));
    }
    this.lastTMs = tMs;
    const nowSec = this.opts.reduceMotion ? 0 : this.ambientSec;
    this.drawBackground(ctx, W, H);
    if (!this.opts.reduceMotion) {
      this.decorRenderer.draw(
        ctx, W, H,
        this.opts.playing === false ? 0 : Math.min(50, dt * 1000),
        nowSec,
      );
    }
    const idx = activeLineIndex(this.opts.lines, tMs);
    const line = idx >= 0 ? this.opts.lines[idx] : this.opts.lines[0];
    const prev = idx > 0 ? this.opts.lines[idx - 1] : undefined;
    const next = idx >= 0 ? this.opts.lines[idx + 1] : this.opts.lines[1];
    if (!line) {
      ctx.fillStyle = this.opts.bodyColor;
      ctx.font = `${Math.round(Math.min(W, H) * 0.04)}px ${this.opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('这首歌没有歌词', W / 2, H / 2);
      this.drawCredit(ctx, W, H);
      return;
    }
    if (isExportOldLayout(this.opts.layout)) {
      // 旧十三版模块自带译文/罗马音，只补歌名落款。
      drawExportOldLayout({
        ctx, W, H, layout: this.opts.layout, lines: this.opts.lines,
        lineIndex: idx, tMs, nowSec,
        bodyColor: this.opts.bodyColor, accentColor: this.opts.accentColor,
        fontFamily: this.opts.fontFamily, title: this.opts.title,
        artist: this.opts.artist, album: this.opts.album,
        coverImage: this.opts.coverImage ?? (this.opts.bgKind === 'cover' ? this.opts.bgImage : null),
        showTranslation: this.opts.showTranslation, showRoma: this.opts.showRoma,
        playing: this.opts.playing !== false && !this.opts.reduceMotion,
        fontScale: this.opts.fontScale,
        translationFontSize: this.opts.translationSizePx,
        letterSpacingEm: this.opts.letterSpacingEm,
      });
      this.drawCredit(ctx, W, H);
      return;
    }
    if (isExportNewLayout(this.opts.layout)) {
      // 新六版模块自带译文/罗马音与上下句，只补落款。
      drawExportNewLayout({
        ctx, W, H, layout: this.opts.layout, lines: this.opts.lines,
        lineIndex: idx, tMs, nowSec,
        bodyColor: this.opts.bodyColor, accentColor: this.opts.accentColor,
        // 星轨/雨落/落花全屏写死衬线定版，导出同口径；
        // 三版全屏跟用户字体，导出也跟。
        fontFamily: this.opts.layout === 'starletter'
          || this.opts.layout === 'rainpoem' || this.opts.layout === 'fallflower'
          ? "'Noto Serif SC','Songti SC','SimSun',serif"
          : this.opts.fontFamily,
        watermark: this.opts.watermark,
        showTranslation: this.opts.showTranslation, showRoma: this.opts.showRoma,
      });
      this.drawCredit(ctx, W, H);
      return;
    }
    if (FS_PERSPECTIVE_LAYOUTS.includes(this.opts.layout)) {
      // 透视场景自带上/下句；底部只放译文/罗马音+落款，
      // 先算底部区高度，字不进保留区。间奏久了不挂译文。
      const showSub = idx >= 0 && tMs <= line.end + 700;
      const bottom = layoutExportBottomText({
        W, H, measure: canvasTextMeasurer(ctx, this.opts.fontFamily),
        title: this.opts.title, artist: this.opts.artist,
        roma: showSub && this.opts.showRoma ? line.roma : '',
        translation: showSub && this.opts.showTranslation ? line.translation : '',
        translationSizePx: this.opts.translationSizePx,
        fontScale: this.opts.fontScale,
      });
      drawPerspectiveScene(ctx, W, H, {
        layout: this.opts.layout, prevLine: prev, line, nextLine: next,
        lineIndex: Math.max(0, idx), tMs, nowSec,
        accent: this.opts.accentColor, body: this.opts.bodyColor,
        nextColor: this.opts.nextColor,
        fontFamily: "'Noto Serif SC','Songti SC','SimSun',serif", // 透视全屏衬线定版
        fontScale: this.opts.fontScale,
        letterSpacingEm: this.opts.letterSpacingEm,
        safeBottomPx: bottom.reservePx,
        reduceMotion: this.opts.reduceMotion,
      });
      drawExportBottomText(ctx, bottom, this.opts.fontFamily);
      return;
    }
    // 理论上 23 版已全覆盖；未知版式兜底居中逐字，
    // 按真实词宽打包，英文整词不再重叠。
    this.drawCentered(ctx, W, H, line, next, tMs);
  }

  private drawCredit(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const bottom = layoutExportBottomText({
      W, H, measure: canvasTextMeasurer(ctx, this.opts.fontFamily),
      title: this.opts.title, artist: this.opts.artist,
    });
    drawExportBottomText(ctx, bottom, this.opts.fontFamily);
  }

  private drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const kind = this.opts.bgKind
      ?? (this.opts.bgImage && exportLayoutUsesCoverBg(this.opts.layout) ? 'cover' : 'none');
    const img = kind === 'custom'
      ? (this.opts.customBgImage ?? this.opts.bgImage)
      : kind === 'cover'
        ? (this.opts.coverImage ?? this.opts.bgImage)
        : null;
    drawExportBackground(
      ctx, W, H,
      planExportBackground(this.opts.layout, kind, this.opts.coverColors),
      img,
    );
  }

  // 未知版式兜底：居中逐字（当前字高亮放大、已唱正文
  // 色、未唱淡），真实测宽折行，下一句/译文/落款走
  // 底部堆叠区互不重叠。
  private drawCentered(
    ctx: CanvasRenderingContext2D, W: number, H: number,
    line: LyricLine, next: LyricLine | undefined, tMs: number,
  ) {
    const cells = fsCharCells(line);
    const ref = Math.min(W, H);
    const measure = canvasTextMeasurer(ctx, this.opts.fontFamily, 700, this.opts.letterSpacingEm ?? 0);
    const bottom = layoutExportBottomText({
      W, H, measure: canvasTextMeasurer(ctx, this.opts.fontFamily),
      title: this.opts.title, artist: this.opts.artist,
      nextText: next?.text ?? '',
      roma: this.opts.showRoma ? line.roma : '',
      translation: this.opts.showTranslation ? line.translation : '',
      translationSizePx: this.opts.translationSizePx,
      fontScale: this.opts.fontScale,
    });
    const stageH = Math.max(120, H - bottom.reservePx);
    const packed = packExportCenteredRows(
      cells, measure, ref * 0.085 * (this.opts.fontScale ?? 1), W * 0.86,
    );
    const rowH = packed.fontPx * 1.45;
    const topY = stageH / 2 - rowH * packed.rows.length / 2;
    ctx.textBaseline = 'middle';
    packed.rows.forEach((row, ri) => {
      const y = topY + rowH * (ri + 0.5);
      row.forEach((item) => {
        const state = tMs >= item.cell.end ? 'sung' : tMs >= item.cell.start ? 'active' : 'wait';
        ctx.save();
        ctx.globalAlpha = state === 'wait' ? 0.38 : 1;
        ctx.font = `700 ${Math.round(packed.fontPx * (state === 'active' ? 1.08 : 1))}px ${this.opts.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = state === 'active' ? this.opts.accentColor : this.opts.bodyColor;
        ctx.fillText(item.cell.ch, W / 2 + item.xOffset, y);
        ctx.restore();
      });
    });
    drawExportBottomText(ctx, bottom, this.opts.fontFamily);
  }
}

export interface RecordResult { blob: Blob; mime: string; ext: string; hasAudio: boolean }

// 录制：canvas 30fps + 音频轨（抓不到音频就只录画面并如实
// hasAudio=false，界面提示）。signal 取消则丢弃已录内容抛错。
export async function recordLyricVideo(opts: {
  renderer: LyricVideoRenderer;
  canvas: HTMLCanvasElement;
  durationSec: number;
  audioStream: MediaStream | null;
  onProgress: (frac: number) => void;
  signal: AbortSignal;
}): Promise<RecordResult> {
  if (typeof MediaRecorder === 'undefined' || typeof opts.canvas.captureStream !== 'function') {
    throw new Error('当前 WebView 不支持 MediaRecorder/captureStream，无法导出视频');
  }
  const mime = pickExportMime((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) throw new Error('当前 WebView 没有可用的视频编码（mp4/webm 都不支持）');
  const stream = opts.canvas.captureStream(30);
  let hasAudio = false;
  if (opts.audioStream) {
    for (const track of opts.audioStream.getAudioTracks()) {
      stream.addTrack(track);
      hasAudio = true;
    }
  }
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  let raf = 0;
  const startedAt = performance.now();
  const totalMs = opts.durationSec * 1000;
  const loop = (now: number) => {
    opts.renderer.draw(now);
    opts.onProgress(Math.min(1, (now - startedAt) / totalMs));
    if (now - startedAt < totalMs && !opts.signal.aborted) raf = requestAnimationFrame(loop);
  };
  opts.renderer.draw(performance.now());
  recorder.start(250);
  raf = requestAnimationFrame(loop);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, totalMs);
      opts.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('已取消导出'));
      }, { once: true });
    });
  } finally {
    cancelAnimationFrame(raf);
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    for (const track of stream.getVideoTracks()) track.stop();
    // 音频轨是播放器自己的，只摘下不 stop，免得把播放掐了。
  }
  if (opts.signal.aborted) throw new Error('已取消导出');
  const blob = new Blob(chunks, { type: mime });
  if (!blob.size) throw new Error('录制结果为空，导出失败');
  return { blob, mime, ext: exportExtForMime(mime), hasAudio };
}
