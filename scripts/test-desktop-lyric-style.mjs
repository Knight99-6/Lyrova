// 桌面歌词样式纯逻辑测试：默认值、钳制、颜色规范化、窗高。
// 跑法：node scripts/test-desktop-lyric-style.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/desktopLyricStyle.ts',
  '--outDir', path.join(os.tmpdir(), 'desktop-lyric-style-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const {
  DL_DEFAULT_STYLE, normalizeDlStyle, parseDlStyle, dlStyleToSettings,
  dlSubFontSize, dlWindowHeight, resolveDlLocked, dlChromeVisible,
  dlWordFill, dlLineSungWidth, dlHighlightClip, DL_FONTS, normalizeDlFont, dlFontFamily, dlFontMaxWeight,
  DL_VARIANTS, DL_MATERIAL_VARIANTS, dlIsMaterialVariant, dlMaterialCharMotion, normalizeDlVariant, dlVariantColors,
  dlVerticalFontSize, dlVerticalWindowSize, dlWindowSize, dlHighlightClipVertical,
  dlFlowChars, dlHexHue, dlSpectrumHeight, dlLaserCharColor, dlLaserUnifiedColor, DL_LASER_UNIFIED_COLOR,
  dlVerticalLayout, dlFitHorizontalLine, dlSplitWordsTwoLines, dlVerticalFitFontSize, dlFitVerticalLine, dlNeonChars, dlNeonCharMotion, dlAutoFadeOpacity, dlAutoFadeDelayMs, dlNearScreenEdge, DL_AUTO_FADE_OPACITY, DL_AUTO_FADE_EDGE_OPACITY,
  dlIsVerticalVariant, dlVerticalTheme, DL_BADGES, normalizeDlBadge, resolveDlBadge, dlLaserCharMotion, dlVerticalCharColor, parseFsLyricStyle, fsLyricStyleToSettings, dlCustomColors, dlDeepenHex, dlDeepenAmount, dlDeepenStrength, dlHexHsl, DL_DEEPEN_LEGACY_FULL_LEVEL, dlDisplayColors, DL_VARIANT_DEFAULT_COLORS, mergeDlStylePatch, DL_PRESET_CARDS, DL_AUTO_FADE_DEEPEN_OPACITY, DL_AUTO_FADE_DEEPEN_EDGE_OPACITY, DL_AUTO_FADE_DEEPEN_MAX_OPACITY, DL_AUTO_FADE_DEEPEN_EDGE_MAX_OPACITY,
} = await import(pathToFileURL(path.join(os.tmpdir(), 'desktop-lyric-style-out', 'desktopLyricStyle.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 默认：等线 / 34px / 正文白色 / 高亮蓝色 / 全透明。
check(DL_DEFAULT_STYLE.font === 'dengxian', '默认字体等线');
check(DL_DEFAULT_STYLE.fontSize === 34, '默认字号 34');
check(DL_DEFAULT_STYLE.color === '#ffffff', '默认正文色白色');
check(DL_DEFAULT_STYLE.highlightColor === '#4da3ff', '默认高亮色蓝色');
check(DL_DEFAULT_STYLE.opacity === 0, '默认透明度 0');

// 钳制范围。
check(normalizeDlStyle({ fontSize: 8 }).fontSize === 16, '字号下限 16');
check(normalizeDlStyle({ fontSize: 99 }).fontSize === 48, '字号上限 48');
check(normalizeDlStyle({ opacity: -5 }).opacity === 0, '透明度下限 0');
check(normalizeDlStyle({ opacity: 250 }).opacity === 100, '透明度上限 100');
check(normalizeDlStyle(null).fontSize === 34, '空值回默认字号');

// 颜色规范化：大小写、短写、非法回各自默认。
check(normalizeDlStyle({ color: '#A5D8FF' }).color === '#a5d8ff', '颜色转小写');
check(normalizeDlStyle({ color: '#fff' }).color === '#ffffff', '三位色展开');
check(normalizeDlStyle({ color: 'red' }).color === '#ffffff', '正文非法色回白');
check(normalizeDlStyle({ color: '#12345' }).color === '#ffffff', '正文位数不对回白');
check(normalizeDlStyle({ highlightColor: '#FFD166' }).highlightColor === '#ffd166', '高亮色转小写');
check(normalizeDlStyle({ highlightColor: 'blue' }).highlightColor === '#4da3ff', '高亮非法色回默认蓝');

// 字体：Windows 自带尽量全（华文/方正/思源等）+ 自定义导入。
check(DL_FONTS.length >= 30, '系统字体扩充到三十种以上');
check(DL_FONTS.some((f) => f.id === 'st-xingkai'), '华文行楷可选');
check(DL_FONTS.some((f) => f.id === 'fz-yaoti'), '方正姚体可选');
check(DL_FONTS.some((f) => f.id === 'source-han-sans'), '思源黑体可选');
check(normalizeDlFont('custom:abcd1234') === 'custom:abcd1234', '自定义导入字体可选');
check(normalizeDlFont('custom:../evil') === 'dengxian', '非法自定义字体回等线');
check(dlFontFamily('custom:abcd1234').startsWith('"LyrovaCustom-abcd1234"'), '自定义字体栈打头');
check(parseFsLyricStyle({ fullscreen_lyric_font: 'st-kaiti' }).font === 'st-kaiti', '全屏字体独立可选');
check(parseFsLyricStyle({ desktop_lyric_font: 'kaiti' }).font === 'kaiti', '全屏字体旧存档回退桌面字体');
check(fsLyricStyleToSettings(parseFsLyricStyle({ fullscreen_lyric_font: 'custom:abcd1234' })).fullscreen_lyric_font === 'custom:abcd1234', '全屏自定义字体设置往返');
check(normalizeDlFont('kaiti') === 'kaiti', '楷体可选');
check(normalizeDlFont('comic-sans') === 'dengxian', '非法字体回等线');
check(normalizeDlFont(undefined) === 'dengxian', '字体缺失回等线');
check(dlFontFamily('dengxian').startsWith('"DengXian"'), '等线字体栈打头');
check(dlFontFamily('youyuan').startsWith('"YouYuan"'), '幼圆字体栈打头');
check(dlFontFamily('kaiti').includes('"Microsoft YaHei UI"'), '字体栈带雅黑回退');
check(normalizeDlStyle({ font: 'simhei' }).font === 'simhei', '样式字体规范化');
check(normalizeDlStyle({}).font === 'dengxian', '样式字体缺失回等线');

// 设置表往返。
const style = parseDlStyle({
  desktop_lyric_font: 'youyuan',
  desktop_lyric_font_size: '40',
  desktop_lyric_color: '#B2F2BB',
  desktop_lyric_highlight_color: '#FF6B6B',
  desktop_lyric_opacity: '35',
});
check(style.font === 'youyuan' && style.fontSize === 40 && style.color === '#b2f2bb'
  && style.highlightColor === '#ff6b6b' && style.opacity === 35, '设置表解析');
const back = dlStyleToSettings(style);
check(back.desktop_lyric_font === 'youyuan'
  && back.desktop_lyric_font_size === '40'
  && back.desktop_lyric_color === '#b2f2bb'
  && back.desktop_lyric_highlight_color === '#ff6b6b'
  && back.desktop_lyric_opacity === '35', '设置表序列化');
check(parseDlStyle({}).fontSize === 34, '设置缺失回默认');
check(parseDlStyle({}).font === 'dengxian', '字体键缺失回等线');
check(parseDlStyle({}).color === '#ffffff', '设置缺失正文回白');
check(parseDlStyle({}).highlightColor === '#4da3ff', '高亮键缺失回默认蓝');
// 已存正文色原样保留，不被高亮键影响。
check(parseDlStyle({ desktop_lyric_color: '#a5d8ff' }).color === '#a5d8ff', '已存正文色保留');
check(parseDlStyle({ desktop_lyric_font_size: 'abc' }).fontSize === 34, '设置损坏回默认');

// 译文等比与窗高：默认字号窗高保持现值 90，大字号跟得上。
check(dlSubFontSize(34) === 19, '默认译文字号 19');
check(dlWindowHeight(34) === 123, '默认窗高含工具条预留 123');
check(dlWindowHeight(48) > dlWindowHeight(34), '48px 窗高跟得上不裁字');
check(dlWindowHeight(16) === 118, '小字号窗高不低于 118');

// 锁定隐藏：本地乐观值优先（点锁定当下立即隐藏），
// 无本地值时用推送值；锁定后工具条强制不显示，
// 不依赖 mouseleave（穿透后收不到，:hover 会卡住）。
check(resolveDlLocked(true, false) === true, '点锁定当下即锁定态');
check(resolveDlLocked(null, true) === true, '无本地值用推送锁定');
check(resolveDlLocked(null, false) === false, '无本地值用推送未锁');
check(resolveDlLocked(null, undefined) === false, '推送缺失视为未锁');
check(dlChromeVisible(true, true) === false, '锁定后悬停也不出工具条');
check(dlChromeVisible(true, false) === true, '未锁悬停出工具条');
check(dlChromeVisible(false, false) === false, '未锁未悬停不出工具条');

// 逐字平滑填充：词前 0、词中按比例、词后 1，钳位不越界；
// 暂停时 tMs 冻结 fill 不变；零时长词到点算唱完不除零。
check(dlWordFill(900, 1000, 2000) === 0, '词前填充 0');
check(dlWordFill(1000, 1000, 2000) === 0, '词开始填充 0');
check(dlWordFill(1500, 1000, 2000) === 0.5, '词中填充一半');
check(dlWordFill(2000, 1000, 2000) === 1, '词结束填充满');
check(dlWordFill(3000, 1000, 2000) === 1, '词后钳位 1');
check(dlWordFill(1500, 1000, 2000) === dlWordFill(1500, 1000, 2000), '暂停同位置填充不变');
check(dlWordFill(999, 1000, 1000) === 0, '零时长词未到点 0');
check(dlWordFill(1000, 1000, 1000) === 1, '零时长词到点 1');

// 整行已唱宽度：词宽折算，已唱全宽、当前词部分、未唱 0；
// 行前 0、行尾全宽、零时长词到点计全宽、空行 0。
const W = [{ start: 1000, end: 2000 }, { start: 2000, end: 3000 }];
check(dlLineSungWidth(500, W, [100, 60]) === 0, '行前已唱宽 0');
check(dlLineSungWidth(1500, W, [100, 60]) === 50, '词中已唱宽一半');
check(dlLineSungWidth(2500, W, [100, 60]) === 130, '第二词中已唱宽累计');
check(dlLineSungWidth(3000, W, [100, 60]) === 160, '行尾已唱全宽');
check(dlLineSungWidth(9999, W, [100, 60]) === 160, '行后钳全宽');
check(dlLineSungWidth(1000, [{ start: 1000, end: 1000 }], [80]) === 80, '零时长词到点全宽');
check(dlLineSungWidth(1500, [], []) === 0, '空行已唱宽 0');
check(dlLineSungWidth(1500, W, []) === 0, '无词宽回 0 不崩');
// LRC 整行单 word 按行时长扫过。
check(dlLineSungWidth(1500, [{ start: 1000, end: 2000 }], [200]) === 100, '整行单词扫一半');

// 高亮裁切：未唱全裁、唱完不裁、中间 clip 硬裁到羽化右缘
// + mask 线性羽化（实色到 sung-feather/2、透明在 +feather/2）。
check(dlHighlightClip(0, 160, 51).clipPath === 'inset(0 100% 0 0)', '未唱高亮全裁');
check(dlHighlightClip(160, 160, 51).clipPath === 'none', '唱完不裁');
check(dlHighlightClip(200, 160, 51).maskImage === 'none', '超行尾不罩');
const mid = dlHighlightClip(80, 160, 50);
check(mid.clipPath === 'inset(0 calc(100% - 105.0px) 0 0)', '中间裁到羽化右缘');
check(mid.maskImage === 'linear-gradient(90deg, #000 0px, #000 55.0px, transparent 105.0px)', '中间羽化带 55→105');
check(dlHighlightClip(10, 160, 50).maskImage.includes('#000 0.0px'), '刚开始羽化左界钳 0');

// 版式：七种可选（星河/雨落独立样式已删并入星芒/双行，
// 旧值迁移对应合并版；月亮随机已删迁移固定；现版纯色/
// 逐字跳动已删迁移极简），非法/缺失回极简；设置表往返。
check(DL_VARIANTS.length === 14, '版式十四种（旧七+材质七，流光已删）');
// captain 2026-12-17 定横竖分组：横排十版在前排一起、竖排四版在后排一起，组内原相对顺序。
check(DL_VARIANTS.map((v) => v.label).join('、') === '星芒逐字、素心细语、双行对望、深海萤火、流光夜话、暗夜星尘、沧海遗珠、余烬未熄、凝脂如玉、霜窗凝雪、竖排单列、樱雪诗行、月下听澜、冰晶凝霜', '桌面样式横排一起竖排一起');
check(DL_VARIANTS.slice(0, 10).every((v) => !dlIsVerticalVariant(v.id)) && DL_VARIANTS.slice(10).every((v) => dlIsVerticalVariant(v.id)), '前十横排后四竖排无混排');
check(!DL_VARIANTS.some((v) => v.id === 'rain' || v.id === 'galaxy'), '星河雨落独立样式已删');
check(normalizeDlVariant('galaxy') === 'neon', '星河旧值迁移星芒合并版');
check(normalizeDlVariant('rain') === 'double', '雨落旧值迁移双行合并版');
check(parseDlStyle({ desktop_lyric_style: 'galaxy' }).variant === 'neon', '设置表星河迁移星芒');
check(parseDlStyle({ desktop_lyric_style: 'rain' }).variant === 'double', '设置表雨落迁移双行');
check(!DL_VARIANTS.some((v) => v.id === 'v-moon-random'), '月亮随机已从下拉删除');
check(normalizeDlVariant('v-moon-random') === 'v-moon', '月亮随机旧值迁移固定');
check(DL_VARIANTS.find((v) => v.id === 'v-moon')?.label === '月下听澜', 'v-moon 改名月下听澜（id 不变兼容旧设置）');
check(!DL_VARIANTS.some((v) => v.id === 'current'), '现版纯色已从下拉删除');
check(!DL_VARIANTS.some((v) => v.id === 'flow'), '逐字跳动已从下拉删除');
check(DL_DEFAULT_STYLE.variant === 'minimal', '默认版式极简细字');
// 工具条样式菜单五列两行：菜单高（2 行按钮+间隙+内边距）
// + bottom 40 必须小于最小横排窗高 118，不被窗顶裁。
check(Math.ceil(DL_VARIANTS.length / 5) === 3, '样式菜单五列三行可滚动');
for (const v of DL_VARIANTS.map((x) => x.id)) {
  check(normalizeDlVariant(v) === v, `版式 ${v} 可选`);
}
check(normalizeDlVariant('current') === 'minimal', '老值 current 迁移极简细字');
check(normalizeDlVariant('flow') === 'minimal', '老值 flow 迁移极简细字');
check(normalizeDlVariant('karaoke') === 'minimal', '非法版式回极简');
check(normalizeDlVariant(undefined) === 'minimal', '版式缺失回极简');
check(parseDlStyle({ desktop_lyric_style: 'neon' }).variant === 'neon', '设置表解析版式');
check(parseDlStyle({ desktop_lyric_style: 'current' }).variant === 'minimal', '设置表老值迁移');
check(parseDlStyle({ desktop_lyric_style: 'flow' }).variant === 'minimal', '设置表 flow 老值迁移');
check(parseDlStyle({}).variant === 'minimal', '版式键缺失回极简');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, variant: 'vertical' }).desktop_lyric_style === 'vertical', '设置表序列化版式');

