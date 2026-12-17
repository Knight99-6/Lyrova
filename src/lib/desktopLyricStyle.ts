import { timedLyricUnits } from './lyrics.js';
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
// 星河/雨落独立样式 captain 2026-12-15 定删除，分别并入
// 星芒（星河背景）/双行对望（雨落背景+倒影），旧值迁移
// 对应合并版；竖排樱花/月影诗行/冰晶。现版纯色、逐字跳动
// captain 2026-12-11 先后要求删除，老设置值 current/flow
// 迁移到极简细字（最接近的纯色版式）。

// neon id 保留（老设置值兼容），外观已换成 captain 定版的
// 40·镭射角标；竖排四版为定版新增（樱花/月影诗行/冰晶；
// 月亮随机已删、旧值迁移 v-moon，id 保留兼容旧设置）。
export type DlMaterialVariant =
  | 'abyss' | 'velvet' | 'obsidian'
  | 'pearl' | 'ember' | 'porcelain' | 'frost';
export type DlVariant =
  | 'neon' | 'minimal' | 'double' | 'vertical'
  | 'v-sakura' | 'v-moon' | 'v-ice' | DlMaterialVariant;

// 排列 captain 2026-12-17 定：横排排一起、竖排排一起
// （设置页下拉与工具条样式菜单同走此表，顺序一致）。
// 组内保持原相对顺序，只调组间位置，id/label 不变，
// 旧设置与歌曲记忆不受影响。
export const DL_VARIANTS: { id: DlVariant; label: string }[] = [
  // 横排十版：旧三版 + 材质七版。
  { id: 'neon', label: '星芒逐字' },
  { id: 'minimal', label: '素心细语' },
  { id: 'double', label: '双行对望' },
  // 材质七版（captain 2026-12-17 定）：特效可见自然版 +
  // 当前字动作；流光夜话、沧海遗珠、余烬未熄带角标，高亮不圈字。
  // 流光 captain 2026-12-17 定太丑直接删，旧设置回素心细语。
  { id: 'abyss', label: '深海萤火' },
  { id: 'velvet', label: '流光夜话' },
  { id: 'obsidian', label: '暗夜星尘' },
  { id: 'pearl', label: '沧海遗珠' },
  { id: 'ember', label: '余烬未熄' },
  { id: 'porcelain', label: '凝脂如玉' },
  { id: 'frost', label: '霜窗凝雪' },
  // 竖排四版。
  { id: 'vertical', label: '竖排单列' },
  { id: 'v-sakura', label: '樱雪诗行' },
  { id: 'v-moon', label: '月下听澜' },
  { id: 'v-ice', label: '冰晶凝霜' },
];

export const DL_MATERIAL_VARIANTS: DlMaterialVariant[] = [
  'abyss', 'velvet', 'obsidian',
  'pearl', 'ember', 'porcelain', 'frost',
];
export function dlIsMaterialVariant(v: DlVariant): v is DlMaterialVariant {
  return (DL_MATERIAL_VARIANTS as string[]).includes(v);
}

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

// 字角标可选（captain 2026-12-15 定）：旧版四个定版角标
// （144四角星芒/樱花瓣/小月亮/精细雪花）形状位置不动，
// 只从绑死样式改成可选；另加薄膜微泡/远星微辉两个新角标
// （绯樱散瓣与旧樱花瓣重复、玻璃凝露与薄膜微泡相像，
// captain 定不加）。follow=跟随样式（默认，行为与原来完全
// 一致：镭射星芒、竖排樱花/月影/冰晶各带角标，其余样式
// 无角标）；none=无；其余为指定角标全样式通用。
export type DlBadge = 'follow' | 'none' | 'sparkle' | 'petal' | 'moon' | 'snow' | 'bubble' | 'star';
export type DlBadgeKind = Exclude<DlBadge, 'follow' | 'none'>;
export const DL_BADGES: { id: DlBadge; label: string }[] = [
  { id: 'follow', label: '跟随样式' },
  { id: 'none', label: '无' },
  { id: 'sparkle', label: '四角星芒' },
  { id: 'petal', label: '樱花瓣' },
  { id: 'moon', label: '小月亮' },
  { id: 'snow', label: '精细雪花' },
  { id: 'bubble', label: '薄膜微泡' },
  { id: 'star', label: '远星微辉' },
];
export function normalizeDlBadge(v: unknown): DlBadge {
  return DL_BADGES.some((b) => b.id === v) ? (v as DlBadge) : 'follow';
}
// 解析当前实际角标：follow 按样式原绑死关系，none 回 null。
export function resolveDlBadge(variant: DlVariant, badge: DlBadge): DlBadgeKind | null {
  if (badge === 'none') return null;
  if (badge !== 'follow') return badge;
  if (variant === 'neon') return 'sparkle';
  if (variant === 'v-sakura') return 'petal';
  if (variant === 'v-moon') return 'moon';
  if (variant === 'v-ice') return 'snow';
  return null;
}

