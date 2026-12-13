import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { api } from '../lib/api';
import { extractCoverColors } from '../lib/color';
import type { CoverColors } from '../lib/color';
import { DL_COLOR_SWATCHES, DL_DEFAULT_STYLE, DL_HIGHLIGHT_SWATCHES, fsCustomColors, dlFontFamily, dlSpectrumHeight } from '../lib/desktopLyricStyle';
import { FS_DECORS, toggleFsDecor, FS_LAYOUTS, FS_LAYOUT_DEFAULT_COLORS, fsCharFillFrac, fsDisplayColors, fsFillClip, fsFillClipPx, fsKeywordChar, fsLineSungFrac, fsScatterPos, fsLineSungWidthPx, fsThemeAccent, fsVerticalFontVh } from '../lib/fullscreenLayout';
import type { FsLayout } from '../lib/fullscreenLayout';
import { activeLineIndex, activeWordIndex, verticalTranslationChars } from '../lib/lyrics';
import type { LyricLine } from '../lib/lyrics';
import { usePlayer } from '../lib/player';
import { normalizeQuality, qualityLabel } from '../lib/quality';
import { pressHandlers } from '../lib/pressAction';
import type { QualityOption } from '../lib/types';
import FullscreenDecor from './FullscreenDecor';
import PlayPauseButton, { RepeatIcon, ShuffleIcon } from './PlayPauseButton';
import VolumeControl from './VolumeControl';
import QueuePanel from './QueuePanel';
import ProgressBar from './ProgressBar';

// 全屏歌词版式（captain 定版，效果图 57–63 七版 +
// 172 字海漫游 / 173 光河逐字 / 181 和声气泡）：
// 57 氛围 / 58 双行大字 / 59 粒子 / 60 唱片 / 61 竖排（64 优化）/
// 62 卡拉OK / 63 极简。版式右上「版式」菜单切换存设置；
// 现有功能（收起/译/音质/收藏/控制/进度/点行跳转/翻译罗马音）
// 各版全保留。平滑填充双层 clip+mask 羽化，不用
// background-clip:text 防毛刺；律动伪频谱暂停衰减；
// 粒子 canvas 暂停/隐藏停。双色同桌面歌词机制：默认双色
// 保持各版定版配色，改色立即跟随。

const BadgeMoon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M19.5 15.5 A8.5 8.5 0 1 1 8.5 4.5 A6.8 6.8 0 1 0 19.5 15.5 Z" fill="currentColor" />
    <path d="M19 2 L19.7 4.3 L22 5 L19.7 5.7 L19 8 L18.3 5.7 L16 5 L18.3 4.3 Z" fill="currentColor" />
  </svg>
);

interface Palette { accent: string; body: string; theme: string }

// 未自定义时用当前版式定版代表色，自定义后跟随自定义色；
// 圆点/色板与歌词实际颜色同一来源，不再都显示默认蓝。
function usePalette(layout: FsLayout): Palette {
  const p = usePlayer();
  const custom = fsCustomColors(p.fullscreenLyricStyle);
  const display = fsDisplayColors(layout, p.fullscreenLyricStyle, custom);
  return {
    accent: display.highlight,
    body: display.body,
    theme: fsThemeAccent(layout, p.fullscreenLyricStyle, custom),
  };
}

// 平滑填充一行：底层未唱色，顶层强调色同文绝对定位，
// clip+mask 羽化扫过。active 才填充，其余纯色。
function SmoothLine({ line, tMs, active, palette, className, onClick, sub }: {
  line: LyricLine; tMs: number; active: boolean; palette: Palette;
  className?: string; onClick?: () => void; sub?: ReactNode;
}) {
  const words = line.words.length ? line.words : [{ start: line.start, end: line.end, text: line.text }];
  // 实测词宽像素填充：填充边按逐字时间戳落在唱到的字上。
  // 旧算法字数比例×整列容器宽，短句填充边跑到字前面
  // （captain 实报氛围/粒子/唱片/极简不覆盖到唱处）。
  const baseRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState<number[] | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    const base = baseRef.current;
    if (!base) return;
    const spans = [...base.querySelectorAll<HTMLElement>('[data-fs-word]')];
    if (spans.length !== words.length) return;
    // 折行时横向 clip 对不上多行，回退字数比例。
    if (spans.some((s) => Math.abs(s.offsetTop - spans[0].offsetTop) > 2)) {
      setWidths((prev) => (prev === null ? prev : null));
      return;
    }
    const next = spans.map((s, i) => {
      const end = i + 1 < spans.length ? spans[i + 1].offsetLeft : s.offsetLeft + s.offsetWidth;
      return Math.max(0, end - s.offsetLeft);
    });
    setWidths((prev) => (
      prev && prev.length === next.length && prev.every((w, i) => Math.abs(w - next[i]) < 0.5) ? prev : next
    ));
  });
  const clip = active && widths
    ? fsFillClipPx(fsLineSungWidthPx(tMs, { ...line, words }, widths))
    : fsFillClip(active ? fsLineSungFrac(tMs, line) : 0, 'x');
  const overlayStyle = {
    color: palette.accent,
    clipPath: clip.clipPath,
    WebkitMaskImage: clip.maskImage,
    maskImage: clip.maskImage,
  } as CSSProperties;
  return (
    <div className={`fs-smooth ${active ? 'active' : ''} ${className ?? ''}`} onClick={onClick}>
      <div className="fs-smooth-inner">
        <div ref={baseRef} className="fs-smooth-base" style={active ? { color: palette.body } : undefined}>
          {words.map((w, j) => <span key={j} data-fs-word="1">{w.text}</span>)}
        </div>
        {active && (
          <div className="fs-smooth-top" style={overlayStyle} aria-hidden="true">
            {words.map((w, j) => <span key={j}>{w.text}</span>)}
          </div>
        )}
      </div>
      {sub}
    </div>
  );
}


// 284 漫天星词一行：句内关键词（浮生若梦同启发式）放大，
// 冰蓝逐字填充（顶层同文 clip 羽化，无阴影）。
function ScatterLine({ line, tMs, active, palette, onClick, sub }: {
  line: LyricLine; tMs: number; active: boolean; palette: Palette;
  onClick?: () => void; sub?: ReactNode;
}) {
  const key = fsKeywordChar(line.text);
  let keyUsed = false;
  const renderText = () => [...line.text].map((c, i) => {
    const isKey = !keyUsed && c === key;
    if (isKey) keyUsed = true;
    return <span key={i} className={isKey ? 'fs-scatter-key' : undefined}>{c}</span>;
  });
  const clip = fsFillClip(active ? fsLineSungFrac(tMs, line) : 0, 'x');
  return (
    <div className="fs-smooth fs-scatter-text" onClick={onClick}>
      <div className="fs-smooth-inner">
        <div className="fs-smooth-base" style={{ color: palette.body }}>{renderText()}</div>
        {active && (
          <div
            className="fs-smooth-top"
            style={{
              color: palette.accent, clipPath: clip.clipPath,
              WebkitMaskImage: clip.maskImage, maskImage: clip.maskImage,
            } as CSSProperties}
            aria-hidden="true"
          >{(() => { keyUsed = false; return renderText(); })()}</div>
        )}
      </div>
      {sub}
    </div>
  );
}

// 伪频谱律动条：无真实频谱源，包络+正弦伪随机；暂停衰减。
function Spectrum({ playing, palette }: { playing: boolean; palette: Palette }) {
  const [now, setNow] = useState(() => performance.now());
  const ampRef = useRef(0.12);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - last < 50) return;
      last = t;
      ampRef.current += ((playing ? 0.95 : 0.1) - ampRef.current) * 0.08;
      setNow(t);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const count = 36;
  return (
    <div className="fs-spectrum fs-chrome" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        const h = dlSpectrumHeight(i, count, now, ampRef.current, 0);
        // 律动跟主题色渐变，不再写死粉色相。
        const color = `color-mix(in srgb, ${palette.theme} ${55 + Math.round((i / count) * 45)}%, #ffffff)`;
        return <span key={i} style={{ height: `${Math.max(8, h * 100)}%`, background: color }} />;
      })}
    </div>
  );
}

