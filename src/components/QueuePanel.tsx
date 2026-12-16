import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '../lib/player';
import { markDisliked } from '../lib/dislikedStore';
import { AddToPlaylistButton, DownloadButton, PlayNextButton } from './SongActions';
import type { Song } from '../lib/types';

// 播放列表面板（播放栏 ☰ 与全屏歌词顶栏 ☰ 共用同一组件，
// captain 2026-12-12 追加全屏入口）：同一队列、当前歌
// ▶ 高亮、点歌跳转（onPick 走 playAt）、点面板外 overlay
// 关闭不穿透到下层。打开时当前歌滚进面板可视区，长队列
// 也一眼看到高亮在哪。定位差异只靠 panelClassName 覆盖
// （播放栏向上弹、全屏顶栏向下弹），条目样式共用 pb-queue-*。
// 不感兴趣都加上（captain 2026-12-13 定）：每首后面都有，
// 点了记黑名单并移出队列（当前歌跳下一首），面板不关，
// 不误触发点歌跳转。另有普通移除 ✕（captain 2026-12-16
// 要）：只把这一份移出播放列表，不拉黑、不影响收藏歌单。
export default function QueuePanel({ queue, index, onPick, onClose, onSimilar, panelClassName, overlayClassName }: {
  queue: Song[];
  index: number;
  onPick: (index: number) => void;
  onClose: () => void;
  onSimilar?: (song: Song) => void;
  panelClassName?: string;
  overlayClassName?: string;
}) {
  const p = usePlayer();
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // 拖拽排序走 pointer 事件，不用 HTML5 draggable：Tauri
  // WebView2 原生文件拖放默认开着，会把 HTML5 拖拽吞掉，
  // 真机表现为 ⠿ 完全拖不动。pointer 自己算落点不受影响。
  // 手柄和歌名区都能起拖（歌名区要先移动过阈值，免得
  // 误伤点歌）；拖过阈值后吞掉随后的 click 不切歌。
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const suppressClickRef = useRef(false);
  const startDrag = (from: number, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let target = from;
    const rowAt = (x: number, y: number): number | null => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-queue-index]');
      if (!el || !panelRef.current?.contains(el)) return null;
      const n = Number(el.dataset.queueIndex);
      return Number.isInteger(n) ? n : null;
    };
    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        active = true;
        suppressClickRef.current = true;
        setDragFrom(from);
        setDropAt(from);
      }
      ev.preventDefault();
      const hit = rowAt(ev.clientX, ev.clientY);
      if (hit !== null) { target = hit; setDropAt(hit); }
      // 拖到面板上下沿自动滚动，长队列能拖到看不见的行。
      const panel = panelRef.current;
      if (panel) {
        const r = panel.getBoundingClientRect();
        if (ev.clientY < r.top + 36) panel.scrollTop -= 14;
        else if (ev.clientY > r.bottom - 36) panel.scrollTop += 14;
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (active && target !== from) p.reorderQueue(from, target);
      setDragFrom(null);
      setDropAt(null);
      // 拖完随后的 click（点歌/关面板）吞掉，只吞这一次。
      if (active) {
        const swallow = (ev: MouseEvent) => {
          ev.stopPropagation();
          ev.preventDefault();
          window.removeEventListener('click', swallow, true);
          suppressClickRef.current = false;
        };
        window.addEventListener('click', swallow, true);
        window.setTimeout(() => {
          window.removeEventListener('click', swallow, true);
          suppressClickRef.current = false;
        }, 300);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  useEffect(() => {
    // block nearest 只滚面板自身，不带动外层页面/歌词列。
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return (
    <>
      <div className={overlayClassName ?? 'pb-quality-overlay'} onClick={onClose} />
      <div ref={panelRef} className={`pb-queue-panel ${panelClassName ?? ''}${dragFrom !== null ? ' queue-dragging' : ''}`} role="dialog" aria-label="播放列表">
        <div className="pb-queue-head">播放列表（{queue.length} 首）<span className="pb-queue-drag-hint">拖 ⠿ 排序</span></div>
        {queue.length === 0 && <p className="hint">队列是空的</p>}
        {queue.map((s, i) => (
          <div
            key={s.id + i}
            data-queue-index={i}
            className={`pb-queue-item ${i === index ? 'active' : ''}${dragFrom === i ? ' dragging' : ''}${dropAt === i && dragFrom !== null && dragFrom !== i ? ` drop-target ${dragFrom < i ? 'drop-after' : 'drop-before'}` : ''}`}
          >
            <span
              className="pb-queue-drag"
              title="拖动排序"
              onPointerDown={(e) => { e.preventDefault(); startDrag(i, e); }}
            >⠿</span>
            <button
              ref={i === index ? activeRef : undefined}
              className="pb-queue-pick"
              aria-current={i === index ? 'true' : undefined}
              onPointerDown={(e) => startDrag(i, e)}
              onClick={() => { if (suppressClickRef.current) return; onClose(); onPick(i); }}
            >
              {i === index
                ? <span className={`song-vinyl pb-queue-vinyl${p.playing ? ' spinning' : ''}`} aria-hidden="true"><i>▶</i></span>
                : <span className="pb-queue-idx">{i + 1}</span>}
              {/* 歌名/歌手上下两行（captain 2026-12-16 截图：
                  并排时被功能按钮挤成竖条看不清），各自
                  省略号截断，宽度优先给歌名。 */}
              <span className="pb-queue-meta">
                <span className="pb-queue-name">{s.name}</span>
                <span className="pb-queue-artist">{s.artist}</span>
              </span>
              {i === index && p.playing && (
                <span className="song-bars pb-queue-bars" aria-hidden="true"><i /><i /><i /></span>
              )}
            </button>
            {/* 歌曲行功能按钮与列表一致（captain 定）：下一首/相似/
                不感兴趣/＋加入本地歌单/下载/收藏/移除，点了
                不关面板、不误触发点歌跳转。整组收进 actions：
                面板窄时整组换到第二行，不挤歌名；下一首/
                不感兴趣在队列里图标化（title 说明），功能不删。 */}
            <span className="pb-queue-actions">
            {i !== index && <PlayNextButton song={s} compact />}
            {onSimilar && (
              <button
                className="btn ghost sm pb-queue-dislike"
                title="找相似歌曲"
                onClick={(e) => { e.stopPropagation(); onClose(); onSimilar(s); }}
              >
                相似
              </button>
            )}
            <button
              className="icon-btn sm pb-queue-dislike"
              title={`不感兴趣：移除「${s.name}」并减少推荐同歌手`}
              aria-label={`不感兴趣：移除「${s.name}」并减少推荐同歌手`}
              onClick={(e) => {
                e.stopPropagation();
                markDisliked(s);
                p.removeFromQueue(s.id);
              }}
            >
              ⊘
            </button>
            <AddToPlaylistButton song={s} />
            <DownloadButton song={s} />
            <button
              className="icon-btn sm"
              title={p.favorites.has(s.id) ? '取消收藏' : '收藏'}
              onClick={(e) => { e.stopPropagation(); void p.toggleFavorite(s); }}
            >
              {p.favorites.has(s.id) ? '♥' : '♡'}
            </button>
            <button
              className="icon-btn sm pb-queue-remove"
              title={`从播放列表移除「${s.name}」（只移出队列，不拉黑）`}
              aria-label={`从播放列表移除「${s.name}」`}
              onClick={(e) => { e.stopPropagation(); p.removeQueueAt(i); }}
            >
              ✕
            </button>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