export function normalizeDlVariant(v: unknown): DlVariant {
  // 已删除的现版纯色/逐字跳动老值迁移到极简细字，
  // 不报错不丢设置。
  if (v === 'current' || v === 'flow') return 'minimal';
  // 月亮随机 captain 2026-12-12 要求删除，旧设置迁移到固定。
  if (v === 'v-moon-random') return 'v-moon';
  // 星河/雨落独立样式已删：旧设置/歌曲记忆迁移合并版
  // （星河→星芒带星河背景，雨落→双行带雨落背景+倒影）。
  if (v === 'galaxy') return 'neon';
  if (v === 'rain') return 'double';
  // 极寒冰裂蓝宝石/拉丝冷钛/流光 captain 2026-12-17 定删除，
  // 旧设置/歌曲记忆回素心细语，不报错不丢其他设置。
  if (v === 'sapphire' || v === 'titanium' || v === 'liquid') return 'minimal';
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
  badge: DlBadge; // 字角标，默认 follow 跟随样式（原观感）
  // 鼠标远离自动半透明（第 7 项）：默认开，鼠标移开一会儿
  // 整窗淡到半透明不挡桌面，鼠标靠近/移入立即恢复；
  // 贴边时淡得更深。工具条可关，设置页开关待接线。
  autoFade: boolean;
  multiLine: boolean; // 多行模式：上一句+当前句+下一句，默认关不改变旧观感
  // 颜色加深（captain 2026-12-15 实报有时太淡，12-16 定
  // 加深度滑杆，同日定 100 档再加强）：colorDeepenLevel
  // 0–100 是深度，0=关，越大未唱/次行/前后句浓度抬得
  // 越高、有色颜色越饱和压暗，自动半透明也淡得越浅；
  // 样式形状/角标/动画不动。colorDeepen 是派生开关
  // （level>0），旧存档只有开关时开=旧满档等效深度
  // （DL_DEEPEN_LEGACY_FULL_LEVEL）保持原观感。
  colorDeepen: boolean;
  colorDeepenLevel: number; // 0–100，0=关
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
  badge: 'follow',
  autoFade: true,
  multiLine: false,
  colorDeepen: false,
  colorDeepenLevel: 0,
};

// 正文常用色块（浅色系，桌面上看得清）。
export const DL_COLOR_SWATCHES = [
  '#ffffff', '#a5d8ff', '#b2f2bb', '#ffc9c9', '#e5dbff', '#99e9f2', '#212529',
];

// 高亮常用色块（鲜艳色，与正文拉开差距；含默认蓝与主题金色）。
export const DL_HIGHLIGHT_SWATCHES = [
  '#4da3ff', '#ffd166', '#ffa94d', '#ff6b6b', '#f783ac', '#b197fc', '#69db7c',
];

// 预设色卡（captain 2026-12-17 定）：常用正文+高亮配色
// 一键套，不用两边分别选。套用走自定义双色同一条路
// （标记置位、歌曲记忆/设置页同步），切样式仍按方案 1
// 清自定义回定版。墨夜红正文深色给浅色壁纸用。
export interface DlPresetCard { name: string; body: string; highlight: string }
export const DL_PRESET_CARDS: DlPresetCard[] = [
  { name: '月白天蓝', body: '#ffffff', highlight: '#4da3ff' },
  { name: '樱花粉', body: '#ffe3ec', highlight: '#f783ac' },
  { name: '薄荷绿', body: '#d3f9d8', highlight: '#2fbf71' },
  { name: '暮光橙', body: '#ffe8cc', highlight: '#ffa94d' },
  { name: '星云紫', body: '#e5dbff', highlight: '#b197fc' },
  { name: '海盐青', body: '#c5f6fa', highlight: '#15aabf' },
  { name: '珍珠金', body: '#f7f3ea', highlight: '#e0a526' },
  { name: '墨夜红', body: '#212529', highlight: '#ff6b6b' },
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

export const DL_COLOR_DEEPEN_DEFAULT_LEVEL = 60;
// 深度强度曲线（captain 2026-12-16：100 档字还是不够深）：
// 0–60 档强度=深度/100，与加强前逐档完全一致，旧存档
// ≤60 观感不跳变；60 以上二次加强，100 档强度 1.6
// （旧满档的 1.6 倍），中间平滑插值（拐点处斜率连续）。
// 各浓度公式按强度外推并封顶（不透明≤1、浓度≤100%）。
export const DL_DEEPEN_KNEE_LEVEL = 60;
export const DL_DEEPEN_MAX_STRENGTH = 1.6;
// 旧二值开关「开」的等效深度：强度≈1（旧满档观感），
// 旧存档只有开关时迁到这里，不被新 100 档的加强跳变。
export const DL_DEEPEN_LEGACY_FULL_LEVEL = 82;
export function dlDeepenStrength(level: number): number {
  const t = normalizeDlDeepenLevel(level) / 100;
  const knee = DL_DEEPEN_KNEE_LEVEL / 100;
  if (t <= knee) return t;
  const u = (t - knee) / (1 - knee);
  return t + (DL_DEEPEN_MAX_STRENGTH - 1) * u * u;
}
export function normalizeDlDeepenLevel(v: unknown): number {
  return clampInt(v, 0, 100, 0);
}
// 深度归一：显式 level 说了算；旧存档只有开关，开=旧满档
// 等效深度（观感不变）、关=0。
function normalizeDlDeepen(
  raw: Partial<DesktopLyricStyle> | null | undefined,
): { colorDeepen: boolean; colorDeepenLevel: number } {
  const hasLevel = raw?.colorDeepenLevel !== undefined && raw?.colorDeepenLevel !== null
    && Number.isFinite(Number(raw.colorDeepenLevel));
  const rawLevel = hasLevel ? normalizeDlDeepenLevel(raw!.colorDeepenLevel) : 0;
  // 开关开但深度 0 是旧二值写法（满档）；滑杆拉到 0 时
  // mergeDlStylePatch 会同步把开关关掉，不会误判成满档。
  const level = hasLevel && !(raw?.colorDeepen === true && rawLevel === 0)
    ? rawLevel
    : (raw?.colorDeepen === true ? DL_DEEPEN_LEGACY_FULL_LEVEL : 0);
  return { colorDeepen: level > 0, colorDeepenLevel: level };
}
// 深度强度：level 优先走 dlDeepenStrength 曲线（0–1.6）；
// 数字入参 >1 按深度值、≤1 按深度比例；旧调用只有开关
// 时开=旧满档强度（≈1），不被新加强跳变。
export function dlDeepenAmount(
  v: { colorDeepen?: boolean; colorDeepenLevel?: number } | number | boolean | undefined,
): number {
  if (typeof v === 'number') return dlDeepenStrength(v > 1 ? v : v * 100);
  if (typeof v === 'boolean') return v ? dlDeepenStrength(DL_DEEPEN_LEGACY_FULL_LEVEL) : 0;
  if (!v) return 0;
  if (v.colorDeepenLevel !== undefined) return dlDeepenStrength(v.colorDeepenLevel);
  return v.colorDeepen ? dlDeepenStrength(DL_DEEPEN_LEGACY_FULL_LEVEL) : 0;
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
    badge: normalizeDlBadge(raw?.badge),
    // 旧存档没这字段默认开（第 7 项定默认开）。
    autoFade: typeof raw?.autoFade === 'boolean' ? raw.autoFade : DL_DEFAULT_STYLE.autoFade,
    multiLine: raw?.multiLine === true,
    ...normalizeDlDeepen(raw),
  };
}

