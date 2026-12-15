import { useEffect, useRef, type CSSProperties } from 'react';
import { volumeAfterWheel } from '../lib/volume';

// 音量按钮（captain 追加）：喇叭图标点按静音/恢复，滑杆调
// 音量；全屏顶栏与主播放栏共用同一组件、同一 volume 状态同步。
// 鼠标悬停滚轮每格调 5%（captain 问滚轮不动）：原生非被动
// 监听才能 preventDefault 拦住页面滚动，React 合成 wheel 做不到。
export default function VolumeControl({
  volume,
  setVolume,
  toggleMute,
  className = '',
}: {
  volume: number;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  className?: string;
}) {
  const muted = volume <= 0;
  const pct = Math.round(volume * 100);
  const rootRef = useRef<HTMLSpanElement>(null);
  const stateRef = useRef({ volume, setVolume });
  stateRef.current = { volume, setVolume };
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // 触控板小步进累积满一格（约 100px）再调，鼠标一格正好一步。
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      acc += e.deltaY * unit;
      while (Math.abs(acc) >= 100) {
        const step = acc > 0 ? 100 : -100;
        acc -= step;
        const cur = stateRef.current;
        cur.setVolume(volumeAfterWheel(cur.volume, step));
        // 同步本地基准，连滚多格逐格累加不丢步。
        stateRef.current = { ...cur, volume: volumeAfterWheel(cur.volume, step) };
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  return (
    <span ref={rootRef} className={`volume-control ${className}`} title={`音量 ${pct}%（滚轮调节）`}>
      <button
        className={`icon-btn volume-btn ${muted ? 'active' : ''}`}
        onClick={toggleMute}
        title={muted ? '取消静音' : `静音（当前音量 ${pct}%）`}
        aria-label={muted ? '取消静音' : '静音'}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor" stroke="none" />
          {muted ? (
            <>
              <path d="M15.5 9.5l5 5" />
              <path d="M20.5 9.5l-5 5" />
            </>
          ) : (
            <>
              <path d="M15 9.2a4 4 0 0 1 0 5.6" />
              {volume > 0.45 && <path d="M17.6 6.8a7.4 7.4 0 0 1 0 10.4" />}
            </>
          )}
        </svg>
      </button>
      <input
        type="range" min={0} max={1} step={0.01} value={volume}
        onChange={(e) => setVolume(parseFloat(e.target.value))}
        className="vol"
        style={{ '--fill': `${pct}%` } as CSSProperties}
        title={`音量 ${pct}%`}
        aria-label="音量"
      />
    </span>
  );
}
