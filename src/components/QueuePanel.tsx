import { useEffect, useRef, useState } from 'react';
import { usePlayer } from '../lib/player';
import { markDisliked } from '../lib/dislikedStore';
import { AddToPlaylistButton, DownloadButton } from './SongActions';
import type { Song } from '../lib/types';

// 播放列表面板（播放栏 ☰ 与全屏歌词顶栏 ☰ 共用同一组件，
// captain 2026-12-12 追加全屏入口）：同一队列、当前歌
// ▶ 高亮、点歌跳转（onPick 走 playAt）、点面板外 overlay
// 关闭不穿透到下层。打开时当前歌滚进面板可视区，长队列
// 也一眼看到高亮在哪。定位差异只靠 panelClassName 覆盖
// （播放栏向上弹、全屏顶栏向下弹），条目样式共用 pb-queue-*。
// 不感兴趣都加上（captain 2026-12-13 定）：每首后面都有，
// 点了记黑名单并移出队列（当前歌跳下一首），面板不关，
// 不误触发点歌跳转。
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
  // 拖拽排序：拖手柄起拖，悬停行上沿/下沿提示落点，放下重排。
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  useEffect(() => {
    // block nearest 只滚面板自身，不带动外层页面/歌词列。
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return (
    <>
      <div className={overlayClassName ?? 'pb-quality-overlay'} onClick={onClose} />
      <div className={`pb-queue-panel ${panelClassName ?? ''}`} role="dialog" aria-label="播放列表">
        <div className="pb-queue-head">播放列表（{queue.length} 首）<span className="pb-queue-drag-hint">拖 ⠿ 排序</span></div>
        {queue.length === 0 && <p className="hint">队列是空的</p>}
        {queue.map((s, i) => (
          <div
            key={s.id + i}
            className={`pb-queue-item ${i === index ? 'active' : ''}${dragFrom === i ? ' dragging' : ''}${dropAt === i && dragFrom !== null && dragFrom !== i ? ' drop-target' : ''}`}
            onDragOver={(e) => { if (dragFrom !== null) { e.preventDefault(); setDropAt(i); } }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragFrom !== null) p.reorderQueue(dragFrom, i);
              setDragFrom(null); setDropAt(null);
            }}
          >
            <span
              className="pb-queue-drag"
              title="拖动排序"
              draggable
              onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
              onDragEnd={() => { setDragFrom(null); setDropAt(null); }}
            >⠿</span>
            <button
              ref={i === index ? activeRef : undefined}
              className="pb-queue-pick"
              aria-current={i === index ? 'true' : undefined}
              onClick={() => { onClose(); onPick(i); }}
            >
              {i === index
                ? <span className={`song-vinyl pb-queue-vinyl${p.playing ? ' spinning' : ''}`} aria-hidden="true"><i>▶</i></span>
                : <span className="pb-queue-idx">{i + 1}</span>}
              <span className="pb-queue-name">{s.name}</span>
              <span className="pb-queue-artist">{s.artist}</span>
              {i === index && p.playing && (
                <span className="song-bars pb-queue-bars" aria-hidden="true"><i /><i /><i /></span>
              )}
            </button>
            {/* 歌曲行功能按钮与列表一致（captain 定）：相似/
                不感兴趣/＋加入本地歌单/下载/收藏，点了不关
                面板、不误触发点歌跳转。 */}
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
              className="btn ghost sm pb-queue-dislike"
              title={`不感兴趣：移除「${s.name}」并减少推荐同歌手`}
              onClick={(e) => {
                e.stopPropagation();
                markDisliked(s);
                p.removeFromQueue(s.id);
              }}
            >
              不感兴趣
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
          </div>
        ))}
      </div>
    </>
  );
}
