// 不感兴趣本地黑名单（captain 定）：每日推荐没有现成的
// 酷狗负反馈端点（代码里核过），私人 FM 有 garbage 上报
// （Views 里走），两边都再记一份本地黑名单兜底：
// - 标过的歌后续推荐/FM 续拉直接过滤掉；
// - 同歌手标过 1 次：后续推荐里降到队尾（减少露出，
//   不一刀切，免得误伤同歌手喜欢的歌）；
// - 同歌手标过 >=2 次：后续推荐直接过滤该歌手。
// 存设置表 disliked_songs（JSON），重启不丢；有上限防无限涨。

import type { Song } from './types';

export interface DislikedStore {
  songs: string[]; // 歌曲 id（hash），旧→新
  artists: Record<string, number>; // 归一化歌手名 -> 不感兴趣次数
}

export const DISLIKED_SONGS_MAX = 500;
export const DISLIKED_ARTISTS_MAX = 200;
export const DISLIKED_ARTIST_BAN_AT = 2;

export function emptyDisliked(): DislikedStore {
  return { songs: [], artists: {} };
}

export function normalizeArtist(artist: string | null | undefined): string {
  return (artist ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseDisliked(raw: string | null | undefined): DislikedStore {
  if (!raw) return emptyDisliked();
  try {
    const v = JSON.parse(raw) as Partial<DislikedStore>;
    const songs = Array.isArray(v.songs)
      ? v.songs.filter((s): s is string => typeof s === 'string' && s !== '').slice(-DISLIKED_SONGS_MAX)
      : [];
    const artists: Record<string, number> = {};
    if (v.artists && typeof v.artists === 'object') {
      for (const [k, n] of Object.entries(v.artists)) {
        const key = normalizeArtist(k);
        if (key && typeof n === 'number' && Number.isFinite(n) && n > 0) {
          artists[key] = Math.floor(n);
        }
      }
    }
    return { songs: [...new Set(songs)], artists };
  } catch {
    return emptyDisliked();
  }
}

export function serializeDisliked(store: DislikedStore): string {
  return JSON.stringify(store);
}

export function addDislike(store: DislikedStore, song: Pick<Song, 'id' | 'artist'>): DislikedStore {
  const songs = store.songs.includes(song.id)
    ? store.songs
    : [...store.songs, song.id].slice(-DISLIKED_SONGS_MAX);
  const artists = { ...store.artists };
  const key = normalizeArtist(song.artist);
  // 同一首歌重复点不重复计歌手次数（行已移除，正常点不到，
  // 这里防双击/多入口重复上报把歌手误 ban）。
  if (key && !store.songs.includes(song.id)) {
    artists[key] = (artists[key] ?? 0) + 1;
    const keys = Object.keys(artists);
    if (keys.length > DISLIKED_ARTISTS_MAX) {
      // 超上限丢次数最少的（最不确定的负反馈先忘）。
      keys.sort((a, b) => artists[a] - artists[b]);
      for (const k of keys.slice(0, keys.length - DISLIKED_ARTISTS_MAX)) delete artists[k];
    }
  }
  return { songs, artists };
}

export function isDislikedSong(store: DislikedStore, song: Pick<Song, 'id'>): boolean {
  return store.songs.includes(song.id);
}

// 显式浏览列表（搜索/歌单/专辑/榜单/歌手/收藏/历史/
// 已缓存/本地）只过滤标过不感兴趣的这首歌本身，不连带
// 歌手：用户主动搜歌手/开自己歌单时，同歌手其他歌照常
// 显示；被标的歌从列表消失但数据不删（收藏/缓存/本地
// 文件/歌单成员都不动），推荐侧仍按下面规则降权/过滤。
export function filterDislikedSongs<T extends Pick<Song, 'id'>>(
  songs: T[],
  store: DislikedStore,
): T[] {
  if (store.songs.length === 0) return songs;
  const banned = new Set(store.songs);
  return songs.filter((s) => !banned.has(s.id));
}

// 推荐列表过滤：去标过的歌、去标过 >=2 次的歌手；
// 标过 1 次的歌手降到队尾（同组内保持原顺序）。
export function filterRecommended<T extends Pick<Song, 'id' | 'artist'>>(
  songs: T[],
  store: DislikedStore,
): T[] {
  if (store.songs.length === 0 && Object.keys(store.artists).length === 0) return songs;
  const kept = songs.filter((s) => {
    if (isDislikedSong(store, s)) return false;
    const n = store.artists[normalizeArtist(s.artist)] ?? 0;
    return n < DISLIKED_ARTIST_BAN_AT;
  });
  const demoted = (s: T) => ((store.artists[normalizeArtist(s.artist)] ?? 0) >= 1 ? 1 : 0);
  return kept
    .map((s, i) => ({ s, i }))
    .sort((a, b) => demoted(a.s) - demoted(b.s) || a.i - b.i)
    .map(({ s }) => s);
}
