// 第 7 批纯逻辑：歌手专辑排序、队列拖拽重排、全屏鼠标静止判定。
import type { Playlist } from './types';

export type AlbumSort = 'newest' | 'oldest' | 'name' | 'tracks';
export const ALBUM_SORTS: { id: AlbumSort; label: string }[] = [
  { id: 'newest', label: '最新优先' },
  { id: 'oldest', label: '最早优先' },
  { id: 'name', label: '名称' },
  { id: 'tracks', label: '歌曲最多' },
];

// 专辑发布时间在 extra.publish_time（sidecar 已带）；可能是
// 2020-01-02、2020/01/02 或纯年份。解析不出回 0，排序时
// 沉底，不拿假年份骗人。
export function albumPublishTime(album: Playlist): number {
  const raw = album.extra?.publish_time || album.extra?.publishtime || '';
  const m = raw.match(/(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/);
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2] || 1) - 1, Number(m[3] || 1));
}
export function sortAlbums(albums: readonly Playlist[], sort: AlbumSort): Playlist[] {
  const out = [...albums];
  const byName = (a: Playlist, b: Playlist) => a.name.localeCompare(b.name, 'zh-Hans-CN');
  if (sort === 'name') out.sort(byName);
  else if (sort === 'tracks') out.sort((a, b) => (b.track_count || 0) - (a.track_count || 0) || byName(a, b));
  else {
    const dir = sort === 'newest' ? -1 : 1;
    out.sort((a, b) => {
      const ta = albumPublishTime(a); const tb = albumPublishTime(b);
      if (!ta && !tb) return byName(a, b);
      if (!ta) return 1;
      if (!tb) return -1;
      return (ta - tb) * dir || byName(a, b);
    });
  }
  return out;
}

// 队列拖拽：把 from 移到 to，当前歌 index 跟着歌走，不串歌。
export function moveQueueItem<T>(queue: readonly T[], index: number, from: number, to: number): { queue: T[]; index: number } {
  const out = [...queue];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) {
    return { queue: out, index };
  }
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  let nextIndex = index;
  if (index === from) nextIndex = to;
  else if (from < index && to >= index) nextIndex = index - 1;
  else if (from > index && to <= index) nextIndex = index + 1;
  return { queue: out, index: nextIndex };
}

// 全屏鼠标静止 3 秒藏光标（captain 2026-12-15 定）；只藏
// 光标不藏组件，组件仍手动隐藏。菜单开着时不藏，免得找不着。
export const FS_CURSOR_HIDE_MS = 3000;
export function fsCursorShouldHide(lastMoveMs: number, nowMs: number, menuOpen: boolean): boolean {
  return !menuOpen && nowMs - lastMoveMs >= FS_CURSOR_HIDE_MS;
}