// 合并样式 patch：patch 里出现 color/highlightColor 即视为
// captain 主动选色（含白色/蓝色），自动置自定义标记；只有
// patch 显式带 colorCustom:false（点版式/样式默认）才清标记
// 回定版。防白色被哨兵判定吞掉。
// 切样式（variant 真变）自动清双色自定义回新样式定版色
// （captain 2026-12-17 定方案 1：自定义色全局一份会串版，
// 默认不是粉的版式也变粉；代价是统一自选色须每版重选）。
// patch 同时显式带颜色/标记时以显式为准不清；切回同一样式
// 不算切、不清。歌曲记忆套用不走此路（整套配置自带双色）。
export function mergeDlStylePatch(
  current: DesktopLyricStyle,
  patch: Partial<DesktopLyricStyle>,
): DesktopLyricStyle {
  const next: Partial<DesktopLyricStyle> = { ...current, ...patch };
  if ('variant' in patch
    && normalizeDlVariant(patch.variant) !== normalizeDlVariant(current.variant)
    && !('color' in patch) && !('highlightColor' in patch)
    && patch.colorCustom === undefined && patch.highlightCustom === undefined) {
    next.color = DL_DEFAULT_STYLE.color;
    next.highlightColor = DL_VARIANT_DEFAULT_COLORS[normalizeDlVariant(patch.variant)].highlight;
    next.colorCustom = false;
    next.highlightCustom = false;
  }
  if ('color' in patch && patch.colorCustom === undefined) next.colorCustom = true;
  if ('highlightColor' in patch && patch.highlightCustom === undefined) next.highlightCustom = true;
  // 只拨旧开关不带深度：关=0，开=沿用现深度、没深度给默认档。
  if ('colorDeepenLevel' in patch && patch.colorDeepen === undefined) {
    next.colorDeepen = normalizeDlDeepenLevel(patch.colorDeepenLevel) > 0;
  }
  if ('colorDeepen' in patch && patch.colorDeepenLevel === undefined) {
    next.colorDeepenLevel = patch.colorDeepen
      ? (current.colorDeepenLevel > 0 ? current.colorDeepenLevel : DL_COLOR_DEEPEN_DEFAULT_LEVEL)
      : 0;
  }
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
    badge: settings?.desktop_lyric_badge as DlBadge,
    autoFade: settings?.desktop_lyric_auto_fade === undefined
      ? undefined : settings.desktop_lyric_auto_fade !== '0',
    multiLine: settings?.desktop_lyric_multi_line === '1',
    colorDeepen: settings?.desktop_lyric_color_deepen === '1',
    colorDeepenLevel: settings?.desktop_lyric_color_deepen_level === undefined
      ? undefined : Number(settings.desktop_lyric_color_deepen_level),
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
    desktop_lyric_badge: s.badge,
    desktop_lyric_auto_fade: s.autoFade ? '1' : '0',
    desktop_lyric_multi_line: s.multiLine ? '1' : '0',
    desktop_lyric_color_deepen: s.colorDeepen ? '1' : '0',
    desktop_lyric_color_deepen_level: String(s.colorDeepenLevel),
  };
}

