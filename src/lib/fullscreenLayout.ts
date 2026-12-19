// 全屏歌词版式（captain 定版可切换，效果图 57–63 七版
// + 172 字海漫游 / 181 浮生若梦）。
// captain 2026-12-12 定诗意显示名，内部 id 保留兼容旧设置/歌曲记忆。
// 纯逻辑：版式表、非法值回默认、整行已唱比例（平滑填充用）。
import { timedLyricUnits } from './lyrics.js';

export type FsLayout =
  | 'ambience' // 57 雾里看花
  | 'bigline' // 58 对影成双
  | 'petals' // 59 落樱缤纷（樱花瓣粒子）
  | 'vinyl' // 60 岁月留声
  | 'vertical' // 61 竖琴诗行
  | 'karaoke' // 143 电影片尾（captain 改名，id 保留兼容旧设置）
  | 'minimal' // 63 素心如简
  | 'wordsea' // 172 字海漫游
  | 'bubble' // 181 浮生若梦·关键字
  | 'tilt' // 262 侧倾时光（3D透视内嵌，captain 批准保留）
  | 'tiltmirror' // 268 镜面时光（262镜像，captain 批准）
  | 'scatter' // 284 漫天星词（真随机位置+关键词放大，captain 批准）
  | 'starletter' // 星轨折信（captain 2026-12-15 定型）
  | 'rainpoem' // 雨落成诗
  | 'fallflower' // 落花化蝶
  | 'deepspace' // 深空掠影（透视空间，captain 2026-12-15 定）
  | 'starcluster' // 星团环绕
  | 'twilightrise' // 暮光旋升
  | 'tidedust' // 潮汐星尘
  | 'neonblinds' // 窗棂流光（610 定版，captain 2026-12-16 定留）
  | 'prism' // 七色归一（611 去碍眼定版）
  | 'shadowduet'; // 影随声至（608 光晕定版）
// 星河落字（2026-12-15）、光河逐字（2026-12-19）captain 定
// 不要了，已删注册项：旧设置/歌曲记忆/预设存的 'starriver'/
// 'lightriver' 经 normalizeFsLayout 回退默认素心如简，不白屏。

export const FS_LAYOUTS: { id: FsLayout; label: string }[] = [
  { id: 'ambience', label: '雾里看花' },
  { id: 'bigline', label: '对影成双' },
  { id: 'petals', label: '落樱缤纷' },
  { id: 'vinyl', label: '岁月留声' },
  { id: 'vertical', label: '竖琴诗行' },
  { id: 'karaoke', label: '电影片尾' },
  { id: 'minimal', label: '素心如简' },
  { id: 'wordsea', label: '字海漫游' },
  { id: 'bubble', label: '浮生若梦' },
  { id: 'tilt', label: '侧倾时光' },
  { id: 'tiltmirror', label: '镜面时光' },
  { id: 'scatter', label: '漫天星词' },
  { id: 'starletter', label: '星轨折信' },
  { id: 'rainpoem', label: '雨落成诗' },
  { id: 'fallflower', label: '落花化蝶' },
  { id: 'deepspace', label: '深空掠影' },
  { id: 'starcluster', label: '星团环绕' },
  { id: 'twilightrise', label: '暮光旋升' },
  { id: 'tidedust', label: '潮汐星尘' },
  { id: 'neonblinds', label: '窗棂流光' },
  { id: 'prism', label: '七色归一' },
  { id: 'shadowduet', label: '影随声至' },
];

// captain 2026-12-15 定：版式默认素心如简（原默认雾里看花）。
export const FS_DEFAULT_LAYOUT: FsLayout = 'minimal';

// 各全屏版式定版代表色（captain 2026-12-15 定）：版式
// 默认正文色白色、高亮色保留各版式定版色。
// 未自定义时圆点/色板/主题色同此；自定义后跟随自定义色，
// 点版式默认色块清标记即回定版。桌面歌词双色存储值不动。
export interface FsColorPair { body: string; highlight: string }
export const FS_LAYOUT_DEFAULT_COLORS: Record<FsLayout, FsColorPair> = {
  ambience: { body: '#ffffff', highlight: '#dfe7ec' }, // 雾里朦胧深邃（665 captain 定换，渐变代表色）
  bigline: { body: '#ffffff', highlight: '#e8e4f5' }, // 对影珍珠白虹彩（648A captain 定，渐变中点代表色）
  petals: { body: '#ffffff', highlight: '#ffc2d6' }, // 落樱柔樱白 B（captain 定，渐变中点代表色）
  vinyl: { body: '#ffffff', highlight: '#7cc3e8' }, // 岁月冰蓝（649D captain 定，渐变中点代表色，只改字体颜色）
  vertical: { body: '#ffffff', highlight: '#ffffff' }, // 竖琴白字（captain 拍板，圆点/角标同源）
  karaoke: { body: '#ffffff', highlight: '#f5b95f' }, // 卡拉OK电影金（143）
  minimal: { body: '#ffffff', highlight: '#eef1f6' }, // 素心白字光泽（650A captain 定，渐变代表色）
  wordsea: { body: '#ffffff', highlight: '#efe9ff' }, // 字海薰衣草白中间档柔光（639B captain 定，原金填太跳）
  bubble: { body: '#ffffff', highlight: '#fff0d6' }, // 浮生若梦聊天气泡群唱（568，白亮高亮 captain 定）
  tilt: { body: '#ffffff', highlight: '#7cc4ff' }, // 侧倾时光白字冰蓝填（262）
  tiltmirror: { body: '#ffffff', highlight: '#7cc4ff' }, // 镜面时光同262定版（268）
  scatter: { body: '#ffffff', highlight: '#7cc4ff' }, // 漫天星词白字冰蓝辉光填（284）
  starletter: { body: '#ffffff', highlight: '#ffd98a' }, // 星轨折信月白字星金填
  rainpoem: { body: '#ffffff', highlight: '#8fd0ff' }, // 雨落成诗雨蓝
  fallflower: { body: '#ffffff', highlight: '#ff9ec4' }, // 落花化蝶樱粉
  deepspace: { body: '#ffffff', highlight: '#8fb4ff' }, // 深空掠影深空蓝
  starcluster: { body: '#ffffff', highlight: '#b39dff' }, // 星团环绕星云紫
  twilightrise: { body: '#ffffff', highlight: '#ffb08a' }, // 暮光旋升暮光橙
  tidedust: { body: '#ffffff', highlight: '#7fd8c8' }, // 潮汐星尘潮汐青
  neonblinds: { body: '#ffffff', highlight: '#fce0e8' }, // 窗棂流光雨后玻璃粉白（659+661A captain 定，渐变中点代表色）
  prism: { body: '#ffffff', highlight: '#7d83e8' }, // 七色归一光谱靛
  shadowduet: { body: '#ffffff', highlight: '#b39dff' }, // 影随声至影紫
};

