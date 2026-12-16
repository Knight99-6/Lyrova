// 桌面歌词锁定/解锁图标（captain 2026-12-16 截图：播放栏
// 🔒 emoji 彩色格格不入）：播放栏/全屏/迷你三处共用同一
// 线条 SVG，currentColor 跟按钮文字色，不用 emoji。
// 锁定态不用高亮底色（captain 2026-12-16 定不用高亮），
// 三处统一只靠锁梁闭合/张开区分。
export default function LockIcon({ locked, size = 16 }: {
  locked: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" style={{ display: 'block' }}
    >
      <rect x="5" y="11" width="14" height="9" rx="2" />
      {locked
        ? <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        : <path d="M8 11V8a4 4 0 0 1 7.8-1.3" />}
    </svg>
  );
}