// 实际渲染双色与色板显示同一口径（dlDisplayColors）：
// captain 主动选过色（custom 标记）用所选色、改色立即
// 生效；未自定义用样式默认——正文白色、高亮样式定版色
// （captain 2026-12-15 定，桌面同全屏）。存档里残留的
// 旧自定义色（如粉色）只要标记已清就不再盖过默认。
// 旧样式画法（形状/角标/流动层次）不动，只对齐默认色。
export function dlVariantColors(style: DesktopLyricStyle): { color: string; highlightColor: string } {
  const d = dlDisplayColors(style);
  const t = dlDeepenAmount(normalizeDlStyle(style));
  if (t <= 0) return { color: d.body, highlightColor: d.highlight };
  return { color: dlDeepenHex(d.body, t), highlightColor: dlDeepenHex(d.highlight, t) };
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
  multiLine: boolean = false,
  extraHeight: number = 0,
  verticalColumns: number = 1,
): { width: number; height: number } {
  if (dlIsVerticalVariant(variant)) {
    // 窗高固定不随当句字数变（captain 实报歌词换行时工具条
    // 一直跳改不动）：按 16 字基准定高，长句靠 effFontSize
    // 缩字装下，短句留白；mainChars/subChars 不再影响窗高。
    void mainChars; void subChars;
    const { width, height } = dlVerticalLayout(fontSize, 16, 0, letterSpacing);
    // 翻译+罗马音双开多一小字列，窗宽加一列不挤主列；
    // 极长句主列分两列（dlFitVerticalLine），窗宽再加一
    // 主列宽+列间隙，角标外伸不被窗边裁。
    const twoCol = verticalColumns > 1 ? dlVerticalFontSize(fontSize) + 20 : 0;
    return { width: width + (subLines > 1 ? 30 : 0) + (multiLine ? 60 : 0) + twoCol, height };
  }
  // 镭射角标：跳动余量 + 镜面倒影行（约 0.66 字高）。
  // 律动条 captain 2026-12-12 要求删除，窗高同步收 32px 不留空档。
  // 多行模式多上一句/下一句两小行，窗高同步加，不裁字。
  const contextH = multiLine ? Math.ceil(dlSubFontSize(fontSize) * 1.3 * 2 + 12) : 0;
  if (variant === 'neon') return { width: 900, height: dlWindowHeight(fontSize, subLines) + fontSize + 40 + contextH + extraHeight };
  // 双行对望：雨落背景+主行倒影行上下留呼吸空间，窗高加一字高。
  if (variant === 'double') return { width: 900, height: dlWindowHeight(fontSize, subLines) + fontSize + 24 + contextH + extraHeight };
  // 材质七版：当前字动作/粒子上下留余量，不裁特效。
  if (dlIsMaterialVariant(variant)) return { width: 900, height: dlWindowHeight(fontSize, subLines) + fontSize + 28 + contextH + extraHeight };
  return { width: 900, height: dlWindowHeight(fontSize, subLines) + contextH + extraHeight };
}


// ---- 横排长句 fit（captain 2026-12-16 定修法）：先自动
// 缩字号装进窗口，缩到下限还装不下就自动两行。窗宽 900、
// 文本左右各 36px padding，可用宽 828。字号下限约原字号
// 六成（34→21），再小不如两行；两行时字号按两行总宽回
// 算（能回多少回多少、不超原字号），极端长句两行也装不
// 下就继续缩到装下为止，宁可字小不裁字。
export const DL_H_WINDOW_WIDTH = 900;
export const DL_H_TEXT_WIDTH = DL_H_WINDOW_WIDTH - 72;

export function dlEstimateTextWidthEm(text: string): number {
  let em = 0;
  for (const ch of text ?? '') {
    const cp = ch.codePointAt(0) ?? 0;
    if (/\s/.test(ch)) em += 0.34;
    else if (
      (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x2e80 && cp <= 0x9fff)
      || (cp >= 0xa000 && cp <= 0xa4ff) || (cp >= 0xac00 && cp <= 0xd7af)
      || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f)
      || (cp >= 0xff00 && cp <= 0xff60) || cp >= 0x20000
    ) em += 1;
    else if (/\p{M}/u.test(ch)) em += 0;
    else if ("iljI.,:;!'’|()[]".includes(ch)) em += 0.3;
    else if ('ftr-'.includes(ch)) em += 0.42;
    else if ('mwMW'.includes(ch)) em += 0.95;
    else if (ch >= 'A' && ch <= 'Z') em += 0.74;
    else if (ch >= '0' && ch <= '9') em += 0.6;
    else if (/\p{L}/u.test(ch)) em += 0.56;
    else em += 0.4;
  }
  return em;
}