// 181 浮生若梦关键字：圈里放当前句最戳人的一个字（captain
// 定）。本地启发式不联网：先按句中顺序找情感/意象字，
// 没有就取去标点后中间字；空句回「♪」。
const FS_KEYWORD_PRIORITY = [...'爱恨痛泪哭伤离别遇逢念忘惜缘藏梦心笑归风远月星海雨雪花夜酒自由青春生死天'];
export function fsKeywordChar(text: string): string {
  const chars = [...(text ?? '')].filter((c) => !/[\s\p{P}\p{S}]/u.test(c));
  if (chars.length === 0) return '♪';
  return FS_KEYWORD_PRIORITY.find((c) => chars.includes(c)) ?? chars[Math.floor(chars.length / 2)];
}

// 568 浮生若梦聊天气泡群唱：左右随机（按句索引+开始
// 时间种子，同一句稳定不跳、不同句随机），头像字取本句
// 唱得最久的重音单位首字（外文按单词不拆，头像只放首字）。
export function fsBubbleSide(index: number, startMs: number): 'left' | 'right' {
  let h = ((Math.max(0, Math.floor(index)) + 1) * 2654435761 ^ Math.floor(startMs)) >>> 0;
  h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0;
  return h / 4294967296 < 0.5 ? 'left' : 'right';
}
export function fsStressedChar(line: { text: string; start: number; end: number; words: { start: number; end: number; text: string }[] }): string {
  const units = timedLyricUnits(line.words.length ? line.words : [{ start: line.start, end: line.end, text: line.text }])
    .filter((u) => u.text.trim());
  if (!units.length) return '♪';
  let best = units[0];
  for (const u of units) if (u.end - u.start > best.end - best.start) best = u;
  return [...best.text.trim()][0] ?? '♪';
}

// 气泡长句自适应（captain 2026-12-15 建议检查）：同屏 5 句
// 全长句时气泡换行撑高、旧气泡被挤出顶部裁掉。按最近
// 句总字数收可见句数并缩字号，当前句永远完整显示；
// 短句保持 5 句原样。返回可见句数与字号倍率。
export function fsBubbleFit(lengths: number[]): { visible: number; fontScale: number } {
  const recent = lengths.slice(-5);
  const total = recent.reduce((a, b) => a + b, 0);
  const longest = Math.max(0, ...recent);
  if (total <= 70 && longest <= 26) return { visible: 5, fontScale: 1 };
  if (total <= 105 && longest <= 40) return { visible: 4, fontScale: 0.88 };
  if (total <= 140) return { visible: 3, fontScale: 0.8 };
  return { visible: 2, fontScale: 0.72 };
}

