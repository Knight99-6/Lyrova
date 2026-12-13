import { useEffect, useState } from 'react';
import { api } from './api';
import { addDislike, emptyDisliked, parseDisliked, serializeDisliked } from './disliked';
import type { DislikedStore } from './disliked';
import type { Song } from './types';

// 不感兴趣本地黑名单（模块级共享，captain 定都加上）：
// 所有歌曲列表与播放列表面板共用一份，存设置表
// disliked_songs 重启不丢。FM 页常驻挂载，续拉过滤读
// getDislikedCache() 最新值不读组件旧状态。
let dislikedCache: DislikedStore = emptyDisliked();
let dislikedLoaded = false;
const dislikedListeners = new Set<() => void>();
function notifyDisliked() { dislikedListeners.forEach((fn) => fn()); }
async function ensureDislikedLoaded(): Promise<void> {
  if (dislikedLoaded) return;
  dislikedLoaded = true;
  try {
    const st = await api.settings();
    // 加载期间可能已标了新歌：合并而不是覆盖，免得刚标的
    // 被旧设置冲掉。已标的歌/歌手次数取较大者。
    const loaded = parseDisliked(st.disliked_songs);
    const songs = [...loaded.songs];
    for (const id of dislikedCache.songs) if (!songs.includes(id)) songs.push(id);
    const artists = { ...loaded.artists };
    for (const [k, n] of Object.entries(dislikedCache.artists)) {
      artists[k] = Math.max(artists[k] ?? 0, n);
    }
    dislikedCache = { songs, artists };
    notifyDisliked();
  } catch { /* 读不到按空黑名单，不挡推荐 */ }
}
export function getDislikedCache(): DislikedStore {
  return dislikedCache;
}
export function markDisliked(song: Song): void {
  dislikedCache = addDislike(dislikedCache, song);
  notifyDisliked();
  void api.saveSettings({ disliked_songs: serializeDisliked(dislikedCache) }).catch(() => undefined);
}
export function useDisliked(): DislikedStore {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((v) => v + 1);
    dislikedListeners.add(fn);
    void ensureDislikedLoaded();
    return () => { dislikedListeners.delete(fn); };
  }, []);
  return dislikedCache;
}
