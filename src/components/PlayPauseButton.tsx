import { useId } from 'react';

// 精致版播放/暂停按钮（captain 要求换样式）：圆形渐变+
// 主题色光晕、SVG 图标居中、hover 放大、播放/暂停图标
// 交叉淡入缩放平滑切换（captain 定放大缩小保留）。全屏与主播放条共用同一组件保持
// 一致；全屏主题色经 --fs-accent 注入，播放条用默认蓝紫。
// 随机播放图标（captain 嫌旧版丑重画）：双 S 曲线交织
// 互换上下，交叉处下层留过桥间隙（mask 挖掉上层描边
// 周围一圈），圆角箭头；线宽与循环图标统一 1.9。
export function ShuffleIcon() {
  const maskId = useId().replace(/:/g, '');
  const upper = 'M3.2 6.2h2.6c3.4 0 5.2 1.6 6.9 4.3l1.6 2.5c1.5 2.3 3.2 3.8 5.7 3.8h.3';
  const lower = 'M3.2 17.8h2.6c3.4 0 5.2-1.6 6.9-4.3l1.6-2.5c1.5-2.3 3.2-3.8 5.7-3.8h.3';
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect x="0" y="0" width="24" height="24" fill="#fff" />
          <path d={upper} stroke="#000" strokeWidth="3.4" fill="none" strokeLinecap="round" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        <path d={lower} />
        <path d="M17.9 4.8l2.4 2.4-2.4 2.4" />
      </g>
      <path d={upper} />
      <path d="M17.9 14.4l2.4 2.4-2.4 2.4" />
    </svg>
  );
}

// 循环模式图标（captain 嫌 emoji 丑）：三模式统一精致 SVG，
// 线宽 1.9 圆角端点；顺序=列表线+右箭头，列表循环=圆角
// 回环双箭头，单曲循环=回环+居中「1」。激活高亮由按钮
// .active 主题色控制（全屏 --fs-accent / 播放条金色）。
export function RepeatIcon({ mode }: { mode: 'off' | 'all' | 'one' }) {
  if (mode === 'off') {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6.5h10.5" />
        <path d="M4 12h10.5" />
        <path d="M4 17.5h6" />
        <path d="M14.5 15.2 17.8 17.5l-3.3 2.3" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.2 3.2 20.4 6.4l-3.2 3.2" />
      <path d="M20.4 6.4H8.2a4.4 4.4 0 0 0-4.4 4.4v1" />
      <path d="M6.8 20.8 3.6 17.6l3.2-3.2" />
      <path d="M3.6 17.6h12.2a4.4 4.4 0 0 0 4.4-4.4v-1" />
      {mode === 'one' && <path d="M10.6 9.6 12.4 8.3v7.4" strokeWidth="1.8" />}
    </svg>
  );
}

export default function PlayPauseButton({ playing, loading, big, onClick }: {
  playing: boolean;
  loading?: boolean;
  big?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`play-btn ${big ? 'big' : ''} ${playing ? 'is-playing' : 'is-paused'} ${loading ? 'is-loading' : ''}`}
      onClick={onClick}
      disabled={loading}
      title={loading ? '加载中…' : playing ? '暂停' : '播放'}
      aria-label={loading ? '加载中' : playing ? '暂停' : '播放'}
    >
      <span className="play-btn-ring" aria-hidden="true" />
      <svg className="play-btn-icon icon-play" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 5.3v13.4c0 .75.82 1.22 1.47.84l9.7-6.7a1 1 0 0 0 0-1.68l-9.7-6.7A1 1 0 0 0 9 5.3Z" fill="currentColor" />
      </svg>
      <svg className="play-btn-icon icon-pause" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6" y="4.5" width="4.2" height="15" rx="1.4" fill="currentColor" />
        <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4" fill="currentColor" />
      </svg>
      <span className="play-btn-spinner" aria-hidden="true" />
    </button>
  );
}
