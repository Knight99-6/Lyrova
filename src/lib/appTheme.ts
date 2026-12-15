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
// 主界面主题色（播放栏/列表强调色 --app-accent）：跟主界面
// 主题走，不跟全屏歌词版式/高亮色（captain 实报：自定义
// 青蓝背景播放栏还是粉——粉是全屏高亮自定义色）。
// custom/ai-cover 由取色函数注入，取不到用中性灰蓝。
export const APP_THEME_ACCENTS: Record<AppTheme, string> = {
  'blue-purple': '#7d8fd0',
  'sakura-light': '#f28bb4',
  'green-gold': '#c9a44c',
  mono: '#e8e8ea',
  custom: '#9aa3b8',
  'ai-cover': '#7d8fd0',
};
export function normalizeAppTheme(v: string | undefined): AppTheme {
  return APP_THEMES.some((t) => t.value === v) ? (v as AppTheme) : 'blue-purple';
}

// 独立小窗（迷你播放器）收主窗推送的主题色时只认明确的
// hex/rgb(a)，坏值回退默认蓝紫，避免 CSS 变量变成无效值后
// 整块强调色消失。主窗计算样式里 --app-accent 正是这几种写法。
export function normalizeAccentColor(
  value: string | undefined | null,
  fallback = APP_THEME_ACCENTS['blue-purple'],
): string {
  const v = value?.trim();
  if (!v) return fallback;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return v;
  const rgb = v.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i);
  if (rgb && rgb.slice(1).every((n) => Number(n) <= 255)) return v;
  return fallback;
}

// 自定义背景暗遮罩（百分比）：亮背景上白字看不见，背景层上
// 压一层可调暗遮罩保证对比度。默认 40，0=不压，最高 80。
export const APP_BG_SHADE_DEFAULT = 40;
export const APP_BG_SHADE_MAX = 80;
export function normalizeAppBgShade(v: string | number | undefined): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return APP_BG_SHADE_DEFAULT;
  return Math.min(APP_BG_SHADE_MAX, Math.max(0, Math.round(n)));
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
    '--app-accent': `rgb(${soft.join(',')})`,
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
    '--app-accent': `rgb(${accent.join(',')})`,
    '--ai-panel': `rgba(${deep.join(',')},.78)`,
  };
}
