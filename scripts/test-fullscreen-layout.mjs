// 全屏版式纯逻辑测试：七版式表、非法回默认、已唱比例。
// 跑法：node scripts/test-fullscreen-layout.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/fullscreenLayout.ts',
  '--outDir', path.join(os.tmpdir(), 'fullscreen-layout-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { FS_LAYOUTS, FS_DEFAULT_LAYOUT, FS_LAYOUT_DEFAULT_COLORS, fsDisplayColors, fsThemeAccent, fsHighlightCustomEffective, normalizeFsLayout, normalizeFsSpectrum, normalizeFsOpacity, normalizeFsFontScale, FS_FONT_SCALE_MIN, FS_FONT_SCALE_MAX, normalizeFsAutoHide, FS_DECORS, FS_DEFAULT_DECOR, normalizeFsDecor, normalizeFsDecors, serializeFsDecors, toggleFsDecor, normalizeFsLyricOffset, clampFsLyricOffset, FS_LYRIC_OFFSET_X_MAX, FS_LYRIC_OFFSET_Y_MAX, fsVerticalFontVh, fsVerticalFontPx, fsVerticalIsLatin, fsVerticalScrollLayout, fsLineSungFrac, fsLineSungWidthPx, fsFillClipPx, fsCharFillFrac, fsWrappedFillUnits, fsFillClip, fsKeywordChar, fsKeywordUnit, fsBubbleSide, fsBubbleTimeLabel, fsBubbleFit, fsStressedChar, fsScatterPos, fsCharCells, normalizeFsDecorDensity, fsDecorDensityScale, fsNewLayoutPositions, fsNewLayoutFontPx, fsEstimateTextWidthEm, fsFitScale, fsSubFit, fsSubContainerStyle, FS_NEW_LAYOUTS, FS_PERSPECTIVE_LAYOUTS, FS_TRIO_LAYOUTS } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'fullscreen-layout-out', 'fullscreenLayout.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

check(FS_LAYOUTS.length === 18, '十八版式（星河落字/光河逐字/侧倾时光/星团环绕/落樱缤纷/暮光旋升/雾里看花/窗棂流光已删，心弦微光 v10 原版移植）');
check(FS_DEFAULT_LAYOUT === 'minimal', '默认素心如简');
check(new Set(FS_LAYOUTS.map((l) => l.id)).size === 18, '版式 id 不重复');
for (const l of FS_LAYOUTS) check(normalizeFsLayout(l.id) === l.id, `版式 ${l.id} 合法`);
check(normalizeFsLayout('nope') === 'minimal', '非法回默认素心如简');
check(normalizeFsLayout('starriver') === 'minimal', '已删星河落字存档回退默认不白屏');
check(normalizeFsLayout('lightriver') === 'minimal', '已删光河逐字存档（设置/歌曲记忆/预设）回退默认素心如简不白屏');
check(!FS_LAYOUTS.some((l) => l.id === 'lightriver'), '光河逐字已删注册/菜单');
check(normalizeFsLayout('tilt') === 'minimal', '已删侧倾时光存档（设置/歌曲记忆/预设/全局模式）回退默认素心如简不白屏');
check(!FS_LAYOUTS.some((l) => l.id === 'tilt'), '侧倾时光已删注册/菜单（镜面时光保留）');
check(normalizeFsLayout('ambience') === 'minimal', '已删雾里看花存档（设置/歌曲记忆/预设）回退默认素心如简不白屏');
check(!FS_LAYOUTS.some((l) => l.id === 'ambience'), '雾里看花已删注册/菜单');
check(normalizeFsLayout('neonblinds') === 'minimal', '已删窗棂流光存档（设置/歌曲记忆/预设）回退默认素心如简不白屏');
check(!FS_LAYOUTS.some((l) => l.id === 'neonblinds'), '窗棂流光已删注册/菜单');
// 七色归一 611 / 影随声至 608（窗棂流光 2026-12-28 captain 定删）。
for (const [id, label] of Object.entries({ prism: '七色归一', shadowduet: '影随声至' })) {
  check(FS_LAYOUTS.find((l) => l.id === id)?.label === label, `版式 ${id} 名 ${label}`);
  check(FS_LAYOUT_DEFAULT_COLORS[id].body === '#ffffff', `版式 ${id} 默认正文白`);
}
check(JSON.stringify(FS_TRIO_LAYOUTS) === JSON.stringify(['prism', 'shadowduet', 'heartglow']), '三版注册表（含心弦微光）');
// 心弦微光（captain 2026-12-28 定名，v10 原版移植）：绯红定版色、
// 分发/缩略图接线、画布原画要素与透明度/自定义背景口径。
check(FS_LAYOUTS.find((l) => l.id === 'heartglow')?.label === '心弦微光', '版式 heartglow 名心弦微光');
check(FS_LAYOUT_DEFAULT_COLORS.heartglow.highlight === '#eb3a52', '心弦微光绯红定版色（v10 235,58,82）');
const heartTsx = readFileSync('src/components/newlayouts/HeartGlow.tsx', 'utf8');
check(heartTsx.includes('ecgSample') && heartTsx.includes('Math.min(52, w * 0.045)') && heartTsx.includes('cx, 90') && heartTsx.includes('destination-in')
  && heartTsx.includes('rgba(7, 7, 9') && heartTsx.includes('bgOpacity') && heartTsx.includes('customBg')
  && heartTsx.includes('songTitle') && heartTsx.includes('songArtist'), '心弦微光原画要素：心电线/半截倒影/炭黑底/透明度/自定义背景/歌名歌手随歌变');
check(heartTsx.includes('mixRgb(body, accent, tint)') && !heartTsx.includes('rgba(255, 248, 250'), '心弦微光当前字字面混入高亮色与定版色同源、不再写死暖白（captain 实报高亮对不上）');
// captain 2026-12-28 截图《One Last Kiss》心弦歌词重叠：整行含汉字
// 就按汉字等距排，英文词宽超间距叠字。须按单位实际量宽排，
// 单宽字相邻间距 0.08em 保纯中文原中心距 1.08em。
check(!heartTsx.includes('isCJK') && heartTsx.includes('widthsOf') && heartTsx.includes('gapOf') && heartTsx.includes('isWideChar') && heartTsx.includes('600 ${size}px'), '心弦微光混排按实际量宽排不重叠、纯中文间距不变（captain 截图 One Last Kiss 重叠）');
const trioTsx = readFileSync('src/components/newlayouts/TrioLayouts.tsx', 'utf8');
check(!trioTsx.includes('export function NeonBlinds') && trioTsx.includes('export function Prism') && trioTsx.includes('export function ShadowDuet'), '窗棂组件已删、两版组件齐');
check(!trioTsx.includes('棱镜三角') && trioTsx.includes('settled * 0.16'), '棱镜无实体、唱过留 16% 色边（611）');
check(trioTsx.includes('width: 76, height: 20') && trioTsx.includes("scaleY(-1)"), '对唱细长透镜光+影子镜像翻正（608）');
// captain 2026-12-17 截图：下一句小字末字右半被裁。
// 根因 SideLine maxWidth:96% 以收缩宽包裹为基准；影随上下句
// 包裹须整宽 flex 居中，96% 才按整宽算。
check((trioTsx.match(/width: '100%', display: 'flex', justifyContent: 'center'/g) ?? []).length === 2, '影随上下小字包裹整宽居中，末字不被 96% 裁切');
const newLayoutsTsx = readFileSync('src/components/FullscreenNewLayouts.tsx', 'utf8');
check(!newLayoutsTsx.includes("case 'neonblinds'") && newLayoutsTsx.includes("case 'prism'") && newLayoutsTsx.includes("case 'shadowduet'") && newLayoutsTsx.includes("case 'heartglow'"), '窗棂分发已删、三版分发接线（含心弦微光）');
const trioPreviewTsx = readFileSync("src/components/LayoutPreview.tsx", "utf8");
check(!trioPreviewTsx.includes("case 'neonblinds'") && !trioPreviewTsx.includes("case 'ambience'") && trioPreviewTsx.includes("case 'prism'") && trioPreviewTsx.includes("case 'shadowduet'") && trioPreviewTsx.includes("case 'heartglow'"), '雾里/窗棂缩略图已删、三版菜单缩略图（含心弦微光）');
check(normalizeFsLayout(undefined) === 'minimal', '缺失回默认素心如简');
check(normalizeFsLayout('') === 'minimal', '空串回默认素心如简');
check(FS_LAYOUTS.find((l) => l.id === 'karaoke')?.label === '电影片尾', 'karaoke 版式改名电影片尾（id 不变兼容旧设置）');
// captain 定诗意显示名：只改 label，id 不变兼容旧设置/歌曲记忆。
for (const [id, label] of Object.entries({ bigline: '对影成双', vinyl: '岁月留声', vertical: '竖琴诗行', minimal: '素心如简', bubble: '浮生若梦' })) {
  check(FS_LAYOUTS.find((l) => l.id === id)?.label === label, `版式 ${id} 诗意名 ${label}`);
}

const line = {
  start: 0, end: 4000,
  words: [
    { start: 0, end: 1000, text: '看过' },
    { start: 1000, end: 2000, text: '怎样' },
    { start: 2000, end: 4000, text: '的风景' },
  ],
};
check(fsLineSungFrac(-100, line) === 0, '行前为 0');
check(fsLineSungFrac(4000, line) === 1, '行末为 1');
check(Math.abs(fsLineSungFrac(1000, line) - 2 / 7) < 1e-9, '首词唱完按字数 2/7');
check(Math.abs(fsLineSungFrac(1500, line) - 3 / 7) < 1e-9, '当前词内进度折算');
check(fsLineSungFrac(99999, line) === 1, '超行尾钳 1');
// 填充严格跟媒体时间：等时长逐字行中点约 50%，未到行 0%，
// 唱完才 100%（captain 实报填充提前覆盖完）。
const even = {
  start: 10000, end: 14000,
  words: [0, 1, 2, 3].map((i) => ({ start: 10000 + i * 1000, end: 11000 + i * 1000, text: '字' })),
};
check(fsLineSungFrac(9999, even) === 0, '未到行填充 0%');
check(fsLineSungFrac(10000, even) === 0, '行首填充 0%');
check(Math.abs(fsLineSungFrac(12000, even) - 0.5) < 1e-9, '行中点填充 50%');
check(Math.abs(fsLineSungFrac(13000, even) - 0.75) < 1e-9, '四分之三处填充 75%');
check(fsLineSungFrac(13999, even) < 1, '唱完前不满格');
check(fsLineSungFrac(14000, even) === 1, '唱完填充 100%');

// 像素填充按逐字时间戳+实测词宽（captain 实报氛围/粒子/
// 唱片/极简填充不覆盖到唱处）：词间停顿停词界，当前词
// 中段填充在词内，无逐字时间戳回退整行线性。
const gapLine = {
  start: 0, end: 5000,
  words: [
    { start: 0, end: 1000, text: '看过' },
    { start: 2000, end: 3000, text: '怎样' },
    { start: 3000, end: 5000, text: '的风景' },
  ],
};
const gapWidths = [60, 60, 90];
check(fsLineSungWidthPx(-100, gapLine, gapWidths) === 0, '像素填充行前 0');
check(fsLineSungWidthPx(1000, gapLine, gapWidths) === 60, '首词唱完停词界 60px');
check(fsLineSungWidthPx(1500, gapLine, gapWidths) === 60, '词间停顿填充停在字界不前进');
check(fsLineSungWidthPx(2500, gapLine, gapWidths) === 90, '当前词中段填充在字内 90px');
check(fsLineSungWidthPx(4000, gapLine, gapWidths) === 165, '末词中段 165px');
check(fsLineSungWidthPx(5000, gapLine, gapWidths) === 210, '唱完满宽 210px');
check(fsLineSungWidthPx(3000, { start: 1000, end: 5000, words: [{ start: 1000, end: 5000, text: '整行' }] }, [200]) === 100,
  '无逐字时间戳回退整行线性');
check(fsFillClipPx(90).clipPath.includes('calc(100% - 90.0px)'), '像素 clip 落在填充边');

const lrc = { start: 1000, end: 5000, words: [{ start: 1000, end: 5000, text: '整行歌词' }] };
check(Math.abs(fsLineSungFrac(3000, lrc) - 0.5) < 1e-9, 'LRC 单词按行时长');
check(fsLineSungFrac(0, { start: 0, end: 0, words: [] }) === 1, '空行不 NaN');

// 顶栏层级回归：版式菜单展开进歌词区，fs-top z-index 必须高于歌词层，
// 否则同层级 DOM 在后的歌词层盖住菜单、点击穿透到歌词行跳转。
const css = readFileSync('src/index.css', 'utf8');
const zOf = (re) => { const m = css.match(re); return m ? Number(m[1]) : NaN; };
const topZ = zOf(/\.fullscreen \.fs-top[^{]*\{[^}]*z-index:\s*(\d+)/);
const lyricsZ = zOf(/\.fullscreen \.fs-lyrics\s*\{[^}]*z-index:\s*(\d+)/);
check(topZ > lyricsZ, `顶栏 z-index(${topZ}) 高于歌词层(${lyricsZ})，版式菜单不被歌词盖住`);

// 全幅场景回归（captain 实报上下横条没铺满）：顶栏/底栏/
// 律动必须悬浮覆盖不占布局高，版式场景 root 占满整窗，隐藏或
// 显示控件都不露横条；内容安全边距防控件压字。
check(/\.fs-top \{[^}]*position: absolute; top: 0; left: 0; right: 0;/.test(css), '顶栏悬浮覆盖不占高');
check(/\.fs-bottombar \{[^}]*position: absolute; left: 0; right: 0; bottom: 0;/.test(css), '底栏悬浮覆盖不占高');
check(/\.fs-spectrum \{[^}]*position: absolute; left: 0; right: 0; bottom: 0;/.test(css), '律动悬浮覆盖不占高');
check(css.includes('.fullscreen:has(.fs-bottombar) .fs-spectrum { bottom: 72px; }'), '有底栏时律动抬到底栏上方');
// 特异性回归（captain 2026-12-23 实报底部横边、所有版式）：
// .fullscreen 前缀的层级规则若写 position:relative，会盖掉基础
// 规则的 absolute，顶/底栏/律动占高裁短场景露横边。基础规则
// 断言查不到，必须连覆盖规则一起查。
check(/\.fullscreen \.fs-spectrum \{ position: absolute;/.test(css), '律动层级规则保持 absolute 不裁场景');
check(/\.fullscreen \.fs-top, \.fullscreen \.fs-bottombar, \.fullscreen \.fs-error \{\s*position: absolute;/.test(css), '顶/底栏层级规则保持 absolute 不裁场景');
check(!/\.fullscreen \.fs-(top|bottombar|spectrum|error)[^{]*\{[^}]*position: relative/.test(css), '无 relative 覆盖把悬浮栏改回占高');
check(/\.fs-body \{[^}]*padding: 84px 40px 84px;/.test(css), 'fs-body 内容避开悬浮顶栏与律动');
check(css.includes('.fullscreen:has(.fs-bottombar) .fs-body { padding-bottom: 150px; }'), '有底栏时 fs-body 底部加避让');

// 律动条开关：默认开，只有明确 '0'/false 才关。
check(normalizeFsSpectrum(undefined) === true, '律动缺失默认开');
check(normalizeFsSpectrum('1') === true, "律动 '1' 开");
check(normalizeFsSpectrum('0') === false, "律动 '0' 关");
check(normalizeFsSpectrum(false) === false, '律动 false 关');
check(normalizeFsSpectrum('junk') === true, '律动非法值回默认开');

// 竖排长句自适应：字越多 vh 上限越小，字槽总高不超预算。
check(fsVerticalFontVh(7, 1.57) > 7, '短句字号上限宽松');
check(Math.abs(fsVerticalFontVh(14, 1.57) * 14 * 1.57 - 78) < 1e-9, '长句字槽总高=预算');
check(fsVerticalFontVh(20, 1.57) < fsVerticalFontVh(10, 1.57), '字越多字越小');
check(fsVerticalFontVh(0, 1.57) > 0, '空行不除零');
// 竖琴整列 fit：可用高像素预算含 extraEm，整列不超可用高，
// 上下端不被顶栏/底栏裁（captain 纠正遮字是上下端被遮）。
check(Math.abs(fsVerticalFontPx(10, 1.55, 620, 0.6) * (10 * 1.55 + 0.6) - 620) < 1e-9, '竖琴整列高=可用高不超');
check(fsVerticalFontPx(20, 1.55, 620, 0.6) < fsVerticalFontPx(10, 1.55, 620, 0.6), '竖琴长句缩字');
check(fsVerticalFontPx(10, 1.55, 400, 0.6) < fsVerticalFontPx(10, 1.55, 620, 0.6), '竖琴窗口矮缩字');
check(fsVerticalFontPx(0, 1.55, 620) > 0, '竖琴空行不除零');
// 竖琴长句 B 版保底跟唱滚动（captain 选）：1080p 可用高
// 约 778px，28 字中文旧 fit 约 17px→保底 34 滚动；48
// 字符英文保底 30；短句不滚动字号与旧版一致；当前字居中。
const vAvail1080 = Math.min(1080 * 0.72, 1080 - 84 - 150 - 1080 * 0.05 - 16);
const vLongZh = fsVerticalScrollLayout({ charCount: 28, slotEm: 1.55, availablePx: vAvail1080, screenHeightPx: 1080, latin: false, capPx: 50, progressIndex: 14 });
check(vLongZh.fontPx === 34 && vLongZh.scrolling && vLongZh.fitPx < 20, '竖琴长中文保底34px滚动不再缩到看不清');
check(Math.abs((vAvail1080 / 2 - vLongZh.offsetPx) - 34 * (14 * 1.55 + 0.575)) < 1e-9, '竖琴滚动当前字居中');
const vLongEn = fsVerticalScrollLayout({ charCount: 48, slotEm: 1.55, availablePx: vAvail1080, screenHeightPx: 1080, latin: true, capPx: 50, progressIndex: 0 });
check(vLongEn.fontPx === 30 && vLongEn.scrolling, '竖琴长英文保底30px滚动');
const vShort = fsVerticalScrollLayout({ charCount: 8, slotEm: 1.55, availablePx: vAvail1080, screenHeightPx: 1080, latin: false, capPx: 50, progressIndex: 3 });
check(vShort.fontPx === 50 && !vShort.scrolling && vShort.offsetPx === 0, '竖琴短句原样50px不滚动');
const v1440 = fsVerticalScrollLayout({ charCount: 28, slotEm: 1.55, availablePx: 1036, screenHeightPx: 1440, latin: false, capPx: 50, progressIndex: 0 });
check(Math.abs(v1440.floorPx - 34 * 1440 / 1080) < 1e-9, '竖琴保底按屏高比例换算');
check(fsVerticalIsLatin('I want you to stay away from my heart') && !fsVerticalIsLatin('风把花瓣吹向远方的天空啊'), '竖琴中英文判定');

// 律动关时同高占位（布局不跳）+ 开关按钮层级高于歌词层。
check(/\.fs-spectrum-off\s*\{[^}]*visibility:\s*hidden/.test(css), '律动关占位隐藏保高');
const toggleZ = zOf(/\.fs-spectrum-toggle\s*\{[^}]*z-index:\s*(\d+)/);
check(toggleZ > lyricsZ, `律动开关 z-index(${toggleZ}) 高于歌词层(${lyricsZ})不穿透`);

// 竖排黑条滚动框回归：当句列 class 不得用 main（撞主界面
// .main 的 overflow-y:auto+深底），且 .main 必须限定作用域；
// 竖列透明无滚动条。填充时钟直读媒体时间，不用墙钟插值锚点。
const fsTsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(!fsTsx.includes('fs-vcol main'), '竖排当句列不用 main class（防撞主界面样式变黑底滚动框）');
check(fsTsx.includes('fs-vcol lead'), '竖排当句列用 lead class');
check(!/^\.main\s*\{/m.test(css), '主界面 .main 已限定作用域，不裸匹配');
check(/\.app > \.main\s*\{/.test(css), '主界面样式限定 .app 直接子级');
check(/\.fs-vcol\s*\{[^}]*background:\s*transparent/.test(css), '竖列透明背景无黑条');
check(/\.fs-vcol\s*\{[^}]*overflow:\s*visible/.test(css), '竖列 overflow visible 无滚动条');
check(fsTsx.includes('getMediaTimeMs()'), '全屏填充直读媒体时间');
check(!fsTsx.includes('anchorRef'), '全屏填充不用墙钟插值锚点（卡顿抢跑）');

// 全版式统一平滑填充：竖排纵向/卡拉OK横向双层 clip 羽化，
// 单字比例严格跟媒体时间（captain 问为何不是所有版式都那样）。
check(fsCharFillFrac(999, 1000, 2000) === 0, '单字未唱填充 0%');
check(fsCharFillFrac(1000, 1000, 2000) === 0, '单字字首填充 0%');
check(Math.abs(fsCharFillFrac(1500, 1000, 2000) - 0.5) < 1e-9, '单字中点填充 50%');
check(fsCharFillFrac(1999, 1000, 2000) < 1, '单字唱完前不满格');
check(fsCharFillFrac(2000, 1000, 2000) === 1, '单字唱完填充 100%');
check(fsCharFillFrac(5000, 1000, 2000) === 1, '单字超尾钳 1');
check(fsCharFillFrac(999, 1000, 1000) === 0 && fsCharFillFrac(1000, 1000, 1000) === 1, '零时长字到点即满');
const clipX = fsFillClip(0.5, 'x');
check(clipX.clipPath === 'inset(0 50.00% 0 0)', '横向填充 clip 左→右');
check(clipX.maskImage.includes('to right') && clipX.maskImage.includes('50.00%'), '横向填充 mask 羽化');
const clipY = fsFillClip(0.25, 'y', 14);
check(clipY.clipPath === 'inset(0 0 75.00% 0)', '纵向填充 clip 上→下');
check(clipY.maskImage.includes('to bottom') && clipY.maskImage.includes('14px'), '纵向填充 mask 羽化');
check(fsFillClip(0, 'y').clipPath === 'inset(0 0 100.00% 0)', '填充 0 全裁');
check(fsFillClip(1, 'x').clipPath === 'inset(0 0.00% 0 0)', '填充满不裁');
check(fsTsx.includes('fs-vchar-top'), '竖排有平滑填充顶层');
check(fsTsx.includes('fs-film-current'), '卡拉OK电影版当前句');
check(fsTsx.includes("fsFillClip(fsCharFillFrac(tMs, c.start, c.end), 'y'"), '竖排填充纵向按字时间推进');
check(fsTsx.includes('fs-film-holes'), '卡拉OK电影版胶片齿孔');
check(/\.fs-vchar-top\s*\{[^}]*position:\s*absolute/.test(css), '竖排填充顶层绝对叠放对齐');
check(/\.fs-film-current\s*\{[^}]*text-shadow:\s*none/.test(css), '卡拉OK电影版当前句无阴影无横条');

// 版式定版色显示：未自定义圆点显示版式自己的颜色，不都蓝；
// 自定义显示自定义色；只改一色只跟一色。
const storedDef = { color: '#ffffff', highlightColor: '#4da3ff' };
const noCustom = { body: false, highlight: false };
// 版式默认（captain 2026-12-15 定）：正文白色、高亮各版式
// 定版色；浮生若梦白亮高亮。
const expectedDefaults = {
bigline: ['#ffffff', '#e8e4f5'],
vinyl: ['#ffffff', '#7cc3e8'],
  vertical: ['#ffffff', '#ffffff'], karaoke: ['#ffffff', '#f5b95f'],
  minimal: ['#ffffff', '#eef1f6'],
  wordsea: ['#ffffff', '#efe9ff'],
  bubble: ['#ffffff', '#fff0d6'], tilt: ['#ffffff', '#7cc4ff'], tiltmirror: ['#ffffff', '#7cc4ff'], scatter: ['#ffffff', '#7cc4ff'], sakurarain: ['#ffffff', '#f2b8c6'],
  starletter: ['#ffffff', '#ffd98a'], rainpoem: ['#ffffff', '#8fd0ff'], fallflower: ['#ffffff', '#ff9ec4'],
  deepspace: ['#ffffff', '#e8eef7'], tidedust: ['#ffffff', '#7fd8c8'],
prism: ['#ffffff', '#7d83e8'], shadowduet: ['#ffffff', '#b39dff'], heartglow: ['#ffffff', '#eb3a52'],
};
for (const l of FS_LAYOUTS) {
  const d = fsDisplayColors(l.id, storedDef, noCustom);
  check(d.body === expectedDefaults[l.id][0], `${l.id} 未自定义正文版式定版色`);
  check(d.highlight === expectedDefaults[l.id][1], `${l.id} 未自定义已唱版式定版色`);
  // 竖琴字定版纯白，主题色保留冰蓝不连带变白；对影珍珠
  // 虹彩只改歌词，主题色保留原双行蓝不连带变淡。
  check(fsThemeAccent(l.id, storedDef, noCustom) === (l.id === 'vertical' ? '#00a8ff' : l.id === 'bigline' ? '#2e7eff' : l.id === 'minimal' ? '#4dabf7' : l.id === 'vinyl' ? '#2e7eff' : expectedDefaults[l.id][1]), `${l.id} 主题色默认跟版式`);
}
for (const l of FS_LAYOUTS) {
  const d = FS_LAYOUT_DEFAULT_COLORS[l.id];
  check(/^#[0-9a-f]{6}$/.test(d.body) && /^#[0-9a-f]{6}$/.test(d.highlight), `${l.id} 定版双色齐全`);
  check(fsDisplayColors(l.id, storedDef, noCustom).body === d.body, `${l.id} 正文显示定版色`);
}
const customHi = fsDisplayColors('scatter', { color: '#ffffff', highlightColor: '#69db7c' }, { body: false, highlight: true });
check(customHi.highlight === '#69db7c' && customHi.body === '#ffffff', '自定义高亮显示自定义、正文仍版式默认白色');
const customWhiteBlue = fsDisplayColors('scatter', storedDef, { body: true, highlight: true });
check(customWhiteBlue.body === '#ffffff' && customWhiteBlue.highlight === '#4da3ff',
  '全屏主动选白/蓝真生效不回定版');
// 竖琴旧蓝迁移（captain 截图字仍蓝）：白字拍板前存的自选
// 标记+旧蓝回定版白，主题保留冰蓝；其他自选色照常覆盖。
for (const legacy of ['#4da3ff', '#00a8ff']) {
  const d = fsDisplayColors('vertical', { color: '#ffffff', highlightColor: legacy }, { body: false, highlight: true });
  check(d.highlight === '#ffffff', `竖琴旧蓝${legacy}存档回定版白`);
  check(fsThemeAccent('vertical', { color: '#ffffff', highlightColor: legacy }, { body: false, highlight: true }) === '#00a8ff',
    `竖琴旧蓝${legacy}主题保留冰蓝`);
  check(!fsHighlightCustomEffective('vertical', { highlightColor: legacy }, { highlight: true }),
    `竖琴旧蓝${legacy}不算真自选`);
}
check(fsDisplayColors('vertical', { color: '#ffffff', highlightColor: '#69db7c' }, { body: false, highlight: true }).highlight === '#69db7c',
  '竖琴真自选色照常覆盖白字');
check(fsTsx.includes('colorCustom: false') && fsTsx.includes('highlightCustom: false'),
  '全屏版式默认清自定义标记回版式定版');
check(fsTsx.includes('fsDisplayColors(layout'), '全屏圆点走版式定版色显示');
check(fsTsx.includes('版式默认'), '全屏色板有版式默认色块回定版');
// 640 字质感：当前字放大 1.09；captain 不要阴影。
// 644B 渐变柔光无阴影：字身渐变填充流动+.4px描边光泽，
// 不用 text-shadow；默认白→冰蓝原画，自选/合唱色跟着变。
check(/\.fs-vchar\.current\s*\{[^}]*scale\(1\.09\)[^}]*text-shadow:\s*none/.test(css), '竖琴当前字放大1.09无阴影');
check(!/\.fs-vchar\.current[^{]*\{[^}]*text-shadow:\s*0/.test(css), '竖琴当前字无text-shadow柔光');
check(/\.fs-vchar\.current \.fs-vchar-top\s*\{[^}]*background-size:\s*220% 220%[^}]*background-clip:\s*text[^}]*-webkit-text-stroke:\s*\.4px rgba\(255,255,255,\.55\)[^}]*animation:\s*fs-vgloss 2\.6s ease-in-out infinite/.test(css)
  && css.includes('@keyframes fs-vgloss'), '644B 渐变柔光流动+.4px笔画光泽');
check(fsTsx.includes("'linear-gradient(160deg,#ffffff 18%,#eaf6ff 42%,#a9d4ff 68%,#ffffff 92%)'")
  && fsTsx.includes('`linear-gradient(160deg,#ffffff 18%,${fill} 55%,#ffffff 92%)`')
  && fsTsx.includes("color: vGrad ? 'transparent' : fill"),
  '644B 默认白→冰蓝原画、自选色渐变跟着变');
check(/\.fs-vcol\.lead\s*\{[^}]*font-weight:\s*600/.test(css), '640 原文字重600');
check(css.includes('.fs-vertical.fs-v640-font .fs-vcol.lead') && css.includes('"KaiTi", "STKaiti", "Kaiti SC"'), '640 原文楷体（默认字体时）');
check(css.includes('.fs-vertical.fs-v640-font .fs-vcol.translation') && css.includes('"Songti SC", "STSong", "SimSun"'), '640 译文下一句宋体（默认字体时）');
check(fsTsx.includes("p.fullscreenLyricStyle.font === 'dengxian'"), '640 自选字体不覆盖楷宋');
check(/\.fs-vcol\.translation\s*\{[^}]*font-weight:\s*400[^}]*gap:\s*\.52em/.test(css), '640 译文宋体字距.52em');
check(/\.fs-vcol\.next\s*\{[^}]*font-weight:\s*400[^}]*opacity:\s*\.40[^}]*gap:\s*calc\(\.55em/.test(css), '640 下一句字距.55em四成浓度');
check(/\.fs-vchar\.todo\s*\{[^}]*opacity:\s*\.34/.test(css), '640 未唱三成浓度');
check(/\.fs-vchar\.sung\s*\{[^}]*opacity:\s*\.94/.test(css), '640 已唱.94浓度');
check(/\.fs-vchar\s*\{[^}]*color \.55s ease, opacity \.55s ease/.test(css), '640 明暗.55s平滑过渡');
check(/\.fs-vtrans-char\s*\{[^}]*opacity:\s*\.42/.test(css) && /\.fs-vtrans-char\.on\s*\{[^}]*opacity:\s*\.92/.test(css), '640 译文未唱四成唱到提亮');
check(fsTsx.includes("fs-vtrans-char${tMs >= start ? ' on' : ''}"), '640 译文层次与原文同步');
check(fsTsx.includes('const vFill = palette.accent;')
  && !fsTsx.includes("highlight ? palette.accent : '#ffffff'"),
  '竖琴填充默认定版纯白、自选才覆盖（captain拍板字要白）');
check(fsTsx.includes('const fill = duetColorOf(activeIdx, activeLine) ?? vFill;')
  && fsTsx.includes('className="fs-vbadge" style={{ color: fill }}'),
  '竖琴月亮角标随高亮色（默认白、自选跟着变）');
check(fsDisplayColors('vertical', storedDef, noCustom).highlight === '#ffffff'
  && fsDisplayColors('vertical', { color: '#ffffff', highlightColor: '#69db7c' }, { body: false, highlight: true }).highlight === '#69db7c',
  '竖琴高亮默认白自选覆盖');
check(/\.fs-vbadge\s*\{[^}]*right:\s*-\.66em[^}]*top:\s*-\.5em[^}]*width:\s*\.36em[^}]*height:\s*\.36em/.test(css),
  '竖琴角标缩外移不遮当前字');
