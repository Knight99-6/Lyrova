// 任务栏显示歌曲歌手（2026-12-16 captain 要）：Windows 任务栏
// 按钮文字与悬停缩略图标题取的是主窗口标题，所以播放时把
// 窗口标题改成「歌名 - 歌手 · Lyrova」，歌名在最前、任务栏
// 截断也先看到歌名；暂停加 ⏸ 前缀一眼分清播没播；没歌或
// 歌名为空恢复 Lyrova。托盘悬停提示同步同一串（Rust 侧
// set_taskbar_title 一并设置）。
export function taskbarTitle(
  song: { name?: string | null; artist?: string | null } | null | undefined,
  playing: boolean,
): string {
  const name = (song?.name ?? '').trim();
  if (!name) return 'Lyrova';
  const artist = (song?.artist ?? '').trim();
  const base = artist ? `${name} - ${artist} · Lyrova` : `${name} · Lyrova`;
  return playing ? base : `⏸ ${base}`;
}
