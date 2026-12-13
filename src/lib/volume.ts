// 全局音量持久化（captain 定：记住上次关软件时音量，重启恢复）。
// 设置表两键：volume 是全局音量（0 = 静音状态本身），
// volume_before_mute 是静音前音量，重启后取消静音回这个值，
// 不回写死的 0.8。歌曲记忆里的每首音量优先级更高：切到记过
// 的歌套歌曲记忆，没记过/记忆关套这里的全局音量。

export const VOLUME_DEFAULT = 0.8;

// 滚轮调音量：每格 5%，上滚加、下滚减，钳制 0–1。
export const VOLUME_WHEEL_STEP = 0.05;
export function volumeAfterWheel(volume: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return normalizeVolume(volume);
  const next = normalizeVolume(volume) + (deltaY < 0 ? VOLUME_WHEEL_STEP : -VOLUME_WHEEL_STEP);
  return Math.round(Math.min(1, Math.max(0, next)) * 100) / 100;
}

export function normalizeVolume(v: unknown, fallback: number = VOLUME_DEFAULT): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v)
    : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) {
    return Math.min(1, Math.max(0, Number.isFinite(fallback) ? fallback : VOLUME_DEFAULT));
  }
  return Math.min(1, Math.max(0, n));
}

export interface VolumeSettings {
  volume: number; // 0–1，0 即静音
  lastVolume: number; // 静音前音量，恒 >0，取消静音回它
}

export function parseVolumeSettings(
  st: Record<string, string> | null | undefined,
): VolumeSettings {
  const volume = normalizeVolume(st?.volume);
  const last = normalizeVolume(st?.volume_before_mute, volume > 0 ? volume : VOLUME_DEFAULT);
  return { volume, lastVolume: last > 0 ? last : (volume > 0 ? volume : VOLUME_DEFAULT) };
}

// 落设置表的两键。lastVolume 非正时用当前音量/默认兜底，
// 存进去的静音前音量恒 >0，重启取消静音不会回 0。
export function volumeSettingsPatch(volume: number, lastVolume: number): Record<string, string> {
  const v = normalizeVolume(volume);
  const last = normalizeVolume(lastVolume, v > 0 ? v : VOLUME_DEFAULT);
  return {
    volume: String(v),
    volume_before_mute: String(last > 0 ? last : (v > 0 ? v : VOLUME_DEFAULT)),
  };
}