// 版式配色（captain 2026-12-15 定，桌面同全屏）：未自定义
// 正文白色、高亮样式定版色，实际渲染与色板同口径；主动
// 选色（custom 标记）立即跟随所选色；存档残留粉色只要
// 标记已清就不再盖过默认。
for (const v of DL_VARIANTS.map((x) => x.id)) {
  const c = dlVariantColors({ ...DL_DEFAULT_STYLE, variant: v });
  check(c.color === DL_VARIANT_DEFAULT_COLORS[v].body && c.highlightColor === DL_VARIANT_DEFAULT_COLORS[v].highlight, `${v} 默认正文高亮样式色`);
  const changed = dlVariantColors({ ...DL_DEFAULT_STYLE, variant: v, color: '#ffc9c9', highlightColor: '#ff6b6b', colorCustom: true, highlightCustom: true });
  check(changed.color === '#ffc9c9' && changed.highlightColor === '#ff6b6b', `${v} 自定义改色跟随所选色`);
  const stalePink = dlVariantColors({ ...DL_DEFAULT_STYLE, variant: v, color: '#ff6b9d', highlightColor: '#ff2e7e', colorCustom: false, highlightCustom: false });
  check(stalePink.color === DL_VARIANT_DEFAULT_COLORS[v].body && stalePink.highlightColor === DL_VARIANT_DEFAULT_COLORS[v].highlight, `${v} 残留粉色清标记后回默认`);
}

