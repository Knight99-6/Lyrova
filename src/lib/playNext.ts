// 「下一首播放」纯逻辑（captain 2026-12-15 定）：把选中的歌
// 插到当前歌正后面，当前歌播完/手动下一首就播它。实际切歌、
// 预载、随机/单曲循环下的一次性锁定在 player.tsx，本文件不
// 碰 DOM，方便 node 直接测（scripts/test-play-next.mjs）。
import type { Song } from './types';

/** 同一首判定：同 id 不同来源算不同歌（与失败名单口径一致）。 */
export function sameSongIdentity(
  a: { id: string; source?: string },
  b: { id: string; source?: string },
): boolean {
  return a.id === b.id && (a.source ?? '') === (b.source ?? '');
}

export interface PlayNextResult {
  queue: Song[];
  index: number; // 当前歌在新队列里的下标，跟着歌走不串歌
  at: number; // 目标歌在新队列里的下标（= index + 1，当前歌本身时 = index）
  changed: boolean; // 队列顺序是否真的变了（已是下一首/就是当前歌时不变）
}

/**
 * 把 song 挪/插到当前歌（index）正后面：
 * - 队列里没有：插入 index+1；
 * - 已在队列别处：挪过来不重复一份，当前歌 index 跟着修正；
 * - 已经是下一首：原样返回 changed=false（player 只需锁定）；
 * - 就是当前歌本身：原样返回 at=index，player 不锁定不打断。
 * index 无效（没在播）：队列只留这首、index=0，player 据此直接播。
 */
export function insertPlayNext(queue: readonly Song[], index: number, song: Song): PlayNextResult {
  if (index < 0 || index >= queue.length) {
    return { queue: [song], index: 0, at: 0, changed: true };
  }
  const existing = queue.findIndex((s) => sameSongIdentity(s, song));
  if (existing === index) {
    return { queue: [...queue], index, at: index, changed: false };
  }
  if (existing === index + 1) {
    return { queue: [...queue], index, at: existing, changed: false };
  }
  const out = [...queue];
  let current = index;
  let item = song;
  if (existing >= 0) {
    [item] = out.splice(existing, 1);
    if (existing < current) current -= 1;
  }
  out.splice(current + 1, 0, item);
  return { queue: out, index: current, at: current + 1, changed: true };
}
