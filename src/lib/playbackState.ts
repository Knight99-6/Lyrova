// 重启恢复上次播放的存取格式：存 sidecar 设置表 playback_state
// （JSON 字符串）。队列上限 100 首防设置表膨胀；解析失败一律
// 返回 null，启动时静默回退空状态。
import type { Song } from './types';
import { normalizeQuality } from './quality';

export interface PlaybackState {
  queue: Song[];
  index: number;
  currentTime: number;
  quality: string;
  // 队列来源（'fm'=私人 FM）：重启恢复后 FM 还能自动续拉
  // 无限连播；旧存档没有这个字段，按空处理。
  source?: string;
}

export const PLAYBACK_QUEUE_CAP = 100;

export function serializePlaybackState(state: PlaybackState): string {
  const queue = state.queue.slice(0, PLAYBACK_QUEUE_CAP);
  const index = Math.min(Math.max(0, state.index), Math.max(0, queue.length - 1));
  return JSON.stringify({
    queue,
    index,
    currentTime: Number.isFinite(state.currentTime) && state.currentTime > 0 ? state.currentTime : 0,
    quality: normalizeQuality(state.quality),
    source: state.source || '',
  });
}

function isSong(v: unknown): v is Song {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return typeof s.id === 'string' && s.id !== '' && typeof s.name === 'string';
}

export function parsePlaybackState(raw: string | undefined | null): PlaybackState | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(data.queue)) return null;
    const queue = data.queue.filter(isSong).slice(0, PLAYBACK_QUEUE_CAP);
    if (queue.length === 0) return null;
    let index = typeof data.index === 'number' && Number.isFinite(data.index) ? Math.floor(data.index) : 0;
    index = Math.min(Math.max(0, index), queue.length - 1);
    const currentTime = typeof data.currentTime === 'number' && Number.isFinite(data.currentTime) && data.currentTime > 0
      ? data.currentTime
      : 0;
    const quality = normalizeQuality(typeof data.quality === 'string' ? data.quality : 'auto');
    const source = typeof data.source === 'string' ? data.source : '';
    return { queue, index, currentTime, quality, source };
  } catch {
    return null;
  }
}