export interface DlLineFit { fontSize: number; lines: 1 | 2 }
export function dlFitHorizontalLine(
  text: string,
  fontSize: number,
  letterSpacing: number = 0,
  baseSpacingEm: number = 0.02,
): DlLineFit {
  const fs = Math.max(1, fontSize);
  if (!text?.trim()) return { fontSize: fs, lines: 1 };
  const ls = Math.min(DL_LETTER_SPACING_MAX, Math.max(DL_LETTER_SPACING_MIN, letterSpacing || 0)) / 100;
  const widthEm = dlEstimateTextWidthEm(text) + (baseSpacingEm + ls) * [...text].length;
  if (!(widthEm > 0) || widthEm * fs <= DL_H_TEXT_WIDTH) return { fontSize: fs, lines: 1 };
  const minFont = Math.max(13, Math.round(fs * 0.62));
  const shrunk = Math.floor(DL_H_TEXT_WIDTH / widthEm);
  if (shrunk >= minFont) return { fontSize: shrunk, lines: 1 };
  const twoLine = Math.floor((DL_H_TEXT_WIDTH * 2) / widthEm);
  return { fontSize: Math.max(10, Math.min(fs, twoLine)), lines: 2 };
}

// 两行拆分：按估算宽度在词边界对半拆；整行只有一个长词
// （中文整行一词常见）按字拆、时间均分，英文单词不拆字
// 母——除非单个英文词本身就超两行宽，那只能拆。
export function dlSplitWordsTwoLines<T extends { start: number; end: number; text: string }>(
  words: T[],
): [T[], T[]] {
  if (words.length < 2) {
    const w = words[0];
    if (!w) return [[], []];
    const chars = [...w.text];
    if (chars.length < 2) return [words, []];
    const mid = Math.ceil(chars.length / 2);
    const span = Math.max(0, w.end - w.start);
    const mk = (part: string[], from: number): T => ({
      ...w,
      text: part.join(''),
      start: w.start + span * from / chars.length,
      end: w.start + span * (from + part.length) / chars.length,
    });
    return [[mk(chars.slice(0, mid), 0)], [mk(chars.slice(mid), mid)]];
  }
  const widths = words.map((w) => dlEstimateTextWidthEm(w.text));
  const total = widths.reduce((a, b) => a + b, 0);
  let acc = 0;
  let cut = 1;
  for (let i = 0; i < words.length - 1; i++) {
    acc += widths[i];
    cut = i + 1;
    if (acc >= total / 2) break;
  }
  return [words.slice(0, cut), words.slice(cut)];
}

// 竖排字号按实际窗高算：窗高固定 16 字基准（换行工具条
// 不跳，captain 定），旧 effFontSize 按 dlVerticalLayout
// 的 820 上限缩字，长句需要的高于实际窗高、底部被裁。
// 这里以实际窗高（扣上下 padding 36）为预算缩字。次行/
// 上下文小字列同预算折算。
// 极长句（captain 定修法）：缩到可读下限（max(14, 基准
// 62%)，同横排口径）还装不下就主列分两列，字号按半句
// 回算保可读；两列还装不下继续缩、封底 10 不裁字。
// 次行单独超长（主句不长）不分列、旧缩字口径不变。
export interface DlVerticalFit { fontSize: number; columns: 1 | 2 }
export function dlFitVerticalLine(
  fontSize: number,
  mainChars: number = 16,
  subChars: number = 0,
  letterSpacing: number = 0,
): DlVerticalFit {
  const base = dlVerticalFontSize(fontSize);
  const ls = Math.min(DL_LETTER_SPACING_MAX, Math.max(DL_LETTER_SPACING_MIN, letterSpacing || 0)) / 100;
  const slot = 1.35 + ls;
  const subNeed = Math.ceil(subChars * 0.6 * (1.5 + ls) / slot);
  const avail = dlVerticalLayout(fontSize, 16, 0, letterSpacing).height - 36;
  const fitFor = (need: number) => (base * slot * Math.max(need, 1) <= avail
    ? base
    : Math.floor(avail / (slot * Math.max(need, 1))));
  const readable = Math.max(14, Math.round(base * 0.62));
  if (fitFor(mainChars) >= readable) {
    return { fontSize: Math.max(10, Math.min(base, fitFor(Math.max(mainChars, subNeed)))), columns: 1 };
  }
  const twoNeed = Math.max(Math.ceil(mainChars / 2), subNeed);
  return { fontSize: Math.max(10, Math.min(base, fitFor(twoNeed))), columns: 2 };
}