// 竖排：字号按比例缩放钳 20–36（横排 34→竖排 25，照动图），
// 窗窄高，纵向裁切从上到下羽化。
check(dlVerticalFontSize(34) === 25, '竖排默认字号 25');
check(dlVerticalFontSize(24) === 20, '竖排小字号钳下限 20');
check(dlVerticalFontSize(48) === 35, '竖排大字号比例缩放');
check(dlVerticalWindowSize(34).width === 228, '竖排窗宽含双列+工具条+角标余量 228');
check(dlVerticalWindowSize(34).height >= 420 && dlVerticalWindowSize(34).height <= 820, '竖排窗高钳制内');
check(dlWindowSize('vertical', 34).width === 228, '竖排版式窗窄');
check(dlWindowSize('minimal', 34).width === 900 && dlWindowSize('minimal', 34).height === 123, '横排版式窗 900x123');
check(dlWindowSize('neon', 34).height === dlWindowSize('minimal', 34).height + 34 + 40, '镭射窗高给倒影留余量律动条已删');
check(dlWindowSize('double', 34).height === dlWindowSize('minimal', 34).height + 34 + 24, '双行窗高给雨落背景倒影留余量');
// 竖排长句：先拉高窗、再缩字号，不裁字。
const vShort = dlVerticalLayout(34, 8, 8);
check(vShort.fontSize === 25 && vShort.height === 420, '竖排短句默认字号窗高下限');
const vLong = dlVerticalLayout(34, 24, 0);
check(vLong.height > vShort.height && vLong.fontSize === 23, '竖排长句拉高窗并缩字号');
check(vLong.fontSize * 1.35 * 24 + 56 <= vLong.height + 1, '竖排长句整列装得下不裁字');
const vHuge = dlVerticalLayout(48, 40, 0);
check(vHuge.fontSize >= 14 && vHuge.height <= 820, '竖排超长句字号下限窗高上限');

// 横排长句 fit：短句原字号一行；中长句缩字一行；
// 缩到下限还装不下自动两行且字号回升；极端长句两行装下。
check(dlFitHorizontalLine('短句', 34).fontSize === 34 && dlFitHorizontalLine('短句', 34).lines === 1, '横排短句原字号一行');
const fitMid = dlFitHorizontalLine('这是一句稍微长一点的中文歌词啊啊啊啊啊啊', 34, 0, 0.28);
check(fitMid.lines === 1 && fitMid.fontSize < 34 && fitMid.fontSize >= 21, '横排中长句缩字一行不低于下限');
const fitLong = dlFitHorizontalLine('这是一句非常非常长的中文歌词长到缩到下限也装不进窗口里面去啊啊啊啊', 34, 0, 0.28);
check(fitLong.lines === 2 && fitLong.fontSize > 21, '横排长句缩到下限装不下自动两行字号回升');
const fitEn = dlFitHorizontalLine("That's when we should let it go and walk away from everything we used to know", 34);
check(fitEn.lines === 2 || fitEn.fontSize < 34, '英文长句缩字或两行不贴边裁切');
const fitHuge = dlFitHorizontalLine('长'.repeat(120), 34);
check(fitHuge.lines === 2 && fitHuge.fontSize * 120 * 1.02 <= 828 * 2, '极端长句两行也装得下不裁');
// 两行拆分：词边界对半；整行一词按字拆时间均分。
const [rowA, rowB] = dlSplitWordsTwoLines([
  { start: 0, end: 1000, text: '前半句歌词' }, { start: 1000, end: 2000, text: '后半句歌词' },
]);
check(rowA.length === 1 && rowB.length === 1, '两行按词边界拆');
const [oneA, oneB] = dlSplitWordsTwoLines([{ start: 0, end: 4000, text: '整行只有一个长词啊啊' }]);
check(oneA[0].text + oneB[0].text === '整行只有一个长词啊啊' && oneB[0].start === 2000, '整行一词按字拆时间均分');
// 竖排字号按实际窗高：长句缩字装进固定窗高不裁底；
// 缩到可读下限（基准25→16）还装不下分两列保可读。
const vWinH = dlVerticalLayout(34, 16, 0).height;
const vFit20 = dlFitVerticalLine(34, 20, 0);
check(vFit20.columns === 1 && vFit20.fontSize * 1.35 * 20 <= vWinH - 36 + 1, '竖排20字缩字单列装进窗高');
const vFit29 = dlFitVerticalLine(34, 29, 0);
check(vFit29.columns === 2 && vFit29.fontSize >= 16
  && vFit29.fontSize * 1.35 * Math.ceil(29 / 2) <= vWinH - 36 + 1, '竖排29字分两列字号保可读不裁底');
check(dlVerticalFitFontSize(34, 8, 0) === 25 && dlFitVerticalLine(34, 8, 0).columns === 1, '竖排短句原字号单列不变');
const vFit60 = dlFitVerticalLine(34, 60, 0);
check(vFit60.columns === 2 && vFit60.fontSize >= 10
  && vFit60.fontSize * 1.35 * 30 <= vWinH - 36 + 1, '竖排60字两列继续缩字装下不裁');
check(dlFitVerticalLine(34, 8, 200).columns === 1, '次行单独超长不分列旧口径');
check(dlWindowSize('vertical', 34, 16, 0, 0, 1, false, 0, 2).width
  === dlWindowSize('vertical', 34).width + 25 + 20, '竖排两列窗宽加一主列');
check(dlWindowSize('vertical', 34, 16, 0, 0, 1, false, 0, 1).width === 228, '竖排单列窗宽228不变');
const dlTsx = readFileSync('src/components/DesktopLyric.tsx', 'utf8');
check(dlTsx.includes('dl-vmain-cols') && dlTsx.includes('hiColRefs') && dlTsx.includes('vColumns'), '竖排两列渲染+逐列高亮接线');
// 窗高随两行长高。
check(dlWindowSize('minimal', 34, 16, 0, 0, 1, false, 46).height === dlWindowSize('minimal', 34).height + 46, '横排两行窗高长高');

check(dlHighlightClipVertical(0, 300, 38).clipPath === 'inset(0 0 100% 0)', '竖排未唱全裁');
check(dlHighlightClipVertical(300, 300, 38).clipPath === 'none', '竖排唱完不裁');
const vmid = dlHighlightClipVertical(150, 300, 40);
check(vmid.clipPath === 'inset(0 0 calc(100% - 170.0px) 0)', '竖排中间裁到羽化下缘');
check(vmid.maskImage === 'linear-gradient(180deg, #000 0px, #000 130.0px, transparent 170.0px)', '竖排羽化带 130→170');

// 逐字拆分：词内均分、无逐字时间戳整行均分、空格跳过；
// 频谱中间高、暂停静止。
const fc = dlFlowChars([{ start: 0, end: 1000, text: '海浪' }, { start: 1000, end: 2000, text: 'a b' }]);
check(fc.length === 4 && fc[0].end === 500 && fc[1].start === 500, '词内字符均分时长');
check(fc[2].text === 'a' && fc[3].text === 'b', '空格不占槽位');
const fcLine = dlFlowChars([{ start: 0, end: 4000, text: '我听见海' }]);
check(fcLine.length === 4 && fcLine[3].start === 3000, '整行单词字符均分行时长');
check(Math.abs(dlHexHue('#4da3ff') - 212) < 3, '默认蓝的色相约 212');
check(dlHexHue('#ffffff') === 212, '白色回默认色相');
check(dlSpectrumHeight(14, 28, 1000, 1, 0) > dlSpectrumHeight(0, 28, 1000, 1, 0), '频谱中间高于两边');
check(dlSpectrumHeight(14, 28, 1000, 0, 0) <= 0.05, '暂停幅度衰减到静止');
// 星芒双色（captain 2026-12-15 定冰蓝预览 560）：正文白
// 未唱 40%、已唱冰蓝全浓度；自定义高亮直接用所选色（含
// 白色）；正文自定义只管未唱；都未自定义用定版冰蓝。
const laserNone = { color: '#ffffff', highlightColor: '#4da3ff', colorCustom: false, highlightCustom: false };
check(dlLaserUnifiedColor(laserNone) === DL_LASER_UNIFIED_COLOR, '镭射未自定义用定版统一色');
check(DL_LASER_UNIFIED_COLOR === DL_VARIANT_DEFAULT_COLORS.neon.highlight, '镭射统一色与色板代表色同源');
check(dlLaserCharColor(true, laserNone) === DL_LASER_UNIFIED_COLOR, '镭射已唱全浓度统一色');
check(DL_LASER_UNIFIED_COLOR === '#8fd8ff', '星芒高亮定版冰蓝');
check(dlLaserCharColor(false, laserNone) === 'color-mix(in srgb, #ffffff 40%, transparent)', '星芒未唱正文白40%');
check(dlLaserCharColor(true, { ...laserNone, highlightColor: '#ff0000', highlightCustom: true }) === '#ff0000', '镭射自定义高亮直接用所选色');
check(dlLaserCharColor(true, { ...laserNone, highlightColor: '#ffffff', highlightCustom: true }) === '#ffffff', '镭射白色高亮可选');
check(dlLaserCharColor(false, { ...laserNone, highlightColor: '#ff0000', highlightCustom: true }).includes('#ffffff 40%'), '星芒只改高亮未唱仍正文白');
check(dlLaserCharColor(true, { ...laserNone, color: '#00ff00', colorCustom: true }) === DL_LASER_UNIFIED_COLOR, '星芒只自定义正文已唱仍冰蓝');
check(dlLaserCharColor(false, { ...laserNone, color: '#00ff00', colorCustom: true }).includes('#00ff00 40%'), '镭射正文自定义未唱同色淡显');
check(dlLaserUnifiedColor({ color: '#00ff00', highlightColor: '#ff0000', colorCustom: true, highlightCustom: true }) === '#ff0000', '镭射双自定义高亮优先统一色');
check(!dlLaserCharColor(true, laserNone).startsWith('hsl('), '镭射已唱不再彩虹 hsl 流动色');

