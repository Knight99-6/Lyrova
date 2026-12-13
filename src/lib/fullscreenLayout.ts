// 全屏歌词版式（captain 定版可切换，效果图 57–63 七版
// + 172 字海漫游 / 173 光河逐字 / 181 浮生若梦）。
// captain 2026-12-12 定诗意显示名，内部 id 保留兼容旧设置/歌曲记忆。
// 纯逻辑：版式表、非法值回默认、整行已唱比例（平滑填充用）。
export type FsLayout =
  | 'ambience' // 57 雾里看花
  | 'bigline' // 58 对影成双
  | 'petals' // 59 落樱缤纷（樱花瓣粒子）
  | 'vinyl' // 60 岁月留声
  | 'vertical' // 61 竖琴诗行
  | 'karaoke' // 143 电影片尾（captain 改名，id 保留兼容旧设置）
  | 'minimal' // 63 素心如简
  | 'wordsea' // 172 字海漫游
  | 'lightriver' // 173 光河逐字
  | 'bubble' // 181 浮生若梦·关键字
  | 'tilt' // 262 侧倾时光（3D透视内嵌，captain 批准保留）
  | 'tiltmirror' // 268 镜面时光（262镜像，captain 批准）
  | 'scatter'; // 284 漫天星词（真随机位置+关键词放大，captain 批准）

export const FS_LAYOUTS: { id: FsLayout; label: string }[] = [
  { id: 'ambience', label: '雾里看花' },
  { id: 'bigline', label: '对影成双' },
  { id: 'petals', label: '落樱缤纷' },
  { id: 'vinyl', label: '岁月留声' },
  { id: 'vertical', label: '竖琴诗行' },
  { id: 'karaoke', label: '电影片尾' },
  { id: 'minimal', label: '素心如简' },
  { id: 'wordsea', label: '字海漫游' },
  { id: 'lightriver', label: '光河逐字' },
  { id: 'bubble', label: '浮生若梦' },
  { id: 'tilt', label: '侧倾时光' },
  { id: 'tiltmirror', label: '镜面时光' },
  { id: 'scatter', label: '漫天星词' },
];

export const FS_DEFAULT_LAYOUT: FsLayout = 'ambience';

// 各全屏版式定版代表色（captain 纠正：版式默认就跟随版式
// 默认，不要七版式统一樱粉）：未自定义双色时各版式用自己
// 的饱和定版色粗字（91 颜色提亮保留：亮壁纸不描黑无衬底
// 也看得清），圆点/色板/主题色同一定版色。自定义后跟随
// 自定义色，点版式默认色块清标记即回该版式定版；白/蓝
// 主动选了真生效。桌面歌词双色存储值不动。
export interface FsColorPair { body: string; highlight: string }
export const FS_LAYOUT_DEFAULT_COLORS: Record<FsLayout, FsColorPair> = {
  ambience: { body: '#4da3ff', highlight: '#2e7eff' }, // 氛围蓝
  bigline: { body: '#4da3ff', highlight: '#2e7eff' }, // 双行蓝
  petals: { body: '#ff6b9d', highlight: '#ff2e7e' }, // 粒子樱粉
  vinyl: { body: '#4da3ff', highlight: '#2e7eff' }, // 唱片蓝
  vertical: { body: '#38b6ff', highlight: '#00a8ff' }, // 竖排冰蓝
  karaoke: { body: '#cbbfa5', highlight: '#f5b95f' }, // 卡拉OK电影金（143）
  minimal: { body: '#74c0fc', highlight: '#4dabf7' }, // 极简浅蓝白（饱和版）
  wordsea: { body: '#e8e6ff', highlight: '#ffc94d' }, // 字海白字金填（172）
  lightriver: { body: '#e6f6ff', highlight: '#39c6ff' }, // 光河白字冰蓝填（173）
  bubble: { body: '#334155', highlight: '#00a86b' }, // 浮生若梦深灰字绿填（181，白气泡底）
  tilt: { body: '#dbe7ff', highlight: '#7cc4ff' }, // 侧倾时光白字冰蓝填（262）
  tiltmirror: { body: '#dbe7ff', highlight: '#7cc4ff' }, // 镜面时光同262定版（268）
  scatter: { body: '#dbe7ff', highlight: '#7cc4ff' }, // 漫天星词白字冰蓝辉光填（284）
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

// 主题色（按钮/进度/律动 --fs-accent）：captain 改色就跟改色，
// 高亮自定义优先、只改正文跟正文，都没改才版式定版。
// 之前只认高亮色，改正文白色主题仍粉（captain 实报）。
// 284 漫天星词随机位置：按句索引种子哈希，同一句位置
// 稳定不跳、不同句全屏中间区域真随机（x/y 百分比，
// y 避开顶栏/底栏由容器本身在两栏之间保证）。
export function fsScatterPos(index: number): { x: number; y: number } {
  let h = (Math.max(0, Math.floor(index)) + 1) * 2654435761 >>> 0;
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  return { x: 4 + rnd() * 52, y: 6 + rnd() * 62 };
}

export function fsThemeAccent(
  layout: FsLayout,
  stored: { color: string; highlightColor: string },
  custom: { body: boolean; highlight: boolean },
): string {
  if (custom.highlight) return stored.highlightColor;
  if (custom.body) return stored.color;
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
    highlight: custom.highlight ? stored.highlightColor : def.highlight,
  };
}

export function normalizeFsLayout(v: unknown): FsLayout {
  return FS_LAYOUTS.some((l) => l.id === v) ? (v as FsLayout) : FS_DEFAULT_LAYOUT;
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