check(!css.includes('drop-shadow(0 0 6px currentColor)'), '竖排角标无 drop-shadow 光晕');
check(!fsTsx.includes('textShadow:'), '卡拉OK内联无 textShadow 光晕');
check(!css.includes('.fs-kchar'), '旧卡拉OK逐字跳动样式已删');
// 648A 对影珍珠白虹彩：楷体600、歌手/下一句宋体、未唱
// 三成六、已唱/当前165deg珍珠渐变原画、.55s平滑、无阴影；
// 自选/合唱高亮走同构渐变，结构四处不变。
check(/\.fs-bigline-current\s*\{[^}]*font-weight:\s*600[^}]*letter-spacing:\s*calc\(var\(--fs-letter-spacing, 0em\) \+ \.03em\)[^}]*text-shadow:\s*none/.test(css), '648A 对影当前句楷体字重600无阴影');
check(css.includes('.fs-bigline.fs-bigline-648-font .fs-bigline-current') && css.includes('"KaiTi", "STKaiti", "Kaiti SC"'), '648A 当前句楷体（默认字体时）');
check(css.includes('.fs-bigline.fs-bigline-648-font .fs-bigline-artist') && css.includes('.fs-bigline.fs-bigline-648-font .fs-bigline-next') && css.includes('"Songti SC", "STSong", "SimSun"'), '648A 歌手下一句宋体（默认字体时）');
check(fsTsx.includes("const big648Font = p.fullscreenLyricStyle.font === 'dengxian'"), '648A 自选字体不覆盖楷宋');
check(fsTsx.includes("'linear-gradient(165deg,#ffffff,#e8e4f5 35%,#cfe4f2 65%,#f5e6ee)'")
  && fsTsx.includes("'linear-gradient(165deg,#ffffff,#f2ecff 35%,#d6ecff 65%,#ffeef6)'"),
  '648A 已唱当前珍珠渐变原画');