// 字重上限按字体真实字重：等线/雅黑有真粗体 700，
// 黑体/楷体/幼圆单字重 400，防合成加粗糊边。
check(dlFontMaxWeight('dengxian') === 700, '等线真粗体上限 700');
check(dlFontMaxWeight('yahei') === 700, '雅黑真粗体上限 700');
check(dlFontMaxWeight('kaiti') === 400, '楷体单字重上限 400');
check(dlFontMaxWeight('simhei') === 400, '黑体单字重上限 400');
check(dlFontMaxWeight('youyuan') === 400, '幼圆单字重上限 400');
check(dlFontMaxWeight('unknown') === 700, '未知字体回等线上限');

// 霓虹逐字动效：保留空格占位、当前字上跳放大发光、
// 唱完回落、窗口外静止。
const nc = dlNeonChars([{ start: 0, end: 1000, text: 'a b' }]);
check(nc.length === 3 && nc[1].text === ' ', '霓虹拆字保留空格');
const nmMid = dlNeonCharMotion(500, 0, 1000);
check(nmMid.jumpPx > 3.9 && nmMid.scale > 1.05 && nmMid.glow > 0.99, '霓虹当前字唱到一半跳最高发光最强');
check(dlNeonCharMotion(-1000, 0, 1000).glow === 0, '霓虹未唱静止');
check(dlNeonCharMotion(3000, 0, 1000).jumpPx === 0, '霓虹唱完回落');
const nmEdge = dlNeonCharMotion(0, 0, 1000);
check(nmEdge.jumpPx > 0 && nmEdge.jumpPx < nmMid.jumpPx, '霓虹跳动接力窗口提前起跳');


// 定版样式：竖排家族判定/主题、镭射动效、主题逐字色、月亮固定角。
check(dlIsVerticalVariant('v-ice') && dlIsVerticalVariant('vertical') && !dlIsVerticalVariant('neon'), '竖排家族判定');
check(dlVerticalTheme('v-sakura') === 'sakura' && dlVerticalTheme('v-moon') === 'moon' && dlVerticalTheme('v-ice') === 'ice' && dlVerticalTheme('vertical') === null, '竖排主题映射');
for (const v of ['v-sakura', 'v-moon', 'v-ice']) {
  check(dlWindowSize(v, 34).width === 228, `${v} 竖排窗宽 228`);
}
const lm = dlLaserCharMotion(500, 0, 1000);
check(lm.jumpPx > 10.9 && lm.scale > 1.11 && lm.glow > 0.99, '镭射当前字跳 11px 放大 1.12');
check(dlLaserCharMotion(-1000, 0, 1000).glow === 0 && dlLaserCharMotion(3000, 0, 1000).jumpPx === 0, '镭射窗外静止');
for (const t of ['sakura', 'moon', 'ice']) {
  check(dlVerticalCharColor(t, 0.5, 1000, true, false).startsWith('hsl('), `${t} 已唱色 hsl`);
  check(dlVerticalCharColor(t, 0.5, 1000, false, false).includes('/ 0.96'), `${t} 未唱实色可读不发淡字边不虚`);
}
// 双色跟随：默认白/蓝保持定版（樱花粉色相），改高亮色已唱色带移色相，
// 改正文色未唱跟正文，改回默认回定版。
const defColors = { color: '#ffffff', highlightColor: '#4da3ff' };
check(dlVerticalCharColor('sakura', 0.5, 1000, true, false, defColors)
  === dlVerticalCharColor('sakura', 0.5, 1000, true, false), '默认双色樱花保持定版');
const greenHi = dlVerticalCharColor('sakura', 0.5, 1000, true, false,
  { color: '#ffffff', highlightColor: '#69db7c' });
check(/^hsl\(1[0-4]\d /.test(greenHi), `改高亮绿樱花已唱移绿相: ${greenHi}`);
check(dlVerticalCharColor('ice', 0.5, 1000, false, false,
  { color: '#ffc9c9', highlightColor: '#4da3ff' }).includes('#ffc9c9'), '改正文色未唱跟正文');
check(dlVerticalCharColor('moon', 0.5, 1000, true, true,
  { color: '#ffffff', highlightColor: '#f8f9fa' }) === '#f8f9fa', '高亮近白直接用该色');
check(!dlCustomColors(DL_DEFAULT_STYLE).body && !dlCustomColors(DL_DEFAULT_STYLE).highlight
  && dlCustomColors(mergeDlStylePatch(DL_DEFAULT_STYLE, { color: '#ffc9c9' })).body, 'dlCustomColors 判定改色');
// 白色/蓝色可选（captain 实报白色用不了）：主动选白/蓝置显式
// 标记真生效，圆点显示白/蓝；点样式默认清标记回定版；
// 旧存档无标记按旧规则推断兼容。
const whitePicked = mergeDlStylePatch(
  { ...DL_DEFAULT_STYLE, variant: 'v-sakura', color: '#ffc9c9', colorCustom: true },
  { color: '#ffffff' });
check(whitePicked.color === '#ffffff' && whitePicked.colorCustom
  && dlCustomColors(whitePicked).body
  && dlDisplayColors(whitePicked).body === '#ffffff', '主动选白色真白色圆点显白');
const bluePicked = mergeDlStylePatch(DL_DEFAULT_STYLE, { highlightColor: '#4da3ff' });
check(bluePicked.highlightCustom && dlCustomColors(bluePicked).highlight
  && dlDisplayColors({ ...bluePicked, variant: 'v-sakura' }).highlight === '#4da3ff', '主动选蓝色真蓝色');
const restored = mergeDlStylePatch(whitePicked, { color: '#ffffff', colorCustom: false });
check(!restored.colorCustom && dlDisplayColors(restored).body === '#ffffff', '点样式默认清标记回正文白');
// 切样式清双色自定义回新样式定版（captain 2026-12-17 方案 1，
// 粉色串版根治）：粉色自定义切到冰晶回冰蓝定版；重选同一
// 样式不清；patch 显式带颜色时以显式为准。
const pinkCustom = mergeDlStylePatch(
  { ...DL_DEFAULT_STYLE, variant: 'v-sakura' },
  { color: '#ffc9c9', highlightColor: '#f783ac' });
const switched = mergeDlStylePatch(pinkCustom, { variant: 'v-ice' });
check(switched.variant === 'v-ice' && !switched.colorCustom && !switched.highlightCustom
  && dlDisplayColors(switched).body === '#ffffff'
  && dlDisplayColors(switched).highlight === '#74c0fc', '切桌面样式清粉色自定义回冰晶定版');
const sameVariant = mergeDlStylePatch(pinkCustom, { variant: 'v-sakura' });
check(sameVariant.colorCustom && sameVariant.highlightCustom
  && dlDisplayColors(sameVariant).highlight === '#f783ac', '重选同一桌面样式不清自定义');
const explicitColor = mergeDlStylePatch(pinkCustom, { variant: 'v-ice', highlightColor: '#69db7c' });
check(explicitColor.highlightCustom && dlDisplayColors(explicitColor).highlight === '#69db7c'
  && explicitColor.colorCustom, '切样式同时显式带颜色以显式为准不清');
check(parseDlStyle({ desktop_lyric_color: '#ffffff', desktop_lyric_color_custom: '1' }).colorCustom,
  '设置表白色+标记1解析自定义');
check(!parseDlStyle({ desktop_lyric_color: '#ffffff' }).colorCustom
  && parseDlStyle({ desktop_lyric_color: '#ffc9c9' }).colorCustom, '旧存档无标记按旧规则推断');
check(dlStyleToSettings(whitePicked).desktop_lyric_color_custom === '1'
  && dlStyleToSettings(restored).desktop_lyric_color_custom === '0', '自定义标记设置表往返');
check(dlVerticalCharColor('ice', 0.5, 1000, false, false,
  { color: '#ffffff', highlightColor: '#4da3ff', colorCustom: true }).includes('#ffffff'),
  '竖排主动选白未唱真白色');

// 字间距：默认 0、钳 -10–60（百分之一 em）、设置表往返、
// 竖排拉大字距窗更高/字号更小不裁字。
check(DL_DEFAULT_STYLE.letterSpacing === 0, '默认字间距 0');
check(normalizeDlStyle({ letterSpacing: -99 }).letterSpacing === -10, '字间距下限 -0.10em');
check(normalizeDlStyle({ letterSpacing: 999 }).letterSpacing === 60, '字间距上限 0.60em');
check(parseDlStyle({ desktop_lyric_letter_spacing: '25' }).letterSpacing === 25, '设置表解析字间距');
check(parseDlStyle({}).letterSpacing === 0, '字间距键缺失回 0');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, letterSpacing: -5 }).desktop_lyric_letter_spacing === '-5', '设置表序列化字间距');
const vSpaced = dlVerticalLayout(34, 12, 0, 40);
const vTight = dlVerticalLayout(34, 12, 0, 0);
check(vSpaced.height > vTight.height, '竖排字距拉大窗更高');
check(vSpaced.fontSize * (1.35 + 0.4) * 12 + 56 <= vSpaced.height + 1, '竖排字距拉大整列装得下');
check(dlWindowSize('v-moon', 34, 12, 0, 40).height === dlVerticalLayout(34, 16, 0, 40).height, '竖排窗高固定基准带字间距');
check(dlWindowSize('v-moon', 34, 4).height === dlWindowSize('v-moon', 34, 30).height, '换行字数变化窗高不变工具条不跳');