export function fsBubbleTimeLabel(startMs: number): string {
  const sec = Math.max(0, Math.floor(startMs / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

// 主题色（按钮/进度/律动 --fs-accent）：captain 改色就跟改色，
// 高亮自定义优先、只改正文跟正文，都没改才版式定版。
// 之前只认高亮色，改正文白色主题仍粉（captain 实报）。
// 284 漫天星词随机位置：按句索引种子哈希，同一句位置
// 稳定不跳、不同句全屏中间区域真随机（x/y 百分比，
// y 避开顶栏/底栏由容器本身在两栏之间保证）。
export function fsScatterPos(index: number): { x: number; y: number } {
  let h = (Math.max(0, Math.floor(index)) + 1) * 2654435761 >>> 0;
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  return { x: 4 + rnd() * 52, y: 14 + rnd() * 54 };
}

// 竖琴旧定版蓝迁移（captain 2026-12-16 截图实报字仍蓝）：
// 白字拍板前存下的自选标记+旧蓝（全局默认蓝 #4da3ff /
// 旧定版冰蓝 #00a8ff，含歌曲记忆）不算真自选，回定版白；
// 其他自选色照常覆盖。圆点/填充/主题共用此判定同源。
export function fsHighlightCustomEffective(
  layout: FsLayout,
  stored: { highlightColor: string },
  custom: { highlight: boolean },
): boolean {
  if (!custom.highlight) return false;
  if (layout === 'vertical'
    && ['#4da3ff', '#00a8ff'].includes(stored.highlightColor.toLowerCase())) return false;
  // 雾里 665 换版同理：旧氛围蓝 #2e7eff/全局默认蓝
  // #4da3ff 自选标记不算真自选，回深邃定版，其他色照常。
  if (layout === 'ambience'
    && ['#2e7eff', '#4da3ff'].includes(stored.highlightColor.toLowerCase())) return false;
  // 落樱柔樱白 B 换版同理：旧定版艳粉 #ff2e7e 自选标记
  // 不算真自选，回柔樱白定版，其他自选色照常覆盖。
  if (layout === 'petals'
    && stored.highlightColor.toLowerCase() === '#ff2e7e') return false;
  return true;
}

export function fsThemeAccent(
  layout: FsLayout,
  stored: { color: string; highlightColor: string },
  custom: { body: boolean; highlight: boolean },
): string {
  if (fsHighlightCustomEffective(layout, stored, custom)) return stored.highlightColor;
  if (custom.body) return stored.color;
  // 竖琴字定版纯白，主题色（按钮/进度/律动）保留冰蓝不连带变白。
  if (layout === 'vertical') return '#00a8ff';
  // 对影珍珠虹彩只改歌词字质感，主题色保留原双行蓝不连带变淡。
  if (layout === 'bigline') return '#2e7eff';
  // 素心白字光泽只改歌词字质感，主题色保留原浅蓝不连带变淡。
  if (layout === 'minimal') return '#4dabf7';
  // 岁月冰蓝只是字体颜色，主题色保留原唱片蓝，背景/黑胶不动。
  if (layout === 'vinyl') return '#2e7eff';
  // 窗棂雨后玻璃粉白，主题色用渐变深端粉不连带变淡。
  if (layout === 'neonblinds') return '#ecc0ce';
  // 雾里朦胧深邃字色淡，主题色用深雾青不连带变淡。
  if (layout === 'ambience') return '#8fb4c4';
  // 落樱柔樱白字色淡，主题色用渐变深端樱粉不连带变淡。
  if (layout === 'petals') return '#ff8fb5';
  return FS_LAYOUT_DEFAULT_COLORS[layout].highlight;
}

export function fsDisplayColors(
  layout: FsLayout,
  stored: { color: string; highlightColor: string },
  custom: { body: boolean; highlight: boolean },
): FsColorPair {
  const def = FS_LAYOUT_DEFAULT_COLORS[layout];
  return {
    body: custom.body ? stored.color : def.body,
    highlight: fsHighlightCustomEffective(layout, stored, custom) ? stored.highlightColor : def.highlight,
  };
}

export function normalizeFsLayout(v: unknown): FsLayout {
  return FS_LAYOUTS.some((l) => l.id === v) ? (v as FsLayout) : FS_DEFAULT_LAYOUT;
}

// 快捷键轮换版式（全屏时 L 下一个、Shift+L 上一个）：按
// FS_LAYOUTS 注册顺序循环，当前值非法（版式被删后存档残留）
// 先回默认再轮换，不卡死在不存在的版式上。
export function cycleFsLayout(current: unknown, dir: 1 | -1): FsLayout {
  const idx = FS_LAYOUTS.findIndex((l) => l.id === normalizeFsLayout(current));
  const next = (idx + dir + FS_LAYOUTS.length) % FS_LAYOUTS.length;
  return FS_LAYOUTS[next].id;
}

export function fsLayoutLabel(id: unknown): string {
  return FS_LAYOUTS.find((l) => l.id === id)?.label ?? FS_LAYOUTS[0].label;
}

// 全屏律动条开关：默认开，只有明确存 '0'/false 才关
//（老设置没有这个键时保持原观感有律动条）。
export function normalizeFsSpectrum(v: unknown): boolean {
  return !(v === '0' || v === false || v === 0);
}

// 全屏背景透明度（百分比）：独立设置 fullscreen_opacity，
// 默认 100 不透明，钳 0–100。主窗口透明、全屏时主界面根层
// 透明，背景层调透直接透出 Windows 桌面（captain 澄清：
// 跟电脑桌面对比，不是只透主界面）；0 全透只剩歌词/控件，
// 歌词文字不随背景透，保持可读。
export const FS_OPACITY_DEFAULT = 100;
export const FS_OPACITY_MIN = 0;
// 全屏歌词字号缩放（百分比）：七版式定版字号各不相同，
// 用相对缩放统一调，100 = 现定版观感不变；译文字号有
// 独立设置不跟缩放，桌面歌词字号分开不受影响。
export const FS_FONT_SCALE_DEFAULT = 100;
export const FS_FONT_SCALE_MIN = 60;
export const FS_FONT_SCALE_MAX = 160;
export function normalizeFsFontScale(v: unknown): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return FS_FONT_SCALE_DEFAULT;
  return Math.min(FS_FONT_SCALE_MAX, Math.max(FS_FONT_SCALE_MIN, Math.round(n)));
}

export function normalizeFsOpacity(v: unknown): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return FS_OPACITY_DEFAULT;
  return Math.min(100, Math.max(FS_OPACITY_MIN, Math.round(n)));
}

// 竖排长句字号自适应：字槽 slotEm（行高+字距）× 字数不超
// 可用高度 budgetVh，返回 vh 上限，组件再与定版 px 上限取
// min。短句给大值不压字号，长句按比例缩字不裁切。
export function fsVerticalFontVh(charCount: number, slotEm: number, budgetVh = 78): number {
  const n = Math.max(1, Math.floor(charCount) || 1);
  const slot = slotEm > 0 ? slotEm : 1.57;
  return budgetVh / (n * slot);
}

// 竖琴整列 fit（captain 纠正遮字是竖列上下端被裁）：字号
// 按可用高度像素算，extraEm 计入 padding-top/角标等列外
// 占高，整列（字槽×字数+extra）不超可用高。旧 72vh 预算
// 没扣顶栏/底栏固定安全边距，窗口矮时整列超高、居中上下
// 一起被 overflow hidden 裁掉。
export function fsVerticalFontPx(charCount: number, slotEm: number, availablePx: number, extraEm = 0): number {
  const n = Math.max(1, Math.floor(charCount) || 1);
  const slot = slotEm > 0 ? slotEm : 1.57;
  const extra = Math.max(0, extraEm || 0);
  return Math.max(0, availablePx) / (n * slot + extra);
}

// 竖琴长句 B 版（captain 2026-12-19 选）：单列字号保底，
// 中文 34px、英文 30px（1080p 基准，按屏高比例换算），
// 不再为塞进一屏缩到看不清；列超可用高就随演唱进度滚动、
// 当前字居中、上下渐隐。短句 fit 字号 ≥ 保底时与旧版
// 完全一致（min(定版上限, fit)），不触发滚动。
export function fsVerticalIsLatin(text: string): boolean {
  const chars = [...(text ?? '')].filter((c) => !/\s/.test(c));
  if (!chars.length) return false;
  const latin = chars.filter((c) => /[A-Za-zÀ-ɏ]/.test(c)).length;
  return latin / chars.length > 0.5;
}

export interface FsVerticalScrollLayout {
  fontPx: number;
  floorPx: number;
  fitPx: number;
  columnHeightPx: number;
  scrolling: boolean;
  offsetPx: number;
}

export function fsVerticalScrollLayout(opts: {
  charCount: number;
  slotEm: number;
  availablePx: number;
  screenHeightPx: number;
  latin: boolean;
  capPx: number;
  progressIndex: number;
}): FsVerticalScrollLayout {
  const n = Math.max(1, Math.floor(opts.charCount) || 1);
  const slot = opts.slotEm > 0 ? opts.slotEm : 1.55;
  const avail = Math.max(0, opts.availablePx);
  const cap = Math.max(0, opts.capPx);
  const floorPx = (opts.latin ? 30 : 34) * (Math.max(1, opts.screenHeightPx) / 1080);
  const fitPx = fsVerticalFontPx(n, slot, avail, 0.6);
  // 保底不越过用户字号上限（用户主动调小照旧尊重）。
  const fontPx = Math.min(cap, Math.max(fitPx, Math.min(floorPx, cap)));
  // 列高：字行高 1.15em/字 + 字间 gap（slot-1.15）em×(n-1)。
  const columnHeightPx = fontPx * (n * 1.15 + (n - 1) * Math.max(0, slot - 1.15));
  const scrolling = columnHeightPx > avail + 1;
  const idx = Math.min(n - 1, Math.max(0, opts.progressIndex || 0));
  const centerY = fontPx * (idx * slot + 0.575);
  const offsetPx = scrolling ? avail / 2 - centerY : 0;
  return { fontPx, floorPx, fitPx, columnHeightPx, scrolling, offsetPx };
}

// 长句 fit（captain 2026-12-16 实报影随声至英文长句左右
// 贴边、词尾顶出画面）：按文本真实宽度算缩放，目标左右
// 各留至少约 4% 边距（调用方给 availablePx = 92% 宽或
// 容器内容宽取小），短句 scale=1 定版观感零变化。旧估算
// 只按字符数折算、没算用户字距（--fs-letter-spacing 可达
// 0.60em）与字号缩放，长英文句必然溢出；这里字距、单元
// padding（extraEm）都计入总宽。英文按单词不拆字母的
// 单位口径不变（timedLyricUnits），fit 只缩字号不拆词。
export function fsEstimateTextWidthEm(text: string): number {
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
    else if ('iljI.,:;!\'’|()[]'.includes(ch)) em += 0.3;
    else if ('ftr-'.includes(ch)) em += 0.42;
    else if ('mwMW'.includes(ch)) em += 0.95;
    else if (ch >= 'A' && ch <= 'Z') em += 0.74;
    else if (ch >= '0' && ch <= '9') em += 0.6;
    else if (/\p{L}/u.test(ch)) em += 0.56;
    else em += 0.4;
  }
  return em;
}

