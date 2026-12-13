// 迷你播放器边缘自动缩进（QQ 式贴边隐藏）的纯几何逻辑：
// 窗口拖到显示器边缘附近、鼠标移开后滑出屏幕只留一条边，
// 点露在外面的箭头再滑回来。全部逻辑坐标（CSS px），
// 调用方负责物理/逻辑换算（同桌面歌词窗钳制位置的做法）。

export type MiniEdge = 'left' | 'right' | 'top' | 'bottom';

export interface MiniRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// 贴边判定阈值：窗口边缘离显示器边缘不超过这么多 px
// 就算贴边。太小难触发（拖放落点很难分毫不差），
// 太大则离边还有一段距离就缩进、显得自作主张。
export const MINI_EDGE_THRESHOLD = 12;
// 缩进后留在屏幕内的边宽：一小截就行（captain 2026-12-13 定），
// 箭头缩到这条边里仍可点/可碰，不占屏幕。
export const MINI_EDGE_PEEK = 12;

/**
 * 窗口当前贴着哪条边（四边都算，取距离最近的一条）；
 * 都不在阈值内返回 null。窗口已经大半出屏（缩进中）时
 * 距离为负、同样算贴边，调用方靠自身状态区分。
 */
export function detectMiniEdge(
  win: MiniRect,
  monitor: MiniRect,
  threshold: number = MINI_EDGE_THRESHOLD,
): MiniEdge | null {
  const distances: Array<[MiniEdge, number]> = [
    ['left', win.x - monitor.x],
    ['right', monitor.x + monitor.width - (win.x + win.width)],
    ['top', win.y - monitor.y],
    ['bottom', monitor.y + monitor.height - (win.y + win.height)],
  ];
  let best: MiniEdge | null = null;
  let bestDist = Infinity;
  for (const [edge, dist] of distances) {
    if (dist <= threshold && dist < bestDist) {
      best = edge;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * 展开位置：贴边那一侧与显示器边缘齐平（吸附），
 * 另一轴保持当前坐标但钳制在显示器内（贴角时不越界）。
 */
export function miniEdgeHome(
  edge: MiniEdge,
  win: MiniRect,
  monitor: MiniRect,
): { x: number; y: number } {
  const clampX = Math.min(
    Math.max(win.x, monitor.x),
    monitor.x + Math.max(0, monitor.width - win.width),
  );
  const clampY = Math.min(
    Math.max(win.y, monitor.y),
    monitor.y + Math.max(0, monitor.height - win.height),
  );
  switch (edge) {
    case 'left': return { x: monitor.x, y: clampY };
    case 'right': return { x: monitor.x + monitor.width - win.width, y: clampY };
    case 'top': return { x: clampX, y: monitor.y };
    case 'bottom': return { x: clampX, y: monitor.y + monitor.height - win.height };
  }
}

/**
 * 缩进位置：从展开位置沿贴边方向滑出屏幕，
 * 只留 peek px 在屏幕内，箭头按钮露在外面供点击唤回。
 */
export function miniEdgeTucked(
  edge: MiniEdge,
  home: { x: number; y: number },
  win: { width: number; height: number },
  peek: number = MINI_EDGE_PEEK,
): { x: number; y: number } {
  switch (edge) {
    case 'left': return { x: home.x - (win.width - peek), y: home.y };
    case 'right': return { x: home.x + (win.width - peek), y: home.y };
    case 'top': return { x: home.x, y: home.y - (win.height - peek) };
    case 'bottom': return { x: home.x, y: home.y + (win.height - peek) };
  }
}