export function dlVerticalFitFontSize(
  fontSize: number,
  mainChars: number = 16,
  subChars: number = 0,
  letterSpacing: number = 0,
): number {
  return dlFitVerticalLine(fontSize, mainChars, subChars, letterSpacing).fontSize;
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

// ---- 鼠标远离/贴边自动半透明（第 7 项）----
// 鼠标移开后延迟一会儿整窗淡下去（路过/短暂移开不闪），
// 移入/移动立即恢复全不透明。贴边（窗边离显示器边
// ≤24px）淡得更深、延迟更短——贴边本就是「靠边站不挡
// 事」的姿态。锁定穿透时绝不淡：穿透后窗口收不到鼠标
// 事件，靠近也恢复不了，淡了只能解锁才回来，是误判。
export const DL_AUTO_FADE_OPACITY = 0.55;
export const DL_AUTO_FADE_EDGE_OPACITY = 0.38;
// 颜色加深开时自动半透明淡得浅些，不然加深被整窗淡抵消。
// 两值是旧满档（强度 1）锚点；强度超 1 继续变浅，封顶
// 0.96/0.9（100 档整窗几乎不淡，但不完全取消半透明）。
export const DL_AUTO_FADE_DEEPEN_OPACITY = 0.85;
export const DL_AUTO_FADE_DEEPEN_EDGE_OPACITY = 0.7;
export const DL_AUTO_FADE_DEEPEN_MAX_OPACITY = 0.96;
export const DL_AUTO_FADE_DEEPEN_EDGE_MAX_OPACITY = 0.9;
export const DL_AUTO_FADE_DELAY_MS = 1500;
export const DL_AUTO_FADE_EDGE_DELAY_MS = 600;
export const DL_EDGE_THRESHOLD_PX = 24;

export interface DlRect { x: number; y: number; width: number; height: number }

/** 窗口是否贴着显示器任一边（逻辑坐标，阈值内算贴边）。 */
export function dlNearScreenEdge(
  win: DlRect, monitor: DlRect, threshold: number = DL_EDGE_THRESHOLD_PX,
): boolean {
  if (!(win.width > 0) || !(monitor.width > 0)) return false;
  return win.x - monitor.x <= threshold
    || monitor.x + monitor.width - (win.x + win.width) <= threshold
    || win.y - monitor.y <= threshold
    || monitor.y + monitor.height - (win.y + win.height) <= threshold;
}

/** 自动半透明的目标不透明度：关/悬停/锁定恒 1，
 * 鼠标远离（idle 已过延迟）按是否贴边淡。 */
export function dlAutoFadeOpacity(opts: {
  enabled: boolean; hover: boolean; locked: boolean; idle: boolean; nearEdge: boolean;
  deepen?: boolean | number; // 深度比例 0–1 或深度值（旧布尔开=旧满档）
}): number {
  if (!opts.enabled || opts.hover || opts.locked || !opts.idle) return 1;
  const t = dlDeepenAmount(opts.deepen);
  const base = opts.nearEdge ? DL_AUTO_FADE_EDGE_OPACITY : DL_AUTO_FADE_OPACITY;
  const deep = opts.nearEdge ? DL_AUTO_FADE_DEEPEN_EDGE_OPACITY : DL_AUTO_FADE_DEEPEN_OPACITY;
  const cap = opts.nearEdge ? DL_AUTO_FADE_DEEPEN_EDGE_MAX_OPACITY : DL_AUTO_FADE_DEEPEN_MAX_OPACITY;
  return Math.min(cap, base + (deep - base) * t);
}

/** 鼠标移开后多久开始淡（贴边更快）。 */
export function dlAutoFadeDelayMs(nearEdge: boolean): number {
  return nearEdge ? DL_AUTO_FADE_EDGE_DELAY_MS : DL_AUTO_FADE_DELAY_MS;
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
  // 中文逐字、其他语言按单词/词组（captain 定，不拆字母）。
  return timedLyricUnits(words);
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

// 星芒高亮色（captain 2026-12-15 定冰蓝，预览 560）：
// 正文默认白色未唱 40% 淡显，已唱冰蓝全浓度；倒影/星光/
// 光晕跟高亮色走。主动选过高亮色用高亮色（含
// 白/灰等无色相色）；正文色只管未唱。定版色与色板里
// 星芒高亮代表色同源（DL_VARIANT_DEFAULT_COLORS.neon）。
export const DL_LASER_UNIFIED_COLOR = '#8fd8ff';
export interface DlLaserColors {
  color: string; highlightColor: string; colorCustom: boolean; highlightCustom: boolean;
  colorDeepen?: boolean; colorDeepenLevel?: number;
}
export function dlLaserUnifiedColor(colors: DlLaserColors): string {
  const base = colors.highlightCustom
    ? normalizeDlColor(colors.highlightColor, DL_LASER_UNIFIED_COLOR)
    : DL_LASER_UNIFIED_COLOR;
  return dlDeepenHex(base, dlDeepenAmount(colors));
}

// 星芒逐字色：已唱高亮色全浓度，未唱正文色 40% 淡显
// （默认白 40%→冰蓝，预览 560）；与字位置/时间无关。
export function dlLaserCharColor(sung: boolean, colors: DlLaserColors): string {
  if (sung) return dlLaserUnifiedColor(colors);
  const bodyRaw = colors.colorCustom
    ? normalizeDlColor(colors.color, '#ffffff') : '#ffffff';
  const t = dlDeepenAmount(colors);
  const body = dlDeepenHex(bodyRaw, t);
  // 加深时未唱从 40% 按深度强度抬高（旧满档 78%、新
  // 100 档封顶 100%），星芒未唱不再淡没。
  return `color-mix(in srgb, ${body} ${Math.min(100, Math.round(40 + 38 * t))}%, transparent)`;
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
  return timedLyricUnits(words, true);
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

// 颜色加深：有色颜色饱和度抬高、明度压暗，桌面上更实；
// amount 是深度强度（0–1.6，1=旧满档、1.6=新 100 档，
// 饱和/压暗都比旧满档再深一截）。白/灰/黑等无色相色
// 原样返回（白色靠浓度抬高解决太淡，不把白压成灰）。
// 非法值回默认蓝同 dlHexHsl 口径。
export function dlDeepenHex(hex: string, amount: number = 1): string {
  const t = Math.min(DL_DEEPEN_MAX_STRENGTH, Math.max(0, amount));
  const normalized = normalizeDlColor(hex, DL_DEFAULT_STYLE.highlightColor);
  if (t <= 0) return normalized;
  const { h, s, l } = dlHexHsl(normalized);
  if (s < 0.08) return normalized;
  const ns = Math.min(1, s * (1 + 0.4 * t) + 0.08 * t);
  const targetL = Math.min(0.82, Math.max(0.18, l * 0.88));
  const nl = Math.min(0.96, Math.max(0.06, l + (targetL - l) * t));
  const c = (1 - Math.abs(2 * nl - 1)) * ns;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = nl - c / 2;
  const seg = Math.floor(h / 60) % 6;
  const rgb = [
    [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x],
  ][seg].map((v) => Math.round((v + m) * 255));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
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
// captain 2026-12-15 定：样式默认正文一律白色，高亮
// 保留各样式定版色（同全屏版式默认口径）；熔岩余烬 B
// 烟灰烬、全息珍珠母 A 暖灰珍珠白、凝脂白瓷奶白、
// 霜窗雾印冰蓝为 captain 2026-12-17 定的整版例外。
export const DL_VARIANT_DEFAULT_COLORS: Record<DlVariant, DlColorPair> = {
  neon: { body: '#ffffff', highlight: DL_LASER_UNIFIED_COLOR },
  // 六样式字质感（captain 2026-12-16 预览定版，星芒不动）：
  // 素心白字光泽（白里透一点清蓝）、双行珍珠虹彩（珍珠
  // 白带淡紫）、竖排清辉（清亮冰白）；纯色渲染不走渐变
  // 裁字，质感靠色值+浓度，字边不毛。
  minimal: { body: '#ffffff', highlight: '#dbeafe' },
  double: { body: '#ffffff', highlight: '#e6e9f5' },
  vertical: { body: '#ffffff', highlight: '#bcd9f5' },
  'v-sakura': { body: '#ffffff', highlight: '#f783ac' },
  'v-moon': { body: '#ffffff', highlight: '#f2ead8' }, // 月下听澜月白（captain 定，不用冰蓝）
  'v-ice': { body: '#ffffff', highlight: '#74c0fc' },
  abyss: { body: '#ffffff', highlight: '#22d3ee' }, // 深海生物荧光 A 青蓝荧光（captain 定）
  velvet: { body: '#ffffff', highlight: '#e8a0b4' },
  obsidian: { body: '#ffffff', highlight: '#b197fc' },
  pearl: { body: '#9b938a', highlight: '#f7f3ea' }, // 全息珍珠母 A 暖灰底+珍珠白高亮（captain 定：无绿金蓝粉紫，粒子/角标跟高亮）
  ember: { body: '#5f6468', highlight: '#9aa0a4' }, // 熔岩余烬 B 烟灰烬整版（captain 定：未唱/已唱/粒子/角标同色系）
  porcelain: { body: '#e9dcc6', highlight: '#fff6e8' }, // 凝脂白瓷奶白整版（captain 定：奶白底+奶白亮高亮，特效同色系）
  frost: { body: '#93bcd8', highlight: '#eaf7ff' }, // 霜窗雾印冰蓝整版（captain 定换：未唱冰蓝灰、已唱冰白，霜晶雾气同色系）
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
  colors?: { color: string; highlightColor: string; colorCustom?: boolean; highlightCustom?: boolean; colorDeepen?: boolean; colorDeepenLevel?: number },
): string {
  const t = dlDeepenAmount(colors);
  const lerp = (a: number, b: number) => a + (b - a) * t;
  const flow = Math.sin(timeMs / 2400 + posFrac * Math.PI * 2) * 0.5 + 0.5;
  // 标记缺失（旧调用）才按旧哨兵推断；有标记以标记为准，
  // 白色正文/蓝色高亮主动选了就真跟随。
  const bodyCustom = !!colors && (colors.colorCustom
    ?? normalizeDlColor(colors.color) !== DL_DEFAULT_STYLE.color);
  const hiCustom = !!colors && (colors.highlightCustom
    ?? normalizeDlColor(colors.highlightColor) !== DL_DEFAULT_STYLE.highlightColor);
  if (!sung && bodyCustom) {
    const body = normalizeDlColor(colors!.color);
    return `color-mix(in srgb, ${dlDeepenHex(body, t)} ${Math.min(100, Math.round(85 + 15 * t))}%, transparent)`;
  }
  // 高亮色相偏移：已唱色带中心移到高亮色相，版式内 ±流动保留。
  const hi = hiCustom ? dlHexHsl(colors!.highlightColor) : null;
  const shift = (baseHue: number) => (hi && hi.s >= 0.2 ? hi.h - baseHue : 0);
  const achromatic = hi !== null && hi.s < 0.2;
  if (theme === 'sakura') {
    if (!sung) return `hsla(340 ${lerp(42, 58).toFixed(0)}% ${lerp(88, 82).toFixed(0)}% / ${Math.min(1, lerp(0.96, 1)).toFixed(2)})`; // 樱粉雪白：未唱也实，边缘不发虚
    if (achromatic) return normalizeDlColor(colors!.highlightColor);
    const l = (current ? 90 : 80 + flow * 7) - 10 * t;
    return `hsl(${(((338 + flow * 10 + shift(343)) % 360 + 360) % 360).toFixed(0)} ${Math.min(100, lerp(78, 92)).toFixed(0)}% ${l.toFixed(0)}%)`;
  }
  if (theme === 'moon') {
    if (!sung) return `hsla(44 ${lerp(30, 46).toFixed(0)}% ${lerp(90, 84).toFixed(0)}% / ${Math.min(1, lerp(0.96, 1)).toFixed(2)})`; // 月白：暖白未唱，不带蓝
    if (achromatic) return normalizeDlColor(colors!.highlightColor);
    const l = (current ? 96 : 89 + flow * 5) - 12 * t;
    return `hsl(${(((42 + flow * 6 + shift(45)) % 360 + 360) % 360).toFixed(0)} ${lerp(34, 56).toFixed(0)}% ${l.toFixed(0)}%)`; // 月白已唱：低饱和暖白，当前字最亮
  }
  // ice：偏蓝但克制，冰白高光压饱和。
  if (!sung) return `hsla(208 ${lerp(44, 62).toFixed(0)}% ${lerp(87, 81).toFixed(0)}% / ${Math.min(1, lerp(0.96, 1)).toFixed(2)})`; // 冰蓝晶莹未唱实色
  if (achromatic) return normalizeDlColor(colors!.highlightColor);
  const shine = Math.max(0, Math.sin(timeMs / 1600 - posFrac * Math.PI * 3));
  const l = (current ? 93 : 76 + flow * 7 + shine * 9) - 10 * t;
  return `hsl(${(((204 + flow * 7 + shift(208)) % 360 + 360) % 360).toFixed(0)} ${Math.min(100, lerp(72, 88)).toFixed(0)}% ${Math.min(94, l).toFixed(0)}%)`;
}



// 材质七版当前字动作：只动唱到的字，窗口前后各延 35% 接力。
// 返回 em 位移/缩放/旋转/模糊/强度，组件直改 DOM；无圈圈高亮。
export interface DlMaterialMotion {
  xEm: number; yEm: number; scaleX: number; scaleY: number;
  rotateDeg: number; blurEm: number; glow: number;
}
export function dlMaterialCharMotion(
  variant: DlMaterialVariant, tMs: number, start: number, end: number,
): DlMaterialMotion {
  const idle: DlMaterialMotion = { xEm: 0, yEm: 0, scaleX: 1, scaleY: 1, rotateDeg: 0, blurEm: 0, glow: 0 };
  const dur = Math.max(1, end - start);
  const q = (tMs - (start - dur * 0.35)) / (dur * 1.7);
  if (!(q > 0 && q < 1)) return idle;
  const s = Math.sin(Math.PI * q);
  const c = Math.cos(Math.PI * q);
  switch (variant) {
    case 'abyss': // 漂浮上涌轻摆
      return { ...idle, xEm: 0.035 * Math.sin(q * Math.PI * 2), yEm: -0.11 * s, scaleX: 1 + 0.04 * s, scaleY: 1 + 0.04 * s, rotateDeg: 2.5 * Math.sin(q * Math.PI * 2), glow: s };
    case 'velvet': // 柔焦舒展呼吸
      return { ...idle, scaleX: 1 + 0.07 * s, scaleY: 1 + 0.03 * s, blurEm: 0.018 * (1 - s) * s * 4, glow: s };
    case 'obsidian': // 汇聚锁定：横向收紧后定住
      return { ...idle, scaleX: 1.12 - 0.12 * q + 0.03 * s, scaleY: 0.96 + 0.04 * q, glow: s };
    case 'pearl': // 翻面展开抬起（横向窄身转正）
      return { ...idle, yEm: -0.07 * s, scaleX: 0.55 + 0.45 * q, scaleY: 1 + 0.05 * s, rotateDeg: -2 * c, glow: s };
    case 'ember': // 坠落压扁弹起
      return { ...idle, yEm: q < 0.55 ? 0.1 * Math.sin(q / 0.55 * Math.PI / 2) : 0.1 - 0.18 * Math.sin((q - 0.55) / 0.45 * Math.PI), scaleX: 1 + 0.06 * s, scaleY: 1 - 0.08 * s + 0.1 * s * s, glow: s };
    case 'porcelain': // 釉光收拢定形
      return { ...idle, yEm: 0.03 * s, scaleX: 1.08 - 0.08 * q, scaleY: 1.08 - 0.08 * q, blurEm: 0.012 * (1 - q) * s, glow: s };
    case 'frost': // 凝霜长大舒展
      return { ...idle, yEm: -0.03 * s, scaleX: 0.9 + 0.1 * q + 0.03 * s, scaleY: 0.9 + 0.1 * q + 0.03 * s, rotateDeg: 2 * c * s, glow: s };
  }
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
