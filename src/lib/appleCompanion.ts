// Apple Music 伴侣窗口桥（网页登录路）：资料/歌单/歌词/播放
// 经 Rust 白名单操作在伴侣窗页面内 MusicKit 完成，凭据不出
// 伴侣窗。官方路（自备密钥）走 sidecar HTTP，不走这里。
import { invoke } from '@tauri-apps/api/core';
import type { Playlist, Song } from './types';

async function appleEval<T>(op: string, payload: Record<string, unknown> = {}): Promise<T> {
  const text = await invoke<string>('apple_companion_eval', {
    op,
    payload: JSON.stringify(payload),
  });
  const out = JSON.parse(text) as T & { error?: string };
  if (out && typeof out === 'object' && out.error) throw new Error(out.error);
  return out;
}

export async function appleCompanionOpen(show: boolean): Promise<void> {
  await invoke('apple_companion_open', { show });
}

export interface AppleStatus {
  authorized: boolean;
  storefront: string;
  previewOnly: boolean;
  hasSubscription: boolean;
}

export const appleStatus = () => appleEval<AppleStatus>('status');

export const appleProfile = () =>
  appleEval<{ name: string; avatar: string; storefront: string; diag?: string }>('profile');

export async function applePlaylists(): Promise<Playlist[]> {
  const r = await appleEval<{ playlists: Playlist[] }>('playlists');
  return r.playlists || [];
}

export async function applePlaylistSongs(id: string): Promise<Song[]> {
  const r = await appleEval<{ songs: Song[] }>('playlistTracks', { id });
  return r.songs || [];
}

export async function appleSearch(term: string, storefront?: string): Promise<Song[]> {
  const r = await appleEval<{ songs: Song[] }>('search', { term, storefront: storefront || '' });
  return r.songs || [];
}

export async function appleLyrics(catalogId: string, storefront?: string): Promise<string> {
  const r = await appleEval<{ ttml: string }>('lyrics', {
    catalogId,
    storefront: storefront || '',
  });
  return r.ttml || '';
}

export const applePlay = (catalogId: string, volume: number, storefront?: string) =>
  appleEval<{ ok: boolean }>('play', {
    catalogId,
    volume,
    storefront: storefront || '',
    startTime: 0,
  });

export const applePause = () => appleEval<{ ok: boolean }>('pause');
export const appleResume = () => appleEval<{ ok: boolean }>('resume');
export const appleSeek = (time: number) => appleEval<{ ok: boolean }>('seek', { time });
export const appleVolume = (volume: number) =>
  appleEval<{ ok: boolean }>('volume', { volume });

export interface ApplePlaybackStatus {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  catalogId: string;
  playbackState: number;
}

export const applePlaybackStatus = () => appleEval<ApplePlaybackStatus>('playbackStatus');