// 樱花瓣粒子 canvas：飘落旋转；暂停停 rAF（留静止帧），
// 页面隐藏停，卸载清理。
function Petals({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w; canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);
    const petals = Array.from({ length: 30 }, () => ({
      x: Math.random(), y: Math.random(), s: 5 + Math.random() * 8,
      vy: 0.012 + Math.random() * 0.02, sway: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 0.02,
      a: 0.25 + Math.random() * 0.5,
    }));
    let last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(50, t - last);
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (const pt of petals) {
        pt.y += pt.vy * dt / 16.7 / 60;
        pt.sway += 0.01 * dt / 16.7;
        pt.rot += pt.vr * dt / 16.7;
        if (pt.y > 1.05) { pt.y = -0.05; pt.x = Math.random(); }
        const x = (pt.x + Math.sin(pt.sway) * 0.012) * w;
        const y = pt.y * h;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(pt.rot);
        ctx.fillStyle = `rgba(247, 168, 197, ${pt.a})`;
        ctx.beginPath();
        ctx.moveTo(0, -pt.s);
        ctx.bezierCurveTo(pt.s * 0.9, -pt.s * 0.3, pt.s * 0.7, pt.s * 0.8, 0, pt.s);
        ctx.bezierCurveTo(-pt.s * 0.7, pt.s * 0.8, -pt.s * 0.9, -pt.s * 0.3, 0, -pt.s);
        ctx.fill();
        ctx.restore();
      }
    };
    const loop = (t: number) => {
      if (!document.hidden) draw(t);
      raf = requestAnimationFrame(loop);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [playing]);
  return <canvas ref={ref} className="fs-petals" aria-hidden="true" />;
}

