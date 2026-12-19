// 补播来源标注（captain 同意）：补播时播放栏音质标签旁小字
// 显示来源平台，串歌一眼能看出来；酷狗正式版直取/缓存/本地
// 不标，概念版补的链标「酷狗概念版」分清。平台歌单直取标
// 平台名（不是补播，不写「补播」）。
const PLATFORM_NAMES: Record<string, string> = {
  // 酷狗也是普通候选平台：非酷狗源歌由酷狗搜同版胜出时
  // 标「酷狗补播」；酷狗源歌直取后端不回 source_platform，不标。
  kugou: '酷狗',
  'kugou-lite': '酷狗概念版',
  netease: '网易云',
  qq: 'QQ音乐',
  soda: '汽水',
  bilibili: 'B站',
  kuwo: '酷我',
  bodian: '波点',
};

/** 平台中文名（报错文案用）；未知/酷狗直取回空，调用方兜底。 */
export function platformDisplayName(platform: string | null | undefined): string {
  return PLATFORM_NAMES[(platform ?? '').trim()] ?? '';
}

export function sourcePlatformLabel(
  platform: string | null | undefined,
  kind: string | null | undefined,
): string {
  const name = PLATFORM_NAMES[(platform ?? '').trim()];
  if (!name) return '';
  return kind === 'fallback' ? `${name}补播` : name;
}