export type FsTextMeasurer = (text: string, fontPx: number) => number;

export function fsFitScale(
  text: string,
  fontPx: number,
  availablePx: number,
  measure?: FsTextMeasurer,
  opts?: { letterSpacingEm?: number; extraEm?: number; minScale?: number },
): number {
  if (!text?.trim() || !(fontPx > 0) || !(availablePx > 0)) return 1;
  const glyphPx = measure ? measure(text, fontPx) : fsEstimateTextWidthEm(text) * fontPx;
  if (!(glyphPx > 0)) return 1;
  const spacingPx = ((opts?.letterSpacingEm ?? 0) * [...text].length + (opts?.extraEm ?? 0)) * fontPx;
  const totalPx = glyphPx + spacingPx;
  if (totalPx <= availablePx) return 1;
  const minScale = Math.min(1, Math.max(0, opts?.minScale ?? 0));
  return Math.max(minScale, availablePx / totalPx);
}

// 落花/星轨/雨落底部译文（罗马音+译文）长句适配
// （captain 定修法）：短译文原字号单行不变；装不下
// 先缩字号单行，缩到可读下限（max(11px, 基准 68%)）
// 还装不下就自动两行（字号按两行宽回算、不超基准），
// 极端长到两行 11px 都装不下时保 11px 继续折行，
// 绝不省略号截断。availablePx 调用方已留边，估宽
// 再乘 1.04 安全系数防贴边。
export interface FsSubFit { fontPx: number; wrap: boolean; maxWidthPx: number }
export function fsSubFit(texts: string[], basePx: number, availablePx: number): FsSubFit {
  const base = basePx > 0 ? basePx : 16;
  const avail = availablePx > 0 ? availablePx : 0;
  const maxEm = Math.max(0, ...(texts ?? []).map((t) => fsEstimateTextWidthEm(t ?? ''))) * 1.04;
  if (!(maxEm > 0) || !(avail > 0) || maxEm * base <= avail) {
    return { fontPx: base, wrap: false, maxWidthPx: avail };
  }
  const oneLinePx = avail / maxEm;
  const readablePx = Math.max(11, base * 0.68);
  if (oneLinePx >= readablePx) return { fontPx: oneLinePx, wrap: false, maxWidthPx: avail };
  return { fontPx: Math.max(11, Math.min(base, (2 * avail) / maxEm)), wrap: true, maxWidthPx: avail };
}

