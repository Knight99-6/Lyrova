// 播放历史搜索（captain 2026-12-15 批准）：在已加载的历史
// 里按歌名/歌手/专辑过滤，多个词空格分开要全部命中；
// 大小写不敏感。空搜索返回全部。
export interface HistorySearchable {
  name?: string;
  artist?: string;
  album?: string;
}

export function filterHistoryByQuery<T extends HistorySearchable>(items: T[], query: string): T[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return items;
  return items.filter((item) => {
    const hay = `${item.name ?? ''} ${item.artist ?? ''} ${item.album ?? ''}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}