// 桌面样式定版色显示：未自定义显示样式自己的颜色不都蓝，
// 自定义显示自定义色，切样式随样式变。
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'v-sakura' }).highlight === '#f783ac', '桌面樱花未自定义显示樱粉');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'v-ice' }).highlight === '#74c0fc', '桌面冰晶未自定义显示冰蓝');
// 六样式字质感定版色（星芒不动）：素心清蓝白/双行珍珠/竖排清辉/月下月白。
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'minimal' }).highlight === '#dbeafe', '素心白字光泽定版色');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'double' }).highlight === '#e6e9f5', '双行珍珠虹彩定版色');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'vertical' }).highlight === '#bcd9f5', '竖排清辉定版色');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'v-moon' }).highlight === '#f2ead8', '月下听澜月白定版色');
check(/^hsl\(4\d /.test(dlVerticalCharColor('moon', 0.5, 1000, true, false)), '月下已唱月白暖色相不带蓝');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'neon' }).highlight === '#8fd8ff', '桌面星芒未自定义显示冰蓝');
check(dlDisplayColors(mergeDlStylePatch({ ...DL_DEFAULT_STYLE, variant: 'v-sakura' }, { highlightColor: '#69db7c' })).highlight === '#69db7c', '桌面自定义高亮显示自定义');
const bodyOnly = mergeDlStylePatch({ ...DL_DEFAULT_STYLE, variant: 'v-sakura' }, { color: '#ffc9c9' });
check(dlDisplayColors(bodyOnly).body === '#ffc9c9'
  && dlDisplayColors(bodyOnly).highlight === '#f783ac', '桌面只改正文高亮仍定版');
for (const v of DL_VARIANTS) {
  const d = DL_VARIANT_DEFAULT_COLORS[v.id];
  check(d && /^#[0-9a-f]{6}$/.test(d.body) && /^#[0-9a-f]{6}$/.test(d.highlight)
    && (v.id === 'ember' ? d.body === '#5f6468' : v.id === 'pearl' ? d.body === '#9b938a' : v.id === 'porcelain' ? d.body === '#e9dcc6' : v.id === 'frost' ? d.body === '#93bcd8' : d.body === '#ffffff'),
  `${v.id} 桌面默认正文高亮样式色`);
}

// 144·四角星芒角标（captain 挑定）：白芯+伴星点在位、
// 柔和摆动不整圈旋转。
import { readFileSync } from 'node:fs';
const dlSrc = readFileSync('src/components/DesktopLyric.tsx', 'utf8');
check(dlSrc.includes('144·四角星芒') && dlSrc.includes('cx="23.5"'), '镭射角标为144四角星芒带伴星点');
check(dlSrc.includes('Math.sin(wall / 420 + i) * 14'), '星芒柔和摆动不整圈旋转');
// 星芒逐字去会闪的扫描光束（captain 2026-12-17 定）：
// 元素与 CSS 动画都删，星河背景/倒影/角标原样保留。
const dlCssForScan = readFileSync('src/desktop-lyric.css', 'utf8');
check(!dlSrc.includes('dl-scan') && !dlCssForScan.includes('dl-scan'), '星芒无扫描光束');
check(dlSrc.includes('DlRainGalaxy variant="galaxy"') && dlSrc.includes('dl-laser-reflect-row'), '星芒星河倒影保留');
// 桌面正文/高亮调色板（captain 2026-12-17 定）：工具条两组
// 色块排末尾自选任意色走 color:/highlight: 同路，取色窗打开
// 保活工具条不被移出收起卸载。
check(dlSrc.includes('dl-color-input') && dlSrc.includes('调色板（自选正文颜色）')
  && dlSrc.includes('调色板（自选高亮颜色）')
  && dlSrc.includes('control(`${paletteTarget}:${e.target.value}`)'), '桌面正文高亮色块排带调色板自选色');
check(dlSrc.includes('hover || colorPickerOpen') && dlSrc.includes('if (!colorPickerOpen) setPaletteTarget(null)'),
  '取色窗打开期间工具条保活');
check(dlCssForScan.includes('.dl-color-input'), '桌面调色板样式在位');

check(dlWindowHeight(34, 2) > dlWindowHeight(34, 1), '翻译罗马音双开窗高多一行');
check(dlWindowSize('v-ice', 34, 16, 0, 0, 2).width === dlWindowSize('v-ice', 34).width + 30, '竖排双开窗宽多一列');
check(dlSrc.includes('displaySubs.map') && dlSrc.includes("control('translation')") && dlSrc.includes("control('roma')"), '桌面翻译罗马音都显示工具条各自开关');

// 字角标可选：默认跟随样式与原绑死关系一致，选无全去掉，
// 选具体角标全样式通用；非法值回跟随；设置表往返。
check(DL_DEFAULT_STYLE.badge === 'follow', '字角标默认跟随样式');
check(DL_BADGES.length === 8, '字角标八个选项');
check(DL_BADGES.some((b) => b.id === 'bubble' && b.label === '薄膜微泡'), '角标池含薄膜微泡');
check(DL_BADGES.some((b) => b.id === 'star' && b.label === '远星微辉'), '角标池含远星微辉');
for (const v of DL_VARIANTS) {
  check(resolveDlBadge(v.id, 'bubble') === 'bubble', `${v.id} 选薄膜微泡通用`);
  check(resolveDlBadge(v.id, 'star') === 'star', `${v.id} 选远星微辉通用`);
}
check(parseDlStyle({ desktop_lyric_badge: 'bubble' }).badge === 'bubble', '薄膜微泡设置解析');
check(parseDlStyle({ desktop_lyric_badge: 'star' }).badge === 'star', '远星微辉设置解析');
check(resolveDlBadge('neon', 'follow') === 'sparkle', '跟随镭射星芒');
check(resolveDlBadge('v-sakura', 'follow') === 'petal', '跟随竖排樱花瓣');
check(resolveDlBadge('v-moon', 'follow') === 'moon', '跟随月影小月亮');
check(resolveDlBadge('v-ice', 'follow') === 'snow', '跟随冰晶雪花');
for (const v of ['minimal', 'double', 'vertical']) {
  check(resolveDlBadge(v, 'follow') === null, `跟随 ${v} 无角标原样`);
}
for (const v of DL_VARIANTS) {
  check(resolveDlBadge(v.id, 'none') === null, `${v.id} 选无去掉角标`);
  check(resolveDlBadge(v.id, 'snow') === 'snow', `${v.id} 选雪花通用`);
}
check(normalizeDlBadge('bogus') === 'follow', '角标非法值回跟随');
check(parseDlStyle({ desktop_lyric_badge: 'moon' }).badge === 'moon', '角标设置解析');
check(parseDlStyle({}).badge === 'follow', '角标键缺失回跟随');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, badge: 'petal' }).desktop_lyric_badge === 'petal', '角标设置序列化');
check(dlSrc.includes('DlBadgeIcon') && dlSrc.includes('resolveDlBadge(style.variant, style.badge)'), '桌面角标按设置解析渲染');
const viewsSrc = readFileSync('src/components/Views.tsx', 'utf8');
check(viewsSrc.includes('字角标') && viewsSrc.includes('DL_BADGES'), '设置页字角标可选');
const serverSrc = readFileSync('sidecar/server.go', 'utf8');
check(serverSrc.includes('"desktop_lyric_badge"'), 'sidecar 角标白名单与默认');