// fsSubFit 落到译文容器的样式：字号经 --fs-translation-size
// 覆盖内层 .lyric-sub（短译文 fontPx=基准，与原 var 相同
// 不变）；单行 nowrap 靠缩字装下，两行 normal+anywhere
// 折行且 maxWidth 限宽居中留边。无 fit 时不覆盖、容器
// 默认折行也不截断。
export function fsSubContainerStyle(
  fit?: FsSubFit,
): Record<string, string | number | undefined> {
  if (!fit) return { whiteSpace: 'normal', overflowWrap: 'anywhere' };
  return {
    '--fs-translation-size': `${fit.fontPx.toFixed(1)}px`,
    whiteSpace: fit.wrap ? 'normal' : 'nowrap',
    overflowWrap: fit.wrap ? 'anywhere' : 'normal',
    maxWidth: fit.wrap && fit.maxWidthPx > 0 ? fit.maxWidthPx : undefined,
    marginLeft: 'auto',
    marginRight: 'auto',
  };
}

// DOM 侧真实测宽：canvas measureText 按当前字体/字重测，
// 同字体同文本缓存 em 宽（100px 基准）。无 canvas（测试/
// 非 DOM）退字符宽度估算。字距不在这里加，由 fsFitScale
// 的 letterSpacingEm 统一计入，避免双算。
const fsMeasureCache = new Map<string, number>();
let fsMeasureCtx: CanvasRenderingContext2D | null | undefined;
export function fsCanvasTextMeasurer(fontFamily: string, fontWeight = 600): FsTextMeasurer {
  return (text, fontPx) => {
    if (fsMeasureCtx === undefined) {
      try {
        fsMeasureCtx = typeof document !== 'undefined'
          ? document.createElement('canvas').getContext('2d') : null;
      } catch { fsMeasureCtx = null; }
    }
    if (!fsMeasureCtx) return fsEstimateTextWidthEm(text) * fontPx;
    const key = `${fontWeight}|${fontFamily}|${text}`;
    let em = fsMeasureCache.get(key);
    if (em === undefined) {
      try {
        fsMeasureCtx.font = `${fontWeight} 100px ${fontFamily}`;
        const w = fsMeasureCtx.measureText(text).width;
        em = Number.isFinite(w) && w > 0 ? w / 100 : fsEstimateTextWidthEm(text);
      } catch { em = fsEstimateTextWidthEm(text); }
      if (fsMeasureCache.size > 4000) fsMeasureCache.clear();
      fsMeasureCache.set(key, em);
    }
    return em * fontPx;
  };
}

// 整行已唱比例 0–1：逐字时间戳按字数加权（已唱词计全字数、
// 当前词按词内进度、未唱计 0），平滑填充的 clip 位置跟演唱
// 走而不是跟行时长平均走；LRC 整行单 word 时退化为行时长比例。
export function fsLineSungFrac(
  tMs: number,
  line: { start: number; end: number; words: { start: number; end: number; text: string }[] },
): number {
  const words = line.words ?? [];
  const total = words.reduce((n, w) => n + Math.max(1, w.text.length), 0);
  if (total <= 0) return tMs >= line.end ? 1 : 0;
  if (words.length <= 1) {
    const end = line.end > line.start ? line.end : words[0]?.end ?? line.start;
    if (!(end > line.start)) return tMs >= end ? 1 : 0;
    return Math.min(1, Math.max(0, (tMs - line.start) / (end - line.start)));
  }
  let sung = 0;
  for (const w of words) {
    const n = Math.max(1, w.text.length);
    if (tMs >= w.end) sung += n;
    else if (tMs > w.start && w.end > w.start) sung += n * ((tMs - w.start) / (w.end - w.start));
  }
  return Math.min(1, Math.max(0, sung / total));
}

