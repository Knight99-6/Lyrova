// 私人 FM 无限连播纯逻辑（captain 问能不能无限播后补齐）：
// - 队列剩余 <= FM_REFILL_REMAINING 首就续拉下一批入队；
// - 去重只挡当前歌、待播队列和最近播过的 FM_RECENT_EXCLUDE
//   首，更早播过的歌允许重新入队——旧逻辑拿全部历史去重，
//   接口回重复歌时 fresh=0，播完这批就停，越播越容易断；
// - 续拉失败/没新歌按退避重试，不再只等切到下一首，最后一
//   首续拉失败也有重试机会；
// - 入队时裁掉 FM_HISTORY_KEEP 首之前的历史，队列不无限涨
//   （播放状态存档队列上限 100 首，涨过头重启恢复会错位）。

export const FM_REFILL_REMAINING = 4;
export const FM_RECENT_EXCLUDE = 10;
export const FM_HISTORY_KEEP = 20;
export const FM_RECYCLE_BATCH = 5;

// 从接口返回里挑能入队的新歌：排除当前+待播+最近播过，
// 批内自去重。更早的历史歌不在排除范围，可循环回来。
export function selectFmFresh<T extends { id: string }>(
  list: T[],
  queue: readonly { id: string }[],
  index: number,
): T[] {
  const from = Math.max(0, index - FM_RECENT_EXCLUDE);
  const blocked = new Set(queue.slice(from).map((s) => s.id));
  const seen = new Set<string>();
  return list.filter((s) => {
    if (!s.id || blocked.has(s.id) || seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

// 续拉重试退避：5s -> 10s -> 20s -> 30s 封顶，
// 接口短暂抽风/限流时不猛打，恢复后自动接上。
export function fmRetryDelayMs(attempt: number): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(30_000, 5_000 * 2 ** n);
}

// 兜底循环批次：续拉实在拉不到新歌（接口挂了/只回重复）
// 且队列播到尾时，拿最早播过的一批重新入队接着播，
// 不让 FM 停住。排除当前歌，批内去重，最多 FM_RECYCLE_BATCH。
export function recycleFmBatch<T extends { id: string }>(
  queue: readonly T[],
  index: number,
): T[] {
  const currentId = queue[index]?.id;
  const seen = new Set<string>();
  const batch: T[] = [];
  for (const s of queue) {
    if (batch.length >= FM_RECYCLE_BATCH) break;
    if (!s.id || s.id === currentId || seen.has(s.id)) continue;
    seen.add(s.id);
    batch.push(s);
  }
  return batch;
}
