// 无缝/淡入淡出（功能 7）与弱网重试（功能 12）的纯逻辑：
// 斜坡曲线、自动下一首判定、预载/淡变时机、重试退避。
// 实际双 deck 播放、定时器与状态切换在 player.tsx；
// 本文件不碰 DOM，方便 node 直接测（scripts/test-crossfade.mjs）。

export type CrossfadeRepeat = 'off' | 'all' | 'one';

// 淡变秒数上限：设置页（主线）给的档位若超过此值按此值执行，
// 免得误填大数让两首歌长时间叠在一起。0 = 关闭（默认），
// 关闭时 player.tsx 走与原来完全一致的单 deck 路径。
export const CROSSFADE_MAX_SECONDS = 20;

// 预载提前量：淡变开时当前歌剩余 crossfade + 本值秒开始预取。
export const PRELOAD_LEAD_SECONDS = 15;

// 提前缓存下一首（captain 2026-12-13 定）：淡变关也预取，
// 当前歌剩余本值秒开始取链+缓冲下一首，播完/手动下一首
// 直接播已缓冲的无缝衔接。45 秒够取链（补播竞速上限约
// 15 秒）+缓冲，又不在歌刚开始就抢当前播放的带宽；
// 切歌作废的白耗也只限尾段。
export const PREFETCH_LEAD_SECONDS = 45;

/** 设置表 crossfade_seconds 归一化：非法/负数按 0（关）。 */
export function normalizeCrossfadeSeconds(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(CROSSFADE_MAX_SECONDS, n);
}

/**
 * 等功率斜坡增益：progress 0→1 时 outgoing 1→0、incoming 0→1，
 * 两路功率和恒定（cos²+sin²=1），叠播区不忽大忽小。
 * 线性斜坡中点两路各 0.5、总功率掉一半，听感会凹下去，不用。
 */
export function crossfadeGains(progress: number): { out: number; inn: number } {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const angle = (p * Math.PI) / 2;
  return { out: Math.cos(angle), inn: Math.sin(angle) };
}

/**
 * 自动播完时下一首的下标（预载抽定用），规则与 player.next(true)
 * 一致，但单曲循环返回 null：不把同一首歌淡进它自己，
 * 仍走 ended 后整条重播的原路径，行为不变。
 * 顺序播放最后一首且 repeat=off 返回 null（播完停，不预载）。
 * shuffle 时用注入的 random 抽定并记住（player 存进预载状态），
 * 手动切歌作废预载、重新抽。队列只有一首时下一首是它自己，
 * 返回 null 降级为原路径，避免同歌自淡变刷歌词/历史。
 */
export function nextAutoIndex(opts: {
  queueLength: number;
  index: number;
  repeat: CrossfadeRepeat;
  shuffle: boolean;
  random?: () => number;
}): number | null {
  const { queueLength, index, repeat, shuffle } = opts;
  if (queueLength <= 1 || index < 0 || index >= queueLength) return null;
  if (repeat === 'one') return null;
  if (shuffle) {
    const random = opts.random ?? Math.random;
    // 与 player.next 的抽法一致：抽到当前首就重抽；random 被
    // 注入成退化序列时最多试 10 次后顺移一首，防死循环。
    for (let i = 0; i < 10; i++) {
      const idx = Math.floor(random() * queueLength);
      if (idx >= 0 && idx < queueLength && idx !== index) return idx;
    }
    return (index + 1) % queueLength;
  }
  const idx = index + 1;
  if (idx < queueLength) return idx;
  return repeat === 'all' ? 0 : null;
}

/** 是否到了预载下一首的时机（剩余提前缓存量以内，淡变关也预载）。 */
export function shouldPreload(opts: {
  crossfadeSeconds: number;
  playing: boolean;
  loading: boolean;
  duration: number;
  currentTime: number;
  sleepSong: boolean; // 睡眠「播完当前歌」：不预载、不淡变
  hasNext: boolean;
}): boolean {
  const { crossfadeSeconds, playing, loading, duration, currentTime, sleepSong, hasNext } = opts;
  if (!playing || loading || sleepSong || !hasNext) return false;
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const remaining = duration - currentTime;
  const lead = Math.max(PREFETCH_LEAD_SECONDS, crossfadeSeconds + PRELOAD_LEAD_SECONDS);
  return remaining > 0 && remaining <= lead;
}

/**
 * 淡变实际时长：剩余比设定短（seek 跳进淡变窗/预载迟到）时
 * 按剩余缩短，不拖过歌尾；剩余太小返回 0 表示直接硬切
 * （预载 deck 已就绪时 ended 兜底走这条，仍无取链间隙）。
 */
export function fadeDurationSeconds(crossfadeSeconds: number, remaining: number): number {
  if (crossfadeSeconds <= 0 || !Number.isFinite(remaining) || remaining <= 0.3) return 0;
  return Math.min(crossfadeSeconds, remaining);
}

/**
 * 有效淡变秒数：短歌（间奏/尾奏）封顶半首，免得淡变在歌刚
 * 开始就启动、两首长时间叠播。触发时机与斜坡时长都用它。
 */
export function effectiveFadeSeconds(crossfadeSeconds: number, duration: number): number {
  if (crossfadeSeconds <= 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return crossfadeSeconds;
  return Math.min(crossfadeSeconds, duration / 2);
}

// 弱网自动重取链：最多重试 3 次，退避 1s/2s/4s。
// 次数按「连续失败」计，续播成功推进一段后 player 清零。
export const MAX_PLAYBACK_RETRIES = 3;

export function retryDelayMs(attempt: number): number {
  const a = Math.max(0, Math.floor(Number.isFinite(attempt) ? attempt : 0));
  return Math.min(1000 * 2 ** a, 8000);
}

export function shouldRetryPlayback(failedAttempts: number): boolean {
  return failedAttempts < MAX_PLAYBACK_RETRIES;
}

// 缓冲看门狗（2026-12-23 captain 实测《修炼爱情》一直缓冲）：
// waiting/stalled 只显「缓冲中」没有超时，上游发了响应头就
// 断流/滴水时 error 事件不触发、play() 不结算，能无限缓冲。
// 缓冲持续本值且播放进度没推进，判定卡死，自动重取链换源；
// 重试用尽走最终失败自动下一首，不无限等。
export const BUFFERING_STALL_MS = 12000;

/** 缓冲是否卡死：bufferingSince 为进入缓冲时刻（ms），
 * lastProgressAt 为最近一次进度推进时刻（ms）。 */
export function bufferingStalled(
  bufferingSince: number, lastProgressAt: number, now: number,
  stallMs: number = BUFFERING_STALL_MS,
): boolean {
  if (!Number.isFinite(bufferingSince) || bufferingSince <= 0) return false;
  const since = Math.max(bufferingSince, Number.isFinite(lastProgressAt) ? lastProgressAt : 0);
  return now - since >= stallMs;
}