// 银粉尘埃 canvas（64 竖排优化）：细银点缓落闪烁；暂停停
// rAF 留静止帧，页面隐藏停，卸载清理。同 Petals 节奏。
function SilverDust({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w; canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);
    const dust = Array.from({ length: 42 }, () => ({
      x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 1.8,
      vy: 0.008 + Math.random() * 0.016, sway: Math.random() * Math.PI * 2,
      tw: Math.random() * Math.PI * 2, a: 0.25 + Math.random() * 0.55,
    }));
    let last = performance.now();
    const draw = (t: number) => {
      const dt = Math.min(50, t - last);
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (const d of dust) {
        d.y += d.vy * dt / 16.7 / 60;
        d.sway += 0.008 * dt / 16.7;
        d.tw += 0.05 * dt / 16.7;
        if (d.y > 1.03) { d.y = -0.03; d.x = Math.random(); }
        const x = (d.x + Math.sin(d.sway) * 0.01) * w;
        const y = d.y * h;
        const alpha = d.a * (0.55 + 0.45 * Math.sin(d.tw));
        ctx.beginPath();
        ctx.arc(x, y, d.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(214, 232, 255, ${alpha.toFixed(3)})`;
        ctx.fill();
      }
    };
    const loop = (t: number) => {
      if (!document.hidden) draw(t);
      raf = requestAnimationFrame(loop);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [playing]);
  return <canvas ref={ref} className="fs-dust" aria-hidden="true" />;
}

// 全屏顶栏按钮全集与默认留在顶栏的常用项（其余进「更多」）。
const FS_TOPBAR_IDS = ['volume', 'desktopLyric', 'queue', 'layout', 'colors', 'fontSize', 'spacing', 'opacity', 'decor', 'bg', 'pos', 'window', 'songMemory', 'minimize', 'hideChrome', 'translation', 'roma', 'transSize', 'quality'];
const FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'colors', 'quality'];

export default function FullscreenPlayer() {
  const p = usePlayer();
  const layout = p.fullscreenLayout;
  const palette = usePalette(layout);
  const [colors, setColors] = useState<CoverColors>({ primary: 'rgb(38,42,58)', dark: 'rgb(16,18,28)', light: 'rgb(120,124,150)' });
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [allQualities, setAllQualities] = useState<QualityOption[]>([]);
  const [coverSrc, setCoverSrc] = useState('');
  const [coverRetry, setCoverRetry] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  // 字体颜色入口：正文/高亮双色圆点，与桌面歌词同一设置同步。
  const [colorOpen, setColorOpen] = useState<'body' | 'highlight' | null>(null);
  // 背景透明度入口：顶栏滑杆，只透背景氛围层，文字保持可读。
  const [opacityOpen, setOpacityOpen] = useState(false);
  // 控件手动隐藏（captain：不要主动隐藏）：点顶栏「隐藏组件」
  // 才隐藏顶栏/封面列/底栏/律动开关，只剩歌词；隐藏后右下
  // 留「显示组件」小入口恢复。静止/移动鼠标都不自动淡出。
  const [chromeHidden, setChromeHidden] = useState(false);
  // 装饰/位置菜单（顶栏入口，互斥）。
  const [decorOpen, setDecorOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [fsBgUrl, setFsBgUrl] = useState('');
  const [bgMsg, setBgMsg] = useState('');
  const [posOpen, setPosOpen] = useState(false);
  // 播放列表入口（顶栏 ☰，与播放栏同一队列面板）：与其它
  // 顶栏菜单互斥，隐藏组件/收起全屏时一并关，不留悬空面板。
  const [queueOpen, setQueueOpen] = useState(false);
  // 顶栏自定义：默认只留常用（音量/词/列表/版式/双色/音质），
  // 其余收进「更多」；勾选存设置 fullscreen_topbar_pinned。
  const [moreOpen, setMoreOpen] = useState(false);
  const [pinned, setPinned] = useState<string[]>(FS_TOPBAR_DEFAULT_PINNED);
  useEffect(() => {
    let alive = true;
    void api.settings().then((st) => {
      if (!alive) return;
      const raw = st.fullscreen_topbar_pinned;
      if (typeof raw === 'string' && raw) {
        const ids = raw.split(',').filter((id) => FS_TOPBAR_IDS.includes(id));
        if (ids.length) setPinned(ids);
      }
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const savePinned = (next: string[]) => {
    setPinned(next);
    void api.saveSettings({ fullscreen_topbar_pinned: next.join(',') }).catch(() => undefined);
  };
  const togglePinned = (id: string) => savePinned(
    pinned.includes(id) ? pinned.filter((x) => x !== id) : [...pinned, id],
  );
  const resetPinned = () => savePinned(FS_TOPBAR_DEFAULT_PINNED);
  const closeMenus = (keepMore = false) => { setMenuOpen(false); setColorOpen(null); setOpacityOpen(false); setDecorOpen(false); setPosOpen(false); setBgOpen(false); setQueueOpen(false); if (!keepMore) setMoreOpen(false); };
  // 「显示组件」按钮自动隐藏：控件隐藏后静止 3 秒淡出，
  // 鼠标移动唤醒淡入（captain 定版；控件本身仍手动隐藏）。
  const [restoreVisible, setRestoreVisible] = useState(true);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeRestore = () => {
    setRestoreVisible(true);
    if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    restoreTimerRef.current = setTimeout(() => setRestoreVisible(false), 3000);
  };
  useEffect(() => {
    if (chromeHidden) wakeRestore();
    else if (restoreTimerRef.current) clearTimeout(restoreTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chromeHidden]);
  useEffect(() => {
    if (p.fullscreen) setChromeHidden(false);
    // 进出歌词页把所有菜单关干净：组件常驻挂载（退出只
    // return null），菜单开着时点「收起」/Esc 退出，状态
    // 还留着，再进来全屏 overlay 盖住控制区，首次点上下
    // 首只关菜单不切歌（captain 实报首次点击失灵）。
    closeMenus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fullscreen]);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  // 平滑填充时钟：rAF 每帧直读 audio.currentTime（getMediaTimeMs），
  // 不用墙钟插值——旧插值在 Hi-Res 卡顿时 audio 时间冻结、
  // 墙钟继续跑，锚点偏差 0.4s 才纠偏，填充抢跑覆盖完
  // （captain 实报）。直读则暂停/卡顿/seek 全同步冻结或跳变。
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!p.fullscreen) return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - last < 33) return;
      last = t;
      setTick(t);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p.fullscreen]);

  void tick;
  const tMs = p.getMediaTimeMs();

  useEffect(() => {
    setCoverRetry(0);
    if (!p.current?.cover) {
      setCoverSrc('');
      return;
    }
    let alive = true;
    void api.coverUrl(p.current.cover).then((u) => {
      if (!alive) return;
      setCoverSrc(u);
      void extractCoverColors(u).then((c) => { if (alive) setColors(c); });
    });
    return () => { alive = false; };
  }, [p.current?.cover]);

  // 封面加载失败重试 2 次，仍失败清掉显占位，不留破图。
  const onCoverError = () => {
    if (coverRetry >= 2) { setCoverSrc(''); return; }
    const next = coverRetry + 1;
    setCoverRetry(next);
    window.setTimeout(() => {
      setCoverSrc((u) => (u ? `${u.split('&retry=')[0]}&retry=${next}` : u));
    }, 600 * next);
  };

  useEffect(() => {
    if (!p.fullscreenBgEnabled || !p.fullscreenBgType) { setFsBgUrl(''); return; }
    let alive = true;
    void api.fullscreenBackgroundUrl(p.fullscreenBgTick, p.fullscreenBgFile).then((u) => { if (alive) setFsBgUrl(u); });
    return () => { alive = false; };
  }, [p.fullscreenBgEnabled, p.fullscreenBgType, p.fullscreenBgTick, p.fullscreenBgFile]);

  useEffect(() => {
    // 档位下拉列全档位表（all），理由同前：available 会藏档位。
    void api.qualities().then((q) => { setQualities(q.all); setAllQualities(q.all); }).catch(() => undefined);
  }, []);

  const lines = p.lyric?.lines ?? [];
  const activeIdx = activeLineIndex(lines, tMs);
  const resolvedOpt = allQualities.find((q) => q.value === p.qualityResolved);
  const qualityText = !p.qualityResolved ? '' : qualityLabel(p.qualityResolved);
  const selectedQuality = normalizeQuality(p.quality);
  const qualityOptions = qualities.some((q) => q.value === selectedQuality) || selectedQuality === 'auto'
    ? qualities
    : [...qualities, allQualities.find((q) => q.value === selectedQuality) ?? { value: selectedQuality, label: selectedQuality, format: '' }];

  const columnLayout = layout === 'ambience' || layout === 'petals' || layout === 'vinyl' || layout === 'minimal';
  useEffect(() => {
    if (!columnLayout || activeIdx < 0) return;
    lineRefs.current.get(activeIdx)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeIdx, columnLayout, layout]);

  if (!p.fullscreen || !p.current) return null;
  const song = p.current;
  const fav = p.favorites.has(song.id);
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : undefined;
  const nextLine = activeIdx >= 0 ? lines[activeIdx + 1] : lines[0];
  const prevLine = activeIdx > 0 ? lines[activeIdx - 1] : undefined;

  const subFor = (line: LyricLine) => (
    <>
      {p.fullscreenLyricRoma && line.roma && <div className="lyric-sub">{line.roma}</div>}
      {p.fullscreenLyricTranslation && line.translation && <div className="lyric-sub">{line.translation}</div>}
    </>
  );

  const controls = (
    <div className="fs-controls">
      <button className={`icon-btn light ${fav ? 'active' : ''}`} onClick={() => p.toggleFavorite(song)} title="收藏">
        {fav ? '♥' : '♡'}
      </button>
      <button
        className={`icon-btn light ${p.shuffle ? 'active' : ''}`}
        onClick={() => p.toggleShuffle()}
        title={p.shuffle ? '随机播放：开' : '随机播放：关'}
        aria-label="随机播放"
      >
        <ShuffleIcon />
      </button>
      <button className="icon-btn light" {...pressHandlers(() => void p.prev())} title="上一首">⏮</button>
      <PlayPauseButton big playing={p.playing} loading={p.loading} onClick={p.togglePlay} />
      <button className="icon-btn light" {...pressHandlers(() => void p.next())} title="下一首">⏭</button>
      <button className={`icon-btn light ${p.repeat !== 'off' ? 'active' : ''}`} onClick={p.cycleRepeat} title={p.repeat === 'one' ? '单曲循环' : p.repeat === 'all' ? '列表循环' : '顺序播放'} aria-label="循环模式">
        <RepeatIcon mode={p.repeat} />
      </button>
    </div>
  );
  const progress = (
    <div className="fs-progress">
      <ProgressBar
        currentTime={p.currentTime} duration={p.duration}
        lyricLines={p.lyric?.lines} onSeek={p.seek}
      />
    </div>
  );
  const meta = (
    <div className="fs-meta">
      <h1>{song.name}</h1>
      <p>{song.artist} · {song.album}</p>
    </div>
  );
  const coverImg = (cls: string) => (coverSrc
    ? <img src={coverSrc} alt="" className={cls} onError={onCoverError} />
    : <div className={`${cls} placeholder`}>♪</div>);

  const lyricsColumn = (cls: string) => (
    <div className={`fs-lyrics ${cls}`}>
      {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
      {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
      {lines.map((line, i) => {
        const isActive = i === activeIdx;
        const dist = Math.abs(i - activeIdx);
        return (
          <div
            key={i}
            ref={(el) => { if (el) lineRefs.current.set(i, el); else lineRefs.current.delete(i); }}
            className="fs-line-wrap"
            style={layout === 'minimal' && !isActive ? { opacity: Math.max(0.38, 0.88 - dist * 0.1) } : undefined}
          >
            <SmoothLine
              line={line} tMs={tMs} active={isActive} palette={palette}
              className={`lyric-line ${isActive ? 'active' : ''}`}
              onClick={() => p.seek(line.start / 1000)}
              sub={subFor(line)}
            />
          </div>
        );
      })}
      <div className="lyric-spacer" />
    </div>
  );

  const bottomBar = (
    <div className="fs-bottombar fs-chrome">
      {controls}
      <div className="fs-bottombar-progress">{progress}</div>
    </div>
  );
  // 律动条开关（七版式通用）：关时保留同高占位，布局不跳。
  const spectrum = () => (p.fullscreenSpectrum
    ? <Spectrum playing={p.playing} palette={palette} />
    : <div className="fs-spectrum fs-spectrum-off" aria-hidden="true" />);

  let body: ReactNode = null;
  if (layout === 'ambience' || layout === 'petals') {
    body = (
      <>
        <div className="fs-body">
          <div className="fs-cover-col fs-chrome">
            {coverImg('fs-cover')}
            {meta}
            {controls}
            {progress}
          </div>
          {lyricsColumn('')}
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'vinyl') {
    body = (
      <>
        <div className="fs-body">
          <div className="fs-cover-col fs-vinyl-col fs-chrome">
            <div className="fs-vinyl-wrap">
              <div className={`fs-vinyl ${p.playing ? 'spinning' : ''}`}>
                {coverSrc
                  ? <img src={coverSrc} alt="" className="fs-vinyl-center" onError={onCoverError} />
                  : <div className="fs-vinyl-center placeholder">♪</div>}
                <span className="fs-vinyl-hole" />
              </div>
              <div className={`fs-tonearm ${p.playing ? 'on' : ''}`} aria-hidden="true">
                <span className="fs-tonearm-pivot" />
                <span className="fs-tonearm-arm" />
              </div>
            </div>
            {meta}
            {controls}
            {progress}
          </div>
          {lyricsColumn('')}
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'bigline') {
    body = (
      <>
        <div className="fs-bigline">
          <p className="fs-bigline-artist">{song.artist} · {song.name}</p>
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {activeLine && (
            <SmoothLine
              line={activeLine} tMs={tMs} active palette={palette}
              className="fs-bigline-current"
              onClick={() => p.seek(activeLine.start / 1000)}
              sub={subFor(activeLine)}
            />
          )}
          {nextLine && (
            <div className="fs-bigline-next" onClick={() => p.seek(nextLine.start / 1000)}>
              {nextLine.text}
            </div>
          )}
          <div className="fs-bigline-foot fs-chrome">
            {coverImg('fs-mini-cover')}
            <div className="fs-meta sm"><h1>{song.name}</h1><p>{song.artist} · {song.album}</p></div>
          </div>
        </div>
        {bottomBar}
      </>
    );
  } else if (layout === 'vertical') {
    // 102 定版：左译文小列（字母正立竖排）/ 中原文主列 /
    // 右下一句，原文与下一句间截图同款渐变细竖线；译文
    // 同步填充覆盖唱到处。角标/尘埃/配色/律动原样不变。
    // 翻译开关关 = 译文列不渲染（罗马音也不顶替译文列，
    // captain 实报关了还显示）；罗马音只在横排附属行显示。
    const translationText = (p.fullscreenLyricTranslation && activeLine?.translation) || '';
    const translationChars = verticalTranslationChars(translationText);
    const nextChars = nextLine ? [...nextLine.text] : [];
    const activeWord = activeLine ? activeWordIndex(activeLine, tMs) : -1;
    const charStates: { ch: string; state: 'sung' | 'current' | 'todo'; start: number; end: number }[] = [];
    if (activeLine) {
      const words = activeLine.words.length
        ? activeLine.words
        : [{ start: activeLine.start, end: activeLine.end, text: activeLine.text }];
      words.forEach((w, wi) => {
        const cs = [...w.text];
        const curCi = wi === activeWord && tMs < w.end
          ? Math.min(cs.length - 1, Math.floor(((tMs - w.start) / Math.max(1, w.end - w.start)) * cs.length))
          : -1;
        cs.forEach((ch, ci) => {
          const start = w.start + ((w.end - w.start) * ci) / Math.max(1, cs.length);
          const end = w.start + ((w.end - w.start) * (ci + 1)) / Math.max(1, cs.length);
          const state = wi < activeWord || (wi === activeWord && tMs >= w.end) || (wi === activeWord && ci < curCi)
            ? 'sung'
            : ci === curCi ? 'current' : 'todo';
          charStates.push({ ch, state, start, end });
        });
      });
    }
    const mainCount = Math.max(1, charStates.length);
    const spacingEm = p.fullscreenLyricStyle.letterSpacing / 100;
    const mainFont = `min(${(50 * p.fullscreenLyricFontScale / 100).toFixed(1)}px, ${fsVerticalFontVh(mainCount, Math.max(1.2, 1.57 + spacingEm), 72).toFixed(2)}vh)`;
    // 译文字号 captain 可调（设置页/顶栏步进），长译文按
    // 列高再缩不溢出；下一句字号保持原 24px 上限不变。
    const transCount = Math.max(1, translationChars.length);
    const transFont = `min(${p.fullscreenLyricTranslationFontSize}px, ${fsVerticalFontVh(transCount, 1.32, 72).toFixed(2)}vh)`;
    const nextCount = Math.max(1, nextChars.length);
    const nextFont = `min(${(24 * p.fullscreenLyricFontScale / 100).toFixed(1)}px, ${fsVerticalFontVh(nextCount, Math.max(1.15, 1.5 + spacingEm), 72).toFixed(2)}vh)`;
    // 译文填充与原文同步：整行时长均分到译文字符，
    // 唱到哪覆盖到哪（同原文双层 clip+mask 羽化）。
    const transSpan = activeLine ? Math.max(1, activeLine.end - activeLine.start) : 1;
    body = (
      <>
        <div className="fs-body fs-vertical-body">
          <div className="fs-cover-col fs-vertical-cover-col fs-chrome">
            {coverImg('fs-cover')}
            {meta}
            {controls}
            {progress}
          </div>
          <div className="fs-vertical">
            <SilverDust playing={p.playing} />
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {translationChars.length > 0 && (
              <div className="fs-vcol translation" style={{ fontSize: transFont }}>
                {translationChars.map((ch, i) => {
                  if (ch === ' ') return <span key={i} className="fs-vtrans-gap" aria-hidden="true" />;
                  const start = (activeLine?.start ?? 0) + (transSpan * i) / transCount;
                  const end = (activeLine?.start ?? 0) + (transSpan * (i + 1)) / transCount;
                  const clip = fsFillClip(fsCharFillFrac(tMs, start, end), 'y', 14);
                  return (
                    <span key={i} className="fs-vchar fs-vtrans-char" style={{ color: palette.body }}>
                      {ch}
                      <span
                        className="fs-vchar-top"
                        aria-hidden="true"
                        style={{
                          color: palette.accent,
                          clipPath: clip.clipPath,
                          WebkitMaskImage: clip.maskImage,
                          maskImage: clip.maskImage,
                        } as CSSProperties}
                      >
                        {ch}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
            {activeLine && (
              <div
                className="fs-vcol lead"
                style={{ fontSize: mainFont }}
                onClick={() => p.seek(activeLine.start / 1000)}
              >
                {charStates.map((c, i) => {
                  const clip = fsFillClip(fsCharFillFrac(tMs, c.start, c.end), 'y', 14);
                  return (
                    <span
                      key={i}
                      className={`fs-vchar ${c.state}`}
                      style={{
                        color: palette.body,
                      }}
                    >
                      {c.ch}
                      <span
                        className="fs-vchar-top"
                        aria-hidden="true"
                        style={{
                          color: palette.accent,
                          clipPath: clip.clipPath,
                          WebkitMaskImage: clip.maskImage,
                          maskImage: clip.maskImage,
                        } as CSSProperties}
                      >
                        {c.ch}
                      </span>
                      {c.state === 'current' && (
                        <span className="fs-vbadge" style={{ color: palette.accent }}><BadgeMoon /></span>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            {nextChars.length > 0 && (
              <div className="fs-vcol next" style={{ fontSize: nextFont }}>
                {nextChars.map((ch, i) => <span key={i}>{ch}</span>)}
              </div>
            )}
          </div>
          <div className="fs-body-spacer" aria-hidden="true" />
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'karaoke') {
    // 143 电影片尾滚动（captain 定，替换旧卡拉OK）：胶片
    // 齿孔两侧滚动、暖色中心光晕、左右演唱/专辑字幕、
    // 当前句金色逐字填充，当前歌词下无横条。
    const sideLines = [lines[activeIdx - 2], prevLine, null, nextLine, lines[activeIdx + 2]];
    body = (
      <>
        <div className={`fs-karaoke fs-film ${p.playing ? 'playing' : ''}`}>
          {(['left', 'right'] as const).map((side) => (
            <div key={side} className={`fs-film-holes ${side}`} aria-hidden="true">
              <div className="fs-film-holes-track">
                {Array.from({ length: 18 }, (_, i) => <span key={i} />)}
              </div>
            </div>
          ))}
          <div className="fs-film-credit left"><span>演唱</span><strong>{song.artist}</strong></div>
          <div className="fs-film-credit right"><span>专辑</span><strong>{song.album}</strong></div>
          <div className="fs-film-lines">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && sideLines.map((line, i) => {
              if (i === 2) {
                const cur = activeLine ?? nextLine;
                return cur ? (
                  <SmoothLine
                    key="current"
                    line={cur} tMs={tMs} active={!!activeLine} palette={palette}
                    className="fs-film-current"
                    onClick={() => p.seek(cur.start / 1000)}
                    sub={subFor(cur)}
                  />
                ) : <div key="current" className="fs-film-current empty" aria-hidden="true" />;
              }
              return line ? (
                <div
                  key={i}
                  className={`fs-film-side ${Math.abs(i - 2) === 2 ? 'far' : ''}`}
                  onClick={() => p.seek(line.start / 1000)}
                >
                  {line.text}
                </div>
              ) : <div key={i} className="fs-film-side empty" aria-hidden="true" />;
            })}
          </div>
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'wordsea') {
    // 172 字海漫游：整首歌词铺成文章墙缓移，当前句中央
    // 放大金色逐字填充，上下句清晰，底部控件区压暗。
    const wall = lines.map((l) => l.text).filter(Boolean);
    body = (
      <>
        <div className={`fs-wordsea ${p.playing ? 'playing' : ''}`}>
          <div className="fs-wordsea-wall" aria-hidden="true">
            {wall.length > 0 && Array.from({ length: 13 }, (_, r) => (
              <div key={r} className="fs-wordsea-row" style={{ animationDuration: `${46 + (r % 5) * 9}s` }}>
                {Array.from({ length: 6 }, (_, k) => (
                  <span key={k}>{wall[(r * 3 + k) % wall.length]}</span>
                ))}
              </div>
            ))}
          </div>
          <div className="fs-wordsea-center">
            {prevLine && <div className="fs-wordsea-side" onClick={() => p.seek(prevLine.start / 1000)}>{prevLine.text}</div>}
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {activeLine && (
              <SmoothLine
                line={activeLine} tMs={tMs} active palette={palette}
                className="fs-wordsea-current"
                onClick={() => p.seek(activeLine.start / 1000)}
                sub={subFor(activeLine)}
              />
            )}
            {nextLine && <div className="fs-wordsea-side" onClick={() => p.seek(nextLine.start / 1000)}>{nextLine.text}</div>}
          </div>
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'lightriver') {
    // 173 光河逐字：暗夜星空下光带如河流动、光点漂移，
    // 当句冰蓝逐字点亮，上下句居中。
    body = (
      <>
        <div className={`fs-lightriver ${p.playing ? 'playing' : ''}`}>
          <div className="fs-lightriver-stars" aria-hidden="true">
            {Array.from({ length: 70 }, (_, i) => (
              <span
                key={i}
                style={{
                  left: `${(Math.abs(Math.sin(i * 127.1)) * 100).toFixed(2)}%`,
                  top: `${(Math.abs(Math.sin(i * 311.7)) * 100).toFixed(2)}%`,
                  opacity: 0.25 + Math.abs(Math.sin(i * 74.7)) * 0.65,
                  animationDelay: `${(i % 9) * 0.45}s`,
                }}
              />
            ))}
          </div>
          <div className="fs-lightriver-band" aria-hidden="true">
            {Array.from({ length: 46 }, (_, i) => (
              <span
                key={i}
                style={{
                  left: `${(i / 45) * 100}%`,
                  top: `${50 + Math.sin(i * 0.55) * 26 + Math.sin(i * 1.7) * 9}%`,
                  animationDelay: `${(i % 11) * 0.32}s`,
                }}
              />
            ))}
          </div>
          <div className="fs-lightriver-center">
            {prevLine && <div className="fs-lightriver-side" onClick={() => p.seek(prevLine.start / 1000)}>{prevLine.text}</div>}
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {activeLine && (
              <SmoothLine
                line={activeLine} tMs={tMs} active palette={palette}
                className="fs-lightriver-current"
                onClick={() => p.seek(activeLine.start / 1000)}
                sub={subFor(activeLine)}
              />
            )}
            {nextLine && <div className="fs-lightriver-side" onClick={() => p.seek(nextLine.start / 1000)}>{nextLine.text}</div>}
          </div>
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'bubble') {
    // 181 和声气泡·关键字：聊天气泡错落，圈里放该句最
    // 戳人的一个字（当前句大圈呼吸），歌名/歌手/专辑顶部。
    const bubbleRow = (line: LyricLine | undefined, kind: 'prev' | 'current' | 'next') => {
      if (!line) return <div className={`fs-bubble-row ${kind} empty`} aria-hidden="true" />;
      const circle = (
        <span className={`fs-bubble-key ${kind}`} aria-hidden="true">{fsKeywordChar(line.text)}</span>
      );
      const bubble = kind === 'current' ? (
        <SmoothLine
          line={line} tMs={tMs} active palette={palette}
          className="fs-bubble-text current"
          onClick={() => p.seek(line.start / 1000)}
          sub={subFor(line)}
        />
      ) : (
        <div className="fs-bubble-text" onClick={() => p.seek(line.start / 1000)}>{line.text}</div>
      );
      return (
        <div className={`fs-bubble-row ${kind}`}>
          {kind === 'current' ? <>{bubble}{circle}</> : <>{circle}{bubble}</>}
        </div>
      );
    };
    body = (
      <>
        <div className="fs-bubble">
          <div className="fs-bubble-head">
            <h1>{song.name}</h1>
            <p>{song.artist} · 专辑《{song.album}》</p>
          </div>
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {lines.length > 0 && (
            <div className="fs-bubble-rows">
              {bubbleRow(prevLine, 'prev')}
              {bubbleRow(activeLine ?? nextLine, 'current')}
              {bubbleRow(activeLine ? nextLine : lines[1], 'next')}
            </div>
          )}
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else if (layout === 'tilt') {
    // 262 侧倾时光（captain 批准保留）：左唱片封面中心+
    // 进度/控制，右歌词一句一列整块 3D 透视内嵌（向右上
    // 斜、右端透视收），当前句最大最亮逐字填充，上下渐小
    // 渐淡，窗口行随当前句整块上滚。
    const center = activeIdx >= 0 ? activeIdx : 0;
    const tiltLines = lines
      .map((line, i) => ({ line, i }))
      .filter(({ i }) => Math.abs(i - center) <= 3);
    body = (
      <>
        <div className="fs-body fs-tilt-body">
          <div className="fs-cover-col fs-vinyl-col fs-chrome">
            <div className="fs-vinyl-wrap">
              <div className={`fs-vinyl ${p.playing ? 'spinning' : ''}`}>
                {coverSrc
                  ? <img src={coverSrc} alt="" className="fs-vinyl-center" onError={onCoverError} />
                  : <div className="fs-vinyl-center placeholder">♪</div>}
                <span className="fs-vinyl-hole" />
              </div>
              <div className={`fs-tonearm ${p.playing ? 'on' : ''}`} aria-hidden="true">
                <span className="fs-tonearm-pivot" />
                <span className="fs-tonearm-arm" />
              </div>
            </div>
            {meta}
            {controls}
            {progress}
          </div>
          <div className="fs-tilt">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && (
              <div className="fs-tilt-plane">
                {tiltLines.map(({ line, i }) => {
                  const dist = Math.abs(i - center);
                  const isActive = i === activeIdx;
                  return (
                    <div
                      key={i}
                      className="fs-tilt-line"
                      style={{
                        opacity: Math.max(0.28, 1 - dist * 0.24),
                        transform: `scale(${Math.max(0.62, 1 - dist * 0.13)})`,
                      }}
                    >
                      <SmoothLine
                        line={line} tMs={tMs} active={isActive} palette={palette}
                        className={`fs-tilt-text ${isActive ? 'active' : ''}`}
                        onClick={() => p.seek(line.start / 1000)}
                        sub={isActive ? subFor(line) : undefined}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'tiltmirror') {
    // 268 镜面时光（captain 批准）：262 镜像——歌词左一句
    // 一列 3D 透视内嵌（向左下斜、左端透视收），右方形
    // 封面框+歌名歌手+进度/控制，当前句逐字填充。
    const center = activeIdx >= 0 ? activeIdx : 0;
    const mirrorLines = lines
      .map((line, i) => ({ line, i }))
      .filter(({ i }) => Math.abs(i - center) <= 3);
    body = (
      <>
        <div className="fs-body fs-tiltmirror-body">
          <div className="fs-tiltmirror">
            {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
            {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
            {lines.length > 0 && (
              <div className="fs-tiltmirror-plane">
                {mirrorLines.map(({ line, i }) => {
                  const dist = Math.abs(i - center);
                  const isActive = i === activeIdx;
                  return (
                    <div
                      key={i}
                      className="fs-tilt-line"
                      style={{
                        opacity: Math.max(0.28, 1 - dist * 0.24),
                        transform: `scale(${Math.max(0.62, 1 - dist * 0.13)})`,
                      }}
                    >
                      <SmoothLine
                        line={line} tMs={tMs} active={isActive} palette={palette}
                        className={`fs-tilt-text ${isActive ? 'active' : ''}`}
                        onClick={() => p.seek(line.start / 1000)}
                        sub={isActive ? subFor(line) : undefined}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="fs-cover-col fs-tiltmirror-col fs-chrome">
            {meta}
            <div className="fs-square-cover">
              {coverSrc
                ? <img src={coverSrc} alt="" onError={onCoverError} />
                : <div className="placeholder">♪</div>}
            </div>
            {controls}
            {progress}
          </div>
        </div>
        {spectrum()}
      </>
    );
  } else if (layout === 'scatter') {
    // 284 漫天星词（captain 批准）：当前句全屏中间区域真
    // 随机位置（按句索引种子稳定不跳，容器在顶/底栏之间
    // 天然避开两栏），淡入轻上浮，关键词句内放大，冰蓝
    // 辉光逐字填充，译文附属行；长句 max-width 钳制不溢出。
    const curIdx = activeIdx >= 0 ? activeIdx : 0;
    const cur = lines[curIdx];
    const pos = fsScatterPos(curIdx);
    body = (
      <>
        <div className="fs-scatter">
          {p.lyricLoading && <p className="lyric-empty">歌词加载中…</p>}
          {!p.lyricLoading && lines.length === 0 && <p className="lyric-empty">这首歌没有歌词</p>}
          {cur && (
            <div
              key={curIdx}
              className="fs-scatter-line"
              style={{ left: `${pos.x}%`, top: `${pos.y}%`, maxWidth: `${96 - pos.x}%` }}
            >
              <ScatterLine
                line={cur} tMs={tMs} active={activeIdx >= 0} palette={palette}
                onClick={() => p.seek(cur.start / 1000)}
                sub={subFor(cur)}
              />
            </div>
          )}
        </div>
        {spectrum()}
        {bottomBar}
      </>
    );
  } else {
    // minimal 极简滚动
    body = (
      <>
        <p className="fs-minimal-head fs-chrome">{song.artist} · {song.name}</p>
        {lyricsColumn('fs-lyrics-minimal')}
        {bottomBar}
      </>
    );
  }

  // 背景拆独立层：透明度只作用背景氛围层（渐变底+封面模糊+
  // 遮罩），歌词文字/控件在上层保持可读。主窗口透明、全屏
  // 时 .app 根层透明且主界面隐藏，调透直接透出 Windows 桌面。
  const customBg = p.fullscreenBgEnabled && !!fsBgUrl;
  // 172/173/181 定版深底，不叠封面模糊（效果图原样）；
  // 自定义背景/透明度仍照常作用。
  const plainBg = layout === 'minimal' || layout === 'karaoke' || layout === 'wordsea' || layout === 'lightriver' || layout === 'bubble' || layout === 'scatter';
  const bgLayerStyle = {
    // 自定义背景启用时替代版式渐变+封面模糊；透明度滑杆
    // 同样作用于它（0% 全透看桌面），装饰层在其上不变。
    background: customBg ? 'transparent'
      : layout === 'wordsea' ? 'linear-gradient(160deg, #1b1838 0%, #100e26 78%)'
      : layout === 'lightriver' ? 'linear-gradient(180deg, #061426 0%, #030b18 78%)'
      : layout === 'bubble' ? 'linear-gradient(180deg, #16222f 0%, #0d1620 78%)'
      : layout === 'scatter' ? 'linear-gradient(160deg, #0a1226 0%, #05070f 78%)'
      : layout === 'karaoke' ? 'radial-gradient(ellipse 58% 52% at 50% 46%, #3a2a14 0%, #171008 52%, #070503 100%)'
      : layout === 'minimal' ? '#050507'
      : `linear-gradient(160deg, ${colors.primary} 0%, ${colors.dark} 78%)`,
    opacity: p.fullscreenOpacity / 100,
  } as CSSProperties;
  const bgStyle = {
    // 版式主题色：功能按键高亮/激活色跟随 captain 改色
    // （fsThemeAccent：高亮优先、正文次之、默认樱粉）。
    '--fs-accent': palette.theme,
    '--fs-body': palette.body,
    // 字体间距与桌面歌词同一设置同步（百分之一 em）。
    '--fs-letter-spacing': `${p.fullscreenLyricStyle.letterSpacing / 100}em`,
    '--fs-translation-size': `${p.fullscreenLyricTranslationFontSize}px`,
    // 歌词字号缩放系数（100% = 1 定版），七版式歌词字号乘它。
    '--fs-font-scale': String(p.fullscreenLyricFontScale / 100),
    '--fs-font-family': dlFontFamily(p.fullscreenLyricStyle.font),
    // 花瓣/尘埃装饰跟背景一起透，0% 只剩歌词控件。
    '--fs-bg-opacity': String(p.fullscreenOpacity / 100),
    // 歌词位置偏移（居中基准，顶栏「位置」步进存设置）。
    '--fs-lyric-x': `${p.fullscreenLyricOffset.x}px`,
    '--fs-lyric-y': `${p.fullscreenLyricOffset.y}px`,
  } as CSSProperties;

  // 顶栏可自定义（captain 定）：常用按钮留在顶栏，其余收进
  // 「更多」菜单；菜单里勾选决定谁留在顶栏，存设置重启恢复。
  const topItems: { id: string; label: string; node: ReactNode }[] = [
    { id: 'volume', label: '音量', node: (<><VolumeControl volume={p.volume} setVolume={p.setVolume} toggleMute={p.toggleMute} className="fs-volume" /></>) },
    { id: 'desktopLyric', label: '桌面歌词', node: (<><button
            className={`icon-btn light sm ${p.desktopLyric ? 'active' : ''}`}
            disabled={p.desktopLyricPending}
            onClick={() => void p.setDesktopLyric(!p.desktopLyric)}
            title={p.desktopLyricPending ? '桌面歌词：处理中…' : p.desktopLyric ? '桌面歌词：开（点击关闭）' : '桌面歌词：关（点击开启）'}
          >
            词
          </button></>) },
    { id: 'queue', label: '播放列表', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${queueOpen ? 'active' : ''}`}
              title="播放列表"
              aria-label="播放列表"
              aria-expanded={queueOpen}
              onClick={() => { const v = !queueOpen; closeMenus(true); setQueueOpen(v); }}
            >
              ☰
            </button>
            {queueOpen && (
              <QueuePanel
                queue={p.queue} index={p.index}
                onPick={(i) => void p.playAt(i)}
                onClose={() => setQueueOpen(false)}
                panelClassName="fs-queue-panel"
                overlayClassName="fs-layout-overlay"
              />
            )}
          </span></>) },
    { id: 'layout', label: '版式', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${menuOpen ? 'active' : ''}`}
              title="切换全屏版式"
              onClick={() => { const v = !menuOpen; closeMenus(true); setMenuOpen(v); }}
            >
              版式
            </button>
            {menuOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setMenuOpen(false)} />
                <span className="fs-layout-menu">
                  {FS_LAYOUTS.map((l) => (
                    <button
                      key={l.id}
                      className={l.id === layout ? 'active' : ''}
                      onClick={() => { p.setFullscreenLayout(l.id); setMenuOpen(false); }}
                    >
                      {l.id === layout ? '✓ ' : ''}{l.label}
                    </button>
                  ))}
                </span>
              </>
            )}
          </span></>) },
    { id: 'colors', label: '正文/高亮色', node: (<>{(['body', 'highlight'] as const).map((kind) => {
            const isBody = kind === 'body';
            const custom = fsCustomColors(p.fullscreenLyricStyle);
            const isCustom = isBody ? custom.body : custom.highlight;
            const layoutDefault = isBody
              ? FS_LAYOUT_DEFAULT_COLORS[layout].body
              : FS_LAYOUT_DEFAULT_COLORS[layout].highlight;
            // 圆点/色板显示当前实际颜色：未自定义显示版式定版色，
            // 自定义显示自定义色；切版式随版式变。
            const current = isBody ? palette.body : palette.accent;
            const stored = isBody ? p.fullscreenLyricStyle.color : p.fullscreenLyricStyle.highlightColor;
            const swatches = (isBody ? DL_COLOR_SWATCHES : DL_HIGHLIGHT_SWATCHES)
              .filter((c) => c !== layoutDefault);
            const apply = (c: string) => p.setFullscreenLyricStyle(isBody ? { color: c } : { highlightColor: c });
            // 点版式默认色块清自定义标记，恢复定版配色/流动；
            // 白色/蓝色色块本身是主动选色，真生效。
            const applyLayoutDefault = () => p.setFullscreenLyricStyle(isBody
              ? { color: DL_DEFAULT_STYLE.color, colorCustom: false }
              : { highlightColor: DL_DEFAULT_STYLE.highlightColor, highlightCustom: false });
            return (
              <span key={kind} className="fs-layout-wrap">
                <button
                  className={`fs-color-dot ${colorOpen === kind ? 'active' : ''}`}
                  style={{ background: current }}
                  title={`${isBody ? '正文颜色' : '高亮颜色'} ${current}${isCustom ? '（自定义）' : '（版式默认）'}，与桌面歌词分开`}
                  onClick={() => { const v = colorOpen === kind ? null : kind; closeMenus(true); setColorOpen(v); }}
                />
                {colorOpen === kind && (
                  <>
                    <span className="fs-layout-overlay" onClick={() => setColorOpen(null)} />
                    <span className="fs-layout-menu fs-color-menu">
                      <span className="fs-color-title">
                        {isBody ? '正文颜色' : '高亮颜色'} · {isCustom ? `自定义 ${current}` : `版式默认 ${current}`}
                      </span>
                      <span className="fs-color-swatches">
                        <button
                          className={`fs-color-swatch ${!isCustom ? 'selected' : ''}`}
                          style={{ background: layoutDefault }}
                          title={`版式默认 ${layoutDefault}`}
                          onClick={() => { applyLayoutDefault(); setColorOpen(null); }}
                        />
                        {swatches.map((c) => (
                          <button
                            key={c}
                            className={`fs-color-swatch ${isCustom && stored === c ? 'selected' : ''}`}
                            style={{ background: c }}
                            title={c}
                            onClick={() => { apply(c); setColorOpen(null); }}
                          />
                        ))}
                        <input
                          type="color"
                          className="fs-color-input"
                          value={current}
                          title="自定义颜色"
                          onChange={(e) => apply(e.target.value)}
                        />
                      </span>
                    </span>
                  </>
                )}
              </span>
            );
          })}</>) },
    { id: 'fontSize', label: '歌词字号', node: (<><span className="fs-spacing" title={`歌词字号 ${p.fullscreenLyricFontScale}%（100% 定版，与桌面歌词分开）`}>
            <button
              className="icon-btn light sm"
              title="歌词字号减小"
              onClick={() => p.setFullscreenLyricFontScale(p.fullscreenLyricFontScale - 10)}
            >
              A−
            </button>
            <button
              className="icon-btn light sm"
              title="歌词字号增大"
              onClick={() => p.setFullscreenLyricFontScale(p.fullscreenLyricFontScale + 10)}
            >
              A+
            </button>
          </span></>) },
    { id: 'spacing', label: '字距', node: (<><span className="fs-spacing" title={`字体间距 ${(p.fullscreenLyricStyle.letterSpacing / 100).toFixed(2)}em，与桌面歌词分开`}>
            <button
              className="icon-btn light sm"
              title="字距减小"
              onClick={() => p.setFullscreenLyricStyle({ letterSpacing: p.fullscreenLyricStyle.letterSpacing - 2 })}
            >
              距−
            </button>
            <button
              className="icon-btn light sm"
              title="字距增大"
              onClick={() => p.setFullscreenLyricStyle({ letterSpacing: p.fullscreenLyricStyle.letterSpacing + 2 })}
            >
              距+
            </button>
          </span></>) },
    { id: 'opacity', label: '透明', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${opacityOpen ? 'active' : ''}`}
              title={`背景透明度 ${p.fullscreenOpacity}%（透出桌面，歌词保持可读）`}
              onClick={() => { const v = !opacityOpen; closeMenus(true); setOpacityOpen(v); }}
            >
              透明
            </button>
            {opacityOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setOpacityOpen(false)} />
                <span className="fs-layout-menu fs-opacity-menu">
                  <span className="fs-color-title">背景透明度 · {p.fullscreenOpacity}%</span>
                  <input
                    type="range" min={0} max={100} step={5} value={p.fullscreenOpacity}
                    className="fs-opacity-range"
                    title="背景透明度"
                    onChange={(e) => p.setFullscreenOpacity(parseInt(e.target.value, 10))}
                  />
                  <span className="fs-opacity-scale"><span>0% 全透</span><span>100%</span></span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'decor', label: '装饰', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${decorOpen || p.fullscreenDecor.length ? 'active' : ''}`}
              title="透明装饰：可多选叠加，素心清空直接看桌面"
              onClick={() => { const v = !decorOpen; closeMenus(true); setDecorOpen(v); }}
            >
              装饰
            </button>
            {decorOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setDecorOpen(false)} />
                <span className="fs-layout-menu">
                  {FS_DECORS.map((d) => {
                    const checked = d.id === 'plain' ? !p.fullscreenDecor.length : p.fullscreenDecor.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        className={checked ? 'active' : ''}
                        aria-pressed={checked}
                        onClick={() => { p.setFullscreenDecor(toggleFsDecor(p.fullscreenDecor, d.id)); }}
                      >
                        {checked ? '✓ ' : ''}{d.label}
                      </button>
                    );
                  })}
                </span>
              </>
            )}
          </span></>) },
    { id: 'bg', label: '背景', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${bgOpen || p.fullscreenBgEnabled ? 'active' : ''}`}
              title="全屏自定义背景：上传图片或视频"
              onClick={() => { const v = !bgOpen; closeMenus(true); setBgOpen(v); }}
            >
              背景
            </button>
            {bgOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setBgOpen(false)} />
                <span className="fs-layout-menu fs-bg-menu">
                  <span className="fs-color-title">全屏背景{p.fullscreenBgName ? ` · ${p.fullscreenBgName}` : ''}</span>
                  <label className="fs-bg-upload">
                    上传图片/视频
                    <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setBgMsg('上传中…');
                        void p.uploadFullscreenBg(f)
                          .then(() => setBgMsg('背景已更新'))
                          .catch((err) => setBgMsg(err instanceof Error ? err.message : '上传失败'));
                      }} />
                  </label>
                  {p.fullscreenBgType && (
                    <button onClick={() => p.setFullscreenBgEnabled(!p.fullscreenBgEnabled)}>
                      {p.fullscreenBgEnabled ? '✓ 已开启（点击关闭）' : '已关闭（点击开启）'}
                    </button>
                  )}
                  {p.fullscreenBgType && (
                    <button onClick={() => { void p.clearFullscreenBg().then(() => setBgMsg('背景已清除')).catch(() => setBgMsg('清除失败')); }}>
                      清除背景
                    </button>
                  )}
                  <span className="fs-bg-note">替代版式渐变/封面底；透明度滑杆控制它透桌面程度，装饰仍叠在上面。{bgMsg}</span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'pos', label: '位置', node: (<><span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${posOpen ? 'active' : ''}`}
              title={`歌词位置偏移 ${p.fullscreenLyricOffset.x}, ${p.fullscreenLyricOffset.y}`}
              onClick={() => { const v = !posOpen; closeMenus(true); setPosOpen(v); }}
            >
              位置
            </button>
            {posOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setPosOpen(false)} />
                <span className="fs-layout-menu fs-pos-menu">
                  <span className="fs-color-title">歌词位置 · {p.fullscreenLyricOffset.x}, {p.fullscreenLyricOffset.y}</span>
                  <span className="fs-pos-grid">
                    <span />
                    <button title="歌词上移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x, p.fullscreenLyricOffset.y - 20)}>↑</button>
                    <span />
                    <button title="歌词左移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x - 20, p.fullscreenLyricOffset.y)}>←</button>
                    <button title="重置居中" onClick={() => p.setFullscreenLyricOffset(0, 0)}>居中</button>
                    <button title="歌词右移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x + 20, p.fullscreenLyricOffset.y)}>→</button>
                    <span />
                    <button title="歌词下移" onClick={() => p.setFullscreenLyricOffset(p.fullscreenLyricOffset.x, p.fullscreenLyricOffset.y + 20)}>↓</button>
                    <span />
                  </span>
                </span>
              </>
            )}
          </span></>) },
    { id: 'window', label: '窗口', node: (<><button
            className={`icon-btn light sm ${p.windowFullscreen ? 'active' : ''}`}
            title={p.windowFullscreen ? '窗口：真全屏中（点击回窗口模式）' : '窗口：窗口模式（点击真全屏铺满屏幕）'}
            onClick={() => p.toggleWindowFullscreen()}
          >
            窗口
          </button></>) },
    { id: 'songMemory', label: '歌曲记忆', node: (<><button
            className={`icon-btn light sm ${p.songMemory ? 'active' : ''}`}
            title={p.songMemory ? '歌曲记忆：开（这首歌的配置自动记，下次播套用；点击关闭）' : '歌曲记忆：关（点击开启）'}
            onClick={() => p.setSongMemory(!p.songMemory)}
          >
            歌曲记忆
          </button></>) },
    { id: 'minimize', label: '最小化', node: (<><button
            className="icon-btn light sm"
            title="最小化到任务栏，播放继续"
            onClick={() => {
              void (async () => {
                try {
                  const { getCurrentWindow } = await import('@tauri-apps/api/window');
                  await getCurrentWindow().minimize();
                } catch { /* 非 Tauri 环境忽略 */ }
              })();
            }}
          >
            最小化
          </button></>) },
    { id: 'hideChrome', label: '隐藏组件', node: (<><button
            className="icon-btn light sm"
            title="隐藏组件：隐藏顶栏/封面/控制，只剩歌词"
            onClick={() => { closeMenus(); setChromeHidden(true); }}
          >
            隐藏组件
          </button></>) },
    { id: 'translation', label: '翻译', node: (<><button
            className={`icon-btn light sm ${p.fullscreenLyricTranslation ? 'active' : ''}`}
            title={p.fullscreenLyricTranslation ? '歌词翻译：开（点击关闭）' : '歌词翻译：关（点击开启）'}
            onClick={() => p.setFullscreenLyricTranslation(!p.fullscreenLyricTranslation)}
          >
            译
          </button></>) },
    { id: 'roma', label: '罗马音', node: (<><button
            className={`icon-btn light sm ${p.fullscreenLyricRoma ? 'active' : ''}`}
            title={p.fullscreenLyricRoma ? '罗马音：开（点击关闭）' : '罗马音：关（点击开启）'}
            onClick={() => p.setFullscreenLyricRoma(!p.fullscreenLyricRoma)}
          >
            音
          </button></>) },
    { id: 'transSize', label: '译文字号', node: (<><span className="fs-spacing" title={`译文字号 ${p.fullscreenLyricTranslationFontSize}px`}>
            <button
              className="icon-btn light sm"
              title="译文字号减小"
              onClick={() => p.setFullscreenLyricTranslationFontSize(p.fullscreenLyricTranslationFontSize - 2)}
            >
              译−
            </button>
            <button
              className="icon-btn light sm"
              title="译文字号增大"
              onClick={() => p.setFullscreenLyricTranslationFontSize(p.fullscreenLyricTranslationFontSize + 2)}
            >
              译+
            </button>
          </span></>) },
    { id: 'quality', label: '音质', node: (<><span className="fs-quality">
            {qualityText ? `音质：${qualityText}` : ''}
            {resolvedOpt?.vip ? ' · VIP' : ''}
          </span>
          <span className="fs-quality-row fs-quality-top">
            <select
              value={selectedQuality}
              title="切换音质"
              onChange={(e) => void p.changeQuality(e.target.value)}
            >
              <option value="auto">自动（VIP 优先）</option>
              {qualityOptions.map((q) => (
                <option key={q.value} value={q.value}>{qualityLabel(q.value)}{q.vip ? ' · VIP' : ''}</option>
              ))}
            </select>
          </span></>) },
  ];

  return (
    <div
      className={`fullscreen fs-layout-${layout}${chromeHidden ? ' chrome-hidden' : ''}`}
      style={bgStyle}
      onMouseMove={() => { if (chromeHidden) wakeRestore(); }}
    >
      <div className="fs-bg-layer" style={bgLayerStyle} aria-hidden="true">
        {customBg
          ? (p.fullscreenBgType === 'video'
            ? <video src={fsBgUrl} className="fs-custom-bg" autoPlay loop muted playsInline aria-hidden="true" />
            : <img src={fsBgUrl} alt="" className="fs-custom-bg" aria-hidden="true" />)
          : !plainBg && coverSrc && (
            <img src={coverSrc} alt="" className="fs-bg-cover" aria-hidden="true" onError={onCoverError} />
          )}
        {(customBg || !plainBg) && <div className={`fs-bg-shade${customBg ? ' fs-custom-shade' : ''}`} aria-hidden="true" />}
      </div>
      {layout === 'petals' && <Petals playing={p.playing} />}
      <FullscreenDecor decor={p.fullscreenDecor} playing={p.playing} />
      <div className="fs-top fs-chrome" data-tauri-drag-region>
        <button className="icon-btn light" onClick={() => p.setFullscreen(false)}>﹀ 收起</button>
        <span className="fs-top-right">
          {topItems.filter((it) => pinned.includes(it.id)).map((it) => <span key={it.id} className="fs-top-item">{it.node}</span>)}
          <span className="fs-layout-wrap">
            <button
              className={`icon-btn light sm ${moreOpen ? 'active' : ''}`}
              title="更多：收进菜单的按钮，里面可自定义哪些留在顶栏"
              aria-expanded={moreOpen}
              onClick={() => { const v = !moreOpen; closeMenus(); setMoreOpen(v); }}
            >
              更多 ▾
            </button>
            {moreOpen && (
              <>
                <span className="fs-layout-overlay" onClick={() => setMoreOpen(false)} />
                <span className="fs-layout-menu fs-more-menu">
                  <span className="fs-color-title">收进菜单的按钮</span>
                  <span className="fs-more-items">
                    {topItems.filter((it) => !pinned.includes(it.id)).map((it) => <span key={it.id} className="fs-top-item">{it.node}</span>)}
                    {topItems.every((it) => pinned.includes(it.id)) && <span className="fs-more-empty">全部都在顶栏了</span>}
                  </span>
                  <span className="fs-color-title">自定义顶栏（勾选 = 留在顶栏）</span>
                  <span className="fs-more-custom">
                    {topItems.map((it) => (
                      <label key={it.id} className="fs-more-check">
                        <input type="checkbox" checked={pinned.includes(it.id)} onChange={() => togglePinned(it.id)} />
                        {it.label}
                      </label>
                    ))}
                  </span>
                  <button onClick={resetPinned}>恢复默认顶栏</button>
                </span>
              </>
            )}
          </span>
        </span>
      </div>
      {body}
      <button
        className={`fs-spectrum-toggle fs-chrome ${p.fullscreenSpectrum ? 'active' : ''}`}
        title={p.fullscreenSpectrum ? '律动条：开（点击关闭）' : '律动条：关（点击开启）'}
        onClick={() => p.setFullscreenSpectrum(!p.fullscreenSpectrum)}
      >
        律动 {p.fullscreenSpectrum ? '开' : '关'}
      </button>
      {chromeHidden && (
        <button
          className={`fs-chrome-restore ${restoreVisible ? '' : 'faded'}`}
          title="显示组件"
          onClick={() => setChromeHidden(false)}
        >
          显示组件
        </button>
      )}
      {p.error && <div className="fs-error">{p.error}</div>}
    </div>
  );
}
