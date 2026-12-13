// 睡眠定时纯逻辑：选项、剩余时间、到期淡出比例。
// 实际定时器与暂停在 player.tsx；状态不持久化，重启失效。

export type SleepMode = 'off' | 'minutes' | 'song';

export interface SleepState {
  mode: SleepMode;
  endsAt: number | null; // epoch ms，mode=minutes 时有值
}

export const SLEEP_OFF: SleepState = { mode: 'off', endsAt: null };
export const SLEEP_MINUTE_OPTIONS = [15, 30, 60] as const;
export const SLEEP_FADE_MS = 3000;

export function sleepForMinutes(minutes: number, now: number): SleepState {
  return { mode: 'minutes', endsAt: now + minutes * 60_000 };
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

// 到期前 SLEEP_FADE_MS 内线性淡出：返回 0..1 的音量比例。
export function sleepFadeRatio(remainingMs: number): number {
  if (remainingMs >= SLEEP_FADE_MS) return 1;
  if (remainingMs <= 0) return 0;
  return remainingMs / SLEEP_FADE_MS;
}
