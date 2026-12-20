// 无边框铺满式全屏（captain 批准预览）：不走 Tauri 真全屏
// setFullscreen——tao 内部 hide/show 瞬间消失、任务栏按钮闪没
// （knight 日志实证）。改为记住窗口位置大小，平滑扩到当前屏
// 整屏、退出缩回原位，任务栏按钮不销毁。
export interface WinRect { x: number; y: number; width: number; height: number }

export const FS_WINDOW_ANIM_MS = 360;

// easeInOutCubic：起步收尾都慢，中段快，扩屏不生硬不闪。
export function fsEaseInOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function fsLerpRect(from: WinRect, to: WinRect, t: number): WinRect {
  const e = fsEaseInOut(t);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * e);
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    width: Math.max(1, mix(from.width, to.width)),
    height: Math.max(1, mix(from.height, to.height)),
  };
}
