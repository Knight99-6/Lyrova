import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { DesktopLyricUpdate } from '../lib/types';
import { loadAndRegisterCustomFonts } from '../lib/customFonts';
import { timedLyricUnits } from '../lib/lyrics';

// 多屏歌词窗（第 2 批）：第二块屏全屏显示歌词。播放只在
// 主窗口，这里复用桌面歌词的 desktop-lyric-update 推送通道
// （200ms 纠偏 + 本地时钟插值逐字填充，tMs 已含歌词微调
// 偏移），不挂 PlayerProvider、不出声。跟随全屏配色/字体/
// 字号/合唱分色；版式几何不逐版复刻，是大字当前句 +
// 下一句预告的全屏版式。Esc / 双击关闭（通知主窗口同步
// 开关），Alt+F4 走 Rust CloseRequested 同一条路。
export default function MultiLyric() {
  const [update, setUpdate] = useState<DesktopLyricUpdate | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen<DesktopLyricUpdate>('desktop-lyric-update', (event) => {
          setReceivedAt(performance.now());
          setUpdate(event.payload);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境收不到推送，显示占位 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // 自定义字体在本窗单独注册（FontFace 不跨窗共享）。
  useEffect(() => {
    void loadAndRegisterCustomFonts();
  }, [update?.multi?.font]);

  // 本地时钟推进逐字填充；暂停停转，填充停在推送位置。
  useEffect(() => {
    if (!update?.playing) return;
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
  }, [update?.playing]);

  const close = async () => {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('multi-lyric-closed');
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      await win.setFullscreen(false).catch(() => undefined);
      // hide 需 core:window:allow-hide 权限（曾缺失，双击/Esc
      // 点了没反应）；万一 hide 仍被拒，退到 close() 走 Rust
      // CloseRequested 隐藏兜底，不再静默吞掉。
      await win.hide().catch(async () => { await win.close(); });
    } catch { /* 忽略 */ }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const multi = update?.multi;
  const nowMs = update?.playing
    ? update.tMs + Math.max(0, tick - receivedAt)
    : update?.tMs ?? 0;
  const line = update?.line ?? null;
  // 中文逐字、其他语言整词填充，不只亮一个字母。
  const words = line ? timedLyricUnits(line.words, true) : [];
  const body = multi?.bodyColor ?? '#dbe7ff';
  const accent = multi?.duetColor ?? multi?.highlightColor ?? '#4da3ff';
  const nextColor = multi?.duetNextColor ?? body;
  const fontScale = (multi?.fontScale ?? 100) / 100;

  return (
    <div
      className="multi-lyric"
      style={{
        fontFamily: multi?.fontFamily,
        '--multi-body': body,
        '--multi-accent': accent,
        '--multi-next': nextColor,
        '--multi-font-scale': String(fontScale),
        '--multi-letter-spacing': `${(multi?.letterSpacing ?? 0) / 100}em`,
      } as CSSProperties}
      onDoubleClick={() => void close()}
      title="双击或按 Esc 关闭多屏歌词"
    >
      {multi?.cover && (
        <img src={multi.cover} alt="" className="multi-lyric-bg" aria-hidden="true" />
      )}
      <div className="multi-lyric-shade" aria-hidden="true" />
      <button
        type="button"
        className="multi-lyric-close"
        aria-label="关闭多屏歌词"
        title="关闭多屏歌词"
        onClick={(e) => { e.stopPropagation(); void close(); }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        ×
      </button>
      <header className="multi-lyric-head">
        {multi?.cover
          ? <img src={multi.cover} alt="" className="multi-lyric-cover" />
          : <div className="multi-lyric-cover placeholder">♪</div>}
        <div className="multi-lyric-meta">
          <h1>{update?.title || 'Lyrova'}</h1>
          <p>
            {update?.artist || ''}
            {multi?.layoutLabel ? ` · ${multi.layoutLabel}` : ''}
            {update && !update.playing ? ' · 已暂停' : ''}
          </p>
        </div>
      </header>
      <main className="multi-lyric-main">
        {line ? (
          <div className="multi-lyric-line">
            {words.map((w, i) => {
              const frac = w.end > w.start
                ? Math.min(1, Math.max(0, (nowMs - w.start) / (w.end - w.start)))
                : nowMs >= w.end ? 1 : 0;
              return (
                <span
                  key={i}
                  className="multi-lyric-word"
                  style={{
                    backgroundImage: `linear-gradient(90deg, ${accent} ${Math.round(frac * 100)}%, ${body} ${Math.round(frac * 100)}%)`,
                  }}
                >
                  {w.text}
                </span>
              );
            })}
          </div>
        ) : (
          <div className="multi-lyric-line empty">
            {update?.title ? '♪' : '在主窗口播放歌曲，这里同步显示歌词'}
          </div>
        )}
        {multi?.roma && <div className="multi-lyric-sub">{multi.roma}</div>}
        {multi?.translation && <div className="multi-lyric-sub">{multi.translation}</div>}
        {update?.nextLine && (
          <div className="multi-lyric-next">{update.nextLine}</div>
        )}
      </main>
      <footer className="multi-lyric-foot">双击或按 Esc 关闭 · 在主窗口控制播放</footer>
    </div>
  );
}
