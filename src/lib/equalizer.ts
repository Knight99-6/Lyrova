// 均衡器纯逻辑：10 段频点、预设、增益解析/钳制。
// 实际 Web Audio 图在 player.tsx 懒建：默认平直时不建图，
// 播放链与原来完全一致，均衡器出问题也不能把播放弄没声。

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

export interface EqPreset {
  value: string;
  label: string;
  gains: number[];
}

export const EQ_PRESETS: EqPreset[] = [
  { value: 'flat', label: '平直（关闭）', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { value: 'pop', label: '流行', gains: [-1, 2, 4, 3, 0, -1, -1, 1, 3, 4] },
  { value: 'rock', label: '摇滚', gains: [4, 3, 1, -1, -2, 0, 2, 4, 5, 5] },
  { value: 'classical', label: '古典', gains: [3, 2, 1, 0, 0, 0, -1, -1, 2, 3] },
  { value: 'bass', label: '低音增强', gains: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0] },
  { value: 'vocal', label: '人声', gains: [-3, -2, -1, 2, 4, 4, 3, 1, 0, -1] },
  { value: 'treble', label: '高音增强', gains: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7] },
];

export function clampGain(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, Math.round(v)));
}

export function normalizeGains(gains: readonly number[] | undefined | null): number[] {
  return EQ_FREQUENCIES.map((_, i) => clampGain(gains?.[i] ?? 0));
}

export function parseEqGains(raw: string | undefined | null): number[] {
  if (!raw) return normalizeGains(null);
  try {
    const data = JSON.parse(raw) as unknown;
    if (Array.isArray(data)) return normalizeGains(data as number[]);
  } catch { /* 存档损坏回平直 */ }
  return normalizeGains(null);
}

export function isFlatGains(gains: readonly number[]): boolean {
  return normalizeGains(gains).every((g) => g === 0);
}

export function presetGains(value: string): number[] {
  return normalizeGains(EQ_PRESETS.find((p) => p.value === value)?.gains);
}
