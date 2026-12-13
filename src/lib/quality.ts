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
