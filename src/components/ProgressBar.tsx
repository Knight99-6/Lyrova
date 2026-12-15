import { useMemo, type CSSProperties } from 'react';
import { climaxTitle, estimateClimaxSegments } from '../lib/climax';
import type { LyricLine } from '../lib/lyrics';
import { formatDuration } from '../lib/types';

// 播放进度条（播放栏/全屏共用）：高潮段在轨道上高亮标记
// （歌词重复估算，见 lib/climax），悬停提示时间段，播到
// 高潮段内标记变亮。拿不到估算就不显示标记，行为与原
// 进度条一致；标记层不吃点击，拖动/seek 不受影响。
export default function ProgressBar({
  currentTime,
  duration,
  lyricLines,
  onSeek,
  currentLabel,
}: {
  currentTime: number;
  duration: number;
  lyricLines: LyricLine[] | null | undefined;
  onSeek: (sec: number) => void;
  currentLabel?: string;
}) {
  const segments = useMemo(
    () => estimateClimaxSegments(lyricLines, duration),
    [lyricLines, duration],
  );
  const title = segments.length ? climaxTitle(segments, formatDuration) : undefined;
  return (
    <>
      <span>{currentLabel ?? formatDuration(currentTime)}</span>
      <span className="progress-track" title={title}>
        {segments.map((s, i) => (
          <span
            key={i}
            aria-hidden="true"
            className={`climax-mark${currentTime >= s.start && currentTime <= s.end ? ' active' : ''}`}
            style={{
              left: `${(s.start / duration) * 100}%`,
              width: `${Math.max(0.8, ((s.end - s.start) / duration) * 100)}%`,
            }}
          />
        ))}
        <input
          type="range" min={0} max={duration || 0} step={0.1} value={currentTime}
          style={{ '--fill': `${duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0}%` } as CSSProperties}
          aria-label={title ? `播放进度，${title}` : '播放进度'}
          onChange={(e) => onSeek(parseFloat(e.target.value))}
        />
      </span>
      <span>{formatDuration(duration)}</span>
    </>
  );
}
