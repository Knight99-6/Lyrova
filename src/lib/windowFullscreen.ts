// 无边框铺满式全屏（captain 批准预览）：不走 Tauri 真全屏
// setFullscreen——tao 内部 hide/show 瞬间消失、任务栏按钮闪没
// （knight 日志实证）。改为记住窗口位置大小，平滑扩到当前屏
// 整屏、退出缩回原位，任务栏按钮不销毁。
export interface WinRect { x: number; y: number; width: number; height: number }

export const FS_WINDOW_ANIM_MS = 440;

// FLIP 反演变换：窗口一次到位后，内容先按旧矩形缩放再 GPU 动画到原样。
export function fsFlipTransform(from: WinRect, to: WinRect): string {
  const sx = from.width / Math.max(1, to.width);
  const sy = from.height / Math.max(1, to.height);
  return `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${sx}, ${sy})`;
}

// smootherstep：起步收尾都慢且加速度连续，扩屏不生硬不顿挫。
export function fsEaseInOut(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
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
