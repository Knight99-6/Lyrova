// 导出视频透视四版+通用层修复测试（2026-12-16 审计）：
// 英文真实词宽不重叠、长句不出界、竖屏字号、上一句退
// 干净、背景计划与全屏一致、译文/落款不重叠。
// 跑法：node scripts/test-export-perspective.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = path.join(os.tmpdir(), 'export-perspective-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/perspective.ts',
  'src/lib/exportPerspectiveFix.ts',
  '--outDir', outDir,
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const persp = await import(pathToFileURL(path.join(outDir, 'perspective.js')).href);
const fix = await import(pathToFileURL(path.join(outDir, 'exportPerspectiveFix.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// ---- 纯函数 ----
check(persp.perspectiveRefDim(1280, 720) === 720, '横屏基准边=H 定版不变');
check(persp.perspectiveRefDim(720, 1280) === 720, '竖屏基准边=W 字号不膨胀');
check(Math.abs(persp.perspectiveEstimateWidthEm('Wonder') - 3.3) < 0.01, 'Wonder 估宽 3.3em（旧半宽公式低估）');
check(persp.perspectiveEstimateWidthEm('中文歌词') === 4, '中文估宽 1em/字');
check(persp.perspectiveFitScale(22) === 1 && persp.perspectiveFitScale(88) === 0.5, '长句 fit 按有效宽度缓缩');
check(persp.perspectiveFitScale(8 * 3.3) < 1, '英文 8 词约 26em 开始缓缩（旧按词数不缩）');
// 上一句退干净：当前句 10000 开唱，上句 fade 原始为 1 时
check(persp.perspectiveSlotFade(0, 1, 10000, 10000) <= 0.4, '上句在当前句开唱时只剩≤40%');
check(persp.perspectiveSlotFade(0, 1, 10250, 10000) === 0, '上句开唱后 250ms 退干净');
check(persp.perspectiveSlotFade(2, 1, 9600, 10000) === 0, '下句提前 400ms 还不预淡入叠尾');
check(persp.perspectiveSlotFade(2, 1, 10000, 10000) === 1, '下句开唱时全显');
check(persp.perspectiveSlotFade(1, 0.7, 10000, 10000) === 0.7, '当前句 fade 原样');
check(persp.perspectiveSlotZPush(0) > 0 && persp.perspectiveSlotZPush(2) > persp.perspectiveSlotZPush(0), '上/下句推远分层');

// 重叠分离：两词同位、当前字不动、背景字让开
{
  const boxes = [
    { x: 640, y: 360, halfW: 60, halfH: 20, z: 40, weight: 0 },
    { x: 650, y: 365, halfW: 60, halfH: 20, z: 60, weight: 2.2 },
  ];
  const worst = persp.resolvePerspectiveOverlaps(boxes, { pad: 8, maxDisp: 160 });
  check(boxes[0].x === 640 && boxes[0].y === 360, '分离时当前字不动');
  check(worst < 0.05, `分离后重叠占比≈0 worst=${worst.toFixed(3)}`);
  const far = [
    { x: 640, y: 360, halfW: 60, halfH: 20, z: 0, weight: 1 },
    { x: 640, y: 360, halfW: 60, halfH: 20, z: 500, weight: 1 },
  ];
  persp.resolvePerspectiveOverlaps(far, {});
  check(far[1].x === 640, '深度差大的远字不推（空间遮挡保留）');
}

// ---- mock canvas ----
function mockCtx() {
  const calls = { texts: [], images: [], gradients: [] };
  let tx = 0; let ty = 0;
  const ctx = {
    font: '', fillStyle: '', globalAlpha: 1, textAlign: '', textBaseline: '',
    letterSpacing: '0px', filter: 'none', globalCompositeOperation: 'source-over',
    save() {}, restore() {},
    translate(x, y) { tx = x; ty = y; },
    transform() {}, beginPath() {}, arc() {}, fill() {},
    scale() {},
    fillRect() {},
    createLinearGradient() {
      const g = { stops: [], addColorStop(at, color) { g.stops.push([at, color]); } };
      calls.gradients.push(g);
      return g;
    },
    createRadialGradient() {
      const g = { stops: [], addColorStop(at, color) { g.stops.push([at, color]); } };
      calls.gradients.push(g);
      return g;
    },
    drawImage(img, x, y, w, h) {
      calls.images.push({ x, y, w, h, alpha: ctx.globalAlpha, filter: ctx.filter });
    },
    measureText(text) {
      const size = parseFloat(/([\d.]+)px/.exec(ctx.font)?.[1] ?? '16');
      return { width: persp.perspectiveEstimateWidthEm(text) * size };
    },
    fillText(text, x, y) {
      const size = parseFloat(/([\d.]+)px/.exec(ctx.font)?.[1] ?? '16');
      calls.texts.push({
        text, x: tx + x, y: ty + y, size,
        width: persp.perspectiveEstimateWidthEm(text) * size,
        alpha: ctx.globalAlpha, fillStyle: ctx.fillStyle,
      });
      tx = 0; ty = 0;
    },
  };
  return { ctx, calls };
}

function line(text, start, dur = 4000) {
  return {
    start, end: start + dur, text,
    words: [{ start, end: start + dur, text }],
    translation: '', roma: '',
  };
}

const LAYOUTS = ['deepspace', 'starcluster', 'twilightrise', 'tidedust'];
// 英文三句同屏（上句刚结束、当前句开唱、下句将至）：
// 当前句词与词、与上/下句词不重叠压读。
for (const layout of LAYOUTS) {
  for (const [W, H] of [[1280, 720], [720, 1280]]) {
    const { ctx, calls } = mockCtx();
    persp.drawPerspectiveScene(ctx, W, H, {
      layout,
      prevLine: line('I wonder where you are tonight', 6000),
      line: line('Wonder if you still remember me', 10000),
      nextLine: line('Every little thing you do', 14000),
      lineIndex: 5, tMs: 10150, nowSec: 30,
      accent: '#ffd166', body: '#ffffff',
    });
    const texts = calls.texts.filter((t) => t.alpha > 0.05);
    check(texts.length > 0, `${layout} ${W}x${H} 有字画出`);
    // 出界：除深空横向飞出外，字盒不出画布（容差 2px）
    for (const t of texts) {
      check(t.y - t.size * 0.6 >= -2 && t.y + t.size * 0.6 <= H + 2,
        `${layout} ${W}x${H}「${t.text}」纵向不出界 y=${t.y.toFixed(0)}`);
      if (layout !== 'deepspace') {
        check(t.x - t.width / 2 >= -2 && t.x + t.width / 2 <= W + 2,
          `${layout} ${W}x${H}「${t.text}」横向不出界 x=${t.x.toFixed(0)} w=${t.width.toFixed(0)}`);
      }
    }
    // 当前句词（alpha 最高一档的词）两两不重叠
    const wonder = texts.find((t) => t.text === 'Wonder');
    check(!!wonder, `${layout} ${W}x${H} Wonder 画出`);
    if (wonder) {
      for (const t of texts) {
        if (t === wonder) continue;
        const overlapX = (wonder.width + t.width) / 2 - Math.abs(wonder.x - t.x);
        const overlapY = (wonder.size + t.size) * 0.58 - Math.abs(wonder.y - t.y);
        const area = overlapX > 0 && overlapY > 0 ? overlapX * overlapY : 0;
        const wonderArea = wonder.width * wonder.size * 1.16;
        check(area / wonderArea < 0.35,
          `${layout} ${W}x${H} Wonder 不被「${t.text}」压住 overlap=${(area / wonderArea).toFixed(2)}`);
      }
    }
  }
}

// 上一句退干净（整场景）：当前句开唱 300ms 后上句词全消失
{
  const { ctx, calls } = mockCtx();
  persp.drawPerspectiveScene(ctx, 1280, 720, {
    layout: 'tidedust',
    prevLine: line('previous line words here', 6000),
    line: line('current line now singing', 10000),
    nextLine: line('next line coming soon', 14000),
    lineIndex: 5, tMs: 10300, nowSec: 30,
    accent: '#ffd166', body: '#ffffff',
  });
  const prevWords = calls.texts.filter((t) => ['previous', 'words'].includes(t.text));
  check(prevWords.every((t) => t.alpha < 0.02), '开唱 300ms 后上句退干净');
}

// 长句：英文 14 词 + 中文 40 字，四版不出界（深空横向除外）
for (const layout of LAYOUTS) {
  for (const text of [
    'I have been waiting for you through every single lonely night and day',
    '这是一句特别特别长的中文歌词用来验证长句在透视四版里不会挤出画面也不会互相重叠压成一团看不清',
  ]) {
    const { ctx, calls } = mockCtx();
    persp.drawPerspectiveScene(ctx, 720, 1280, {
      layout, line: line(text, 0, 8000),
      lineIndex: 0, tMs: 3000, nowSec: 12,
      accent: '#ffd166', body: '#ffffff',
    });
    for (const t of calls.texts) {
      check(t.y >= -2 && t.y <= 1282, `${layout} 长句竖屏「${t.text}」y 不出界`);
      if (layout !== 'deepspace') {
        check(t.x - t.width / 2 >= -2 && t.x + t.width / 2 <= 722,
          `${layout} 长句竖屏「${t.text}」x 不出界 x=${t.x.toFixed(0)} w=${t.width.toFixed(0)}`);
      }
    }
  }
}

// 竖屏字号与横屏同量级（旧口径竖屏大 1.78 倍）
{
  const sizes = [[1280, 720], [720, 1280]].map(([W, H]) => {
    const { ctx, calls } = mockCtx();
    persp.drawPerspectiveScene(ctx, W, H, {
      layout: 'starcluster', line: line('爱', 0, 2000),
      lineIndex: 0, tMs: 500, nowSec: 0,
      accent: '#ffd166', body: '#ffffff',
    });
    return Math.max(...calls.texts.map((t) => t.size));
  });
  check(sizes[1] <= sizes[0] * 1.1, `竖屏字号不膨胀 横=${sizes[0].toFixed(0)} 竖=${sizes[1].toFixed(0)}`);
}

// safeBottomPx：字不进底部译文/落款保留区
{
  const { ctx, calls } = mockCtx();
  persp.drawPerspectiveScene(ctx, 1280, 720, {
    layout: 'twilightrise', line: line('暮光旋升的长长一句歌词啊', 0, 6000),
    lineIndex: 0, tMs: 2000, nowSec: 8,
    accent: '#ffd166', body: '#ffffff', safeBottomPx: 150,
  });
  check(calls.texts.every((t) => t.y + t.size * 0.58 <= 720 - 150 + 2),
    'safeBottomPx 保留区内无字');
}

// ---- 背景计划 ----
{
  const custom = fix.planExportBackground('deepspace', 'custom');
  check(custom.gradient === null && custom.imageAlpha === 1 && custom.imageBlurPx === 0,
    '自定义背景替代渐变 alpha=1 不模糊（不吃 bgOpacity）');
  check(custom.shade.stops[0].color.includes('0.18'), '自定义遮罩浅 0.18');
  const cover = fix.planExportBackground('tilt', 'cover', { primary: 'rgb(1,2,3)', dark: 'rgb(4,5,6)' });
  check(cover.imageAlpha === 0.5 && cover.imageBlurPx === 60 && cover.imageOverscan === 1.12,
    '封面底 alpha.5 blur60 过扫描');
  check(cover.gradient.stops[0].color === 'rgb(1,2,3)', '封面版式渐变用封面取色');
  check(cover.shade.stops[1].color.includes('0.78'), '封面遮罩深 0.78');
  const plainCover = fix.planExportBackground('deepspace', 'cover');
  check(plainCover.imageAlpha === 0 && plainCover.shade === null,
    '透视版式不叠封面（plainBg）');
  check(fix.planExportBackground('deepspace', 'none').gradient.kind === 'radial',
    '透视背景 radial 与全屏一致');
  check(fix.planExportBackground('bubble', 'none').gradient.kind === 'radial', '气泡 radial');
  check(fix.planExportBackground('neonblinds', 'none').gradient.stops.length === 3, '霓虹三段色标');
  check(fix.planExportBackground('minimal', 'none').gradient.kind === 'solid', '素心纯色');
  check(fix.exportOpacityNote(50).includes('透不了桌面') && fix.exportOpacityNote(100) === '',
    '透明度<100 明说、100 不打扰');
  check(fix.exportLayoutUsesCoverBg('tilt') && !fix.exportLayoutUsesCoverBg('starletter'),
    'cover 版式表与全屏 plainBg 一致');

  const { ctx, calls } = mockCtx();
  fix.drawExportBackground(ctx, 1280, 720, cover, { naturalWidth: 800, naturalHeight: 800 });
  check(calls.images.length === 1 && calls.images[0].alpha === 0.5
    && calls.images[0].filter.includes('blur(60px)'), '封面绘制带模糊与 alpha.5');
  check(calls.images[0].w >= 1280 * 1.12 - 1, '封面过扫描覆盖');
}

// ---- 底部文字区 ----
{
  const measure = fix.estimateTextMeasurer();
  for (const [W, H] of [[1280, 720], [720, 1280]]) {
    const layout = fix.layoutExportBottomText({
      W, H, measure,
      title: '这是一首歌名特别特别长的歌曲名字用来测试落款不出界啊',
      artist: '歌手名字也很长很长很长', album: '专辑名字同样不短啊啊啊',
      nextText: '下一句歌词也是长长的一句英文 wonder where you are tonight baby',
      roma: 'romaji line that is quite long and should wrap nicely here',
      translation: '译文同样很长很长需要折行或者缩字号不能和歌名落款重叠也不能出界',
    });
    check(layout.reservePx > 0 && layout.topY < H, `${W}x${H} 底部区有保留高`);
    for (const it of layout.items) {
      const w = measure(it.text, it.size);
      const left = it.align === 'left' ? it.x : it.x - w / 2;
      check(left >= -1 && left + w <= W + 1, `${W}x${H} ${it.kind}「${it.text}」不出界`);
    }
    const sorted = [...layout.items].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sorted[i].y - sorted[i].size * 0.69) - (sorted[i - 1].y + sorted[i - 1].size * 0.69);
      check(gap >= -1, `${W}x${H} 底部行不重叠 ${sorted[i - 1].kind}→${sorted[i].kind} gap=${gap.toFixed(1)}`);
    }
    check(layout.items.some((it) => it.kind === 'artist' && it.text.includes('专辑')),
      `${W}x${H} 落款带专辑名`);
    check(layout.items.find((it) => it.kind === 'title').size <= 720 * 0.026 + 0.1,
      `${W}x${H} 歌名字号竖屏不膨胀`);
  }
}

// ---- 居中打包 / 单元字号 / 折行 ----
{
  const measure = fix.estimateTextMeasurer();
  const cells = 'Wonder where you are tonight'.split(' ')
    .map((ch, i) => ({ ch, start: i * 500, end: i * 500 + 500 }));
  const packed = fix.packExportCenteredRows(cells, measure, 61, 1280 * 0.86);
  for (const row of packed.rows) {
    const sorted = [...row].sort((a, b) => a.xOffset - b.xOffset);
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sorted[i].xOffset - sorted[i].width / 2)
        - (sorted[i - 1].xOffset + sorted[i - 1].width / 2);
      check(gap >= 0, `居中英文词不重叠 gap=${gap.toFixed(1)}`);
    }
    const totalW = Math.max(...row.map((r) => r.xOffset + r.width / 2))
      - Math.min(...row.map((r) => r.xOffset - r.width / 2));
    check(totalW <= 1280 * 0.86 + 1, '居中行宽不超限');
  }
  check(fix.exportCellFontPx(measure, 'Wonder', 71, 1280 * 0.34) < 71,
    '新版式英文词字号按真实宽度封顶');
  check(fix.exportCellFontPx(measure, '爱', 71, 1280 * 0.34) === 71, '中文单字字号不变');
  const wrapped = fix.wrapExportText(measure, '这是一句很长很长的译文需要折行处理不能出界啊', 20, 300, 2);
  check(wrapped.length >= 2 && wrapped.every((l) => measure(l, 20) <= 300), '译文折行不超宽');
  check(fix.ellipsizeExportText(measure, 'wonder where you are', 20, 100).endsWith('…'), '超宽省略明示');
}

// ---- 水印规格 ----
{
  check(fix.exportWatermarkSpec('deepspace', 1280, 720, 18, '#fff') === null, '透视无水印与全屏一致');
  const rainL = fix.exportWatermarkSpec('rainpoem', 1280, 720, 18, '#fff');
  const rainP = fix.exportWatermarkSpec('rainpoem', 720, 1280, 18, '#fff');
  check(rainL.color === '#dce8ff' && rainL.sizePx === rainP.sizePx, '雨落水印定版色且竖屏不膨胀');
  check(fix.exportWatermarkSpec('rainpoem', 1280, 720, 0, '#fff') === null, '水印关不画');
}

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('export-perspective 测试全过');
