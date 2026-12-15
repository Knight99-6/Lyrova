// 导出歌词视频（captain 批准）：全屏界面是 DOM，浏览器没有
// 通用 DOM 录制 API，所以导出时用离屏 canvas 按当前版式/
// 装饰/背景/歌词逐帧重绘，再 canvas.captureStream +
// MediaRecorder 录制，音频轨从播放器 audio 元素抓流混入。
// 新版式与透视四版按原算法重绘（透视与全屏共用
// lib/perspective 同一份绘制）；其余旧版式降级居中逐字
// （界面会明说，不假装录到了原版式）。WebView2 不支持
// MediaRecorder/captureStream 时如实报错，不出假文件。
import {
  FS_NEW_LAYOUTS, FS_PERSPECTIVE_LAYOUTS, fsCharCells, fsLongestChar, fsNewLayoutFontPx,
  fsNewLayoutPositions,
} from './fullscreenLayout.js';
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
// 旧版式导出降级说明（界面与完成提示共用，不冒充原版式）。
export function exportLayoutNote(layout: FsLayout): string {
  return FS_NEW_LAYOUTS.includes(layout) || FS_PERSPECTIVE_LAYOUTS.includes(layout)
    ? '按当前版式重绘录制'
    : '旧版式导出降级为居中逐字版（与全屏原版式不完全一致）';
}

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
  bgImage?: CanvasImageSource | null; // 自定义背景图/视频帧/封面
  bgOpacity: number; // 0–1，透桌面在视频里只能落成深底
}

const BG_GRADIENTS: Partial<Record<FsLayout, [string, string]>> = {
  wordsea: ['#1b1838', '#100e26'],
  lightriver: ['#061426', '#030b18'],
  bubble: ['#16222f', '#0d1620'],
  scatter: ['#0a1226', '#05070f'],
  starletter: ['#141a36', '#0a0e22'],
  rainpoem: ['#12202e', '#0a141f'],
  fallflower: ['#241428', '#120a18'],
  deepspace: ['#1c2448', '#05070f'],
  starcluster: ['#262052', '#070818'],
  twilightrise: ['#3a2040', '#0d0814'],
  tidedust: ['#14303e', '#050d12'],
  neonblinds: ['#0c1022', '#121126'],
  prism: ['#0c0d1c', '#0b0918'],
  shadowduet: ['#0e1024', '#12102a'],
  karaoke: ['#3a2a14', '#070503'],
  minimal: ['#0a0a0e', '#050507'],
};