check(fsTsx.includes('const unsungPct = plainWhite ? 30 : iceBlue ? 38 : sakura ? 45 : 36;')
  && fsTsx.includes('gradientOf(palette.accent, tMs >= w.start && tMs < w.end)'),
  '648A 未唱三成六、当前词提亮渐变');
check(fsTsx.includes('color-mix(in srgb, ${accent} 55%, #ffffff)')
  && fsTsx.includes('active pearl palette={paletteFor(activeIdx, activeLine)}'),
  '648A 自选合唱色同构渐变跟着变');
check(/\.fs-bigline-current\.fs-pearl-line \.fs-smooth-base\s*\{[^}]*opacity:\s*1[^}]*transition:\s*color \.55s ease/.test(css)
  && css.includes('transition: color .55s ease, background-position .55s ease'), '648A 明暗.55s平滑');
check(fsTsx.includes('fs-bigline-artist') && fsTsx.includes('fs-bigline-current') && fsTsx.includes('fs-bigline-next') && fsTsx.includes('fs-bigline-foot'), '648A 结构歌手行当前大字下一句左下封面不变');
// 650A 素心白字光泽：楷体600、白字172deg渐变原画、未唱三成、
// 上下句层次、.55s平滑、无阴影；自选/合唱同构渐变，结构不变。
check(/\.fs-lyrics-minimal \.lyric-line\s*\{[^}]*font-weight:\s*600[^}]*letter-spacing:\s*calc\(\.06em \+ var\(--fs-letter-spacing, 0em\)\)[^}]*text-shadow:\s*none[^}]*transition:\s*opacity \.55s ease, color \.55s ease/.test(css), '650A 素心字重600字距.06无阴影明暗平滑');
check(css.includes('.fs-lyrics-minimal.fs-minimal-650-font .lyric-line') && css.includes('.fs-minimal-head.fs-minimal-650-font'), '650A 楷体（默认字体时）');
check(fsTsx.includes("const minimal650Font = layout === 'minimal' && p.fullscreenLyricStyle.font === 'dengxian'"), '650A 自选字体不覆盖楷体');
check(fsTsx.includes("'linear-gradient(172deg,#ffffff 0%,#eef1f6 38%,#c7d0dd 62%,#f7f9fc 100%)'")
  && fsTsx.includes("'linear-gradient(172deg,#ffffff 0%,#ffffff 34%,#dbe3ee 58%,#ffffff 100%)'"),
  '650A 已唱当前白字光泽渐变原画');
check(fsTsx.includes('plainWhite={layout === \'minimal\' && isActive}')
  && fsTsx.includes('color-mix(in srgb, ${accent} 45%, #ffffff)'),
  '650A 自选合唱色同构渐变跟着变');
check(fsTsx.includes('i < activeIdx ? Math.max(0.26, 0.34') && fsTsx.includes('dist === 1 ? 0.58'), '650A 上句三成四下句五成八层次');
check(fsTsx.includes('fs-minimal-head') && fsTsx.includes("lyricsColumn('fs-lyrics-minimal')"), '650A 结构歌手行上下句居中列不变');
// 649D 岁月冰蓝：只是字体颜色，楷体600、165deg冰蓝渐变原画、
// 未唱三成八、非当前句五成五、.55s平滑、无阴影；自选/合唱
// 同构渐变，背景/黑胶/结构/主题色不动。
check(/\.fs-lyrics-vinyl \.lyric-line\s*\{[^}]*font-weight:\s*600[^}]*text-shadow:\s*none[^}]*transition:\s*opacity \.55s ease, color \.55s ease/.test(css)
  && /\.fs-lyrics-vinyl \.lyric-line\.active\s*\{[^}]*font-weight:\s*600/.test(css), '649D 岁月字重600无阴影明暗平滑');
check(css.includes('.fs-lyrics-vinyl.fs-vinyl-649-font .lyric-line') && css.includes('"KaiTi", "STKaiti", "Kaiti SC"'), '649D 楷体（默认字体时）');
check(fsTsx.includes("const vinyl649Font = layout === 'vinyl' && p.fullscreenLyricStyle.font === 'dengxian'"), '649D 自选字体不覆盖楷体');
check(fsTsx.includes("'linear-gradient(165deg,#bfe6f7,#7cc3e8 55%,#4a96c9)'")
  && fsTsx.includes("'linear-gradient(165deg,#eef9ff,#a8dcf7 55%,#5faedb)'"),
  '649D 已唱当前冰蓝渐变原画');
check(fsTsx.includes("'rgba(220,242,255,.38)'") && fsTsx.includes("'rgba(220,242,255,.55)'"),
  '649D 未唱三成八非当前句五成五原画');
check(fsTsx.includes("iceBlue={layout === 'vinyl' && isActive}")
  && fsTsx.includes('color-mix(in srgb, ${accent} 45%, #ffffff)'),
  '649D 自选合唱色同构渐变跟着变');
check(fsTsx.includes("lyricsColumn('fs-lyrics-vinyl')") && fsTsx.includes('fs-vinyl-wrap') && fsTsx.includes('fs-tonearm'),
  '649D 黑胶唱臂结构不变只换字体颜色');


// 随机播放/字距/精致暂停钮（captain 三项）：全屏控制区有随机
// 按钮同 shuffle 状态、顶栏字距步进走全屏设置、七版式字距
// 变量生效、播放暂停共用精致组件。
const pbTsx = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const ppTsx = readFileSync('src/components/PlayPauseButton.tsx', 'utf8');
const vcTsx = readFileSync('src/components/VolumeControl.tsx', 'utf8');
const playerSrc = readFileSync('src/lib/player.tsx', 'utf8');
check(fsTsx.includes('<VolumeControl volume={p.volume} setVolume={p.setVolume} toggleMute={p.toggleMute}'),
  '全屏顶栏有音量按钮滑杆同 volume 状态');
check((pbTsx.match(/<VolumeControl/g) || []).length >= 2, '主播放栏有音量按钮滑杆含空状态');
check(vcTsx.includes('toggleMute') && vcTsx.includes('取消静音') && vcTsx.includes('type="range"'),
  '音量组件喇叭静音切换加滑杆');
check(playerSrc.includes('lastVolumeRef') && playerSrc.includes('toggleMute'),
  '静音记住原音量恢复');
// 切版式清双色自定义回定版（captain 2026-12-17 方案 1）：
// setFullscreenLayout 版式真变时清全屏双色标记，桌面切样式
// 在 mergeDlStylePatch 清且覆盖项一并记双色防旧色串回。
check(playerSrc.includes('next !== coveredRef.current.layout')
  && playerSrc.includes('colorCustom: false,\n        highlightCustom: false,')
  && playerSrc.includes("'variant' in patch) {\n      coveredPatch.dlColor"),
  '切全屏版式/桌面样式清自定义双色回定版接线');
check(fsTsx.includes('p.toggleShuffle()') && fsTsx.includes("p.shuffle ? 'active'"), '全屏随机播放按钮同 shuffle 状态激活高亮');
check(fsTsx.includes('距−') && fsTsx.includes('距+'), '全屏顶栏有字距步进');
check(fsTsx.includes('letterSpacing: p.fullscreenLyricStyle.letterSpacing - 2')
  && fsTsx.includes('letterSpacing: p.fullscreenLyricStyle.letterSpacing + 2'), '全屏字距步进走全屏独立设置');
check(fsTsx.includes("'--fs-letter-spacing'"), '全屏注入字距变量');
check((css.match(/var\(--fs-letter-spacing/g) || []).length >= 8, '七版式字距变量多处生效（横排/竖排/卡拉OK/极简）');
check(/\.fs-vcol\s*\{[^}]*gap:\s*calc\(\.40em \+ var\(--fs-letter-spacing/.test(css), '640 原文字距.40em随字距设置');
check(fsTsx.includes('1.55 + spacingEm'), '竖排长句字号预算含640字距不裁切');
check(fsTsx.includes('fsVerticalScrollLayout({') && fsTsx.includes('fsH - 84 - 150 - fsH * 0.05 - 16')
  && fsTsx.includes('window.visualViewport?.height')
  && fsTsx.includes('Math.abs(p.fullscreenLyricOffset.y) * 2'),
  '竖琴整列扣顶栏底栏安全边距与偏移不裁上下端');
check(fsTsx.includes('1.7 + spacingEm'), '竖琴下一句字槽按真实1.70+字距不少算');
check(fsTsx.includes('vScroll.fontPx') && fsTsx.includes('fs-vscroll') && css.includes('.fs-vcol.lead.fs-vscroll') && css.includes('mask-image: linear-gradient(to bottom, transparent, #000 12%'), '竖琴滚动接线+上下渐隐');
check(/\.fs-vcol\.lead\.fs-vscroll\s*\{[^}]*padding:\s*0 \.75em[^}]*margin:\s*0 -\.75em/.test(css),
  '竖琴长句滚动列左右垫宽收月亮角标进裁剪框（角标在字盒右外.66em，旧列宽裁没）');
check(fsTsx.includes('Math.min(p.fullscreenLyricTranslationFontSize, vScroll.fontPx') && fsTsx.includes('vScroll.fontPx, fsVerticalFontPx(nextCount'), '竖琴译文下一句列不大于主列');
check(/\.fs-vertical\s*\{[^}]*max-height:\s*100%[^}]*box-sizing:\s*border-box/.test(css)
  && /\.fs-vcol\s*\{[^}]*max-height:\s*100%/.test(css), '竖琴列高封顶容器');
check(fsTsx.includes('PlayPauseButton') && pbTsx.includes('PlayPauseButton'), '全屏与播放条共用精致播放暂停按钮');
check(ppTsx.includes('icon-play') && ppTsx.includes('icon-pause'), '播放暂停双图标平滑切换');
check(/\.play-btn\s*\{[^}]*linear-gradient/.test(css) && css.includes('var(--fs-accent'), '播放钮渐变+主题色光晕');
// captain 定放大缩小保留：hover 放大/按下缩小/图标旋转
// 回弹都在。按钮左右移位根因是播放栏右侧音质/睡眠标签
// 文案变宽挤中间区重新居中，两钮定宽后右侧恒宽不移。
check(/\.play-btn:hover:not\(:disabled\)\s*\{[^}]*scale\(1\.08\)/.test(css), '播放钮 hover 放大保留');
check(/\.play-btn:active:not\(:disabled\)\s*\{[^}]*scale\(\.96\)/.test(css), '播放钮按下缩小保留');
check(/\.pb-quality-btn\s*\{[^}]*width:\s*98px/.test(css) && pbTsx.includes('pb-quality-btn'), '播放栏音质标签定宽不挤中间按钮');
check(/\.pb-sleep-btn\s*\{[^}]*width:\s*68px/.test(css) && pbTsx.includes('pb-sleep-btn'), '播放栏睡眠标签定宽不挤中间按钮');
check(pbTsx.includes("p.shuffle ? 'active'"), '播放条随机激活高亮同步');

// 全屏播放列表入口（captain 追加）：顶栏 ☰ 与播放栏共用
// QueuePanel 同一队列，当前歌高亮、点歌 playAt 跳转；
// 面板挂顶栏层（z70>歌词 z2）向下展开，overlay 挡穿透；
// 与其它顶栏菜单互斥，隐藏组件/收起全屏关面板。
const qpTsx = readFileSync('src/components/QueuePanel.tsx', 'utf8');
check(fsTsx.includes('QueuePanel') && pbTsx.includes('QueuePanel'), '全屏与播放栏共用播放列表面板组件');
check(fsTsx.includes('aria-label="播放列表"') && fsTsx.includes('☰'), '全屏顶栏有 ☰ 播放列表入口');
check(fsTsx.includes('queue={p.queue} index={p.index}') && fsTsx.includes('onPick={(i) => void p.playAt(i)}'),
  '全屏队列同播放栏队列、点歌 playAt 跳转');
check(qpTsx.includes('song-vinyl pb-queue-vinyl') && qpTsx.includes("i === index ? 'active'"), '队列当前歌黑胶高亮');
check(qpTsx.includes('onClose(); onPick(i)'), '点歌先关面板再跳转');
check(fsTsx.includes('overlayClassName="fs-layout-overlay"'), '全屏队列 overlay 挡点击不穿透歌词');
check(/\.fullscreen \.fs-queue-panel\s*\{[^}]*top:\s*calc\(100% \+ 8px\)/.test(css), '全屏队列面板顶栏向下展开');
const queueZ = zOf(/\.fullscreen \.fs-queue-panel\s*\{[^}]*z-index:\s*(\d+)/);
check(topZ > lyricsZ && queueZ > 61, `全屏队列面板在顶栏层(${topZ})内 z${queueZ} 高于 overlay 不被歌词盖`);
check(fsTsx.includes('setQueueOpen(false); };') || fsTsx.includes('setBgOpen(false); setQueueOpen(false);'),
  '队列与其它顶栏菜单互斥（closeMenus 关队列）');
check(/closeMenus\(\);[\s\S]*?\}, \[p\.fullscreen\]\)/.test(fsTsx)
  && /const closeMenus = \(keepMore = false\) => \{[^}]*setQueueOpen\(false\);/.test(fsTsx),
  '收起/打开全屏重置队列面板不悬空（closeMenus 全关含队列）');

