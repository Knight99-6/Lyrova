// 精致版播放/暂停按钮（captain 要求换样式）：圆形渐变+
// 主题色光晕、SVG 图标居中、hover 放大、播放/暂停图标
// 交叉淡入缩放平滑切换（captain 定放大缩小保留）。全屏与主播放条共用同一组件保持
// 一致；全屏主题色经 --fs-accent 注入，播放条用默认蓝紫。
export function ShuffleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 3h5v5" />
      <path d="M4 20 21 3" />
      <path d="M21 16v5h-5" />
      <path d="m15 15 6 6" />
      <path d="M4 4l5 5" />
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