// 自动半透明（第 7 项）：默认开、设置往返、锁定/悬停不淡、
// 贴边淡得更深且延迟更短、贴边几何判定。
check(DL_DEFAULT_STYLE.autoFade === true, '自动半透明默认开');
check(normalizeDlStyle({}).autoFade === true, '旧存档无 autoFade 默认开');
check(normalizeDlStyle({ autoFade: false }).autoFade === false, 'autoFade 可关');
check(parseDlStyle({}).autoFade === true, '设置缺失自动半透明默认开');
check(parseDlStyle({ desktop_lyric_auto_fade: '0' }).autoFade === false, '设置 0 关自动半透明');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, autoFade: false }).desktop_lyric_auto_fade === '0', '自动半透明设置序列化');
check(serverSrc.includes('"desktop_lyric_auto_fade"'), 'sidecar 自动半透明白名单与默认');
const fadeBase = { enabled: true, hover: false, locked: false, idle: true, nearEdge: false };
check(dlAutoFadeOpacity(fadeBase) === DL_AUTO_FADE_OPACITY, '鼠标远离淡到半透明');
check(dlAutoFadeOpacity({ ...fadeBase, nearEdge: true }) === DL_AUTO_FADE_EDGE_OPACITY
  && DL_AUTO_FADE_EDGE_OPACITY < DL_AUTO_FADE_OPACITY, '贴边淡得更深');
check(dlAutoFadeOpacity({ ...fadeBase, hover: true }) === 1, '鼠标靠近恢复全不透明');
check(dlAutoFadeOpacity({ ...fadeBase, locked: true }) === 1, '锁定穿透不淡（不误判）');
check(dlAutoFadeOpacity({ ...fadeBase, enabled: false }) === 1, '关了不淡');
check(dlAutoFadeOpacity({ ...fadeBase, idle: false }) === 1, '移开未过延迟不淡');
check(dlAutoFadeDelayMs(true) < dlAutoFadeDelayMs(false), '贴边淡得更快');
const mon = { x: 0, y: 0, width: 1920, height: 1080 };
check(dlNearScreenEdge({ x: 510, y: 900, width: 900, height: 160 }, mon) === true, '贴底算贴边');
check(dlNearScreenEdge({ x: 10, y: 400, width: 228, height: 560 }, mon) === true, '贴左算贴边');
check(dlNearScreenEdge({ x: 510, y: 400, width: 900, height: 160 }, mon) === false, '屏幕中间不贴边');
const dlCompSrc = readFileSync('src/components/DesktopLyric.tsx', 'utf8');
check(dlCompSrc.includes('toggleAutoFade') && dlCompSrc.includes('dlAutoFadeOpacity({'), '桌面歌词工具条开关与整窗淡接线');

// 颜色加深（captain 实报有时太淡）：默认关旧观感不变，
// 设置往返、白不压灰、有色更饱和压暗、星芒未唱浓度抬高、
// 竖排未唱不淡、自动半透明淡得浅些、工具条/设置页/主窗口接线。
check(DL_DEFAULT_STYLE.colorDeepen === false, '颜色加深默认关');
check(normalizeDlStyle({}).colorDeepen === false, '旧存档无 colorDeepen 默认关');
check(parseDlStyle({ desktop_lyric_color_deepen: '1' }).colorDeepen === true, '颜色加深读设置');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, colorDeepen: true }).desktop_lyric_color_deepen === '1', '颜色加深存设置');
check(serverSrc.includes('"desktop_lyric_color_deepen"'), 'sidecar 颜色加深白名单与默认');
check(dlDeepenHex('#ffffff') === '#ffffff', '加深不把白压成灰');
check(dlDeepenHex('#8fd8ff') !== '#8fd8ff' && dlDeepenHex('#8fd8ff').startsWith('#'), '冰蓝加深变色');
check(dlVariantColors({ ...DL_DEFAULT_STYLE, variant: 'neon' }).highlightColor === '#8fd8ff', '加深关定版色不变');
check(dlVariantColors({ ...DL_DEFAULT_STYLE, variant: 'neon', colorDeepen: true }).highlightColor === dlDeepenHex('#8fd8ff', dlDeepenStrength(DL_DEEPEN_LEGACY_FULL_LEVEL)), '旧开关开渲染高亮=旧满档加深');
check(dlDisplayColors({ ...DL_DEFAULT_STYLE, variant: 'neon', colorDeepen: true }).highlight === '#8fd8ff', '加深不改色板显示色');
check(dlLaserCharColor(false, { ...laserNone, colorDeepen: true }) === 'color-mix(in srgb, #ffffff 78%, transparent)', '加深星芒未唱78%');
check(dlLaserCharColor(true, { ...laserNone, colorDeepen: true }) === dlDeepenHex('#8fd8ff', dlDeepenStrength(DL_DEEPEN_LEGACY_FULL_LEVEL)), '旧开关星芒已唱=旧满档冰蓝');
check(!dlVerticalCharColor('sakura', 0.5, 1000, false, false, { ...defColors, colorDeepen: true }).includes('/ 0.'), '加深竖排未唱不淡');
check(Math.abs(dlAutoFadeOpacity({ ...fadeBase, deepen: true }) - DL_AUTO_FADE_DEEPEN_OPACITY) < 0.01
  && DL_AUTO_FADE_DEEPEN_OPACITY > DL_AUTO_FADE_OPACITY, '旧开关自动半透明≈旧满档淡得浅些');
check(Math.abs(dlAutoFadeOpacity({ ...fadeBase, nearEdge: true, deepen: true }) - DL_AUTO_FADE_DEEPEN_EDGE_OPACITY) < 0.01
  && DL_AUTO_FADE_DEEPEN_EDGE_OPACITY > DL_AUTO_FADE_EDGE_OPACITY, '旧开关贴边≈旧满档淡得浅些');
check(dlCompSrc.includes('color-deepen-level:') && dlCompSrc.includes('emitColorDeepen') && dlCompSrc.includes('>深</button>') && dlCompSrc.includes('颜色加深深度'), '桌面工具条颜色加深深度条');
check(viewsSrc.includes('颜色加深') && viewsSrc.includes('colorDeepenLevel'), '设置页颜色加深深度滑杆');
const playerSrc = readFileSync('src/lib/player.tsx', 'utf8');
check(playerSrc.includes("case 'color-deepen': setDesktopLyricStyle({ colorDeepen: !desktopLyricStyleRef.current.colorDeepen })"), '主窗口处理工具条颜色加深');
const dlCssSrc = readFileSync('src/desktop-lyric.css', 'utf8');
check(dlCssSrc.includes('var(--dl-deepen') && dlCssSrc.includes('.dl-wrap .dl-sub') && dlCssSrc.includes('.dl-wrap .dl-context'), '加深次行/前后句浓度按深度插值 CSS');