// 循环图标全换 SVG + 播放三角光学居中（captain 两项）：
// 全屏/播放条/桌面工具条无循环 emoji，三模式图标齐全，
// 激活高亮；三角 path 重心右移且无 translateX 叠加偏移。
const dlTsx = readFileSync('src/components/DesktopLyric.tsx', 'utf8');
check(!fsTsx.includes('🔂') && !fsTsx.includes('🔁') && !pbTsx.includes('🔂') && !pbTsx.includes('🔁'), '全屏与播放条无循环 emoji');
check(ppTsx.includes('export function RepeatIcon') && ppTsx.includes("mode === 'off'") && ppTsx.includes("mode === 'one'"), '三循环模式精致 SVG 图标');
check(fsTsx.includes('<RepeatIcon mode={p.repeat} />') && pbTsx.includes('<RepeatIcon mode={p.repeat} />'), '全屏与播放条共用循环图标');
check(fsTsx.includes("p.repeat !== 'off' ? 'active'") && pbTsx.includes("p.repeat !== 'off' ? 'active'"), '循环激活主题高亮');
check(dlTsx.includes('<IconRepeat mode={update?.repeat} />') && dlTsx.includes('M10.6 9.6 12.4 8.3v7.4'), '桌面工具条循环图标同步换新单曲带 1');
check(ppTsx.includes('M9 5.3v13.4'), '播放三角光学居中 path');
check(!css.includes('translateX(1.5px)'), '播放三角无叠加偏移与暂停同心');

