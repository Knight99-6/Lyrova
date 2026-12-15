// 音质档位迁移：服务端只有 128/320/flac/high 四种真实文件，
// low（问 128，与 standard 同文件）和 higher（问 320 会被判定
// 拒绝回退 auto）是假档位，已从菜单去掉。旧设置/恢复存档里
// 若还存着这两个值，读到时映射到真实档位，避免菜单保留逻辑
// 把已删档位又加回来。
export function normalizeQuality(quality: string | null | undefined): string {
  const q = (quality || 'auto').trim().toLowerCase();
  if (q === 'low') return 'standard';
  if (q === 'higher') return 'high';
  return q || 'auto';
}

// 音质中文标签（captain 要求全中文）：播放栏标签/菜单、全屏下拉、
// 设置页、已缓存列表共用这一份，英文档位名不露到界面。
export const QUALITY_LABELS: Record<string, string> = {
  auto: '自动',
  standard: '标准 128k',
  high: '高品质 320k',
  lossless: '无损',
  hires: 'Hi-Res 无损',
};

export function qualityLabel(quality: string | null | undefined): string {
  return QUALITY_LABELS[normalizeQuality(quality)] ?? '未知音质';
}

// 音质按网络自动降（captain 2026-12-15 批准）：弱网时取链
// 档位封顶，少卡顿；只影响这一次取链，不改用户选的档位
// 与歌曲记忆，网络恢复下首自动回所选档。播放栏左边实际
// 音质如实显示降后的档。连接信息读 navigator.connection
// （WebView2 支持）；读不到就不降，不猜。
export interface NetworkInfoLike {
  effectiveType?: string;
  downlink?: number; // Mbps 估算
  saveData?: boolean;
}

const QUALITY_RANK: Record<string, number> = {
  standard: 0, high: 1, lossless: 2, hires: 3, auto: 3,
};

// 网络允许的最高档；null=不封顶。
export function networkQualityCap(conn: NetworkInfoLike | null | undefined): string | null {
  if (!conn) return null;
  const type = (conn.effectiveType || '').toLowerCase();
  const down = typeof conn.downlink === 'number' && conn.downlink > 0 ? conn.downlink : null;
  if (conn.saveData || type === 'slow-2g' || type === '2g' || (down !== null && down < 0.5)) return 'standard';
  if (type === '3g' || (down !== null && down < 2)) return 'high';
  if (down !== null && down < 6) return 'lossless';
  return null;
}

export function applyNetworkQuality(
  requested: string | null | undefined,
  conn: NetworkInfoLike | null | undefined,
  enabled = true,
): string {
  const q = normalizeQuality(requested);
  if (!enabled) return q;
  const cap = networkQualityCap(conn);
  if (!cap) return q;
  return (QUALITY_RANK[q] ?? 3) > QUALITY_RANK[cap] ? cap : q;
}

export function currentNetworkInfo(): NetworkInfoLike | null {
  try {
    const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
    return conn ?? null;
  } catch {
    return null;
  }
}