// 深度滑杆（captain 2026-12-16）：0=关、旧开关开=100、
// 中间档浓度/饱和/自动半透明都介于关与满档之间。
check(DL_DEFAULT_STYLE.colorDeepenLevel === 0, '颜色加深深度默认0');
check(normalizeDlStyle({ colorDeepen: true }).colorDeepenLevel === DL_DEEPEN_LEGACY_FULL_LEVEL, '旧开关开迁移旧满档等效深度');
check(parseDlStyle({ desktop_lyric_color_deepen: '1' }).colorDeepenLevel === DL_DEEPEN_LEGACY_FULL_LEVEL, '旧设置开迁移旧满档等效深度');
check(parseDlStyle({ desktop_lyric_color_deepen: '1', desktop_lyric_color_deepen_level: '35' }).colorDeepenLevel === 35, '深度读设置');
check(dlStyleToSettings({ ...DL_DEFAULT_STYLE, colorDeepenLevel: 35 }).desktop_lyric_color_deepen_level === '35'
  && dlStyleToSettings({ ...DL_DEFAULT_STYLE, colorDeepenLevel: 35 }).desktop_lyric_color_deepen === '1', '深度存设置');
check(normalizeDlStyle({ colorDeepenLevel: 250 }).colorDeepenLevel === 100
  && normalizeDlStyle({ colorDeepenLevel: -5 }).colorDeepenLevel === 0, '深度钳制0-100');
check(mergeDlStylePatch({ ...DL_DEFAULT_STYLE, colorDeepen: true, colorDeepenLevel: 60 }, { colorDeepenLevel: 0 }).colorDeepen === false, '滑杆拉0关加深');
check(mergeDlStylePatch(DL_DEFAULT_STYLE, { colorDeepen: true }).colorDeepenLevel === 60, '旧开关开给默认深度');
check(dlDeepenHex('#8fd8ff', 0) === '#8fd8ff' && dlDeepenHex('#8fd8ff', 0.5) !== '#8fd8ff'
  && dlDeepenHex('#8fd8ff', 0.5) !== dlDeepenHex('#8fd8ff', 1), '深度中间档颜色介于关与满档');
check(dlLaserCharColor(false, { ...laserNone, colorDeepenLevel: 50 }) === 'color-mix(in srgb, #ffffff 59%, transparent)', '深度50星芒未唱59%');
check(dlAutoFadeOpacity({ ...fadeBase, deepen: 0.5 }) > DL_AUTO_FADE_OPACITY
  && dlAutoFadeOpacity({ ...fadeBase, deepen: 0.5 }) < DL_AUTO_FADE_DEEPEN_OPACITY, '深度50自动半透明介于两者');
check(serverSrc.includes('"desktop_lyric_color_deepen_level"'), 'sidecar 深度白名单');
check(playerSrc.includes("color-deepen-level:"), '主窗口处理深度条');

// 深度加强（captain 2026-12-16：100 档还不够深）：
// 0–60 档强度与加强前逐档一致（旧存档不跳变），60 以上
// 二次加强，100 档强度 1.6 明显深于旧满档，中间平滑单调。
check(dlDeepenStrength(0) === 0 && dlDeepenStrength(35) === 0.35 && dlDeepenStrength(60) === 0.6, '深度60以下强度=旧口径不跳变');
check(dlDeepenStrength(100) === 1.6, '深度100强度1.6');
check(Math.abs(dlDeepenStrength(DL_DEEPEN_LEGACY_FULL_LEVEL) - 1) < 0.02, '旧满档等效深度强度≈1');
check([60, 70, 80, 90, 100].every((v, i, a) => i === 0 || dlDeepenStrength(v) > dlDeepenStrength(a[i - 1])), '深度60以上强度单调加强');
check(dlDeepenAmount({ colorDeepenLevel: 100 }) === 1.6 && dlDeepenAmount(1) === 1.6 && dlDeepenAmount(50) === 0.5, '深度强度入参口径');
check(dlHexHsl(dlDeepenHex('#8fd8ff', 1.6)).l < dlHexHsl(dlDeepenHex('#8fd8ff', 1)).l, '100档有色压暗深于旧满档');
check(dlHexHsl(dlDeepenHex('#f783ac', 1.6)).s >= dlHexHsl(dlDeepenHex('#f783ac', 1)).s, '100档饱和不低于旧满档');
check(dlDeepenHex('#ffffff', 1.6) === '#ffffff', '100档白仍不压灰靠浓度');
check(dlLaserCharColor(false, { ...laserNone, colorDeepenLevel: 100 }) === 'color-mix(in srgb, #ffffff 100%, transparent)', '深度100星芒未唱100%');
check(dlAutoFadeOpacity({ ...fadeBase, deepen: 1 }) === DL_AUTO_FADE_DEEPEN_MAX_OPACITY, '深度100自动半透明封顶0.96');
check(dlAutoFadeOpacity({ ...fadeBase, nearEdge: true, deepen: 1 }) > DL_AUTO_FADE_DEEPEN_EDGE_OPACITY
  && dlAutoFadeOpacity({ ...fadeBase, nearEdge: true, deepen: 1 }) <= DL_AUTO_FADE_DEEPEN_EDGE_MAX_OPACITY, '深度100贴边淡得比旧满档浅且封顶');
check(dlVerticalCharColor('sakura', 0.5, 1000, false, false, { ...defColors, colorDeepenLevel: 100 }).includes('/ 1.00)'), '深度100竖排未唱全浓度');
check(dlCssSrc.includes('min(100%, calc(40% + 38%') && dlCssSrc.includes('min(1, calc(0.42 + 0.33'), '加深CSS浓度封顶');
check(dlCompSrc.includes('dlDeepenStrength(colorDeepenLevel)') && dlCompSrc.includes('Math.min(0.97, 0.85 * deepenT)'), '桌面深度强度与动画下限接线');

if (failures > 0) {
  console.error(`${failures} 项失败`);
  process.exit(1);
}
console.log('全部通过');



