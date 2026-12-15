// 歌单智能封面（captain 批准队列第 1 批）：本地歌单没有
// 自己的封面字段，用歌单里前四首有封面的歌拼 2×2 显示。
// 同一张封面（同专辑连着几首）只取一次，免得四格全一样；
// 不足四张就少拼几格，界面用占位格补齐 2×2。
import type { Song } from './types';

export function pickPlaylistCovers(songs: Song[], max = 4, selectedIds: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const covers: string[] = [];
  // captain 自选四首优先拼图；选的歌被删/没封面时用其余歌补齐，
  // 不留空格。selectedIds 顺序就是拼图格顺序。
  const ordered = [
    ...selectedIds.map((id) => songs.find((song) => song.id === id)).filter((x): x is Song => !!x),
    ...songs,
  ];
  for (const song of ordered) {
    const cover = song.cover?.trim();
    if (!cover || seen.has(cover)) continue;
    seen.add(cover);
    covers.push(cover);
    if (covers.length >= max) break;
  }
  return covers;
}

// 自选拼图存本机 localStorage（按歌单 id），不进平台账号；
// 解析容错：坏数据回空选，自动拼图照常。
export function playlistCoverSelectionKey(playlistId: string): string {
  return `lyrova-playlist-cover:${playlistId}`;
}
export function parsePlaylistCoverSelection(raw: string | null | undefined): string[] {
  try {
    const data = JSON.parse(raw || '[]') as unknown;
    if (!Array.isArray(data)) return [];
    return [...new Set(data.filter((x): x is string => typeof x === 'string' && !!x))].slice(0, 4);
  } catch { return []; }
}
export function togglePlaylistCoverSelection(selected: readonly string[], songId: string): string[] {
  if (selected.includes(songId)) return selected.filter((id) => id !== songId);
  return selected.length >= 4 ? [...selected] : [...selected, songId];
}
