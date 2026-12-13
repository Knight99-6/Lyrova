// 桌面歌词自定义样式：样式版式/字体/字号/字间距/正文颜色/
// 高亮颜色/背景透明度。默认值：极简细字、等线、字号 34px、
// 字间距 0（各版式基础字距之外不额外加）、正文白色、
// 高亮蓝色（captain 定）、背景全透明。正文（未唱）与高亮
// 覆盖层（已唱/当前词）各一个颜色，都能调——captain
// 2026-12-11 定的语义。字号整行一起变，覆盖层与正文同
// 字号逐字对齐。
//
// 版式（captain 看了多版动图挑的）：neon 镭射角标、
// minimal 极简细字、double 双行极简、vertical 竖排单列、
// 竖排樱花/月影诗行/冰晶。现版纯色、逐字跳动
// captain 2026-12-11 先后要求删除，老设置值 current/flow
// 迁移到极简细字（最接近的纯色版式）。

// neon id 保留（老设置值兼容），外观已换成 captain 定版的
// 40·镭射角标；竖排四版为定版新增（樱花/月影诗行/冰晶；
// 月亮随机已删、旧值迁移 v-moon，id 保留兼容旧设置）。
export type DlVariant =
  | 'neon' | 'minimal' | 'double' | 'vertical'
  | 'v-sakura' | 'v-moon' | 'v-ice';

export const DL_VARIANTS: { id: DlVariant; label: string }[] = [
  { id: 'neon', label: '镭射角标' },
  { id: 'minimal', label: '极简细字' },
  { id: 'double', label: '双行极简' },
  { id: 'vertical', label: '竖排单列' },
  { id: 'v-sakura', label: '竖排樱花' },
  { id: 'v-moon', label: '月影诗行' },
  { id: 'v-ice', label: '竖排冰晶' },
];

// 竖排家族：窄高窗、双列、横竖位置分开记。
export function dlIsVerticalVariant(v: DlVariant): boolean {
  return v === 'vertical' || v.startsWith('v-');
}

// 竖排定版主题（樱花/月亮/冰晶），普通竖排回 null。
export type DlVerticalTheme = 'sakura' | 'moon' | 'ice';
export function dlVerticalTheme(v: DlVariant): DlVerticalTheme | null {
  if (v === 'v-sakura') return 'sakura';
  if (v === 'v-moon') return 'moon';
  if (v === 'v-ice') return 'ice';
  return null;
}

export function normalizeDlVariant(v: unknown): DlVariant {
  // 已删除的现版纯色/逐字跳动老值迁移到极简细字，
  // 不报错不丢设置。
  if (v === 'current' || v === 'flow') return 'minimal';
  // 月亮随机 captain 2026-12-12 要求删除，旧设置迁移到固定。
  if (v === 'v-moon-random') return 'v-moon';
  return DL_VARIANTS.some((x) => x.id === v) ? (v as DlVariant) : 'minimal';
}

export interface DesktopLyricStyle {
  variant: DlVariant; // 版式，见 DL_VARIANTS
  font: string; // 字体 id，见 DL_FONTS
  fontSize: number; // px，16–48
  letterSpacing: number; // 额外字间距，百分之一 em，-10–60（0=版式基础字距）
  color: string; // #rrggbb，正文色（未唱）
  highlightColor: string; // #rrggbb，高亮覆盖层色（已唱/当前词）
  // 显式自定义标记：白色/蓝色本身也是可选颜色，不能再拿
  // 默认值当哨兵判定未自定义（captain 实报白色用不了）。
  // 选任意色块/取色器即置 true，点版式/样式默认才清 false。
  colorCustom: boolean;
  highlightCustom: boolean;
  opacity: number; // 背景不透明度 0–100，0=全透明
}