export class LyricVideoRenderer {
  private decorRenderer: DecorRenderer;
  private lastNow = 0;
  private startNow = 0;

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
    this.drawBackground(ctx, W, H);
    if (!this.startNow) this.startNow = now;
    this.decorRenderer.draw(ctx, W, H, Math.min(50, dt * 1000), (now - this.startNow) / 1000);
    const idx = activeLineIndex(this.opts.lines, tMs);
    const line = idx >= 0 ? this.opts.lines[idx] : this.opts.lines[0];
    const prev = idx > 0 ? this.opts.lines[idx - 1] : undefined;
    const next = idx >= 0 ? this.opts.lines[idx + 1] : this.opts.lines[1];
    if (line) {
      if (FS_PERSPECTIVE_LAYOUTS.includes(this.opts.layout)) {
        // 透视真绘制：与全屏同一份 drawPerspectiveScene，
        // 星尘/投影/转正/软限位/暮光不提前淡出全一致。
        drawPerspectiveScene(ctx, W, H, {
          layout: this.opts.layout, prevLine: prev, line, nextLine: next,
          lineIndex: Math.max(0, idx), tMs, nowSec: now / 1000,
          accent: this.opts.accentColor, body: this.opts.bodyColor,
          fontFamily: this.opts.fontFamily,
        });
      } else if (FS_NEW_LAYOUTS.includes(this.opts.layout)) {
        this.drawNewLayout(ctx, W, H, line, prev, next, Math.max(0, idx), tMs);
      } else {
        this.drawCentered(ctx, W, H, line, next, tMs);
      }
      this.drawSub(ctx, W, H, line);
    } else {
      ctx.fillStyle = this.opts.bodyColor;
      ctx.font = `${Math.round(H * 0.04)}px ${this.opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText('这首歌没有歌词', W / 2, H / 2);
    }
    // 歌名/歌手小字落款，方便分享时知道是什么歌。
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = `${Math.round(H * 0.026)}px ${this.opts.fontFamily}`;
    ctx.fillText(this.opts.title, W * 0.045, H * 0.945);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = `${Math.round(H * 0.021)}px ${this.opts.fontFamily}`;
    ctx.fillText(this.opts.artist, W * 0.045, H * 0.978);
  }

  private drawBackground(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const [c1, c2] = BG_GRADIENTS[this.opts.layout] ?? ['#232842', '#10121e'];
    const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const img = this.opts.bgImage;
    if (img && this.opts.bgOpacity > 0) {
      const iw = (img as HTMLImageElement).naturalWidth || (img as HTMLVideoElement).videoWidth || W;
      const ih = (img as HTMLImageElement).naturalHeight || (img as HTMLVideoElement).videoHeight || H;
      if (iw > 0 && ih > 0) {
        const scale = Math.max(W / iw, H / ih);
        ctx.save();
        ctx.globalAlpha = Math.min(1, this.opts.bgOpacity);
        ctx.drawImage(img, (W - iw * scale) / 2, (H - ih * scale) / 2, iw * scale, ih * scale);
        ctx.restore();
        ctx.fillStyle = 'rgba(5,6,12,0.42)';
        ctx.fillRect(0, 0, W, H);
      }
    }
  }

  private drawNewLayout(
    ctx: CanvasRenderingContext2D, W: number, H: number,
    line: LyricLine, prev: LyricLine | undefined, next: LyricLine | undefined,
    lineIndex: number, tMs: number,
  ) {
    const layout = this.opts.layout;
    // 巨字水印：最久字 screen 融进背景，与全屏一致。
    if (this.opts.watermark > 0) {
      const ch = fsLongestChar(line);
      if (ch) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = this.opts.watermark / 100;
        ctx.fillStyle = this.opts.accentColor;
        ctx.font = `${Math.round(H * 0.78)}px ${this.opts.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ch, W / 2, H * 0.47);
        ctx.restore();
      }
    }
    const drawLine = (ln: LyricLine, idx: number, alpha: number, ghost: boolean) => {
      const cells = fsCharCells(ln);
      const pos = fsNewLayoutPositions(layout, ln, idx);
      const base = fsNewLayoutFontPx(cells.length) * (H / 720) * (W < H ? 0.92 : 1.15);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      cells.forEach((cell, i) => {
        const pt = pos[i];
        if (!pt) return;
        const state = ghost ? 'sung' : tMs >= cell.end ? 'sung' : tMs >= cell.start ? 'active' : 'wait';
        ctx.save();
        ctx.globalAlpha = alpha * (state === 'wait' ? 0.34 : 1);
        ctx.translate(pt.x / 100 * W, pt.y / 100 * H + (state === 'wait' && layout === 'rainpoem' ? -H * 0.06 : 0));
        ctx.rotate(pt.rot * Math.PI / 180);
        const scale = pt.scale * (state === 'active' ? 1.14 : 1);
        ctx.font = `${Math.round(base * scale)}px ${this.opts.fontFamily}`;
        ctx.fillStyle = state === 'active' ? this.opts.accentColor : this.opts.bodyColor;
        ctx.fillText(cell.ch, 0, 0);
        ctx.restore();
      });
    };
    if (prev) drawLine(prev, lineIndex - 1, 0.16, true);
    drawLine(line, lineIndex, 1, false);
    if (next) {
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.font = `${Math.round(H * 0.03)}px ${this.opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText(next.text, W / 2, H * 0.88);
    }
  }

  // 旧版式降级：居中逐字（当前字高亮放大、已唱正文色、未唱淡），
  // 下一句小字。长句按宽度折行。
  private drawCentered(
    ctx: CanvasRenderingContext2D, W: number, H: number,
    line: LyricLine, next: LyricLine | undefined, tMs: number,
  ) {
    const cells = fsCharCells(line);
    const fontPx = Math.min(H * 0.085, (W * 0.86) / Math.max(6, Math.min(cells.length, 16)));
    ctx.textBaseline = 'middle';
    // 按每行最多容纳字数折行，逐行居中。
    const perRow = Math.max(4, Math.floor((W * 0.86) / fontPx));
    const rows: typeof cells[] = [];
    for (let i = 0; i < cells.length; i += perRow) rows.push(cells.slice(i, i + perRow));
    rows.forEach((row, ri) => {
      const y = H * 0.46 + (ri - (rows.length - 1) / 2) * fontPx * 1.45;
      row.forEach((cell, ci) => {
        const x = W / 2 + (ci - (row.length - 1) / 2) * fontPx;
        const state = tMs >= cell.end ? 'sung' : tMs >= cell.start ? 'active' : 'wait';
        ctx.save();
        ctx.globalAlpha = state === 'wait' ? 0.38 : 1;
        ctx.font = `${Math.round(fontPx * (state === 'active' ? 1.16 : 1))}px ${this.opts.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = state === 'active' ? this.opts.accentColor : this.opts.bodyColor;
        ctx.fillText(cell.ch, x, y);
        ctx.restore();
      });
    });
    if (next) {
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.font = `${Math.round(H * 0.032)}px ${this.opts.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText(next.text, W / 2, H * 0.68);
    }
  }

  private drawSub(ctx: CanvasRenderingContext2D, W: number, H: number, line: LyricLine) {
    const subs = [
      this.opts.showRoma ? line.roma : '',
      this.opts.showTranslation ? line.translation : '',
    ].filter(Boolean) as string[];
    ctx.textAlign = 'center';
    subs.forEach((s, i) => {
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.font = `${Math.round(H * 0.028)}px ${this.opts.fontFamily}`;
      ctx.fillText(s, W / 2, H * (0.8 + i * 0.045));
    });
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