// 滚动条隐藏+歌词居中+背景透明度（captain 三项）。
check(/\.fs-lyrics\s*\{[^}]*scrollbar-width:\s*none/.test(css), '歌词列滚动条隐藏 scrollbar-width none');
check(css.includes('.fs-lyrics::-webkit-scrollbar { display: none; }'), '歌词列 webkit 滚动条隐藏');
check(!css.includes('scrollbar-width: thin'), '无细滚动条残留');
check(/\.fs-lyrics\s*\{[^}]*text-align:\s*center/.test(css), '歌词列居中');
check(/\.lyric-line \.fs-smooth-inner\s*\{[^}]*margin-left:\s*calc\(var\(--fs-letter-spacing/.test(css), '居中字距补偿填充不偏');
check(normalizeFsOpacity(undefined) === 100, '透明度缺失默认 100');
check(normalizeFsOpacity('') === 100, '透明度空串默认 100');
check(normalizeFsOpacity('60') === 60, '透明度存值读回');
check(normalizeFsOpacity(0) === 0, '透明度可全透 0');
check(normalizeFsOpacity(5) === 5, '透明度低值不钳');
check(normalizeFsOpacity(-5) === 0, '透明度钳下限 0');
check(normalizeFsOpacity(150) === 100, '透明度钳上限 100');
check(normalizeFsOpacity('abc') === 100, '透明度非法回默认');
check(fsTsx.includes('fs-bg-layer') && fsTsx.includes('p.fullscreenOpacity / 100'), '背景拆独立层按透明度透');
// captain 2026-12-28 实报新版式透明度不管用：樱雨漫天/深空掠影
// 底是画布自铺不透明层、盖住背景层，须把滑杆值传进画布自乘；
// 樱雨背景层改透明防双层叠色。潮汐/电影片尾等主底在背景层本就生效。
const scatterPetalsTsx = readFileSync('src/components/newlayouts/ScatterPetals.tsx', 'utf8');
check(scatterPetalsTsx.includes('bgOpacity: number') && scatterPetalsTsx.includes('drawPetalsBg(cover, bgAlpha)')
  && scatterPetalsTsx.includes('ctx.globalAlpha = 0.5 * alpha'), '樱雨漫天画布底乘背景透明度（模糊层也乘）');
check(fsTsx.includes("layout === 'sakurarain' ? 'transparent'"), '樱雨漫天背景层透明不双层叠色');
const perspLibTs = readFileSync('src/lib/perspective.ts', 'utf8');
check(perspLibTs.includes('bgOpacity?: number') && perspLibTs.includes('ctx.globalAlpha = 0.22 * bgAlpha')
  && perspLibTs.includes('ctx.globalAlpha = 0.55 * bgAlpha') && perspLibTs.includes('rgba(2,4,10,${(0.38 * bgAlpha).toFixed(3)})'), '深空掠影星空图压暗五成半且乘背景透明度（自定义先压深色罩再滤色融合）');
check((fsTsx.match(/bgOpacity=\{p\.fullscreenOpacity \/ 100\}/g) ?? []).length === 2, '透明度滑杆值传樱雨+新版式两处');
check(fsTsx.includes('setFullscreenOpacity') && fsTsx.includes('背景透明度'), '顶栏透明度滑杆入口');
check(fsTsx.includes('min={0} max={100}'), '透明度滑杆 0–100');
// 透桌面：主窗透明 + body 透明 + .app 不透明 + 全屏根层透明藏主界面
const tauriConf = readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8');
check(JSON.parse(tauriConf).app.windows[0].transparent === true, '主窗口 transparent:true');
check(/body \{[^}]*background: transparent/.test(css), 'body 透明');
check(/\.app \{[^}]*background: #10121c/.test(css), '主界面根层不透明普通页不变');
check(css.includes('.app-fs { background: transparent; }'), '全屏根层透明透桌面');
check(css.includes('.app-fs > .sidebar, .app-fs > .main, .app-fs > .playerbar { visibility: hidden; }'), '全屏藏主界面');
// 控件手动隐藏：不要主动隐藏（静止不淡出），点按钮才隐藏
check(normalizeFsAutoHide(undefined) === false, '自动隐藏默认关');
check(normalizeFsAutoHide('0') === false, '自动隐藏存 0 关');
check(normalizeFsAutoHide('1') === true, '自动隐藏旧存档兼容读回');
check(fsTsx.includes('隐藏组件') && fsTsx.includes('显示组件') && fsTsx.includes('chromeHidden'), '手动隐藏组件按钮+边缘恢复入口');
check(!fsTsx.includes('wakeChrome') && !fsTsx.includes('setFullscreenAutoHide'), '无静止自动淡出逻辑');
check(css.includes('.fullscreen.chrome-hidden .fs-chrome { opacity: 0; pointer-events: none; }'), '隐藏控件不吃点击');
check(css.includes('.fs-chrome-restore'), '显示组件恢复入口样式');

// 窗口按钮手动切无边框铺满全屏（captain 批准预览，不走真全屏
// hide/show）：进歌词页不强制全屏 + Esc 退出 + 能力权限
const playerTsx = readFileSync(new URL('../src/lib/player.tsx', import.meta.url), 'utf8');
check(!playerTsx.includes('getCurrentWindow().setFullscreen(v)'), '进歌词页不强制真全屏');
check(playerTsx.includes('toggleWindowFullscreen') && !playerTsx.includes('win.setFullscreen('), '窗口按钮手动切换无边框铺满全屏');
check(fsTsx.includes('toggleWindowFullscreen') && fsTsx.includes('窗口'), '顶栏窗口调节按钮');
// 歌词居中屏幕：三列等宽侧栏+占位列，封面不挤偏
check(css.includes('grid-template-columns: minmax(220px, 340px) minmax(0, 1fr) minmax(220px, 340px)'), '歌词列三列居中布局');
check((fsTsx.match(/fs-body-spacer/g) || []).length >= 2, '唱片/竖排占位列居中（雾里看花已删）');
// 可读性：未唱行提亮加粗、当前行更亮，不用阴影
check(css.includes('color: var(--fs-body, #4da3ff); font-weight: 600'), '未唱行定版色加粗');
check(css.includes('.lyric-line.active { color: var(--fs-body, #4da3ff); font-weight: 700; }'), '当前行定版色更粗');
check(css.includes('.fs-smooth.active .fs-smooth-base { opacity: .96; }'), '填充底层不发淡');
check(playerTsx.includes("e.key === 'Escape' && state.fullscreen"), 'Esc 退出全屏恢复窗口');
const caps = readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8');
check(caps.includes('core:window:allow-set-fullscreen'), '能力权限 allow-set-fullscreen');
check(/\.fullscreen \{[^}]*position: fixed; inset: 0;[^}]*overflow: hidden/.test(css), '全屏层铺满且溢出隐藏律动条不溢出');

// 透明装饰+纯素+歌词位置+无框+恢复按钮自动隐藏（captain 定版）
check(FS_DECORS.length === 9 && FS_DEFAULT_DECOR === 'plain', '装饰九版含纯素默认纯素（极光幕已删，雨丝气泡星轨已加）');
check(['rain', 'bubble', 'startrail'].every((id) => FS_DECORS.some((d) => d.id === id)), '雨丝/气泡/星轨123在装饰菜单');
for (const [id, label] of Object.entries({ plain: '素心', ripple: '水月镜花', snow: '雪落无声', firefly: '萤火之森', sakura: '樱吹雪', galaxy: '星河滚烫', rain: '细雨如丝', bubble: '浮光掠影', startrail: '星轨漫游' })) {
  check(FS_DECORS.find((d) => d.id === id)?.label === label, `装饰 ${id} 诗意名 ${label}`);
}
check(!FS_DECORS.some((d) => ['snowflake', 'dandelion'].includes(d.id)), '雪花结晶/蒲公英不留');
for (const d of FS_DECORS) check(normalizeFsDecor(d.id) === d.id, `装饰 ${d.id} 合法`);
check(normalizeFsDecor('nope') === 'plain' && normalizeFsDecor(undefined) === 'plain', '装饰非法回纯素');
check(normalizeFsLyricOffset(undefined, 'x') === 0 && normalizeFsLyricOffset('40', 'x') === 40, '歌词偏移默认0存值读回');
check(normalizeFsLyricOffset(9999, 'x') === FS_LYRIC_OFFSET_X_MAX && normalizeFsLyricOffset(-9999, 'y') === -FS_LYRIC_OFFSET_Y_MAX, '歌词偏移存值上限钳制');
check(FS_LYRIC_OFFSET_X_MAX >= 960 && FS_LYRIC_OFFSET_Y_MAX >= 540, '歌词偏移上限够1920x1080移到边缘');
check(clampFsLyricOffset(9999, -9999, 1920, 1080).x === 960 && clampFsLyricOffset(9999, -9999, 1920, 1080).y === -540, '歌词偏移按窗口半宽半高钳到边缘');
check(clampFsLyricOffset(480, 320, 1920, 1080).x === 480 && clampFsLyricOffset(-700, 500, 1920, 1080).x === -700, '歌词偏移旧范围外新范围内不误钳');
check(clampFsLyricOffset(9999, 9999, 0, 0).x === FS_LYRIC_OFFSET_X_MAX, '窗口尺寸未知只钳存值上限');
check(css.includes('clamp(-50vw, var(--fs-lyric-x') && css.includes('clamp(-50vh, var(--fs-lyric-y'), '歌词偏移CSS钳到窗口边缘不越界');
check(fsTsx.includes('FullscreenDecor') && fsTsx.includes('装饰') && fsTsx.includes('FS_DECORS.map'), '顶栏装饰菜单切换');
check(fsTsx.includes('toggleFsDecor(effectiveDecor, d.id)') && fsTsx.includes('aria-pressed'), '装饰菜单多选勾选不关菜单');
check(JSON.stringify(normalizeFsDecors('snow')) === '["snow"]', '装饰旧单选迁移多选集');
check(JSON.stringify(normalizeFsDecors('firefly,snow,snow,aurora,nope,plain')) === '["snow","firefly"]', '装饰多选去重剔非法极光按菜单序');
check(normalizeFsDecors('plain').length === 0 && normalizeFsDecors(undefined).length === 0, '素心/空值为空集');
check(serializeFsDecors(['firefly', 'snow']) === 'snow,firefly' && serializeFsDecors([]) === 'plain', '装饰多选序列化逗号串空集存plain');
check(JSON.stringify(toggleFsDecor(['snow'], 'firefly')) === '["snow","firefly"]' && JSON.stringify(toggleFsDecor(['snow', 'firefly'], 'snow')) === '["firefly"]' && toggleFsDecor(['snow'], 'plain').length === 0, '装饰勾选增删素心清空');
check(fsTsx.includes('位置') && fsTsx.includes('setFullscreenLyricOffset') && fsTsx.includes('重置居中'), '顶栏位置步进+重置');
check(fsTsx.includes("'--fs-lyric-x'") && css.includes('clamp(-50vw, var(--fs-lyric-x'), '歌词偏移变量七版式生效');
check(fsTsx.includes('data-tauri-drag-region'), '无框顶栏拖窗区');
check(playerTsx.includes("invoke('set_main_decorations'"), 'Rust命令去边框重试');
check(playerTsx.includes('await applyDecorations(false)'), '真全屏切换后重申无框');
check(!css.includes('rgba(0,0,0,.48)') && css.includes('-webkit-text-stroke: 0;'), '89定版别描黑纯白粗字无暗衬底');
check(caps.includes('core:window:allow-set-decorations'), '能力权限 allow-set-decorations');
check(fsTsx.includes('wakeRestore') && fsTsx.includes('restoreVisible'), '显示组件按钮静止淡出鼠标唤醒');
check(css.includes('.fs-chrome-restore.faded { opacity: 0; pointer-events: none; }'), '恢复按钮淡出不吃点击');
const decorTsx = readFileSync('src/lib/decorDraw.ts', 'utf8'); // 真版绘制抽共用 lib，全屏与海报同一份
const decorComp = readFileSync('src/components/FullscreenDecor.tsx', 'utf8');
check(decorComp.includes('!decor.length') && decorComp.includes('return null'), '素心空集无装饰直接看桌面');
check(normalizeFsDecor('aurora') === 'plain', '极光幕旧设置迁移纯素');
check(!FS_DECORS.some((d) => d.id === 'aurora'), '极光幕已从装饰菜单删除');
for (const id of ['ripple', 'snow', 'firefly', 'sakura', 'galaxy', 'rain', 'bubble', 'startrail']) {
  check(decorTsx.includes(`this.decor.includes('${id}')`), `装饰 ${id} canvas 多选叠加实现`);
}
check(decorComp.includes('document.hidden'), '装饰隐藏停省性能');
// 星轨 624 去尾真质感（captain 批准）：6 条极淡轨道线、
// 150 真星小核+极短柔光全体同一角速度慢转，无拖尾。
check(decorTsx.includes('const ROT = 0.021') && decorTsx.includes('[0.14, 0.22, 0.31, 0.40, 0.50, 0.60]')
  && decorTsx.includes('cap(150, 225)') && decorTsx.includes('cap(260, 390)')
  && !decorTsx.includes('ang - 0.045'), '星轨624轨道线真星慢转去尾');
// 星轨不要月亮（captain 定）：满月绘制删净，星轨慢转保留。
check(!decorTsx.includes('242,242,232') && !decorTsx.includes('240,240,225'), '星轨月亮已删');
// 235 萤火之森去底三层：底部三层波浪雾带删净，萤火光晕保留。
check(!decorTsx.includes('90,200,220') && !decorTsx.includes('120,230,190') && !decorTsx.includes('const bands'), '235萤火底三层波浪带已删');
check(decorTsx.includes("glow(ctx, x, y, f.s * 9, '255,224,140'"), '235萤火光晕保留');
check(!css.includes('rgba(8,10,20'), '歌词周围无暗色衬底纯透明');
check(decorTsx.includes('cap(200, 300)') && decorTsx.includes('cap(110, 170)') && decorTsx.includes('cap(20, 30)'), '装饰真版粒子封顶+密度缩放');
// 水面层压到八成半以下（captain 实报落花水面太高异色切画面）：
// 落花化蝶落点/涟漪与水月镜花装饰渐变/涟漪中心同下移。
const fallFlowerTsx = readFileSync('src/components/newlayouts/FallFlower.tsx', 'utf8');
check(fallFlowerTsx.includes('const waterLineY = H * 0.86')
  && fallFlowerTsx.includes('Ease.lerp(baseY, waterLineY')
  && fallFlowerTsx.includes('drawWaterRipple(ctx, minDim, dropX, waterLineY'),
  '落花水面0.86H落点涟漪跟水面');
check(decorTsx.includes('createLinearGradient(0, h * 0.85, 0, h)')
  && decorTsx.includes('const cy = h * (0.905 + (k % 2) * 0.04)'),
  '水月镜花水面0.85H涟漪中心下移');

// 主题色跟随改色（captain 实报一直粉）：默认樱粉、只改正文
// 跟正文、改高亮跟高亮、恢复默认回樱粉；律动不写死粉。
check(fsThemeAccent('scatter', storedDef, noCustom) === '#7cc4ff', '漫天星词主题色原版冰蓝');
check(fsThemeAccent('sakurarain', storedDef, noCustom) === '#f2b8c6', '樱雨漫天主题色柔樱粉');
check(normalizeFsLayout('petals') === 'minimal', '删落樱缤纷旧引用回退素心如简');
check(fsThemeAccent('karaoke', storedDef, noCustom) === '#f5b95f', '卡拉OK主题色默认电影金');
check(fsThemeAccent('vertical', storedDef, noCustom) === '#00a8ff', '竖排主题色默认冰蓝');
check(fsThemeAccent('scatter', storedDef, { body: true, highlight: false }) === '#ffffff', '只改正文白色主题跟白色不粉');
check(fsThemeAccent('scatter', { color: '#ffffff', highlightColor: '#69db7c' }, { body: true, highlight: true }) === '#69db7c', '改高亮主题跟高亮');
check(fsTsx.includes("'--fs-accent': palette.theme"), '全屏主题变量走 fsThemeAccent');
check(!fsTsx.includes('hsl(${330'), '律动条不写死粉色相');
check(fsTsx.includes('palette.theme'), '律动条跟主题色');
check(pbTsx.includes("'--fs-accent': 'var(--app-accent") && !pbTsx.includes('fsThemeAccent'), '播放栏跟主界面主题不跟全屏高亮色（captain实报换主题还是粉）');
check(css.includes('功能按钮去高亮') && css.includes('.pb-controls .icon-btn.active, .pb-right .icon-btn.active {\n  color: #fff;'), '播放栏功能按钮去彩色高亮中性白字');
// 主窗恒无框自绘顶栏融入主题（captain 定）：开关桌面歌词后
// 与焦点回来都无条件重申无框，退出歌词页不恢复边框。
check((playerTsx.match(/void applyDecorations\(false\)/g) || []).length >= 2
  && !playerTsx.includes('applyDecorations(!v)'),
  '桌面歌词开关后与焦点回来重申无框');
check(playerTsx.includes("window.addEventListener('focus', onFocus)"), '焦点事件重申无框');


check(css.includes('.icon-btn.active::after { display: none; }'), '激活态无下划点无彩色高亮靠加粗中性底辨认');
// 全屏歌词字号缩放：默认 100 定版、钳 60–160、非法回默认；
// 七版式歌词字号乘 --fs-font-scale，译文独立不跟；顶栏
// A−/A+ 与设置页滑杆同步；窄窗顶栏按钮分档缩小不溢出。
check(normalizeFsFontScale(undefined) === 100 && normalizeFsFontScale('x') === 100, '字号缩放缺失/非法回 100');
check(normalizeFsFontScale(130) === 130 && normalizeFsFontScale('80') === 80, '字号缩放保留');
check(normalizeFsFontScale(10) === FS_FONT_SCALE_MIN && normalizeFsFontScale(999) === FS_FONT_SCALE_MAX, '字号缩放钳 60–160');
check(fsTsx.includes("'--fs-font-scale': String(p.fullscreenLyricFontScale / 100)"), '全屏注入字号缩放变量');
check((css.match(/var\(--fs-font-scale, 1\)/g) || []).length >= 9, '七版式歌词字号都乘缩放系数');
check(css.includes('calc(24px * var(--fs-font-scale, 1))'), '氛围/粒子/唱片行字号缩放');
check(css.includes('calc(clamp(38px, 6vw, 68px) * var(--fs-font-scale, 1))'), '双行大字缩放');
check(css.includes('calc(clamp(20px, 2.3vw, 29px) * var(--fs-font-scale, 1))'), '电影片尾谢幕小字缩放');
check(fsTsx.includes('fs-film-track') && fsTsx.includes('creditPos') && css.includes('.fs-film-track'), '电影片尾整表连续上滚不突然消失出现');
check(!fsTsx.includes('fs-film-credit right') && !css.includes('.fs-film-credit.right'), '电影片尾右上角专辑小字幕已去掉');
check(css.includes('calc(32px * var(--fs-font-scale, 1))'), '极简当前行缩放');
check(fsTsx.includes('50 * p.fullscreenLyricFontScale / 100'), '竖排主列字号缩放');
check(css.includes('.lyric-sub { font-size: var(--fs-translation-size, 16px);'), '译文字号独立不跟缩放');
check(fsTsx.includes('A−') && fsTsx.includes('A+') && fsTsx.includes('setFullscreenLyricFontScale(p.fullscreenLyricFontScale - 10)'), '顶栏字号步进');
check(playerTsx.includes('fullscreen_lyric_font_scale'), '字号缩放存设置表');
check(css.includes('@media (max-width: 1520px)') && css.includes('@media (max-width: 1240px)')
  && css.includes('@media (max-width: 980px)'), '顶栏窄窗分档缩小');
check(css.includes('.fs-top .icon-btn.sm { font-size: 10.5px'), '极窄顶栏按钮字号缩小');
check(css.includes('.fs-top .icon-btn { white-space: nowrap; flex-shrink: 0; }'), '顶栏按钮文字不挤压换行');
check(css.includes('@media (max-width: 860px)') && css.includes('flex-wrap: wrap'), '极窄顶栏换行不裁按钮');

// 172/181 新版式（captain 定）：菜单可切换、渲染分支、
// 气泡关键字圈挑最戳人字、歌名歌手专辑顶部。
check(fsTsx.includes("layout === 'wordsea'") && css.includes('.fs-wordsea-wall'), '172字海漫游实现');
check(!/\.fs-wordsea-center \{[^}]*background/.test(css), '172字海漫游中央无黑框底色');
check(!fsTsx.includes("layout === 'lightriver'") && !css.includes('.fs-lightriver'), '光河逐字渲染分支与专用CSS已删');
check(fsTsx.includes("layout === 'bubble'") && css.includes('.fs-bubble-avatar') && css.includes('.fs-bubble-time'), '568聊天气泡群唱实现');
check(fsTsx.includes('fsStressedChar(line)') && fsTsx.includes('fsBubbleSide(i, line.start)') && fsTsx.includes('fsBubbleTimeLabel(line.start)'), '气泡重音字头像+左右随机+旁标时间');
check(fsTsx.includes('专辑《${albumName}》') && fsTsx.includes("const albumName = song.album?.trim() ?? '';"), '气泡版式顶部歌名歌手专辑');
check(!fsTsx.includes('专辑《{song.album}》') && !fsTsx.includes('{song.artist} · {song.album}'), '专辑为空不显空书名号/尾随分隔点');
check(fsKeywordChar('风把故事吹向远方') === '风', '关键字风');
check(fsKeywordChar('我们在歌声里相遇') === '遇', '关键字遇');
check(fsKeywordChar('把这一刻轻轻收藏') === '藏', '关键字藏');
check(fsKeywordChar('') === '♪' && fsKeywordChar('，。') === '♪', '关键字空句回音符');
check(fsKeywordChar('abcdef') === 'd', '关键字无情感字取中间');
// 其他语言关键词突出整词不只一个字母（captain 2026-12-28）。
check(fsKeywordUnit('you know I love you') === 'know', '英文关键词突出整词');
check(fsKeywordUnit('风把故事吹向远方') === '风' && fsKeywordUnit('') === '♪', '中文关键词仍一字空句音符');
check(fsTsx.includes('fsKeywordUnit(line.text)') && fsTsx.includes('lyricTextUnits(line.text)'), '漫天星词整词放大接线');
check(fsTsx.includes('badge: state ===') && fsTsx.includes('{c.badge &&'), '竖琴整词一起亮角标只挂首字');
check(fsBubbleSide(3, 72000) === fsBubbleSide(3, 72000), '气泡左右随机同句稳定不跳');
check(new Set(Array.from({length:20},(_,i)=>fsBubbleSide(i,i*5000))).size===2, '气泡左右都有');
check(fsBubbleTimeLabel(72000)==='01:12' && fsBubbleTimeLabel(0)==='00:00', '气泡旁标mm:ss');
check(fsStressedChar({text:'浮生若梦',start:0,end:2000,words:[{start:0,end:300,text:'浮'},{start:300,end:600,text:'生'},{start:600,end:900,text:'若'},{start:900,end:2000,text:'梦'}]})==='梦', '头像重音字唱得最久');
check(css.includes('.fs-tilt-reflection') && fsTsx.includes('pos === mirrorLines.length - 1'), '镜面最下行倒影（共用倒影CSS保留）');
check(normalizeFsLayout('wordsea') === 'wordsea'
  && normalizeFsLayout('bubble') === 'bubble'
  && normalizeFsLayout('tiltmirror') === 'tiltmirror' && normalizeFsLayout('scatter') === 'scatter', '新版式存设置/歌曲记忆合法');
check(!fsTsx.includes("layout === 'tilt'") && !css.includes('.fs-tilt-plane') && !css.includes('rotateY(-32deg)'), '侧倾时光渲染分支与专用CSS已删');
check(FS_LAYOUTS.find((l) => l.id === 'tiltmirror')?.label === '镜面时光', '268版式诗意名镜面时光');
check(FS_LAYOUTS.find((l) => l.id === 'scatter')?.label === '漫天星词', '284版式诗意名漫天星词');
check(fsTsx.includes('ScatterPetals') && fsTsx.includes("layout === 'sakurarain'") && fsTsx.includes("coverBg={p.coverBgOn('sakurarain')}") && fsTsx.includes('function ScatterLine') && fsTsx.includes("layout === 'scatter'"), '原漫天星词留下+樱雨漫天花瓣聚散独立版式');
check(FS_LAYOUTS.find((l) => l.id === 'sakurarain')?.label === '樱雨漫天' && normalizeFsLayout('sakurarain') === 'sakurarain', '樱雨漫天注册合法');
check(JSON.stringify(fsScatterPos(3)) === JSON.stringify(fsScatterPos(3)), '284随机位置同句种子稳定不跳');
check([0,1,2,3,4,5].every((i) => { const q = fsScatterPos(i); return q.x >= 4 && q.x <= 56 && q.y >= 14 && q.y <= 68; }), '284随机位置在中间区域范围且避开悬浮顶栏');
check(new Set([0,1,2,3,4,5,6,7].map((i) => fsScatterPos(i).x.toFixed(2))).size > 6, '284不同句位置真随机分散');
check(fsTsx.includes("layout === 'tiltmirror'") && css.includes('.fs-tiltmirror-plane') && css.includes('perspective(1500px) rotateY(32deg) scale(.6667)') && css.includes('.fs-square-cover'), '268镜面时光镜像透视+方形封面实现');
check(!/\.fs-tiltmirror-plane \{[^}]*rotate\(3deg\)/.test(css) && css.includes('.fs-tiltmirror .fs-tilt-text'), '镜面时光歌词水平拉直无整块倾斜+长句换行不溢出');
check(css.includes('clamp(28.5px, 3.75vw, 46.5px)') && css.includes('width: min(1020px, 126%)') && css.includes('-webkit-font-smoothing: antialiased'), '575镜面内嵌32°+1.5倍超采样质感（视觉字号平面限宽不变）');

// 透视四版安全边距（captain 2026-12-15 实测字上下被挤出画面）：
// 纵向跨度压缩+投影软限位扣字半宽+字号封顶，深空横向飞出不拦。
const perspTsx = readFileSync('src/lib/perspective.ts', 'utf8');
const perspComp = readFileSync('src/components/newlayouts/PerspectiveLayout.tsx', 'utf8');
check(perspTsx.includes('export function softLimit') && perspTsx.includes('Math.tanh(over)'), '透视软限位保序不堆边');
check(perspTsx.includes('softLimit(it.y, H / 2, H / 2 - halfH - it.edgeMargin)'), '透视纵向扣字半高+留边限位不出上下边');
check(perspTsx.includes('MODE === 0 ? it.x') && perspTsx.includes('softLimit(it.x, W / 2, W / 2 - halfW - it.edgeMargin)'), '透视横向限位且深空飞出不拦');
check(perspTsx.includes('Math.min(H * 0.20,'), '透视字号封顶不撑爆画面');
// 暮光旋升当前句没唱完字淡出（captain 2026-12-15 实测，
// 长句末字最明显）：淡出锚末字结束、暮光透明度与压扁抬下限。
check(perspTsx.includes('Math.max(endMs, lastCellEndMs)')
  && perspTsx.includes('perspectiveLineFade(pl.startMs, pl.endMs, pl.lastCellEndMs, p.tMs)'),
  '透视句淡出不早于末字结束');
check(!perspTsx.includes('MODE === 2') && !perspTsx.includes('mode === 2'),
  '暮光旋升 mode 2 已删透视只剩深空/潮汐');
check(perspComp.includes('drawPerspectiveScene') && perspTsx.includes('export function drawPerspectiveScene'), '透视绘制抽共用lib全屏使用');
// 透视极端长句（captain 定修法）：36em 内原平方根缓缩+6px
// 留边一字不动，超过线性狠缩+留边涨到基准边 4.5%。
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/perspective.ts',
  '--outDir', path.join(os.tmpdir(), 'perspective-out'),
  '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const { perspectiveFitScale, perspectiveEdgeMarginPx, resolvePerspectiveOverlaps, perspectiveEmphasis, perspectiveEmphasisMotion, perspectiveSlotBlend, perspectiveInterpolatedTimeMs, perspectiveCharAlpha, perspectiveSquishX, perspectiveSmoothDisp, perspectiveSungBlend, perspectiveSeparationWeight, perspectiveSlotFade, tideFitScale, tideShatterPhase, tideParticleCount, tideParticleParams, deepPowderPhase, deepParticleCount, deepParticleParams, softLimit } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'perspective-out', 'perspective.js')).href);
check(perspectiveFitScale(10) === 1 && perspectiveFitScale(22) === 1, '透视正常句不缩');
check(Math.abs(perspectiveFitScale(30) - Math.sqrt(22 / 30)) < 1e-9
  && Math.abs(perspectiveFitScale(36) - Math.sqrt(22 / 36)) < 1e-9, '透视36em内原平方根缓缩不变');
check(perspectiveFitScale(60) < Math.sqrt(22 / 60) - 0.1
  && perspectiveFitScale(100) < Math.sqrt(22 / 100) - 0.15, '透视极端长句缩得比旧平方根狠');
check(perspectiveFitScale(10000) === 0.18, '透视超极端封底0.18不丢字');
let prevFit = 1;
for (const em of [22, 30, 36, 44, 60, 80, 120, 200]) {
  const f = perspectiveFitScale(em);
  check(f <= prevFit && f > 0, `透视fit单调不增 em=${em}`);
  prevFit = f;
}
check(perspectiveEdgeMarginPx(20, 1080) === 6 && perspectiveEdgeMarginPx(36, 1080) === 6, '透视正常句留边6px不变');
check(perspectiveEdgeMarginPx(68, 1080) > 20 && Math.abs(perspectiveEdgeMarginPx(100, 1080) - 1080 * 0.045) < 1e-9
  && perspectiveEdgeMarginPx(300, 1080) === perspectiveEdgeMarginPx(100, 1080), '透视极长句留边涨到4.5%封顶');
check(perspTsx.includes('perspectiveEdgeMarginPx(effectiveEm, ref)') && perspTsx.includes('extraMargin'), '透视留边接线含保留区额外边');
check(Math.abs(perspectiveCharAlpha(0, false, false, 0.71, 1) - 0.71 * 0.55 * 0.55) < 1e-9
  && perspectiveSquishX(0, Math.PI / 2) === 0.18, '深空透明度/压扁原版');
check(perspectiveEmphasis(1000, 1000, 1600) === 0
  && perspectiveEmphasis(1300, 1000, 1600) === 1
  && perspectiveEmphasis(1600, 1000, 1600) === 0
  && perspectiveEmphasis(1060, 1000, 1600) > 0 && perspectiveEmphasis(1060, 1000, 1600) < 1,
  '深空当前字强调120ms平滑进出不瞬跳');
// captain 2026-12-17 定四版当前字只要高亮不要抖动
// （暮光/星团先定，潮汐/深空追加）：形变分量（放大/
// 转正）四版恒0，强调全120ms平滑不瞬切色。
check([0, 1, 2, 3].every((m) => perspectiveEmphasisMotion(m, 1) === 0
  && perspectiveEmphasisMotion(m, 0.5) === 0),
  '透视四版当前字形变恒0只高亮不放大不转正');
check(perspTsx.includes('(1 + 0.35 * motionEmph)')
  && perspTsx.includes('const rotY = ry * (1 - motionEmph)')
  && perspTsx.includes('const rotY = it.ry * (1 - motionEmph)')
  && perspTsx.includes('const emph = slot === 1'),
  '透视四版字号朝向不吃强调且强调全平滑接线');
// 句切换连续性（captain 报暮光星团修了还是乱抖）：
// 上一句分层/淡出从切换时刻起算，切换帧与当前句
// 连续不瞬跳；压暗随分层进度渐入渐出；分离位移
// 四版全平滑、权重连续；唱完透明度基数渐变。
check(perspectiveSlotBlend(0, 10000, 10000).zPush === 0
  && perspectiveSlotBlend(0, 10000, 10000).alphaScale === 1
  && perspectiveSlotFade(0, 1, 10000, 10000) === 1
  && perspectiveSlotFade(0, 1, 10520, 10000) === 0,
  '上一句分层淡出切换时刻连续渐退不瞬跳');
// captain 2026-12-17 指星团/暮光上一句没消失下一句
// 就出来：上一句 300ms 退净、下一句只提前 150ms 露头，
// 句长 1000ms 时三句绝不同屏；入场曲线 slot2/slot1
// 共用，开唱时刻翻转连续。
check(perspectiveSlotFade(0, 1, 10300, 10000, 9000) === 0
  && perspectiveSlotFade(2, 1, 10849, 11000) === 0
  && perspectiveSlotFade(2, 1, 11000, 11000) === perspectiveSlotFade(1, 1, 11000, 11000)
  && perspectiveSlotFade(1, 1, 11200, 11000) === 1
  && perspectiveSlotFade(0, 1, 10000, 10000, 9900) < 1,
  '上一句300ms退净下一句提前150ms才露头三句不同屏');
// 潮汐 v5（captain 2026-12-26 批准）：逐字唱完即碎、
// 长句间距保底，只 mode 3。
check(tideShatterPhase(1000, 1000, 1600).state === 'glyph'
  && tideShatterPhase(1509, 1000, 1600).state === 'glyph'
  && tideShatterPhase(1510, 1000, 1600).state === 'core'
  && Math.abs(tideShatterPhase(1555, 1000, 1600).k - 0.5) < 1e-9
  && tideShatterPhase(1600, 1000, 1600).state === 'burst'
  && tideShatterPhase(1600, 1000, 1600).ageSec === 0
  && tideShatterPhase(3049, 1000, 1600).state === 'burst'
  && tideShatterPhase(3050, 1000, 1600).state === 'gone',
  '潮汐逐字碎时机：唱完前90ms星核、唱完即碎、1.45s后消失');
check(tideShatterPhase(1000, 1000, 1080).state === 'glyph'
  && tideShatterPhase(1040, 1000, 1080).state === 'core',
  '潮汐短字星核窗口封顶半个字时长不整字发亮');
check(tideParticleCount(1) === 115 && tideParticleCount(20) === 115
  && tideParticleCount(40) === 65 && tideParticleCount(1000) === 24
  && tideParticleCount(40) * 40 <= 2600,
  '潮汐粒子每字115颗快速连唱总量封顶2600保底24');
{
  let bright = 0; let ok = true; let deterministic = true;
  for (let k = 0; k < 1150; k++) {
    const p = tideParticleParams(3, 5, k);
    const q = tideParticleParams(3, 5, k);
    if (JSON.stringify(p) !== JSON.stringify(q)) deterministic = false;
    if (!(p.speed >= 60 && p.speed <= 600 && p.life >= 0.85 && p.life <= 1.45
      && p.sz >= 0.7 && p.sz <= 1.35 && p.pick >= 0 && p.pick < 1)) ok = false;
    if (p.bright) bright++;
  }
  check(ok && deterministic && bright / 1150 > 0.05 && bright / 1150 < 0.14,
    '潮汐粒子参数确定性+初速60-600+寿命0.85-1.45+亮星点约9%');
}
check(tideFitScale(8) === 1 && tideFitScale(12) === 1
  && Math.abs(tideFitScale(19) - Math.sqrt(12 / 19)) < 1e-9
  && Math.abs(tideFitScale(24) - Math.sqrt(12 / 24)) < 1e-9
  && tideFitScale(100) === 0.62,
  '潮汐长句缓缩12字内原样19/24字按预览量级封底0.62');
// 无逐字时间戳回退：整行一词按字均分逐字碎，英文按词碎。
{
  const cells = fsCharCells({ start: 0, end: 4000, text: '整行没有逐字时间', words: [{ start: 0, end: 4000, text: '整行没有逐字时间' }] });
  check(cells.length === 8 && cells[0].end === 500 && cells[7].end === 4000
    && tideShatterPhase(500, cells[0].start, cells[0].end).state === 'burst'
    && tideShatterPhase(500, cells[1].start, cells[1].end).state === 'glyph',
    '潮汐无逐字时间戳按字均分逐字碎机制一致');
  const en = fsCharCells({ start: 0, end: 3000, text: 'love you so', words: [{ start: 0, end: 3000, text: 'love you so' }] });
  check(en.map((c) => c.ch).join('|') === 'love|you|so'
    && tideShatterPhase(en[0].end, en[0].start, en[0].end).state === 'burst',
    '潮汐英文按词碎不拆字母');
}
// 间距保底模拟：复刻 mode3 散布+投影+softLimit先行+
// 分离（pad 0.072ref/maxDisp 0.36ref/60迭代），19/24
// 字多句种子下任意两字中心距不挨（>1.2倍字号）。
{
  const hashT = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  let worst = 99;
  for (const N of [19, 24]) {
    for (let si = 0; si < 30; si++) {
      const W = 1280; const H = 720; const ref = 720; const t = 3.7;
      const fit = tideFitScale(N);
      const items = [];
      for (let gi = 0; gi < N; gi++) {
        let x = (hashT(gi * 11 + si * 70) - 0.5) * W * 1.30 + Math.sin(t * 0.35 + gi * 0.8) * W * 0.025;
        const y = (hashT(gi * 13 + si * 20) - 0.5) * H * 0.86 + Math.cos(t * 0.28 + gi) * H * 0.02;
        const z = hashT(gi * 17 + si * 41) * 620 - 40 + Math.sin(t * 0.22 + gi * 1.3) * 35;
        const ry = Math.sin(t * 0.4 + gi * 0.9) * 0.85;
        const rx = Math.cos(t * 0.33 + gi) * 0.35;
        x += Math.sin(t * 0.18) * W * 0.05;
        const f = H * 1.15; const sc = f / Math.max(60, f + z);
        const size = Math.min(H * 0.20, ref * 0.085 * sc * fit);
        const sx = Math.max(0.18, Math.abs(Math.cos(ry)));
        const sy = Math.max(0.35, Math.abs(Math.cos(rx)));
        const halfW = size * sx * 0.54; const halfH = size * sy * 0.58;
        items.push({
          x: softLimit(W / 2 + x * sc, W / 2, W / 2 - halfW - 6),
          y: softLimit(H / 2 + y * sc, H / 2, H / 2 - halfH - 6),
          z, size, halfW, halfH, weight: 1,
        });
      }
      resolvePerspectiveOverlaps(items, {
        pad: Math.max(4, ref * 0.072), maxDisp: ref * 0.36,
        iterations: 60, zThreshold: Number.POSITIVE_INFINITY,
      });
      for (const it of items) {
        it.x = Math.max(it.halfW + 6, Math.min(W - it.halfW - 6, it.x));
        it.y = Math.max(it.halfH + 6, Math.min(H - it.halfH - 6, it.y));
      }
      for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
        const d = Math.hypot(items[i].x - items[j].x, items[i].y - items[j].y);
        worst = Math.min(worst, d / ((items[i].size + items[j].size) / 2));
      }
    }
  }
  check(worst > 1.2, `潮汐长句间距保底任意两字不挨 worst=${worst.toFixed(2)}倍字号`);
}
check(perspTsx.includes("MODE === 3 && slot !== 2")
  && perspTsx.includes("MODE === 3 && it.phase.state === 'burst'")
  && perspTsx.includes("MODE === 3 && it.phase.state === 'core'")
  && perspTsx.includes('const tideFit = MODE === 3 ?')
  && perspTsx.includes('pad: Math.max(4, ref * 0.072)'),
  '潮汐粉碎/缓缩/间距全mode3守卫其他三版不沾');
check(perspTsx.includes('onlyY: MODE === 0')
  && perspTsx.includes('zThreshold: MODE === 0 ? 240 : Number.POSITIVE_INFINITY')
  && perspTsx.includes('z = rel * 150 + 40'),
  '深空分离与几何参数原样未动（暮光已删）');
// 深空细粉（space5+高亮A去点，星团已删）：飞入凝字/出屏碎粉。
check(deepPowderPhase(4099, 5000, 6000).state === 'waiting'
  && deepPowderPhase(4100, 5000, 6000).state === 'gather'
  && deepPowderPhase(5000, 5000, 6000).state === 'glyph'
  && deepPowderPhase(6000, 5000, 6000).state === 'burst'
  && deepPowderPhase(6900, 5000, 6000).state === 'gone',
  '深空细粉开唱前900ms飞入凝字唱完900ms碎粉飘出');
check(deepParticleCount(1) === 140 && deepParticleCount(40) === 65
  && deepParticleCount(1000) === 24 && deepParticleCount(40) * 40 <= 2600,
  '深空细粉每字140颗总量封顶2600保底24');
{
  let ok = true; let deterministic = true;
  for (let k = 0; k < 900; k++) {
    const p = deepParticleParams(4, 6, k);
    if (JSON.stringify(p) !== JSON.stringify(deepParticleParams(4, 6, k))) deterministic = false;
    if (!(p.sz >= 0.35 && p.sz <= 0.9 && p.pick >= 0 && p.pick < 1)) ok = false;
  }
  check(ok && deterministic, '深空细粉参数确定性细粒暂停冻结seek对齐');
}
check(perspTsx.includes('deepPowderPhase(p.tMs, cell.start, cell.end)')
  && perspTsx.includes("MODE === 0 && (it.phase.state === 'burst' || it.phase.state === 'gather')")
  && perspTsx.includes("ctx.globalCompositeOperation = 'screen'")
  && perspTsx.includes("grad.addColorStop(1, '#9fb2cc')")
  && !perspTsx.includes('starcluster'),
  '深空细粉/星空融合/银白渐变高亮全mode0守卫暮光潮汐不沾星团已删');
check(perspectiveSungBlend(1000, 1000) === 0 && perspectiveSungBlend(1150, 1000) === 1
  && perspectiveSungBlend(1075, 1000) === 0.5
  && Math.abs(perspectiveCharAlpha(3, false, true, 1, 1, 0, 0) - 0.3025) < 1e-9
  && Math.abs(perspectiveCharAlpha(3, false, true, 1, 1, 0, 1) - 0.506) < 1e-9,
  '唱完透明度基数150ms渐变不瞬跳');
check(perspectiveSeparationWeight(1, 0, 0) === 1
  && Math.abs(perspectiveSeparationWeight(1, 1, 0) - 0.1) < 1e-9
  && perspectiveSeparationWeight(0, 0, 0) === 1
  && Math.abs(perspectiveSeparationWeight(2, 0, 1) - 2.2) < 1e-9,
  '分离权重随强调分层连续不翻转');
check(perspTsx.includes('const blend = perspectiveSlotBlend(slot, p.tMs, anchor);')
  && !perspTsx.includes('星团分层原版瞬切')
  && perspTsx.includes('clamp(it.blendY)')
  && perspTsx.includes('dispKey: `${MODE}:${si}:${gi}`'),
  '分层平滑压暗渐入分离位移平滑接线');
check(perspectiveSlotBlend(0, 9700, 10000).zPush === 0
  && perspectiveSlotBlend(0, 10520, 10000).zPush === 280
  && perspectiveSlotBlend(2, 9520, 10000).zPush === 380
  && perspectiveSlotBlend(2, 10000, 10000).zPush === 0,
  '句切换分层量平滑过渡不瞬跳');
check(perspTsx.includes('return cells.length + Math.min(3,')
  && !perspTsx.includes('return cells.length - 1 + Math.min(3,'),
  '句后进度从N继续末字结束idx不回跳一字');
check(perspTsx.includes('MODE === 0 && zRaw < -90'),
  '深空飞出淡出按推远前z算已飞出字不被推回跳出来');
check(perspectiveInterpolatedTimeMs(1000, 0, 33, true) === 1033
  && perspectiveInterpolatedTimeMs(1000, 0, 500, true) === 1050
  && perspectiveInterpolatedTimeMs(1000, 0, 500, false) === 1000,
  'tMs插值补帧外推封顶50ms暂停不外推');
check(perspComp.includes('perspectiveInterpolatedTimeMs(anchorRef.tMs'),
  '透视组件接线tMs插值补帧深空不步进卡');
check(fsBubbleFit([10,12,9,11,10]).visible===5 && fsBubbleFit([10,12,9,11,10]).fontScale===1, '气泡短句5句原样');
check(fsBubbleFit([26,28,24,30,26]).visible===3 && fsBubbleFit([26,28,24,30,26]).fontScale<1, '气泡全长句收句数缩字号不挤裁');
check(fsBubbleFit([60,60,60]).visible===2, '气泡超长句只留2句当前完整');
check(fsTsx.includes('fsBubbleFit') && css.includes('--fs-bubble-fit'), '气泡长句自适应接线');
check(/\.fs-bubble-head \{[^}]*align-self: flex-start/.test(css) && /\.fs-bubble-rows \{[^}]*overflow: hidden/.test(css), '浮生若梦歌名歌手左上占位气泡不上溢遮挡');
check(!/\.fs-bubble-head[^{]*\{[^}]*border/.test(css) && !css.includes('.fs-bubble-head::after'), '浮生若梦歌名歌手下方无装饰横条（captain 定不用）');
check(fsTsx.includes('fs-title-chip') && fsTsx.includes("layout === 'wordsea'") && fsTsx.includes("layout === 'scatter'") && fsTsx.includes('FS_NEW_LAYOUTS.includes(layout)') && fsTsx.includes('FS_PERSPECTIVE_LAYOUTS.includes(layout)') && fsTsx.includes('FS_TRIO_LAYOUTS.includes(layout)'), '13版补歌名歌手小字牌');
check(/\.fs-title-chip \{[^}]*top: 62px; left: 28px;[^}]*pointer-events: none/.test(css) && !/\.fs-title-chip \{[^}]*(background|border|backdrop-filter|border-radius)/.test(css), '歌名歌手小字左上顶栏下无框不挡歌词（captain定别乱加框）');
check(fsTsx.includes('<span>歌名</span><strong>{song.name}</strong><span>演唱</span>'), '电影片尾补歌名');
const previewTsx = readFileSync('src/components/LayoutPreview.tsx', 'utf8');
check(previewTsx.includes('01:12') && previewTsx.includes('32° 内嵌'), '版式缩略图更新气泡时间标+镜面内嵌倒影');

// 长句 fit（captain 实报影随声至英文长句贴边顶出）：按真实
// 宽度+字距+单元 padding 缩字号，左右各留约 4%，短句不变。
const shotText = "That'swhenweshouldletitgo"; // 截图句按单词单元拼接
const shotScale = fsFitScale(shotText, 69, 1280 * 0.92, undefined, { letterSpacingEm: 0.24, extraEm: 0.14 * 7 });
check(shotScale < 1 && shotScale > 0.7, `截图英文长句缩字号 scale=${shotScale.toFixed(3)}`);
const shotWidthEm = fsEstimateTextWidthEm(shotText) + 0.24 * [...shotText].length + 0.14 * 7;
check(Math.abs(shotWidthEm * 69 * shotScale - 1280 * 0.92) < 1, '缩后总宽=92%屏宽左右各留4%');
check(fsFitScale('爱你', 58, 1280 * 0.92) === 1, '中文短句 scale=1 定版不变');
check(fsFitScale('love you', 68, 1280 * 0.92) === 1, '英文短句 scale=1 定版不变');
const zhLong = '这是一句很长很长的歌词用来测试长句排布不会溢出';
const zhScale = fsFitScale(zhLong, 68, 1280 * 0.92);
check(zhScale < 1 && Math.abs([...zhLong].length * 68 * zhScale - 1280 * 0.92) < 1, '中文长句缩字号留边');
check(fsFitScale('whatever', 50, 1000, () => 2000) === 0.5, '自定义测宽函数生效');
check(fsFitScale('whatever', 50, 100, () => 2000, { minScale: 0.45 }) === 0.45, 'minScale 封底不缩成蚂蚁字');
check(fsFitScale(shotText, 69, 1280 * 0.92, undefined, { letterSpacingEm: 0.6 })
  < fsFitScale(shotText, 69, 1280 * 0.92), '用户字距计入总宽（旧估算漏算根因）');
// 字海漫游（captain 截图实报）：上下句被字墙挡住 + freeze
// 末字 e 被挤掉。墙中央椭圆让空、上下句层级压过字墙；
// fit 可用宽扣中央容器 padding 108px，长英文句完整装下。
check(/\.fs-wordsea-wall \{[^}]*mask-image: radial-gradient\(ellipse 66% 44% at 50% 50%, transparent/.test(css)
  && /\.fs-wordsea-side \{[^}]*z-index: 3/.test(css),
  '字海字墙中央让空+上下句层级压过字墙完整可读');
check((fsTsx.match(/\(fsW - 96\) \* 0\.92 - 108/g) ?? []).length === 3
  && !fsTsx.includes('Math.min((fsW - 96) * 0.92, fsW - 204)'),
  '字海三句 fit 可用宽扣容器 padding 不多算');
const freezeText = "Don't leave let me freeze";
const freezeAvail = (1920 - 96) * 0.92 - 108;
const freezeScale = fsFitScale(freezeText, 74, freezeAvail, undefined, { letterSpacingEm: 0.45 });
const freezeWidthEm = fsEstimateTextWidthEm(freezeText) + 0.45 * [...freezeText].length;
check(freezeScale < 1 && freezeWidthEm * 74 * freezeScale <= freezeAvail + 1,
  `字海长英文句缩字完整显示不截末字 scale=${freezeScale.toFixed(3)}`);
check(/\.fs-wordsea-wall \{[^}]*inset: 0 -12%; box-sizing: border-box; display: flex; flex-direction: column; justify-content: flex-start/.test(css)
  && /\.fs-wordsea-row \{[^}]*height: calc\(100% \/ 13\); align-items: center/.test(css)
  && !css.includes('inset: -4% -12%'),
  '字墙13行整除屏高铺满上下贴齐最上最下行完整不裁');
check(css.includes('.fs-wordsea-current .lyric-sub { font-size: calc(var(--fs-translation-size, 16px) * 1.125); }'),
  '字海译文字号未动（captain 纠正不是译文问题）');
// 字海无阴影 + 工具按钮透明毛玻璃（captain 2026-12-23 实报）：
// 当前句紫色柔光删净；按钮主题色淡染透光毛玻璃无黑框，
// 浅字不被樱粉主题深粉字串进来。
check(!/\.fs-wordsea[^{]*\{[^}]*text-shadow:\s*0/.test(css)
  && /\.fs-wordsea-current \.fs-smooth-top \{ text-shadow: none; \}/.test(css),
  '字海当前句无阴影柔光');
check(/\.app\[data-theme\] \.fullscreen \.icon-btn \{[^}]*color: #f4f5fb; background: transparent; border: none; box-shadow: none;[^}]*backdrop-filter: none/.test(css)
  && /\.fs-spectrum-toggle \{[^}]*background: transparent; border: none/.test(css)
  && /\.fs-chrome-restore \{[^}]*background: transparent; border: none/.test(css)
  && !css.includes('rgba(12,14,24,.42)') && !css.includes('rgba(20,24,40,.72)'),
  '全屏功能按钮全透明无底无边无毛玻璃');
// 更多菜单项框底恢复（captain 2026-12-24 实报）：全透明
// 只管全屏按钮，菜单格子留框底+激活渐变，同特异性写回。
check(/\.app\[data-theme\] \.fullscreen \.fs-more-grid \.icon-btn \{[^}]*background: rgba\(255,255,255,\.06\); border: 1px solid rgba\(255,255,255,\.07\)/.test(css)
  && /\.app\[data-theme\] \.fullscreen \.fs-more-grid \.icon-btn\.active \{[^}]*linear-gradient/.test(css),
  '更多菜单项框底恢复不被全透明盖掉');
// 字海长句分两行高亮同步（captain 实报）：旧整块横向
// clip 让两行同一横向位置同时亮。折行改逐词独立填充：
// 第一行（前 4 词）唱完时第二行（后 4 词）必须全未亮，
// 唱到第二行中段时第一行全亮、第二行按词连续推进。
const twoRow = {
  start: 0, end: 4000,
  words: [...'长句分两行高亮同步'].map((c, i) => ({ start: i * 500, end: (i + 1) * 500, text: c })),
};
const atRow1End = fsWrappedFillUnits(2000, twoRow).map((u) => u.frac);
check(atRow1End.slice(0, 4).every((f) => f === 1) && atRow1End.slice(4).every((f) => f === 0),
  '两行高亮：第一行唱完第二行未提前亮');
const atRow2Mid = fsWrappedFillUnits(3250, twoRow).map((u) => u.frac);
check(atRow2Mid.slice(0, 6).every((f) => f === 1) && atRow2Mid[6] === 0.5 && atRow2Mid[7] === 0 && atRow2Mid[8] === 0,
  '两行高亮：第二行按逐字时间连续推进不跳行');
check(fsWrappedFillUnits(0, twoRow).every((u) => u.frac === 0)
  && fsWrappedFillUnits(4500, twoRow).every((u) => u.frac === 1),
  '两行高亮：行首全未亮行末全亮');
const lrcTwoRow = fsWrappedFillUnits(2000, { start: 0, end: 4000, words: [{ start: 0, end: 4000, text: '整行长句分两行呀' }] });
check(lrcTwoRow.length === 8 && lrcTwoRow.slice(0, 4).every((u) => u.frac === 1)
  && lrcTwoRow.slice(4).every((u) => u.frac === 0),
  '两行高亮：无逐字时间戳按字均分拆单元同步');
const enWrapped = fsWrappedFillUnits(150, { start: 0, end: 900, words: [
  { start: 0, end: 100, text: 'l' }, { start: 100, end: 200, text: 'o' },
  { start: 200, end: 300, text: 'v' }, { start: 300, end: 400, text: 'e' },
  { start: 400, end: 500, text: ' ' }, { start: 500, end: 900, text: 'you' },
] });
check(enWrapped.map((u) => u.text).join('|') === 'love| |you' && enWrapped[0].frac > 0 && enWrapped[0].frac < 1,
  '折行填充英文逐字母合并整词');
const enLrcWrapped = fsWrappedFillUnits(2000, { start: 0, end: 4000, words: [{ start: 0, end: 4000, text: 'love you always' }] });
check(enLrcWrapped.map((u) => u.text).join('|') === 'love| |you| |always', '折行填充无逐字时间戳英文按词不拆字母');
check(fsTsx.includes('fsWrappedFillUnits(tMs') && fsTsx.includes('setWrapped'),
  '折行顶层逐词独立填充接线（不用整块 clip）');
check(fsEstimateTextWidthEm('爱') === 1 && fsEstimateTextWidthEm('W') > fsEstimateTextWidthEm('i')
  && fsEstimateTextWidthEm(' ') < fsEstimateTextWidthEm('a'), '字宽估算 CJK全宽/宽窄字母/空格');
check(fsFitScale('', 58, 1000) === 1 && fsFitScale('爱', 0, 1000) === 1, '空句/非法字号不缩');
// 落花/星轨/雨落译文长句（captain 定修法）：短不变、中长
// 缩字单行、长自动两行、极端保11px折行不截断。
const subAvail = Math.min(1280 * 0.86, 1280 - 96);
const subShort = fsSubFit(['愿你被这个世界温柔以待'], 16, subAvail);
check(subShort.fontPx === 16 && subShort.wrap === false, '短译文原字号单行不变');
const subMid = fsSubFit(['译'.repeat(75)], 16, subAvail);
check(subMid.wrap === false && subMid.fontPx < 16 && subMid.fontPx >= 11, `中长译文缩字单行 font=${subMid.fontPx.toFixed(1)}`);
const subLong = fsSubFit(['长'.repeat(120)], 16, subAvail);
check(subLong.wrap === true && subLong.fontPx <= 16 && subLong.fontPx >= 11
  && 120 * 1.04 * subLong.fontPx <= 2 * subAvail + 1, `长译文自动两行看全 font=${subLong.fontPx.toFixed(1)}`);
const subExtreme = fsSubFit(['长'.repeat(400)], 16, subAvail);
check(subExtreme.wrap === true && subExtreme.fontPx === 11, '极端长译文保11px折行不省略');
check(fsSubFit([], 16, subAvail).fontPx === 16 && fsSubFit([''], 0, 0).wrap === false, '空译文/非法参数不崩');
const subTwo = fsSubFit(['短罗马音', '长'.repeat(120)], 16, subAvail);
check(subTwo.wrap === true, '罗马音+译文按较长者适配');
check(fsSubContainerStyle(subLong)['--fs-translation-size'] === `${subLong.fontPx.toFixed(1)}px`
  && fsSubContainerStyle(subLong).whiteSpace === 'normal'
  && fsSubContainerStyle(subShort).whiteSpace === 'nowrap', '译文容器样式字号变量+折行开关');
for (const f of ['FallFlower', 'StarLetter', 'RainPoem', 'PerspectiveLayout', 'TrioLayouts']) {
  const tsx = readFileSync(`src/components/newlayouts/${f}.tsx`, 'utf8');
  check(tsx.includes('fsSubContainerStyle(') && !tsx.includes('textOverflow'), `${f}译文去省略号接适配`);
}
check(readFileSync('src/components/FullscreenPlayer.tsx', 'utf8').includes('fsSubFit('), '全屏译文适配接线');
check(css.includes('margin-top: max(7px, .38em)') && css.includes('.fs-smooth:has(.fs-ruby)'),
  '附属行与正文留距+注音行高预留不挡正文');
check(trioTsx.includes('fittedFont') && trioTsx.includes('fsFitScale')
  && trioTsx.includes('--fs-letter-spacing'), '三版长句 fit 接线读字距变量');
check(fsTsx.includes('fsFitStyle') && fsTsx.includes('fsCanvasTextMeasurer'), '大字单行版式长句 fit 接线');
check(css.includes('overflow-wrap: anywhere') && css.includes('white-space: normal; overflow-wrap: anywhere; max-width: 100%'),
  '超长词断行兜底+镜面倒影换行不横溢');
// 海报封面：走 fetch 取图，不用 crossOrigin 直载命中
// 非 CORS 缓存被拦只剩占位图。
check(fsTsx.includes('loadPosterCover(coverUrl)'),
  '海报封面走 loadPosterCover fetch 取图');
check(fsTsx.includes('封面没带上') && fsTsx.includes("coverSrc || (song.cover ? await api.coverUrl(song.cover) : '')"),
  '海报封面失败明说+coverSrc 被清时重拼代理地址');

// 版式定版回归：竖排/卡拉OK走 palette 版式定版色，非当前行 CSS 走 --fs-body。
check(fsTsx.includes("'--fs-body': palette.body"), '全屏注入 --fs-body 正文色变量');
check(!fsTsx.includes("dlVerticalCharColor('moon'"), '竖排走冰蓝定版 palette');
check(css.includes('color: var(--fs-body, #4da3ff)'), '非当前行/次列/侧行走定版正文色');

// 新版式三版+透视四版（captain 2026-12-15 定型，星河落字已删）
for (const [id, label] of Object.entries({ starletter: '星轨折信', rainpoem: '雨落成诗', fallflower: '落花化蝶', deepspace: '深空掠影', tidedust: '潮汐星尘' })) {
  check(FS_LAYOUTS.find((l) => l.id === id)?.label === label, `新版式 ${id} 名 ${label}`);
  check(FS_LAYOUT_DEFAULT_COLORS[id]?.body && FS_LAYOUT_DEFAULT_COLORS[id]?.highlight, `新版式 ${id} 有定版双色`);
}
check(FS_NEW_LAYOUTS.length === 3, '新版式集合三版（星河落字已删）');
check(FS_PERSPECTIVE_LAYOUTS.join(',') === 'deepspace,tidedust', '透视两版集合星团/暮光已删');
check(normalizeFsLayout('twilightrise') === 'minimal', '旧暮光旋升引用回退素心如简');
check(normalizeFsLayout('starcluster') === 'minimal', '旧星团引用回退素心如简');
const cells = fsCharCells(line);
check(cells.length === 7 && cells[0].ch === '看' && cells[6].end === 4000, '逐字拆分按词内均分时间');
check(normalizeFsDecorDensity('sparse') === 'sparse' && normalizeFsDecorDensity('nope') === 'normal', '装饰密度归一化');
check(fsDecorDensityScale('sparse') === 0.6 && fsDecorDensityScale('dense') === 1.5, '装饰密度倍率');
const longLine = { start: 0, end: 8000, text: '这是一句很长很长的歌词用来测试长句排布不会溢出', words: [{ start: 0, end: 8000, text: '这是一句很长很长的歌词用来测试长句排布不会溢出' }] };
for (const id of FS_NEW_LAYOUTS) {
  const pos = fsNewLayoutPositions(id, longLine, 3);
  check(pos.length === 23, `${id} 长句逐字坐标齐`);
  check(pos.every((p) => p.x >= 6 && p.x <= 94 && p.y >= 10 && p.y <= 82), `${id} 坐标不溢出舞台`);
  const again = fsNewLayoutPositions(id, longLine, 3);
  check(JSON.stringify(pos) === JSON.stringify(again), `${id} 同句形状固定（文本种子）`);
  let minD = Infinity;
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
    minD = Math.min(minD, Math.hypot(pos[j].x - pos[i].x, (pos[j].y - pos[i].y) * 1.7));
  }
  check(minD > 3.5, `${id} 字距保底不挨太近 min=${minD.toFixed(1)}`);
}
const shortPos = fsNewLayoutPositions('starletter', { start: 0, end: 1000, text: '爱', words: [{ start: 0, end: 1000, text: '爱' }] }, 0);
check(shortPos.length === 1 && shortPos[0].x === 50 && shortPos[0].scale > 1.5, '一字短句居中放大');
check(fsNewLayoutFontPx(2) > fsNewLayoutFontPx(8) && fsNewLayoutFontPx(8) > fsNewLayoutFontPx(24), '长句字号递减');

const enCells = fsCharCells({ start: 0, end: 2000, text: 'love you', words: [{ start: 0, end: 2000, text: 'love you' }] });
check(enCells.length === 2 && enCells[0].ch === 'love' && enCells[1].ch === 'you', '新版式英文按单词不拆字母');

// 自选高亮跟随四版（captain 2026-12-16 修）：源码断言
// 默认定版色判等、自选走 palette.accent。
const starSrc = readFileSync(new URL('../src/components/newlayouts/StarLetter.tsx', import.meta.url), 'utf8');
const fallSrc = readFileSync(new URL('../src/components/newlayouts/FallFlower.tsx', import.meta.url), 'utf8');
const trioSrc = readFileSync(new URL('../src/components/newlayouts/TrioLayouts.tsx', import.meta.url), 'utf8');
check(starSrc.includes("'#ffd98a'") && starSrc.includes('customAccent ?? [255, 252, 245]'), '星轨自选高亮跟随、默认暖白不变');
check(fallSrc.includes("'#ff9ec4'") && fallSrc.includes('customAccent'), '落花自选高亮跟随');
check(trioSrc.includes("'#7d83e8'") && trioSrc.includes('spectrum'), '七色自选高亮跟随');
check(trioSrc.includes("'#b39dff'") && trioSrc.includes('mixA'), '影随自选高亮跟随');

{
  // 2026-12-16 captain 批修暮光三句叠/潮汐飘散原样式不变
  check(perspTsx.includes('zThreshold: MODE === 0 ? 240 : Number.POSITIVE_INFINITY')
    && perspTsx.includes('(MODE === 3 || Math.abs(c.z - it.z) <= 240)'),
    '潮汐分离压暗不看深度差三句不叠（暮光已删）');
  check(perspTsx.includes('hash(gi * 17 + si * 41)')
    && perspTsx.includes('Math.sin(t * 0.35 + gi * 0.8) * W * 0.025')
    && perspTsx.includes('Math.cos(t * 0.28 + gi) * H * 0.02')
    && perspTsx.includes('Math.sin(t * 0.18) * W * 0.05')
    && perspTsx.includes('(hash(gi * 11 + si * 70) - 0.5) * W * 1.30')
    && perspTsx.includes('(hash(gi * 13 + si * 20) - 0.5) * H * 0.86'),
    '潮汐z按句种子漂移减半散布原样不飘散');
  // 2026-12-16 captain 报暮光字上升卡卡不协调：分离
  // 位移时域平滑+速度封顶、强调平滑、字号不取整。
  const snap = perspectiveSmoothDisp(null, { dx: 90, dy: 0 }, 1 / 60);
  const glide = perspectiveSmoothDisp({ dx: 0, dy: 0 }, { dx: 90, dy: 0 }, 1 / 60);
  const seekSnap = perspectiveSmoothDisp({ dx: 0, dy: 0 }, { dx: 90, dy: 0 }, 1);
  check(snap.dx === 90 && glide.dx > 0 && glide.dx <= 180 / 60 + 1e-9 && seekSnap.dx === 90,
    '暮光分离位移平滑滑行速度封顶首帧seek吸附');
  // 2026-12-17 暮光/星团仍抖重查：分离二阶弹簧限加速度，
  // 目标翻转速度不能当帧反向（旧一阶低通加速度 p99 5-6px/帧²）。
  {
    let st = { dx: 0, dy: 0, vx: 0, vy: 0 };
    let maxVelJump = 0; let prevVx = 0;
    for (let f = 0; f < 240; f++) {
      const target = f < 60 ? { dx: 80, dy: 0 } : { dx: -80, dy: 0 };
      st = perspectiveSmoothDisp(st, target, 1 / 60);
      maxVelJump = Math.max(maxVelJump, Math.abs(st.vx - prevVx));
      prevVx = st.vx;
    }
    check(maxVelJump <= 1400 / 60 + 1e-6 && Math.abs(st.dx + 80) < 2,
      '分离弹簧加速度封顶目标翻转不窜且收敛');
  }
  check(perspectiveCharAlpha(3, true, false, 1, 1, 0) < perspectiveCharAlpha(3, true, false, 1, 1, 0.5)
    && perspectiveCharAlpha(3, true, false, 1, 1, 1) === 1
    && Math.abs(perspectiveCharAlpha(3, false, true, 1, 1, 0) - 0.506) < 1e-9,
    '透视当前字透明度随强调平滑不瞬跳（暮光已删）');
  check(perspTsx.includes('const emph = slot === 1')
    && perspTsx.includes('perspectiveSmoothDisp(')
    && perspTsx.includes('size.toFixed(1)'),
    '透视平滑接线强调位移字号三处');
}

// 打开全屏立马定位当前行（captain 实报不会立马跳）：滚动定位
// 须 useLayoutEffect 绘制前执行、依赖带 fullscreen/歌曲，刚打开
// 瞬时定位不平滑滑行，扩屏动画后补一次居中。
{
  const fsTsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
  check(fsTsx.includes('const fsScrollKeyRef = useRef<string | null>(null);')
    && fsTsx.includes('useLayoutEffect(() => {\n    if (!p.fullscreen) {')
    && fsTsx.includes("const instant = p.reduceMotion || firstPosition || bigJump;")
    && fsTsx.includes("el.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'center' });")
    && fsTsx.includes('}, [p.fullscreen, p.current?.id, activeIdx, columnLayout, layout, p.reduceMotion]);'),
    '全屏打开绘制前瞬时定位当前行依赖带fullscreen');
  check(!fsTsx.includes('}, [activeIdx, columnLayout, layout]);'),
    '旧滚动依赖无fullscreen已删');
}

{
  // 附属行移动按钮（captain 2026-12-23）：顶栏「移动译文」
  // 点开拖动模式，拖附属行、顶栏按钮复位（2026-12-28 定
  // 不要双击）、完成退出，按版式存偏移。
  check(fsTsx.includes("id: 'subMove'") && fsTsx.includes('onClick={toggleSubMoveMode}')
    && fsTsx.includes('const [subMoveMode, setSubMoveMode] = useState(false);')
    && fsTsx.includes("const movable = draggable && subMoveMode;")
    && fsTsx.includes('onPointerDown={movable ? startSubDrag : undefined}')
    && fsTsx.includes('fullscreen_sub_offset_') && fsTsx.includes('resetSubOffset(layout)'),
    '移动译文在工具栏开拖动模式按版式记忆');
  check(fsTsx.includes('sub={subFor(line, isActive)}'), '滚动列只当前行可拖附属行');
  // captain 2026-12-28 实报有些版式移动译文不起作用：
  // 竖琴译文独立列没接拖动、樱雨译文被底栏盖、行式版式
  // 后行盖译文框，三处都修。
  const css = readFileSync('src/index.css', 'utf8');
  check(fsTsx.includes('fs-vcol-sub-move')
    && fsTsx.includes('subOffsets.vertical'), '竖琴译文列接移动拖动');
  check(fsTsx.includes('fs-sub-above-chrome') && css.includes('.fs-scatter-sub.fs-sub-above-chrome { z-index: 80; }'),
    '樱雨译文拖动模式提到控件层之上');
  check(css.includes('.fs-film-row:has(.fs-sub-move)') && css.includes('.fs-tilt-line:has(.fs-sub-move)')
    && css.includes('.fs-line-wrap:has(.fs-sub-move)'), '行式版式含译文框的行提层不被后行盖');
  // captain 2026-12-28 定歌词到处飘的版式译文固定，后同日
  // 收窄：只漫天星词随机位置译文固定底部 fs-scatter-sub
  // （樱雨原已固定），共 2 处。浮生若梦、电影片尾同日定
  // 不要改：译文恢复附在气泡/当前行原样。
  check((fsTsx.match(/className=\{`fs-scatter-sub/g) || []).length === 2
    && !fsTsx.includes('sub={subFor(cur)}')
    && fsTsx.includes('{isCurrent && subFor(line)}')
    && fsTsx.includes('sub={isActive ? subFor(line) : undefined}'),
    '只漫天译文固定底部、浮生电影译文附行原样');
  // captain 2026-12-28 实报译文在播放栏位置拖不动、复位
  // 有问题：底栏 z70 同层叠上下文盖歌词层，拖动模式整层
  // 提 z71 只放行译文框、底栏降层。复位改顶栏按钮（同日
  // 批准预览）：拖动模式顶栏只留复位译文+完成、其他按钮
  // 隐藏免挤，双击/手动认轻点全删。
  check(fsTsx.includes("subMoveMode ? ' fs-sub-moving' : ''")
    && css.includes('.fullscreen.fs-sub-moving .fs-layout-enter { z-index: 71; pointer-events: none; }')
    && css.includes('.fullscreen.fs-sub-moving .fs-bottombar,'),
    '拖动模式歌词层提控件之上译文在播放栏位置可拖');
  check(fsTsx.includes('className="fs-sub-reset-btn"') && fsTsx.includes('复位译文')
    && fsTsx.includes('onClick={() => resetSubOffset(layout)}')
    && fsTsx.includes('className="fs-sub-done-btn"')
    && css.includes('.fs-sub-reset-btn') && css.includes('.fs-sub-done-btn'),
    '顶栏复位译文加完成按钮随主题色');
  check(!fsTsx.includes('subTapRef') && !fsTsx.includes('双击复位）')
    && fsTsx.includes("{subMoveMode ? (<>") && fsTsx.includes('顶栏按钮复位'),
    '双击复位已删拖动模式顶栏只留复位完成');
}

{
  // 封面背景开关所有版式（captain 2026-12-27）：每版式一份、
  // 所有版式默认关（含樱雨漫天），自定义优先，封面高清压暗。
  const playerTsx = readFileSync('src/lib/player.tsx', 'utf8');
  const viewsTsx = readFileSync('src/components/Views.tsx', 'utf8');
  const css = readFileSync('src/index.css', 'utf8');
  check(playerTsx.includes('fullscreen_cover_bg_layouts') && playerTsx.includes('coverBgLayouts[layout] ?? false')
    && playerTsx.includes("if (st.scatter_cover_bg === '1') map.sakurarain = true;")
    && !playerTsx.includes("sakurarain: true });") && !playerTsx.includes("scatter_cover_bg !== '0'"),
    '封面开关每版式存所有版式默认关旧开关明确开启才迁移');
  check(fsTsx.includes('const coverBgActive = !(p.fullscreenBgEnabled && !!fsBgUrl) && p.coverBgOn(layout) && !!coverSrc;')
    && fsTsx.includes('fs-bg-cover-clear') && fsTsx.includes('p.setCoverBg(layout, !p.coverBgOn(layout))'),
    '封面背景自定义优先全屏菜单可切当前版式');
  check(css.includes('.fs-bg-cover-clear') && css.includes('object-fit: contain') && css.includes('brightness(.62) saturate(.95)')
    && css.includes('.fs-bg-cover-fill'), '封面完整不裁切模糊填充压暗保字清');
  const coverHdTs = readFileSync('src/lib/coverHd.ts', 'utf8');
  check(coverHdTs.includes("'$11000$2'") && coverHdTs.includes('R800x800') && fsTsx.includes("hdCoverUrl(p.current?.cover ?? '')"),
    '封面背景取高清源酷狗1000QQ800');
  check(viewsTsx.includes('p.setCoverBg(p.fullscreenLayout'), '设置页封面开关切当前版式');
}

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('fullscreen-layout 测试全过');