// 整行已唱像素宽：按逐字时间戳+实测词宽计算（已唱词计
// 全宽、当前词按词内进度、词间停顿停在词界不前进），填充
// 边严格落在唱到的字上。旧算法按字数比例×整列容器宽，
// 短句填充边跑到字前面（captain 实报四版式不覆盖到唱处）。
// widths 与 line.words 一一对应（DOM 实测 offsetLeft/Width
// 折算的词宽+词距）；无逐字时间戳（单词整行）回退行时长
// 线性×总宽。
export function fsLineSungWidthPx(
  tMs: number,
  line: { start: number; end: number; words: { start: number; end: number; text: string }[] },
  widths: number[],
): number {
  const words = line.words ?? [];
  const total = widths.reduce((n, w) => n + Math.max(0, w || 0), 0);
  if (total <= 0 || words.length === 0) return 0;
  if (words.length <= 1) {
    const end = line.end > line.start ? line.end : words[0]?.end ?? line.start;
    if (!(end > line.start)) return tMs >= end ? total : 0;
    return total * Math.min(1, Math.max(0, (tMs - line.start) / (end - line.start)));
  }
  let sung = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const width = Math.max(0, widths[i] || 0);
    if (tMs >= w.end) sung += width;
    else if (tMs > w.start && w.end > w.start) sung += width * ((tMs - w.start) / (w.end - w.start));
    // tMs 落在词间停顿：不加，填充停在上一词界。
  }
  return Math.min(total, Math.max(0, sung));
}

// 横向像素填充 clip+mask 羽化：填充边在 sungPx 处。
export function fsFillClipPx(sungPx: number, featherPx = 26): { clipPath: string; maskImage: string } {
  const px = Math.max(0, sungPx);
  return {
    clipPath: `inset(0 calc(100% - ${px.toFixed(1)}px) 0 0)`,
    maskImage: `linear-gradient(to right, black 0, black ${Math.max(0, px - featherPx).toFixed(1)}px, transparent ${px.toFixed(1)}px)`,
  };
}

// 单字已唱比例 0–1（竖排/卡拉OK逐字平滑填充用）：严格按
// 媒体时间在字起止内推进，唱到哪填到哪；零时长字到点即满。
export function fsCharFillFrac(tMs: number, start: number, end: number): number {
  if (!(end > start)) return tMs >= end ? 1 : 0;
  return Math.min(1, Math.max(0, (tMs - start) / (end - start)));
}

// 折行（长句分两行）逐单元填充：整块横向 clip 会让两行
// 同一横向位置同时亮（第二行提前、第一行滞后，captain
// 实报字海漫游长句两行高亮不同步）。折行时顶层按词独立
// 填充、每词按自身起止时间推进，两行连续逐字同步；无逐
// 字时间戳（整行单词）按字均分行时长拆单元，同样逐字走。
export function fsWrappedFillUnits(
  tMs: number,
  line: { start: number; end: number; words: { start: number; end: number; text: string }[] },
): { text: string; start: number; end: number; frac: number }[] {
  const words = line.words ?? [];
  if (words.length > 1) {
    return words.map((w) => ({ ...w, frac: fsCharFillFrac(tMs, w.start, w.end) }));
  }
  const text = words[0]?.text ?? '';
  const chars = [...text];
  if (chars.length === 0) return [];
  const start = words[0]?.start ?? line.start;
  const end = words[0]?.end > start ? words[0].end : line.end;
  const span = Math.max(0, end - start);
  return chars.map((c, i) => {
    const s = start + (span * i) / chars.length;
    const e = start + (span * (i + 1)) / chars.length;
    return { text: c, start: s, end: e, frac: fsCharFillFrac(tMs, s, e) };
  });
}

// 平滑填充覆盖层 clip+mask 羽化：x 横向左→右（横排五版式+
// 卡拉OK），y 纵向上→下（竖排）。顶层同文绝对定位叠放，
// 羽化带 featherPx 让填充边缘柔和扫过，不用
// background-clip:text 防毛刺。
export function fsFillClip(
  frac: number,
  dir: 'x' | 'y',
  featherPx = 26,
): { clipPath: string; maskImage: string } {
  const f = Math.min(1, Math.max(0, frac));
  const pct = (f * 100).toFixed(2);
  const rest = ((1 - f) * 100).toFixed(2);
  const gradient = dir === 'x' ? 'to right' : 'to bottom';
  return {
    clipPath: dir === 'x' ? `inset(0 ${rest}% 0 0)` : `inset(0 0 ${rest}% 0)`,
    maskImage: `linear-gradient(${gradient}, black 0, black calc(${pct}% - ${featherPx}px), transparent ${pct}%)`,
  };
}

// 旧自动隐藏设置已停用（captain：不要主动隐藏，改手动
// 「隐藏组件」按钮）；保留归一化兼容旧存档，默认关。
export function normalizeFsAutoHide(v: unknown): boolean {
  return v === '1' || v === true || v === 1;
}

// 透明装饰（captain 定版 78–85，素心为默认）：素心无装饰
// 直接看桌面；其余五版 canvas 景深柔光叠在背景层上，透明时
// 叠桌面、歌词保持可读。顶栏「装饰」菜单切换存设置。
export type FsDecor =
  | 'plain' // 素心：无装饰透桌面（默认）
  | 'ripple' // 79 水月镜花
  | 'snow' // 80 雪落无声
  | 'firefly' // 85 萤火之森
  | 'sakura' // 82 樱吹雪
  | 'galaxy' // 83 星河滚烫
  | 'rain' // 117 细雨如丝（captain 批准）
  | 'bubble' // 118 浮光掠影（captain 批准）
  | 'startrail'; // 123 星轨漫游原版（只留这版，雪花/蒲公英不留）

export const FS_DECORS: { id: FsDecor; label: string }[] = [
  { id: 'plain', label: '素心' },
  { id: 'ripple', label: '水月镜花' },
  { id: 'snow', label: '雪落无声' },
  { id: 'firefly', label: '萤火之森' },
  { id: 'sakura', label: '樱吹雪' },
  { id: 'galaxy', label: '星河滚烫' },
  { id: 'rain', label: '细雨如丝' },
  { id: 'bubble', label: '浮光掠影' },
  { id: 'startrail', label: '星轨漫游' },
];