// 可选 Windows 系统字体。captain 说字本身不好看，默认等线
// （比雅黑现代）。maxWeight 是该字体真实有的最粗字重：
// 等线/雅黑有真粗体 700；黑体/楷体/幼圆只有一个字重，
// 靠浏览器合成加粗会糊边（captain 问质感，合成加粗是
// 糊字大户），上限 400 用真实字重渲染，配合 CSS
// font-synthesis: none 双保险。
export const DL_FONTS = [
  { id: 'dengxian', label: '等线', family: '"DengXian"', maxWeight: 700 },
  { id: 'yahei', label: '微软雅黑', family: '"Microsoft YaHei UI"', maxWeight: 700 },
  { id: 'yahei-light', label: '微软雅黑 Light', family: '"Microsoft YaHei UI Light"', maxWeight: 300 },
  { id: 'simhei', label: '黑体', family: '"SimHei"', maxWeight: 400 },
  { id: 'kaiti', label: '楷体', family: '"KaiTi"', maxWeight: 400 },
  { id: 'youyuan', label: '幼圆', family: '"YouYuan"', maxWeight: 400 },
  { id: 'simsun', label: '宋体', family: '"SimSun"', maxWeight: 400 },
  { id: 'nsimsun', label: '新宋体', family: '"NSimSun"', maxWeight: 400 },
  { id: 'fangsong', label: '仿宋', family: '"FangSong"', maxWeight: 400 },
  { id: 'lisu', label: '隶书', family: '"LiSu"', maxWeight: 400 },
  { id: 'st-xihei', label: '华文细黑', family: '"STXihei"', maxWeight: 400 },
  { id: 'st-kaiti', label: '华文楷体', family: '"STKaiti"', maxWeight: 400 },
  { id: 'st-song', label: '华文宋体', family: '"STSong"', maxWeight: 400 },
  { id: 'st-fangsong', label: '华文仿宋', family: '"STFangsong"', maxWeight: 400 },
  { id: 'st-zhongsong', label: '华文中宋', family: '"STZhongsong"', maxWeight: 400 },
  { id: 'st-liti', label: '华文隶书', family: '"STLiti"', maxWeight: 400 },
  { id: 'st-xingkai', label: '华文行楷', family: '"STXingkai"', maxWeight: 400 },
  { id: 'st-xinwei', label: '华文新魏', family: '"STXinwei"', maxWeight: 400 },
  { id: 'st-hupo', label: '华文琥珀', family: '"STHupo"', maxWeight: 400 },
  { id: 'st-caiyun', label: '华文彩云', family: '"STCaiyun"', maxWeight: 400 },
  { id: 'fz-yaoti', label: '方正姚体', family: '"FZYaoTi"', maxWeight: 400 },
  { id: 'fz-shuti', label: '方正舒体', family: '"FZShuTi"', maxWeight: 400 },
  { id: 'source-han-sans', label: '思源黑体', family: '"Source Han Sans SC"', maxWeight: 700 },
  { id: 'source-han-serif', label: '思源宋体', family: '"Source Han Serif SC"', maxWeight: 700 },
  { id: 'noto-sans', label: 'Noto Sans SC', family: '"Noto Sans SC"', maxWeight: 700 },
  { id: 'noto-serif', label: 'Noto Serif SC', family: '"Noto Serif SC"', maxWeight: 700 },
  { id: 'jhenghei', label: '微软正黑体', family: '"Microsoft JhengHei UI"', maxWeight: 700 },
  { id: 'mingliu', label: '细明体', family: '"MingLiU"', maxWeight: 400 },
  { id: 'dfkai', label: '标楷体', family: '"DFKai-SB"', maxWeight: 400 },
  { id: 'segoe', label: 'Segoe UI', family: '"Segoe UI"', maxWeight: 700 },
  { id: 'georgia', label: 'Georgia', family: '"Georgia"', maxWeight: 700 },
  { id: 'times', label: 'Times New Roman', family: '"Times New Roman"', maxWeight: 700 },
  { id: 'arial', label: 'Arial', family: '"Arial"', maxWeight: 700 },
  { id: 'comic', label: 'Comic Sans MS', family: '"Comic Sans MS"', maxWeight: 700 },
  { id: 'consolas', label: 'Consolas', family: '"Consolas"', maxWeight: 700 },
] as const;

// 自定义导入字体 id：custom:<sidecar 生成的 id>，文件存数据
// 目录 fonts/，前端 FontFace 注册为 LyrovaCustom-<id>。
export const CUSTOM_FONT_RE = /^custom:([a-z0-9]{8,32})$/;
export function customFontFamilyName(font: string): string | null {
  const m = typeof font === 'string' ? font.match(CUSTOM_FONT_RE) : null;
  return m ? `LyrovaCustom-${m[1]}` : null;
}

export function dlFontMaxWeight(font: string): number {
  if (customFontFamilyName(font)) return 700;
  return (DL_FONTS.find((x) => x.id === font) ?? DL_FONTS[0]).maxWeight;
}

export function normalizeDlFont(v: unknown): string {
  if (typeof v === 'string' && CUSTOM_FONT_RE.test(v)) return v;
  return DL_FONTS.some((f) => f.id === v) ? (v as string) : DL_DEFAULT_STYLE.font;
}

// 所选字体在前，缺字/没装时回退雅黑 UI → 苹方 → 系统无衬线。
export function dlFontFamily(font: string): string {
  const custom = customFontFamilyName(font);
  if (custom) return `"${custom}", "Microsoft YaHei UI", "PingFang SC", sans-serif`;
  const f = DL_FONTS.find((x) => x.id === font) ?? DL_FONTS[0];
  return `${f.family}, "Microsoft YaHei UI", "PingFang SC", sans-serif`;
}

export const DL_FONT_SIZE_MIN = 16;
export const DL_FONT_SIZE_MAX = 48;
// 字间距以百分之一 em 存整数（-0.10em–0.60em），设置表
// 字符串往返不丢精度；横排叠加到版式基础字距上，竖排
// 叠加到纵向行距上，默认 0 保持各版式原观感。
export const DL_LETTER_SPACING_MIN = -10;
export const DL_LETTER_SPACING_MAX = 60;
export const DL_DEFAULT_STYLE: DesktopLyricStyle = {
  variant: 'minimal',
  font: 'dengxian',
  fontSize: 34,
  letterSpacing: 0,
  color: '#ffffff',
  highlightColor: '#4da3ff',
  colorCustom: false,
  highlightCustom: false,
  opacity: 0,
};

