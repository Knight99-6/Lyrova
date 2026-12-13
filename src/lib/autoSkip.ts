// 播放失败自动下一首（captain 2026-12-13 定）的纯逻辑：
// 失败选哪首、什么时候停。实际定时器/切歌在 player.tsx，
// 本文件不碰 DOM，方便 node 直接测（scripts/test-auto-skip.mjs）。
//
// 防死循环三道：
// 1. 连续失败的歌记名单，自动跳歌永不跳回名单里的歌
//    （列表循环/随机也不会绕回来重播失败歌）；
// 2. 队列里每首都在名单里 = 全失败，停，不再跳；
// 3. 连续失败封顶 MAX_CONSECUTIVE_FAILURES 首就停——
//    FM 无限续拉/超长队列全坏时（断网、音源服务挂）
//    不无限 churn 平台接口。手动切歌/一首正常播过一段
//    时间后名单清零（player.tsx 负责清）。

export type AutoSkipRepeat = 'off' | 'all' | 'one';

// 连续失败封顶：每首失败尝试本身可能耗数秒（多平台竞速），
// 20 首已足够跨过歌单里成片无版权的歌，又不至于断网时
// 对着几百首队列打一整晚接口。
export const MAX_CONSECUTIVE_FAILURES = 20;

// 失败后停一秒再跳：报错先让 captain 看见是哪首、为什么，
// 期间暂停/手动切歌可取消自动跳（player.tsx 用代际号作废）。
export const AUTO_SKIP_DELAY_MS = 1000;

/** 失败名单的键：同 id 不同来源算不同歌（补播来源不同）。 */
export function songFailureKey(song: { id: string; source?: string }): string {
  return `${song.source ?? ''}:${song.id}`;
}

/**
 * 失败后自动跳的目标下标，无可跳返回 null（停）。
 * - 顺序：当前之后第一首没失败过的；repeat=all 才绕回队首
 *   找没失败过的，repeat=off/one 不绕（one 失败不重播自己，
 *   往后走；走到队尾停）。
 * - 随机：没失败过且不是当前首的候选里抽一首。
 * - 名单已覆盖全队列或连续失败达封顶：null。
 */
export function nextAutoSkipIndex(opts: {
  queueKeys: string[];
  index: number;
  repeat: AutoSkipRepeat;
  shuffle: boolean;
  failedKeys: ReadonlySet<string>;
  random?: () => number;
}): number | null {
  const { queueKeys, index, repeat, shuffle, failedKeys } = opts;
  if (queueKeys.length <= 1 || index < 0 || index >= queueKeys.length) return null;
  if (failedKeys.size >= MAX_CONSECUTIVE_FAILURES) return null;
  if (shuffle) {
    const candidates: number[] = [];
    for (let i = 0; i < queueKeys.length; i++) {
      if (i !== index && !failedKeys.has(queueKeys[i])) candidates.push(i);
    }
    if (candidates.length === 0) return null;
    const random = opts.random ?? Math.random;
    const pick = Math.floor(random() * candidates.length);
    return candidates[Math.min(candidates.length - 1, Math.max(0, pick))];
  }
  for (let i = index + 1; i < queueKeys.length; i++) {
    if (!failedKeys.has(queueKeys[i])) return i;
  }
  if (repeat !== 'all') return null;
  for (let i = 0; i < index; i++) {
    if (!failedKeys.has(queueKeys[i])) return i;
  }
  return null;
}

/** 是否已全失败/达封顶（报错文案区分「停」的原因用）。 */
export function autoSkipExhausted(queueLength: number, failedCount: number): boolean {
  return failedCount >= MAX_CONSECUTIVE_FAILURES
    || (queueLength > 0 && failedCount >= queueLength);
}