export const FS_DEFAULT_DECOR: FsDecor = 'plain';

export function normalizeFsDecor(v: unknown): FsDecor {
  // 极光幕 captain 2026-12-12 要求删除，旧设置/歌曲记忆迁移素心。
  if (v === 'aurora') return 'plain';
  return FS_DECORS.some((d) => d.id === v) ? (v as FsDecor) : FS_DEFAULT_DECOR;
}

// 装饰多选（captain 2026-12-13）：多个装饰同时叠加，素心=空集。
// 存储逗号串（如 "snow,firefly"），空集存 "plain" 兼容旧单选值；
// 旧单选 "snow" 直接迁移为 [snow]，aurora 剔除。
export type FsDecorSet = FsDecor[];
export function normalizeFsDecors(v: unknown): FsDecorSet {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [v];
  const picked = new Set(raw.map((x) => String(x).trim()));
  return FS_DECORS.map((d) => d.id).filter((id) => id !== 'plain' && picked.has(id));
}
export function serializeFsDecors(list: FsDecorSet): string {
  const norm = normalizeFsDecors(list);
  return norm.length ? norm.join(',') : 'plain';
}
export function toggleFsDecor(list: FsDecorSet, id: FsDecor): FsDecorSet {
  if (id === 'plain') return [];
  const norm = normalizeFsDecors(list);
  return normalizeFsDecors(norm.includes(id) ? norm.filter((d) => d !== id) : [...norm, id]);
}

// 歌词位置偏移（px，居中基准）：顶栏「位置」步进调节存设置，
// 重置回 0,0。captain 2026-12-13 要求能移到边缘：旧钳制
// ±480/±320 在 1920×1080 屏上离边还差一半。存值上限放大到
// 覆盖 5120 超宽/2880 高屏的半宽半高；实际生效再按当前窗口
// 半宽/半高钳制（clampFsLyricOffset），歌词中心能到边缘、
// 不越界移出屏外找不回。
export const FS_LYRIC_OFFSET_X_MAX = 2560;
export const FS_LYRIC_OFFSET_Y_MAX = 1440;
export function normalizeFsLyricOffset(v: unknown, axis: 'x' | 'y'): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return 0;
  const max = axis === 'x' ? FS_LYRIC_OFFSET_X_MAX : FS_LYRIC_OFFSET_Y_MAX;
  return Math.min(max, Math.max(-max, Math.round(n)));
}

// 按当前窗口尺寸钳制偏移：上限 = 半宽/半高，居中基准下
// 歌词中心正好能移到窗口边缘。窗口尺寸未知（0/非法）时只做
// 存值上限钳制，不误伤。
export function clampFsLyricOffset(
  x: unknown, y: unknown, viewportW: number, viewportH: number,
): { x: number; y: number } {
  const nx = normalizeFsLyricOffset(x, 'x');
  const ny = normalizeFsLyricOffset(y, 'y');
  const maxX = Number.isFinite(viewportW) && viewportW > 0
    ? Math.min(FS_LYRIC_OFFSET_X_MAX, Math.floor(viewportW / 2)) : FS_LYRIC_OFFSET_X_MAX;
  const maxY = Number.isFinite(viewportH) && viewportH > 0
    ? Math.min(FS_LYRIC_OFFSET_Y_MAX, Math.floor(viewportH / 2)) : FS_LYRIC_OFFSET_Y_MAX;
  return {
    x: Math.min(maxX, Math.max(-maxX, nx)),
    y: Math.min(maxY, Math.max(-maxY, ny)),
  };
}

// 新版式（captain 2026-12-15 定型四版）纯逻辑：逐字拆分、
// 最久字水印、文本种子随机、四版式坐标。坐标为舞台百分比，
// 同句形状固定（种子=歌词文本），字距保底推开不挨近。
export interface FsCharCell { ch: string; start: number; end: number }
export function fsCharCells(line: { start: number; end: number; text: string; words: { start: number; end: number; text: string }[] }): FsCharCell[] {
  // 中文逐字、其他语言按单词/词组（captain 定，不拆字母）。
  const words = line.words?.length ? line.words : [{ start: line.start, end: line.end, text: line.text }];
  const cells = timedLyricUnits(words).map((u) => ({ ch: u.text, start: u.start, end: u.end }));
  if (!cells.length && line.text.trim()) {
    return timedLyricUnits([{ start: line.start, end: line.end || line.start + [...line.text.trim()].length, text: line.text.trim() }])
      .map((u) => ({ ch: u.text, start: u.start, end: u.end }));
  }
  return cells;
}

// 巨字水印取字（captain 定）：每句唱得最久的字。
export function fsLongestChar(line: { start: number; end: number; text: string; words: { start: number; end: number; text: string }[] }): string {
  const cells = fsCharCells(line);
  if (!cells.length) return '';
  const best = cells.reduce((b, c) => (c.end - c.start > b.end - b.start ? c : b), cells[0]);
  return [...best.ch][0] ?? ''; // 外文整词单位水印取首字母，保持巨字单字
}

// 水印浓度百分比：0 关，默认 18，钳 0–60。
export const FS_WATERMARK_DEFAULT = 18;
export function normalizeFsWatermark(v: unknown): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return FS_WATERMARK_DEFAULT;
  return Math.min(60, Math.max(0, Math.round(n)));
}

