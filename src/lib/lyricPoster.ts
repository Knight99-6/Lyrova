// 歌词海报 + 复制一句（captain 批准队列第 1 批）：
// 全屏当前句 + 封面 + 歌名歌手，离屏 canvas 画成竖版
// 海报 PNG，可保存到下载目录、复制图片到剪贴板；复制
// 一句走同一份文案格式。剪贴板在 WebView2 里可能被拒
// （权限/不支持 ClipboardItem），失败如实回错误文案，
// 界面明说并给出保存 PNG 的退路，不假装成功。
// 海报带当前装饰真版绘制：与全屏/导出共用 decorDraw 的
// DecorRenderer 定格一帧（素心空集不画），密度倍率同全屏。
import { DecorRenderer } from './decorDraw.js';
import type { FsDecorSet } from './fullscreenLayout.js';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1350;

// 复制一句的文案：歌词一行 + 出处一行。
export function formatLyricShare(line: string, name: string, artist: string): string {
  const text = line.trim();
  const from = [name.trim() ? `《${name.trim()}》` : '', artist.trim()]
    .filter(Boolean).join(' ');
  return from ? `${text}\n—— ${from}` : text;
}

export function posterFilename(artist: string, name: string): string {
  const clean = (s: string) => s.replace(/[<>:\"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim();
  const base = [clean(artist), clean(name)].filter(Boolean).join(' - ') || 'Lyrova';
  return `${base} 歌词海报.png`;
}

// 按实测字宽折行（measure 由调用方按当前字体提供）：
// 逐字累加超宽就断行，长英文词不断词内（整词超宽时
// 仍逐字断，保证不溢出海报）。
export function wrapTextByMeasure(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const ch of text.trim()) {
    if (ch === '\n') {
      if (cur) lines.push(cur);
      cur = '';
      continue;
    }
    if (cur && measure(cur + ch) > maxWidth) {
      lines.push(cur.trimEnd());
      cur = ch === ' ' ? '' : ch;
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines.length ? lines : [''];
}

// 海报封面取图（captain 截图封面没带上只剩占位音符）：
// 封面地址是 sidecar 代理（/api/cover，带 ACAO 头）。此前
// 直接 new Image + crossOrigin 加载同一地址，但页面里封面
// 先以无 CORS 模式加载过并进了缓存，浏览器对同 URL 的
// CORS 请求可能命中非 CORS 缓存条目直接报错，图明明能显
// 示却带不进 canvas。改走 fetch 取 blob 再转 objectURL
// 加载：blob 图同源、canvas 不污染；fetch 失败重试一次
// （带 retry 参数绕缓存），仍失败退回 crossOrigin 直载，
// 三条路都失败把原因抛出去界面明说，不静默占位。
export interface PosterCoverIo {
  fetchBlob: (url: string) => Promise<Blob>;
  imageFromBlob: (blob: Blob) => Promise<{ img: CanvasImageSource; cleanup: () => void }>;
  imageFromUrl: (url: string) => Promise<CanvasImageSource>;
}

export function posterCoverRetryUrl(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  const base = url.split('&retry=')[0].split('?retry=')[0];
  return `${base}${base.includes('?') ? '&' : '?'}retry=${attempt}`;
}

export async function loadPosterCover(
  url: string,
  io: PosterCoverIo = defaultPosterCoverIo,
): Promise<{ img: CanvasImageSource; cleanup: () => void }> {
  const reasons: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const blob = await io.fetchBlob(posterCoverRetryUrl(url, attempt));
      return await io.imageFromBlob(blob);
    } catch (e) {
      reasons.push(e instanceof Error ? e.message : '取图失败');
    }
  }
  try {
    const img = await io.imageFromUrl(url);
    return { img, cleanup: () => undefined };
  } catch (e) {
    reasons.push(e instanceof Error ? e.message : '直载失败');
  }
  throw new Error(`封面取图失败（${reasons[0]}）`);
}

const defaultPosterCoverIo: PosterCoverIo = {
  fetchBlob: async (url) => {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`封面代理 HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (!blob.size) throw new Error('封面代理返回空图');
    return blob;
  },
  imageFromBlob: (blob) => new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, cleanup: () => URL.revokeObjectURL(objectUrl) });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('封面图解码失败'));
    };
    img.src = objectUrl;
  }),
  imageFromUrl: (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('封面直载失败'));
    img.src = url;
  }),
};

export interface PosterOptions {
  line: string;
  translation?: string;
  name: string;
  artist: string;
  album?: string;
  cover: CanvasImageSource | null; // 加载失败传 null，画占位
  primary: string; // 封面主色 rgb(...)
  dark: string;
  accent: string; // 当前版式高亮色
  fontFamily: string;
  decor?: FsDecorSet; // 当前全屏装饰（多选叠加，空集/缺省=素心不画）
  decorScale?: number; // 装饰密度倍率（同全屏疏/正常/密），缺省 1
  decorTimeSec?: number; // 装饰定格时刻秒，缺省取粒子已展开的一帧
}

function roundRectPath(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 画海报到给定 canvas（尺寸固定 1080×1350 竖版，分享图
// 常用比例）。封面居中大图、当前句大字、歌名歌手落款。
export function drawLyricPoster(canvas: HTMLCanvasElement, opts: PosterOptions): void {
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 不可用，生成不了海报');
  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;

  const grad = ctx.createLinearGradient(0, 0, W * 0.4, H);
  grad.addColorStop(0, opts.primary);
  grad.addColorStop(1, opts.dark);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // 柔光圆点缀（跟版式高亮色，不抢歌词）。
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = opts.accent;
  ctx.beginPath(); ctx.arc(W * 0.88, H * 0.1, 260, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 0.1;
  ctx.beginPath(); ctx.arc(W * 0.06, H * 0.86, 320, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // 当前装饰真版定格一帧：叠在背景上、封面/歌词之下，
  // 与全屏层序一致（装饰不盖字）。time 取 2.4 秒让涟漪/
  // 星轨/气泡等已展开成形，dt 一帧步进不跳位。
  if (opts.decor?.length) {
    new DecorRenderer(opts.decor, opts.decorScale ?? 1)
      .draw(ctx, W, H, 16.7, opts.decorTimeSec ?? 2.4);
  }
  // 底部压暗，保证落款可读。
  const shade = ctx.createLinearGradient(0, H * 0.55, 0, H);
  shade.addColorStop(0, 'rgba(5,6,14,0)');
  shade.addColorStop(1, 'rgba(5,6,14,0.55)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  // 封面：居中圆角大图 + 投影；无封面画 ♪ 占位。
  const coverSize = 620;
  const coverX = (W - coverSize) / 2;
  const coverY = 72;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 18;
  roundRectPath(ctx, coverX, coverY, coverSize, coverSize, 28);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRectPath(ctx, coverX, coverY, coverSize, coverSize, 28);
  ctx.clip();
  if (opts.cover) {
    ctx.drawImage(opts.cover, coverX, coverY, coverSize, coverSize);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = `240px ${opts.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('♪', W / 2, coverY + coverSize / 2);
  }
  ctx.restore();

  // 当前句：字号从大到小试到 3 行内放得下。
  const maxTextWidth = W - 160;
  let fontPx = 68;
  let wrapped: string[] = [];
  for (; fontPx >= 40; fontPx -= 4) {
    ctx.font = `700 ${fontPx}px ${opts.fontFamily}`;
    wrapped = wrapTextByMeasure(opts.line, maxTextWidth, (s) => ctx.measureText(s).width);
    if (wrapped.length <= 3) break;
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const lineHeight = fontPx * 1.45;
  let y = coverY + coverSize + 56;
  const rows = wrapped.slice(0, 3);
  if (wrapped.length > 3) rows[2] = `${rows[2]}…`;
  for (const row of rows) {
    ctx.fillText(row, W / 2, y);
    y += lineHeight;
  }
  if (opts.translation?.trim()) {
    ctx.font = `400 34px ${opts.fontFamily}`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    const transAll = wrapTextByMeasure(
      opts.translation.trim(), maxTextWidth, (s) => ctx.measureText(s).width,
    );
    const trans = transAll.length > 1 ? `${transAll[0]}…` : transAll[0];
    y += 6;
    ctx.fillText(trans, W / 2, y);
    y += 48;
  }

  // 落款：分隔线 + 歌名 / 歌手·专辑 + Lyrova 标记。
  const footY = H - 168;
  ctx.save();
  ctx.strokeStyle = opts.accent;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 44, footY - 34);
  ctx.lineTo(W / 2 + 44, footY - 34);
  ctx.stroke();
  ctx.restore();
  // 落款长歌名/长歌手名缩字号放得下，不溢出海报。
  const fitFont = (text: string, weight: number, startPx: number, minPx: number) => {
    let px = startPx;
    ctx.font = `${weight} ${px}px ${opts.fontFamily}`;
    while (px > minPx && ctx.measureText(text).width > maxTextWidth) {
      px -= 2;
      ctx.font = `${weight} ${px}px ${opts.fontFamily}`;
    }
  };
  ctx.fillStyle = '#ffffff';
  fitFont(opts.name || '未知歌曲', 700, 46, 28);
  ctx.fillText(opts.name || '未知歌曲', W / 2, footY);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  const sub = [opts.artist, opts.album].filter(Boolean).join(' · ');
  if (sub) {
    fitFont(sub, 400, 36, 24);
    ctx.fillText(sub, W / 2, footY + 64);
  }
  ctx.font = `400 28px ${opts.fontFamily}`;
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.textAlign = 'right';
  ctx.fillText('♪ Lyrova', W - 56, H - 64);
}

export interface ClipboardResult {
  ok: boolean;
  error?: string;
}

// 复制文本：优先 Clipboard API，失败退 textarea+execCommand
// （WebView2 旧路径），两条都失败如实回原因。
export async function copyTextToClipboard(text: string): Promise<ClipboardResult> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    }
    throw new Error('当前环境不支持剪贴板 API');
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const done = document.execCommand('copy');
      ta.remove();
      if (done) return { ok: true };
      throw new Error('execCommand 复制被拒绝');
    } catch {
      return {
        ok: false,
        error: e instanceof Error ? e.message : '复制失败',
      };
    }
  }
}

// 复制 PNG 图片：需要 ClipboardItem，WebView2 版本/权限
// 不满足时抛错，这里转成明说文案。
export async function copyPngToClipboard(blob: Blob): Promise<ClipboardResult> {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      return { ok: false, error: '当前环境不支持复制图片到剪贴板' };
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : '复制图片失败',
    };
  }
}
