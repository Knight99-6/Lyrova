// 主界面主题（captain 定四版都留+自定义）：93深蓝紫玻璃 /
// 94樱粉浅色 / 95墨绿金 / 96极简黑白 / custom 上传图片视频背景。
export const APP_THEMES = [
  { value: 'blue-purple', label: '深蓝紫玻璃' },
  { value: 'sakura-light', label: '樱粉浅色' },
  { value: 'green-gold', label: '墨绿金' },
  { value: 'mono', label: '极简黑白' },
  { value: 'custom', label: '自定义背景' },
  { value: 'ai-cover', label: 'AI主题·封面取色' },
] as const;
export type AppTheme = (typeof APP_THEMES)[number]['value'];
export function normalizeAppTheme(v: string | undefined): AppTheme {
  return APP_THEMES.some((t) => t.value === v) ? (v as AppTheme) : 'blue-purple';
}

// 自定义背景取主色：从图片/视频帧像素里挑饱和像素平均，
// 再压成柔和低饱和按钮色（107-110 观感），不刺眼。
export function dominantColor(pixels: ArrayLike<number>): [number, number, number] | null {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i + 2 < pixels.length; i += 16) {
    const pr = pixels[i], pg = pixels[i + 1], pb = pixels[i + 2];
    const mx = Math.max(pr, pg, pb), mn = Math.min(pr, pg, pb);
    if (mx < 40 || mx > 245) continue;
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    if (sat < 0.18) continue;
    r += pr; g += pg; b += pb; n++;
  }
  if (!n) return null;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

export function softButtonVars(rgb: [number, number, number] | null): Record<string, string> {
  if (!rgb) return {};
  const [r, g, b] = rgb;
  // 向中灰收 35% 降饱和，亮度钳到柔和区。
  const soft = [r, g, b].map((v) => Math.round(v * 0.65 + 110 * 0.35));
  const dark = soft.map((v) => Math.round(v * 0.72));
  const lum = 0.299 * soft[0] + 0.587 * soft[1] + 0.114 * soft[2];
  return {
    '--btn-bg': `rgb(${soft.join(',')})`,
    '--btn-bg-hover': `rgb(${dark.join(',')})`,
    '--btn-fg': lum > 165 ? '#2b2b33' : '#ffffff',
    '--btn-ghost-bg': `rgba(${soft.join(',')},.18)`,
    '--btn-ghost-fg': '#f2f3f8',
    '--btn-border': `rgba(${soft.join(',')},.45)`,
  };
}

// AI主题（本地取色生成，不联网）：按当前歌曲封面主色生成整套
// 深色渐变背景+强调色+柔和按钮色，切歌自动跟随。
export function aiThemeVars(rgb: [number, number, number] | null): Record<string, string> {
  if (!rgb) return {};
  const [r, g, b] = rgb;
  const deep = [r, g, b].map((v) => Math.round(v * 0.22 + 8));
  const mid = [r, g, b].map((v) => Math.round(v * 0.42 + 10));
  const accent = [r, g, b].map((v) => Math.min(255, Math.round(v * 1.15 + 30)));
  return {
    ...softButtonVars(rgb),
    '--ai-bg1': `rgb(${deep.join(',')})`,
    '--ai-bg2': `rgb(${mid.join(',')})`,
    '--ai-accent': `rgb(${accent.join(',')})`,
    '--ai-panel': `rgba(${deep.join(',')},.78)`,
  };
}