// 材质七版（流光已删）：名称/顺序、当前字动作、窗高余量、旧样式保留。
check(DL_MATERIAL_VARIANTS.join(',') === 'abyss,velvet,obsidian,pearl,ember,porcelain,frost', '材质七版顺序流光已删');
check(DL_MATERIAL_VARIANTS.map((id) => DL_VARIANTS.find((v) => v.id === id)?.label).join('、') === '深海萤火、流光夜话、暗夜星尘、沧海遗珠、余烬未熄、凝脂如玉、霜窗凝雪', '材质七版诗意名captain定');
check(normalizeDlVariant('liquid') === 'minimal', '流光已删旧设置歌曲记忆回素心');
check(normalizeDlVariant('sapphire') === 'minimal' && normalizeDlVariant('titanium') === 'minimal', '已删极寒/拉丝旧设置回素心');
check(DL_VARIANT_DEFAULT_COLORS.abyss.highlight === '#22d3ee', '深海生物荧光 A 青蓝荧光');
check(!dlSrc.includes('drawCurtain') && !dlSrc.includes('curtainRays') && !dlSrc.includes('curtainWash') && !dlSrc.includes('流光光幕'), '流光特效代码全删');
check(!dlSrc.includes('drawRibbon') && !dlSrc.includes('ribbons') && !dlSrc.includes('ribbonMotes') && !dlSrc.includes('liquidDrops') && !dlSrc.includes('水银珠') && !dlSrc.includes('液滴融合'), '流光无丝带无金属液滴');
check(dlSrc.includes("bodyColor={displayColors.body}") && dlSrc.includes("(variant === 'ember' || variant === 'pearl' || variant === 'porcelain' || variant === 'frost') && !flowStateRef.current.colorCustom"), '余烬/珍珠母/凝脂/霜窗双色特效与未唱浓度接线');
for (const v of DL_MATERIAL_VARIANTS) {
  check(dlIsMaterialVariant(v) && !dlIsVerticalVariant(v), `${v} 材质横排判定`);
  const mid = dlMaterialCharMotion(v, 500, 0, 1000);
  check(mid.glow > 0.9 && (Math.abs(mid.xEm) > 0.001 || Math.abs(mid.yEm) > 0.001 || Math.abs(mid.scaleX - 1) > 0.001 || Math.abs(mid.scaleY - 1) > 0.001 || mid.blurEm > 0), `${v} 当前字有动作`);
  check(dlMaterialCharMotion(v, -1000, 0, 1000).glow === 0, `${v} 未唱无动作`);
  check(dlWindowSize(v, 34).height > dlWindowSize('minimal', 34).height, `${v} 窗高留特效余量`);
}
check(dlSrc.includes('DlMaterialParticles') && dlSrc.includes('DlMaterialBadge') && dlSrc.includes('dlMaterialCharMotion'), '材质七版特效动作接线');
check(dlSrc.includes("(style.variant === 'velvet' || style.variant === 'pearl' || style.variant === 'ember') && style.badge !== 'none'"), '材质版式仅丝绒/全息珍珠母/熔岩余烬有角标');
check(DL_VARIANT_DEFAULT_COLORS.ember.body === '#5f6468' && DL_VARIANT_DEFAULT_COLORS.ember.highlight === '#9aa0a4', '熔岩余烬 B 烟灰烬整版色');
check(dlSrc.includes("case 'ember': return <svg"), '熔岩余烬角标保留');
check(dlSrc.includes('drawEmber') && dlSrc.includes('emberBits') && dlSrc.includes('灰烬片翻滚') && dlSrc.includes('深色炭壳') && dlSrc.includes('火星拖尾') && dlSrc.includes('emberWisps'), '熔岩余烬背景灰烬片炭壳热芯火星烟缕');
check(!dlSrc.includes("variant === 'abyss' || variant === 'ember'"), '熔岩余烬不再走通用灰椭圆粒子');
check(dlSrc.includes('drawVelvet') && dlSrc.includes('velvetTufts') && dlSrc.includes('velvetTuftSprite') && dlSrc.includes('不要毛毛的') && dlSrc.includes('光滑缎面') && !dlSrc.includes('绒毛倒向') && !dlSrc.includes('长绒梢') && dlSrc.includes('driftX: rnd(11, 18)') && dlSrc.includes('每簇独立漂移') && !dlSrc.includes('velvetPile') && !dlSrc.includes('W * H / 9') && !dlSrc.includes('绒面底晕') && !dlSrc.includes('褶皱明暗带：') && dlSrc.includes('小点点加回') && dlSrc.includes('Math.round(W / 8)') && dlSrc.includes('r: rnd(0.9, 2.1)') && dlSrc.includes('0.35 + Math.max(0, Math.sin(t * gl.f + gl.ph))'), '流光夜话去毛光滑缎面光泽独立漂移小点点加回无满铺无底晕无扫光');
check(dlSrc.includes("case 'pearl': return <svg") && dlSrc.includes('M12 2 19 12 12 22 5 12Z'), '全息珍珠母原菱光角标保留');
check(DL_VARIANT_DEFAULT_COLORS.pearl.body === '#9b938a' && DL_VARIANT_DEFAULT_COLORS.pearl.highlight === '#f7f3ea', '全息珍珠母 A 暖灰底珍珠白高亮无绿金蓝粉紫');
check(dlCssSrc.includes('.dl-material-badge-pearl { top: -0.18em; right: -0.4em; }') && dlSrc.includes('dl-material-badge-${style.variant}'), '全息珍珠母角标贴当前字右上角不悬头顶');
check(dlSrc.includes("variant === 'obsidian' || variant === 'pearl'") && !dlSrc.includes('drawPearl') && !dlSrc.includes('nacrePlates') && !dlSrc.includes('sheenSweep'), '全息珍珠母退回最初版菱形粒子只换暖灰珍珠白色无贝母片扫光束');
check(DL_VARIANT_DEFAULT_COLORS.porcelain.body === '#e9dcc6' && DL_VARIANT_DEFAULT_COLORS.porcelain.highlight === '#fff6e8', '凝脂白瓷奶白整版色');
check(!dlSrc.includes('drawPorcelain') && !dlSrc.includes('glazePools') && !dlSrc.includes('glazeDrips') && !dlSrc.includes('creamDrops'), '凝脂白瓷退回最初版圆点浮尘只换奶白色无釉池釉滴扫光束');
check(DL_VARIANT_DEFAULT_COLORS.frost.body === '#93bcd8' && DL_VARIANT_DEFAULT_COLORS.frost.highlight === '#eaf7ff', '霜窗雾印冰蓝整版色');
check(dlSrc.includes('drawFrost') && dlSrc.includes('frostFlakes') && dlSrc.includes('frostSprite') && dlSrc.includes('frostBranch') && dlSrc.includes('60° 侧枝'), '霜窗雪花冰晶粒子真实六角枝晶精灵');
check(dlSrc.includes("'dendrite'") && dlSrc.includes("'fern'") && !dlSrc.includes("'plate'") && dlSrc.includes("'rimed'") && dlSrc.includes("'needle'") && dlSrc.includes('淞附小滴') && dlSrc.includes('六角板像蜘蛛网'), '霜窗雪晶四形态星状蕨状淞附针簇六角板已删');
check(!dlSrc.includes('frostFog') && !dlSrc.includes('frostCrystals') && !dlSrc.includes('frostSprouts') && !dlSrc.includes("variant === 'frost') star("), '霜窗去掉背景霜层与旧星形雪花只留雪晶粒子');
check(dlSrc.includes('frostDust') && dlSrc.includes('翻面压扁') && dlSrc.includes('drawFrost(now, dt)'), '霜窗雪晶慢落横摆缓转翻面冰尘');
check(dlSrc.includes('const radius = 3.2 + depth * 8') && !dlSrc.includes('5.5 + depth * 15'), '霜窗冰晶缩小captain实报太大半径最大约12');

// 预设色卡（captain 2026-12-17 定）：八张常用配色一键套，
// 工具条「卡」与设置页同组，原子写双色走自定义同一条路。
check(DL_PRESET_CARDS.length === 8 && DL_PRESET_CARDS.map((c) => c.name).join('、') === '月白天蓝、樱花粉、薄荷绿、暮光橙、星云紫、海盐青、珍珠金、墨夜红', '预设色卡八张卡名');
check(DL_PRESET_CARDS.every((c) => /^#[0-9a-f]{6}$/.test(c.body) && /^#[0-9a-f]{6}$/.test(c.highlight) && c.body !== c.highlight), '预设色卡双色合法且拉开差距');
check(new Set(DL_PRESET_CARDS.map((c) => `${c.body},${c.highlight}`)).size === 8, '预设色卡无重复配色');
{
  const applied = mergeDlStylePatch(normalizeDlStyle({ variant: 'minimal' }), { color: DL_PRESET_CARDS[1].body, highlightColor: DL_PRESET_CARDS[1].highlight });
  check(applied.colorCustom && applied.highlightCustom && dlDisplayColors(applied).body === '#ffe3ec' && dlDisplayColors(applied).highlight === '#f783ac', '预设色卡套用双色自定义标记置位显示跟随');
  const switched = mergeDlStylePatch(applied, { variant: 'neon' });
  check(!switched.colorCustom && !switched.highlightCustom, '套色卡后切样式仍清自定义回定版');
}
check(dlSrc.includes('DL_PRESET_CARDS') && dlSrc.includes('preset-card:${card.body},${card.highlight}') && dlSrc.includes('预设色卡（正文+高亮常用配色一键套）'), '工具条卡按钮色卡面板接线');
check(playerSrc.includes("startsWith('preset-card:')") && playerSrc.includes('setDesktopLyricStyle({ color: body, highlightColor: highlight })'), '主窗口原子套预设色卡双色');
check(viewsSrc.includes('预设色卡') && viewsSrc.includes('DL_PRESET_CARDS.map'), '设置页预设色卡同组');
check(dlCssSrc.includes('.dl-preset-cards') && dlCssSrc.includes('.dl-vertical-family .dl-preset-cards'), '色卡面板横竖排定位');

// 横竖切换画布拉伸 bug（captain 2026-12-17 实报暗夜星尘
// 菱片压成横条）：切样式新粒子层先按旧窗尺寸挂载、窗口随后
// 才 setSize，画布 backing store 只量一次会被 CSS 100% 拉伸。
// 三层粒子画布都须 ResizeObserver 盯尺寸、变了按新尺寸重建。
check(dlSrc.includes('function useCanvasResizeTick') && dlSrc.includes('new ResizeObserver'), '画布尺寸跟随 ResizeObserver');
check((dlSrc.match(/useCanvasResizeTick\(ref\)/g) || []).length === 3, '竖排/星河雨落/材质三层粒子画布都接尺寸跟随');
check(dlSrc.includes('[theme, playing, highlightColor, highlightCustom, resizeTick]')
  && dlSrc.includes('[variant, playing, highlightColor, highlightCustom, resizeTick]')
  && dlSrc.includes('[variant, playing, color, bodyColor, resizeTick]'), '三层绘制 effect 随画布尺寸变化重建 backing store');

// 上一首/下一首竖线（captain 2026-12-17 实报三键太像）：
// 竖线须实心竖条，无宽度线 path + stroke="none" 画不出来。
check(dlSrc.includes('M5 5h2.4v14H5z') && dlSrc.includes('M16.6 5H19v14h-2.4z')
  && !dlSrc.includes('M6 5v14') && !dlSrc.includes('M18 5v14'), '上一首下一首实心竖条与播放键区分');
