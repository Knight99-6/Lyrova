// 睡眠定时纯逻辑：选项、剩余时间、到期淡出比例。
// 实际定时器与暂停在 player.tsx；状态不持久化，重启失效。
//
// 睡前模式（captain 批准队列第 1 批）：复用同一套 minutes
// 定时，只多两个标记——bedtime 开时音量在整段时间内渐弱
// （原睡眠定时最后 1 分钟渐弱）、全屏歌词同步变暗，
// 到期同样暂停。原睡眠定时行为不变：bedtime 缺省 false。

export type SleepMode = 'off' | 'minutes' | 'song';

export interface SleepState {
  mode: SleepMode;
  endsAt: number | null; // epoch ms，mode=minutes 时有值
  bedtime?: boolean; // 睡前模式：渐弱 + 全屏变暗（仅 minutes）
  totalMs?: number; // 本次定时总时长，渐弱/变暗进度用
}

export const SLEEP_OFF: SleepState = { mode: 'off', endsAt: null };
export const SLEEP_MINUTE_OPTIONS = [15, 30, 60] as const;
export const BEDTIME_MINUTE_OPTIONS = [15, 30, 45, 60] as const;
export const SLEEP_FADE_MS = 60_000; // 原睡眠最后 1 分钟渐弱，不突然停

export function sleepForMinutes(minutes: number, now: number, bedtime = false): SleepState {
  return {
    mode: 'minutes',
    endsAt: now + minutes * 60_000,
    bedtime,
    totalMs: minutes * 60_000,
  };
}

export function sleepRemainingMs(sleep: SleepState, now: number): number | null {
  if (sleep.mode !== 'minutes' || sleep.endsAt === null) return null;
  return Math.max(0, sleep.endsAt - now);
}

export function formatSleepRemaining(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// 到期前最后 1 分钟平滑渐弱（captain 2026-12-15 定）：
// smoothstep 两头缓、中间匀，不像最后 3 秒那样突然没声。
export function sleepFadeRatio(remainingMs: number): number {
  if (remainingMs >= SLEEP_FADE_MS) return 1;
  if (remainingMs <= 0) return 0;
  const t = remainingMs / SLEEP_FADE_MS;
  return t * t * (3 - 2 * t);
}

// 睡前渐弱：前 20% 时间保持原音量，之后线性渐弱到 0。
// 返回 0..1 的音量比例（叠乘在用户音量上，不改用户音量本身）。
export function bedtimeFadeRatio(remainingMs: number, totalMs: number): number {
  if (!(totalMs > 0)) return sleepFadeRatio(remainingMs);
  if (remainingMs <= 0) return 0;
  const elapsedFrac = 1 - remainingMs / totalMs;
  if (elapsedFrac <= 0.2) return 1;
  return Math.max(0, 1 - (elapsedFrac - 0.2) / 0.8);
}

// 睡前变暗：全屏遮罩不透明度 0..BEDTIME_DIM_MAX，随进度
// 线性加深；不全黑，歌词到最后仍隐约可辨、控件层不遮。
// 覆盖范围（已核对层序，test-sleep-timer 有断言防回归）：
// .fs-bedtime-dim z-index 3，高于装饰层 .fs-decor/
// .fs-petals（z 1）与歌词层（z 2）、背景层（无 z），
// 所以装饰与歌词一起渐暗；顶栏/底栏/律动开关 z 70、
// 菜单 62、提示 63 在遮罩之上，睡前仍能操作与关定时。
export const BEDTIME_DIM_MAX = 0.72;
export function bedtimeDimRatio(remainingMs: number, totalMs: number): number {
  if (!(totalMs > 0) || remainingMs >= totalMs) return 0;
  if (remainingMs <= 0) return BEDTIME_DIM_MAX;
  return (1 - remainingMs / totalMs) * BEDTIME_DIM_MAX;
}

// 当前应叠乘的音量比例：睡前整段渐弱，原睡眠最后 1 分钟渐弱。
export function sleepVolumeRatio(sleep: SleepState, remainingMs: number): number {
  return sleep.bedtime
    ? bedtimeFadeRatio(remainingMs, sleep.totalMs ?? 0)
    : sleepFadeRatio(remainingMs);
}