// 装饰密度档位（captain 定）：疏/正常/密，粒子倍率。
export type FsDecorDensity = 'sparse' | 'normal' | 'dense';
export const FS_DECOR_DENSITIES: { id: FsDecorDensity; label: string; scale: number }[] = [
  { id: 'sparse', label: '疏', scale: 0.6 },
  { id: 'normal', label: '正常', scale: 1 },
  { id: 'dense', label: '密', scale: 1.5 },
];
export function normalizeFsDecorDensity(v: unknown): FsDecorDensity {
  return v === 'sparse' || v === 'dense' ? v : 'normal';
}
export function fsDecorDensityScale(v: FsDecorDensity): number {
  return FS_DECOR_DENSITIES.find((d) => d.id === v)?.scale ?? 1;
}

// 文本种子随机（FNV 哈希 + mulberry32）：同句形状固定。
export function fsSeededRandom(text: string): () => number {
  let h = 2166136261 >>> 0;
  for (const ch of text) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619) >>> 0; }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FsCharPos { x: number; y: number; scale: number; rot: number }
export const FS_NEW_LAYOUTS: FsLayout[] = ['starletter', 'rainpoem', 'fallflower'];
// 透视空间四版（554–557 定型，无圈无光晕、唱到放大转正）：
// 与新版式同走 FullscreenNewLayout 分发，绘制本体在
// lib/perspective。
export const FS_PERSPECTIVE_LAYOUTS: FsLayout[] = ['deepspace', 'starcluster', 'twilightrise', 'tidedust'];
// 窗棂流光/七色归一/影随声至（610/611/608 定版）：与新版式
// 同走 FullscreenNewLayout 分发。
export const FS_TRIO_LAYOUTS: FsLayout[] = ['neonblinds', 'prism', 'shadowduet'];

// 四版式逐字坐标：长句靠组件缩字号，坐标本身全屏铺开；
// 一两字短句居中放大不硬套路径。
export function fsNewLayoutPositions(
  layout: FsLayout,
  line: { start: number; end: number; text: string; words: { start: number; end: number; text: string }[] },
  lineIndex: number,
): FsCharPos[] {
  const cells = fsCharCells(line);
  const n = cells.length;
  if (!n) return [];
  if (n <= 2) return cells.map((_, i) => ({ x: n === 1 ? 50 : 42 + i * 16, y: 46, scale: 1.9, rot: 0 }));
  const rnd = fsSeededRandom(line.text);
  const pos: FsCharPos[] = [];
  if (layout === 'starletter') {
    const mode = ((lineIndex % 4) + 4) % 4; // 折痕/公转/波浪/螺旋轮换
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      if (mode === 0) { // 折痕：沿信纸折线 zigzag 收拢
        pos.push({ x: 14 + t * 72, y: 46 + (i % 2 ? -1 : 1) * (13 - t * 6) + (rnd() - 0.5) * 3, scale: 1 + (1 - t) * 0.25, rot: (i % 2 ? -1 : 1) * 7 });
      } else if (mode === 1) { // 公转：椭圆轨道绕中心
        const a = Math.PI * (0.95 - t * 1.9);
        pos.push({ x: 50 + Math.cos(a) * 37, y: 46 + Math.sin(a) * 27, scale: 0.95 + Math.sin(t * Math.PI) * 0.35, rot: Math.cos(a) * 10 });
      } else if (mode === 2) { // 波浪丝带
        pos.push({ x: 10 + t * 80, y: 46 + Math.sin(t * Math.PI * 2.4) * 17, scale: 1 + Math.sin(t * Math.PI) * 0.2, rot: Math.cos(t * Math.PI * 2.4) * 12 });
      } else { // 螺旋旋入中心
        const a = t * Math.PI * 3.4 + 0.6;
        const r = 38 * (1 - t * 0.72);
        pos.push({ x: 50 + Math.cos(a) * r, y: 46 + Math.sin(a) * r * 0.62, scale: 1.15 - t * 0.3, rot: (rnd() - 0.5) * 14 });
      }
    }
  } else if (layout === 'rainpoem') {
    // 雨滴错落高度凝结：横向铺开、纵向微随机、大小微随机。
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      pos.push({ x: 10 + t * 80 + (rnd() - 0.5) * 4, y: 30 + rnd() * 34, scale: 0.85 + rnd() * 0.45, rot: (rnd() - 0.5) * 5 });
    }
  } else { // fallflower：位置大小随机，一大一小
    for (let i = 0; i < n; i++) {
      pos.push({ x: 9 + rnd() * 82, y: 15 + rnd() * 58, scale: 0.62 + rnd() * 0.85, rot: (rnd() - 0.5) * 16 });
    }
  }
  // 字距保底：任意两字推开到最小距离（长句放宽），不挨太近。
  const minD = n > 18 ? 6.5 : n > 12 ? 8.5 : 11;
  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let dx = pos[j].x - pos[i].x;
      let dy = (pos[j].y - pos[i].y) * 1.7;
      const d = Math.hypot(dx, dy);
      if (d < minD && d > 0.001) {
        const push = (minD - d) / 2; dx /= d; dy /= d;
        pos[i].x -= dx * push; pos[i].y -= dy * push / 1.7;
        pos[j].x += dx * push; pos[j].y += dy * push / 1.7;
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const p of pos) {
    p.x = Math.min(94, Math.max(6, p.x));
    p.y = Math.min(82, Math.max(10, p.y));
  }
  return pos;
}

// 新版式字号基准（px，乘 font-scale）：字数越多越小，长句不溢出。
export function fsNewLayoutFontPx(charCount: number): number {
  const n = Math.max(1, charCount);
  if (n <= 2) return 84;
  if (n <= 8) return 62;
  if (n <= 12) return 50;
  if (n <= 18) return 40;
  if (n <= 26) return 32;
  return 26;
}