// 正文常用色块（浅色系，桌面上看得清）。
export const DL_COLOR_SWATCHES = [
  '#ffffff', '#a5d8ff', '#b2f2bb', '#ffc9c9', '#e5dbff', '#99e9f2', '#212529',
];

// 高亮常用色块（鲜艳色，与正文拉开差距；含默认蓝与主题金色）。
export const DL_HIGHLIGHT_SWATCHES = [
  '#4da3ff', '#ffd166', '#ffa94d', '#ff6b6b', '#f783ac', '#b197fc', '#69db7c',
];

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeDlColor(v: unknown, fallback: string = DL_DEFAULT_STYLE.color): string {
  if (typeof v === 'string') {
    const m = v.trim().toLowerCase().match(/^#([0-9a-f]{6})$/);
    if (m) return `#${m[1]}`;
    const short = v.trim().toLowerCase().match(/^#([0-9a-f]{3})$/);
    if (short) return `#${short[1].split('').map((c) => c + c).join('')}`;
  }
  return fallback;
}

export function normalizeDlStyle(raw: Partial<DesktopLyricStyle> | null | undefined): DesktopLyricStyle {
  const color = normalizeDlColor(raw?.color, DL_DEFAULT_STYLE.color);
  const highlightColor = normalizeDlColor(raw?.highlightColor, DL_DEFAULT_STYLE.highlightColor);
  return {
    variant: normalizeDlVariant(raw?.variant),
    font: normalizeDlFont(raw?.font),
    fontSize: clampInt(raw?.fontSize, DL_FONT_SIZE_MIN, DL_FONT_SIZE_MAX, DL_DEFAULT_STYLE.fontSize),
    letterSpacing: clampInt(raw?.letterSpacing, DL_LETTER_SPACING_MIN, DL_LETTER_SPACING_MAX, DL_DEFAULT_STYLE.letterSpacing),
    color,
    highlightColor,
    // 旧存档没有显式标记：按旧哨兵规则推断（偏离白/蓝才算
    // 自定义），旧观感不变；新存档标记说了算，白/蓝可选。
    colorCustom: typeof raw?.colorCustom === 'boolean'
      ? raw.colorCustom : color !== DL_DEFAULT_STYLE.color,
    highlightCustom: typeof raw?.highlightCustom === 'boolean'
      ? raw.highlightCustom : highlightColor !== DL_DEFAULT_STYLE.highlightColor,
    opacity: clampInt(raw?.opacity, 0, 100, DL_DEFAULT_STYLE.opacity),
  };
}

// 合并样式 patch：patch 里出现 color/highlightColor 即视为
// captain 主动选色（含白色/蓝色），自动置自定义标记；只有
// patch 显式带 colorCustom:false（点版式/样式默认）才清标记
// 回定版。防白色被哨兵判定吞掉。
export function mergeDlStylePatch(
  current: DesktopLyricStyle,
  patch: Partial<DesktopLyricStyle>,
): DesktopLyricStyle {
  const next: Partial<DesktopLyricStyle> = { ...current, ...patch };
  if ('color' in patch && patch.colorCustom === undefined) next.colorCustom = true;
  if ('highlightColor' in patch && patch.highlightCustom === undefined) next.highlightCustom = true;
  return normalizeDlStyle(next);
}

// 从 sidecar 设置表读（字符串值），缺失/损坏回默认。
// desktop_lyric_color 是正文色（已存值保留），
// desktop_lyric_highlight_color 是高亮色（新键，缺失回默认蓝）。
export function parseDlStyle(settings: Record<string, string> | null | undefined): DesktopLyricStyle {
  return normalizeDlStyle({
    variant: settings?.desktop_lyric_style as DlVariant,
    font: settings?.desktop_lyric_font,
    fontSize: settings?.desktop_lyric_font_size as unknown as number,
    letterSpacing: settings?.desktop_lyric_letter_spacing as unknown as number,
    color: settings?.desktop_lyric_color,
    highlightColor: settings?.desktop_lyric_highlight_color,
    // 标记键缺失（旧存档）传 undefined，normalize 按旧规则推断。
    colorCustom: settings?.desktop_lyric_color_custom === undefined
      ? undefined : settings.desktop_lyric_color_custom === '1',
    highlightCustom: settings?.desktop_lyric_highlight_custom === undefined
      ? undefined : settings.desktop_lyric_highlight_custom === '1',
    opacity: settings?.desktop_lyric_opacity as unknown as number,
  });
}

export function dlStyleToSettings(style: DesktopLyricStyle): Record<string, string> {
  const s = normalizeDlStyle(style);
  return {
    desktop_lyric_style: s.variant,
    desktop_lyric_font: s.font,
    desktop_lyric_font_size: String(s.fontSize),
    desktop_lyric_letter_spacing: String(s.letterSpacing),
    desktop_lyric_color: s.color,
    desktop_lyric_highlight_color: s.highlightColor,
    desktop_lyric_color_custom: s.colorCustom ? '1' : '0',
    desktop_lyric_highlight_custom: s.highlightCustom ? '1' : '0',
    desktop_lyric_opacity: String(s.opacity),
  };
}

// 各版式一律用设置里的正文/高亮双色：工具条/设置页改色，
// 当前版式立即变。之前双色为全局默认时各版式用动图配色、
// 忽略设置颜色，captain 在极简版点颜色圆点没变化（截图
// 实证），已去掉该分支。版式差异只在字重/字距/发光/排布，
// 不再自带配色；霓虹发光色、流光色带都跟高亮色走。
export function dlVariantColors(style: DesktopLyricStyle): { color: string; highlightColor: string } {
  const s = normalizeDlStyle(style);
  return { color: s.color, highlightColor: s.highlightColor };
}

// 译文小字随主字号等比缩放（现值 19/34 ≈ 0.56）。
export function dlSubFontSize(fontSize: number): number {
  return Math.round(fontSize * 19 / 34);
}

// 歌词窗高度：主行 + 译文行 + 上下留白 + 底部工具条预留。
// 悬停工具条绝对定位在窗底（约 36px 高），窗高不预留时
// 工具条压住歌词下半（captain 截图：霓虹下面被遮住）。
// 内容区靠 CSS padding-bottom 把歌词顶到工具条上方。
export function dlWindowHeight(fontSize: number, subLines: number = 1): number {
  const subs = Math.max(1, Math.min(2, subLines));
  const h = Math.ceil(fontSize * 1.35 + dlSubFontSize(fontSize) * 1.3 * subs + 16 + 36);
  return Math.max(118, h);
}

// 竖排字号：动图 21 版约 25px（横排默认 34px 时），按字号
// 设置比例缩放，钳 20–36，太小看不清、太大一列装不下。
export function dlVerticalFontSize(fontSize: number): number {
  return Math.min(36, Math.max(20, Math.round(fontSize * 25 / 34)));
}

// 竖排布局：双列（当句列在右、次行小字列在左）+ 左侧竖排
// 工具条预留。窗宽 228 = 工具条 44 + 次行列约 18 + 分隔/间隙
// 约 42 + 当句列约 36 + 两侧留白 + 右上角角标外伸余量；
// 之前 168 宽工具条绝对定位压住次行列、双列挤没，216 时
// 角标又被列容器裁掉（captain 两次截图）。
// 窗高按当句字数算：槽位 1.35em，长句先拉高窗（钳 420–820），
// 还装不下就缩字号（下限 14），宁可字小不裁字。次行字数
// 只影响小字列，字号 0.6 倍，同一窗高基本够，取两者大者。
export interface DlVerticalLayout { width: number; height: number; fontSize: number }
export function dlVerticalLayout(
  fontSize: number,
  mainChars: number = 16,
  subChars: number = 0,
  letterSpacing: number = 0,
): DlVerticalLayout {
  const base = dlVerticalFontSize(fontSize);
  // 纵向槽位 = 基础行距 1.35em + 额外字间距，窗高/缩字号
  // 都按槽位算，字距拉大不裁字、收紧不留空窗。
  const ls = Math.min(DL_LETTER_SPACING_MAX, Math.max(DL_LETTER_SPACING_MIN, letterSpacing || 0)) / 100;
  const slot = 1.35 + ls;
  const need = Math.max(mainChars, Math.ceil(subChars * 0.6 * (1.5 + ls) / slot), 1);
  const maxH = 820;
  const pad = 56;
  let vfs = base;
  if (vfs * slot * need + pad > maxH) {
    vfs = Math.max(14, Math.floor((maxH - pad) / (slot * need)));
  }
  const height = Math.min(maxH, Math.max(420, Math.round(vfs * slot * need) + pad));
  return { width: 228, height, fontSize: vfs };
}

export function dlVerticalWindowSize(fontSize: number, letterSpacing: number = 0): { width: number; height: number } {
  const { width, height } = dlVerticalLayout(fontSize, 16, 0, letterSpacing);
  return { width, height };
}

// 歌词窗尺寸随版式：竖排窄高（按当句字数），其余横排 900
// 宽自适应高。霓虹额外给发光留上下余量，光晕不被窗边裁。
export function dlWindowSize(
  variant: DlVariant,
  fontSize: number,
  mainChars: number = 16,
  subChars: number = 0,
  letterSpacing: number = 0,
  subLines: number = 1,
): { width: number; height: number } {
  if (dlIsVerticalVariant(variant)) {
    // 窗高固定不随当句字数变（captain 实报歌词换行时工具条
    // 一直跳改不动）：按 16 字基准定高，长句靠 effFontSize
    // 缩字装下，短句留白；mainChars/subChars 不再影响窗高。
    void mainChars; void subChars;
    const { width, height } = dlVerticalLayout(fontSize, 16, 0, letterSpacing);
    // 翻译+罗马音双开多一小字列，窗宽加一列不挤主列。
    return { width: width + (subLines > 1 ? 30 : 0), height };
  }
  // 镭射角标：跳动余量 + 镜面倒影行（约 0.66 字高）。
  // 律动条 captain 2026-12-12 要求删除，窗高同步收 32px 不留空档。
  if (variant === 'neon') return { width: 900, height: dlWindowHeight(fontSize, subLines) + fontSize + 40 };
  return { width: 900, height: dlWindowHeight(fontSize, subLines) };
}

// 高亮层纵向裁切（竖排）：同 dlHighlightClip，方向换成
// 从上到下，羽化带约 1.5 个字高。
export function dlHighlightClipVertical(
  sungPx: number,
  totalPx: number,
  featherPx: number,
): { clipPath: string; maskImage: string } {
  if (!(sungPx > 0)) return { clipPath: 'inset(0 0 100% 0)', maskImage: 'none' };
  if (totalPx > 0 && sungPx >= totalPx) return { clipPath: 'none', maskImage: 'none' };
  const feather = Math.max(0, featherPx);
  const solid = Math.max(0, sungPx - feather / 2);
  const edge = sungPx + feather / 2;
  return {
    clipPath: `inset(0 0 calc(100% - ${edge.toFixed(1)}px) 0)`,
    maskImage: `linear-gradient(180deg, #000 0px, #000 ${solid.toFixed(1)}px, transparent ${edge.toFixed(1)}px)`,
  };
}

// 锁定态解析：点锁定按钮当下先本地置位立即隐藏工具条，
// 不等主窗口 200ms 推送；推送到达后以推送为准（本地值清掉）。
// local 为 null 表示没有本地乐观值，直接用推送值。
export function resolveDlLocked(local: boolean | null, pushed: boolean | undefined): boolean {
  return local ?? !!pushed;
}

// 工具条/×/悬停底是否显示：锁定后强制隐藏，只剩歌词文字。
// 不能靠 CSS :hover——锁定启用鼠标穿透后窗口收不到 mouseleave，
// :hover 卡在 true，工具条和深色底一直挂着（captain 截图实证）。
export function dlChromeVisible(hover: boolean, locked: boolean): boolean {
  return hover && !locked;
}

// 逐字平滑填充：当前词内部按已唱比例连续填充（卡拉OK扫过），
// 不整词跳变。fill=0 未唱、1 已唱完、中间值当前词部分填充。
// 词时长为 0（LRC 末行等）时到点直接算唱完，不除零。
// 暂停时 tMs 冻结，fill 自然停住不抖。
export function dlWordFill(tMs: number, start: number, end: number): number {
  if (!(end > start)) return tMs >= end ? 1 : 0;
  const f = (tMs - start) / (end - start);
  return Math.min(1, Math.max(0, f));
}

// 整行已唱宽度（px）：逐字时间戳+词宽折算。已唱完的词计
// 全宽，当前词按词内进度计部分宽，未唱计 0。词宽由组件在
// 行/字号/字体变化时实测（offsetWidth），不在每帧测。
// LRC 整行是单个 word，按行时长扫过同一公式。空行/无宽回 0。
export function dlLineSungWidth(
  tMs: number,
  words: { start: number; end: number }[],
  widths: number[],
): number {
  let sung = 0;
  for (let i = 0; i < words.length; i++) {
    const w = widths[i] ?? 0;
    if (!(w > 0)) continue;
    sung += w * dlWordFill(tMs, words[i].start, words[i].end);
  }
  return sung;
}

// 高亮层裁切：顶层纯高亮色整行文字，按已唱宽度裁掉未唱
// 部分。clip-path 硬裁到羽化带右缘，mask-image 在裁切点
// ±feather/2 内线性羽化（约 1.5 个字宽），扫过边缘柔和。
// 两层文字本身都是纯色正常渲染，不走 background-clip:text
// 渐变裁字——那条路离屏渲染字边更薄更毛（captain 说毛刺多）。
// sung<=0 全裁掉；sung>=total 不裁不罩，整行高亮。
export function dlHighlightClip(
  sungPx: number,
  totalPx: number,
  featherPx: number,
): { clipPath: string; maskImage: string } {
  if (!(sungPx > 0)) return { clipPath: 'inset(0 100% 0 0)', maskImage: 'none' };
  if (totalPx > 0 && sungPx >= totalPx) return { clipPath: 'none', maskImage: 'none' };
  const feather = Math.max(0, featherPx);
  const solid = Math.max(0, sungPx - feather / 2);
  const edge = sungPx + feather / 2;
  return {
    clipPath: `inset(0 calc(100% - ${edge.toFixed(1)}px) 0 0)`,
    maskImage: `linear-gradient(90deg, #000 0px, #000 ${solid.toFixed(1)}px, transparent ${edge.toFixed(1)}px)`,
  };
}

// ---- 逐字流光（动图 24 版 + 23 版频谱律动条） ----

// 逐字拆分：词内字符均分词时长；无逐字时间戳时整行是一个
// word，字符均分行时长，同一公式。空格不占槽位跳过。
export interface DlFlowChar { text: string; start: number; end: number }
export function dlFlowChars(
  words: { start: number; end: number; text: string }[],
): DlFlowChar[] {
  const chars: DlFlowChar[] = [];
  for (const w of words) {
    const letters = [...w.text].filter((c) => c.trim() !== '');
    if (letters.length === 0) continue;
    const dur = Math.max(0, w.end - w.start) / letters.length;
    letters.forEach((text, i) => {
      chars.push({ text, start: w.start + dur * i, end: w.start + dur * (i + 1) });
    });
  }
  return chars;
}

// #rrggbb 的色相（0–360），灰/白/黑回默认蓝的色相。
export function dlHexHue(hex: string): number {
  const m = hex.trim().toLowerCase().match(/^#([0-9a-f]{6})$/);
  if (!m) return 212;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 212;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

// 镭射角标统一色（captain 2026-12-12 定）：整行歌词一个
// 颜色，不再按字位置/时间走彩虹色相流动、逐字不同色。
// 已唱/未唱只靠明暗区分（已唱全浓度、未唱同色 40%），
// 倒影/星光/光晕/扫描光带都跟这个统一色走。
// 选色优先级：主动选过高亮色用高亮色（含白/灰等无色相
// 色，直接用所选色）；只选过正文色用正文色；都没选过
// 用定版统一色（与色板里镭射高亮代表色同源，见
// DL_VARIANT_DEFAULT_COLORS.neon.highlight）。
export const DL_LASER_UNIFIED_COLOR = '#b197fc';
export interface DlLaserColors {
  color: string; highlightColor: string; colorCustom: boolean; highlightCustom: boolean;
}
export function dlLaserUnifiedColor(colors: DlLaserColors): string {
  if (colors.highlightCustom) {
    return normalizeDlColor(colors.highlightColor, DL_LASER_UNIFIED_COLOR);
  }
  if (colors.colorCustom) {
    return normalizeDlColor(colors.color, DL_LASER_UNIFIED_COLOR);
  }
  return DL_LASER_UNIFIED_COLOR;
}

// 镭射逐字色：与字位置/时间无关，整行同色；sung 只决定
// 明暗（全浓度 vs 同色 40% 淡显），不换色相。
export function dlLaserCharColor(sung: boolean, colors: DlLaserColors): string {
  const unified = dlLaserUnifiedColor(colors);
  return sung ? unified : `color-mix(in srgb, ${unified} 40%, transparent)`;
}

// 频谱律动条高度（0–1）：中间高两边低的包络 × 伪随机
// 起伏（多正弦叠加，每根相位/频率不同）× 总幅度 amp
// （播放 1、暂停衰减到静止）+ 当前字脉冲 pulse 加成。
// 无音频分析，靠包络装节奏感。
export function dlSpectrumHeight(
  i: number,
  count: number,
  timeMs: number,
  amp: number,
  pulse: number,
): number {
  const center = (count - 1) / 2;
  const profile = 1 - Math.abs(i - center) / Math.max(1, center) * 0.55;
  const t = timeMs / 1000;
  const wave =
    0.55
    + 0.28 * Math.sin(t * 7.3 + i * 1.7)
    + 0.17 * Math.sin(t * 13.1 + i * 0.9 + 2.1);
  const h = profile * Math.max(0.08, wave) * amp + pulse * profile * 0.35;
  return Math.min(1, Math.max(0.04, h));
}

// ---- 霓虹逐字动效（captain 追加：字跳动时加点动效） ----

// 霓虹逐字拆分：同 dlFlowChars 均分词时长，但保留空格
// （双层裁切填充靠整行文本与底层逐字对齐，空格占位不能丢；
// 空格不跳动，motion 对它自然为 0 附近）。
export function dlNeonChars(
  words: { start: number; end: number; text: string }[],
): DlFlowChar[] {
  const chars: DlFlowChar[] = [];
  for (const w of words) {
    const letters = [...w.text];
    if (letters.length === 0) continue;
    const dur = Math.max(0, w.end - w.start) / letters.length;
    letters.forEach((text, i) => {
      chars.push({ text, start: w.start + dur * i, end: w.start + dur * (i + 1) });
    });
  }
  return chars;
}

// 当前字动效量：轻微上跳约 4px、放大到约 1.06 倍、发光
// 呼吸强度 0–1（唱到一半最强、唱完回落）。跳动窗口向前后
// 各延 40% 字时长，相邻字重叠接力；比逐字跳动（14px）克制。
export function dlNeonCharMotion(
  tMs: number,
  start: number,
  end: number,
): { jumpPx: number; scale: number; glow: number } {
  const dur = Math.max(1, end - start);
  const q = (tMs - (start - dur * 0.4)) / (dur * 1.8);
  if (!(q > 0 && q < 1)) return { jumpPx: 0, scale: 1, glow: 0 };
  const s = Math.sin(Math.PI * q);
  return { jumpPx: s * 4, scale: 1 + 0.06 * s, glow: s };
}

// ---- 定版样式（40 镭射角标 / 竖排樱花·月亮·冰晶） ----

// 镭射当前字动效：抛物线跳起约 11px、放大到 1.12 倍、
// 发光呼吸 0–1（唱到一半最强），窗口前后延 40% 接力。
export function dlLaserCharMotion(
  tMs: number, start: number, end: number,
): { jumpPx: number; scale: number; glow: number } {
  const dur = Math.max(1, end - start);
  const q = (tMs - (start - dur * 0.4)) / (dur * 1.8);
  if (!(q > 0 && q < 1)) return { jumpPx: 0, scale: 1, glow: 0 };
  const s = Math.sin(Math.PI * q);
  return { jumpPx: s * 11, scale: 1 + 0.12 * s, glow: s };
}

// #rrggbb 的 HSL（h 0–360、s/l 0–1），非法回默认蓝。
export function dlHexHsl(hex: string): { h: number; s: number; l: number } {
  const m = hex.trim().toLowerCase().match(/^#([0-9a-f]{6})$/);
  if (!m) return { h: 212, s: 1, l: 0.65 };
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 212, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { h: dlHexHue(hex), s, l };
}

// 双色是否被 captain 主动选过：看显式标记，不看颜色值——
// 白色/蓝色也是正经可选色。选过才让定版样式跟随，未选保持
// 渲染图定版配色（樱花仍樱粉、全屏樱粉）；点版式/样式默认
// 清标记回定版。只改一色只跟一色：正文色管未唱/次行，
// 高亮色管已唱/当前/角标/粒子主色。
export function dlCustomColors(style: DesktopLyricStyle): { body: boolean; highlight: boolean } {
  const s = normalizeDlStyle(style);
  return { body: s.colorCustom, highlight: s.highlightCustom };
}

// 各桌面样式定版代表色：未自定义双色时，圆点/色板/设置页
// 显示当前样式自己的正文/高亮色，不再一律显示全局默认白/蓝
// （captain 实报：版式默认不是蓝色却都显示蓝色）。渐变/流动
// 样式取代表色；自定义后显示自定义色，点版式默认色块清
// 自定义标记即回定版配色与流动层次（白/蓝本身可选）。
export interface DlColorPair { body: string; highlight: string }
export const DL_VARIANT_DEFAULT_COLORS: Record<DlVariant, DlColorPair> = {
  neon: { body: '#ccd6e8', highlight: DL_LASER_UNIFIED_COLOR },
  minimal: { body: '#ffffff', highlight: '#4da3ff' },
  double: { body: '#ffffff', highlight: '#4da3ff' },
  vertical: { body: '#ffffff', highlight: '#4da3ff' },
  'v-sakura': { body: '#c9a7b4', highlight: '#f783ac' },
  'v-moon': { body: '#b8c7da', highlight: '#a5d8ff' },
  'v-ice': { body: '#a9c6de', highlight: '#74c0fc' },
};

export function dlDisplayColors(style: DesktopLyricStyle): DlColorPair {
  const s = normalizeDlStyle(style);
  const custom = dlCustomColors(s);
  const def = DL_VARIANT_DEFAULT_COLORS[s.variant];
  return {
    body: custom.body ? s.color : def.body,
    highlight: custom.highlight ? s.highlightColor : def.highlight,
  };
}

// 竖排主题逐字色：默认双色时定版配色（captain 审的渲染图
// 色）；captain 改了正文色未唱跟正文色，改了高亮色已唱
// 色带整体移到高亮色相（保留各版饱和/明度层次与流动），
// 高亮色近灰白时直接用该色不硬套色相。逐字纯色按位置+
// 时间流动，不走 background-clip:text。
export function dlVerticalCharColor(
  theme: DlVerticalTheme, posFrac: number, timeMs: number, sung: boolean, current: boolean,
  colors?: { color: string; highlightColor: string; colorCustom?: boolean; highlightCustom?: boolean },
): string {
  const flow = Math.sin(timeMs / 2400 + posFrac * Math.PI * 2) * 0.5 + 0.5;
  // 标记缺失（旧调用）才按旧哨兵推断；有标记以标记为准，
  // 白色正文/蓝色高亮主动选了就真跟随。
  const bodyCustom = !!colors && (colors.colorCustom
    ?? normalizeDlColor(colors.color) !== DL_DEFAULT_STYLE.color);
  const hiCustom = !!colors && (colors.highlightCustom
    ?? normalizeDlColor(colors.highlightColor) !== DL_DEFAULT_STYLE.highlightColor);
  if (!sung && bodyCustom) {
    return `color-mix(in srgb, ${normalizeDlColor(colors!.color)} 85%, transparent)`;
  }
  // 高亮色相偏移：已唱色带中心移到高亮色相，版式内 ±流动保留。
  const hi = hiCustom ? dlHexHsl(colors!.highlightColor) : null;
  const shift = (baseHue: number) => (hi && hi.s >= 0.2 ? hi.h - baseHue : 0);
  const achromatic = hi !== null && hi.s < 0.2;
  if (theme === 'sakura') {
    if (!sung) return 'hsla(335 25% 78% / 0.92)';
    if (achromatic) return normalizeDlColor(colors!.highlightColor);
    const l = current ? 86 : 74 + flow * 8;
    return `hsl(${(((332 + flow * 14 + shift(339)) % 360 + 360) % 360).toFixed(0)} 88% ${l.toFixed(0)}%)`;
  }
  if (theme === 'moon') {
    if (!sung) return 'hsla(215 22% 80% / 0.92)';
    if (achromatic) return normalizeDlColor(colors!.highlightColor);
    const l = current ? 97 : 84 + flow * 10;
    return `hsl(${(((212 + flow * 10 + shift(217)) % 360 + 360) % 360).toFixed(0)} 42% ${l.toFixed(0)}%)`;
  }
  // ice：偏蓝但克制，冰白高光压饱和。
  if (!sung) return 'hsla(210 30% 78% / 0.92)';
  if (achromatic) return normalizeDlColor(colors!.highlightColor);
  const shine = Math.max(0, Math.sin(timeMs / 1600 - posFrac * Math.PI * 3));
  const l = current ? 92 : 70 + flow * 8 + shine * 12;
  return `hsl(${(((205 + flow * 8 + shift(209)) % 360 + 360) % 360).toFixed(0)} 78% ${Math.min(94, l).toFixed(0)}%)`;
}


// ---- 全屏歌词独立样式（captain 2026-12-12：与桌面歌词设置分开）----
// 双色/字距与桌面各一套，互不影响；旧共享值迁移：新键缺失时
// 用桌面旧值打底，观感不丢，之后各自改各自的。
export interface FsLyricStyle {
  font: string; // 字体 id，与桌面分开，见 DL_FONTS / custom:
  color: string;
  highlightColor: string;
  colorCustom: boolean;
  highlightCustom: boolean;
  letterSpacing: number;
}
export const FS_LYRIC_DEFAULT_STYLE: FsLyricStyle = {
  font: DL_DEFAULT_STYLE.font,
  color: DL_DEFAULT_STYLE.color,
  highlightColor: DL_DEFAULT_STYLE.highlightColor,
  colorCustom: false,
  highlightCustom: false,
  letterSpacing: 0,
};
export function normalizeFsLyricStyle(raw: Partial<FsLyricStyle> | null | undefined): FsLyricStyle {
  const color = normalizeDlColor(raw?.color, FS_LYRIC_DEFAULT_STYLE.color);
  const highlightColor = normalizeDlColor(raw?.highlightColor, FS_LYRIC_DEFAULT_STYLE.highlightColor);
  return {
    font: normalizeDlFont(raw?.font),
    color, highlightColor,
    colorCustom: typeof raw?.colorCustom === 'boolean' ? raw.colorCustom : color !== FS_LYRIC_DEFAULT_STYLE.color,
    highlightCustom: typeof raw?.highlightCustom === 'boolean' ? raw.highlightCustom : highlightColor !== FS_LYRIC_DEFAULT_STYLE.highlightColor,
    letterSpacing: clampInt(raw?.letterSpacing, DL_LETTER_SPACING_MIN, DL_LETTER_SPACING_MAX, 0),
  };
}
export function mergeFsLyricStylePatch(current: FsLyricStyle, patch: Partial<FsLyricStyle>): FsLyricStyle {
  const next: Partial<FsLyricStyle> = { ...current, ...patch };
  if ('color' in patch && patch.colorCustom === undefined) next.colorCustom = true;
  if ('highlightColor' in patch && patch.highlightCustom === undefined) next.highlightCustom = true;
  return normalizeFsLyricStyle(next);
}
export function parseFsLyricStyle(settings: Record<string, string> | null | undefined): FsLyricStyle {
  // 新键缺失（旧存档共享桌面值）逐项回退桌面旧键迁移。
  const pick = (fs: string, dl: string) => settings?.[fs] ?? settings?.[dl];
  const custom = (fs: string, dl: string) => {
    const v = pick(fs, dl);
    return v === undefined ? undefined : v === '1';
  };
  return normalizeFsLyricStyle({
    font: pick('fullscreen_lyric_font', 'desktop_lyric_font'),
    color: pick('fullscreen_lyric_color', 'desktop_lyric_color'),
    highlightColor: pick('fullscreen_lyric_highlight_color', 'desktop_lyric_highlight_color'),
    colorCustom: custom('fullscreen_lyric_color_custom', 'desktop_lyric_color_custom'),
    highlightCustom: custom('fullscreen_lyric_highlight_custom', 'desktop_lyric_highlight_custom'),
    letterSpacing: pick('fullscreen_lyric_letter_spacing', 'desktop_lyric_letter_spacing') as unknown as number,
  });
}
export function fsLyricStyleToSettings(style: FsLyricStyle): Record<string, string> {
  const s = normalizeFsLyricStyle(style);
  return {
    fullscreen_lyric_font: s.font,
    fullscreen_lyric_color: s.color,
    fullscreen_lyric_highlight_color: s.highlightColor,
    fullscreen_lyric_color_custom: s.colorCustom ? '1' : '0',
    fullscreen_lyric_highlight_custom: s.highlightCustom ? '1' : '0',
    fullscreen_lyric_letter_spacing: String(s.letterSpacing),
  };
}
export function fsCustomColors(style: FsLyricStyle): { body: boolean; highlight: boolean } {
  const s = normalizeFsLyricStyle(style);
  return { body: s.colorCustom, highlight: s.highlightCustom };
}
