// 导出歌词视频旧版式真绘制测试：桩 ctx 记录 fillText
// 坐标/字号/变换后的包围盒，覆盖十三版、横竖屏、英文
// Wonder 整词、长句折行、译文/罗马音开关、落款带不重叠。
// 跑法：node scripts/test-export-old-layouts.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/exportOldLayouts.ts',
  '--outDir', path.join(os.tmpdir(), 'export-old-layouts-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const mod = await import(pathToFileURL(
  path.join(os.tmpdir(), 'export-old-layouts-out', 'exportOldLayouts.js')).href);
const { drawExportOldLayout, EXPORT_OLD_LAYOUTS, isExportOldLayout } = mod;

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// ---- 桩 ctx：矩阵栈 + 实测宽度模型 + fillText 包围盒 ----
function charEm(ch) {
  if (ch === ' ') return 0.3;
  if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af《》]/.test(ch)) return 1;
  if ('iIlj.,:;\'!|'.includes(ch)) return 0.28;
  if ('mMwW'.includes(ch)) return 0.86;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.56;
  if (ch === '♪') return 0.9;
  if (ch === '…') return 0.8;
  if (ch === '·') return 0.3;
  return 0.52;
}
const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
class StubCtx {
  constructor() {
    this.records = [];
    this.images = [];
    this.matrix = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.globalAlpha = 1;
    this.fillStyle = '#fff';
    this.strokeStyle = '#fff';
    this.font = '16px sans-serif';
    this.textAlign = 'left';
    this.textBaseline = 'alphabetic';
    this.letterSpacing = '0px';
    this.lineWidth = 1;
    this.globalCompositeOperation = 'source-over';
  }
  save() {
    this.stack.push({
      matrix: [...this.matrix], globalAlpha: this.globalAlpha,
      fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
      font: this.font, textAlign: this.textAlign,
      textBaseline: this.textBaseline, letterSpacing: this.letterSpacing,
      lineWidth: this.lineWidth,
    });
  }
  restore() { Object.assign(this, this.stack.pop() ?? {}); }
  translate(x, y) { this.matrix = multiply(this.matrix, [1, 0, 0, 1, x, y]); }
  scale(x, y) { this.matrix = multiply(this.matrix, [x, 0, 0, y, 0, 0]); }
  rotate(a) {
    const c = Math.cos(a); const s = Math.sin(a);
    this.matrix = multiply(this.matrix, [c, s, -s, c, 0, 0]);
  }
  transform(a, b, c, d, e, f) { this.matrix = multiply(this.matrix, [a, b, c, d, e, f]); }
  fontPx() { return parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? '16'); }
  measureText(text) {
    const px = this.fontPx();
    const ls = parseFloat(this.letterSpacing) || 0;
    const width = [...text].reduce((a, ch) => a + charEm(ch) * px, 0)
      + ls * [...text].length;
    return { width };
  }
  fillText(text, x, y) {
    const px = this.fontPx();
    const w = this.measureText(text).width;
    const x0 = this.textAlign === 'center' ? x - w / 2
      : this.textAlign === 'right' ? x - w : x;
    const y0 = this.textBaseline === 'middle' ? y - px / 2
      : this.textBaseline === 'top' ? y
        : this.textBaseline === 'bottom' ? y - px : y - px * 0.8;
    const corners = [[x0, y0], [x0 + w, y0], [x0, y0 + px], [x0 + w, y0 + px]]
      .map(([cx, cy]) => [
        this.matrix[0] * cx + this.matrix[2] * cy + this.matrix[4],
        this.matrix[1] * cx + this.matrix[3] * cy + this.matrix[5],
      ]);
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    this.records.push({
      text, fontPx: px, alpha: this.globalAlpha, fillStyle: String(this.fillStyle),
      x1: Math.min(...xs), x2: Math.max(...xs),
      y1: Math.min(...ys), y2: Math.max(...ys),
    });
  }
  drawImage(...args) { this.images.push(args); }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  arcTo() {}
  arc() {}
  ellipse() {}
  rect() {}
  bezierCurveTo() {}
  quadraticCurveTo() {}
  clip() {}
  fill() {}
  stroke() {}
  fillRect() {}
}

// ---- 歌词夹具：逐词/逐字时间戳 ----
function makeLine(start, text, extra = {}) {
  const dur = 4000;
  const tokens = text.match(/\S+\s*|\s+/g) ?? [text];
  const totalChars = tokens.reduce((a, t) => a + [...t].length, 0);
  let at = start;
  const words = tokens.map((t) => {
    const d = dur * [...t].length / totalChars;
    const w = { start: at, end: at + d, text: t };
    at += d;
    return w;
  });
  return { start, end: start + dur, text, words, ...extra };
}
const lines = [
  makeLine(0, '第一句歌词轻轻落下'),
  makeLine(4000, '第二句跟着风走远'),
  makeLine(8000, '第三句月光洒满窗台'),
  makeLine(12000, '第四句心跳慢慢靠近'),
  makeLine(16000, 'I Wonder if you Wonder too tonight', {
    translation: '奇妙的夜晚在发光', roma: 'qimiao de yewan zai faguang',
  }),
  makeLine(20000, '第六句星辰为你停留'),
  makeLine(24000, '第七句梦里花开满城'),
  makeLine(28000, '第八句时光不肯回头'),
  makeLine(32000, '第九句我们终会重逢'),
];
const longText = '这是一句很长很长的歌词用来验证长句折行和缩放不会重叠不会裁切也不会跑出画面边界之外去';
const longEnglish = 'Wonder wandering through the wonderful wilderness wondering whether we will wander home';
const longLines = lines.map((l, i) => (i === 4
  ? makeLine(l.start, `${longText} ${longEnglish}`, {
    translation: '这是一段同样很长的译文用来验证附属行不会和主句以及落款发生重叠或者被裁切掉',
    roma: 'zhe shi yiduan tongyang henchang de yiwen yonglai yanzheng',
  })
  : makeLine(l.start, `${l.text}${longText}`)));

function draw(layout, W, H, overrides = {}) {
  const ctx = new StubCtx();
  drawExportOldLayout({
    ctx, W, H, layout, lines, lineIndex: 4, tMs: 17800, nowSec: 3.2,
    bodyColor: '#ffffff', accentColor: '#7cc4ff', fontFamily: 'sans-serif',
    title: 'Wonder 之歌', artist: '测试歌手', album: '测试专辑',
    coverImage: { width: 600, height: 600 },
    showTranslation: true, showRoma: true, playing: true,
    ...overrides,
  });
  return ctx;
}

function checkGeometry(ctx, W, H, label, minRecords = 5) {
  const recs = ctx.records.filter((r) => r.text.trim());
  check(recs.length >= minRecords, `${label} 有绘制文字（${recs.length}）`);
  for (const r of recs) {
    check(r.x1 >= -1.5 && r.x2 <= W + 1.5 && r.y1 >= -1.5 && r.y2 <= H + 1.5,
      `${label}「${r.text}」不出界 [${r.x1.toFixed(0)},${r.y1.toFixed(0)}]-[${r.x2.toFixed(0)},${r.y2.toFixed(0)}] ${W}x${H}`);
    // 落款带：底部左侧歌名/歌手区不许有版式文字侵入。
    check(!(r.y2 > H * 0.915 && r.x1 < W * 0.6),
      `${label}「${r.text}」不侵入落款带 y2=${r.y2.toFixed(0)}`);
  }
  // 重叠检查：低透明背景墙/倒影（alpha<=0.36）豁免；
  // 平滑填充顶层与底层同文同位豁免。
  const solid = recs.filter((r) => r.alpha > 0.36);
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i]; const b = solid[j];
      const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
      const oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
      if (ox <= 5 || oy <= 8) continue;
      const sameSpot = a.text === b.text
        && Math.abs((a.x1 + a.x2) - (b.x1 + b.x2)) < 4
        && Math.abs((a.y1 + a.y2) - (b.y1 + b.y2)) < 4;
      check(sameSpot,
        `${label}「${a.text}」与「${b.text}」不重叠 ox=${ox.toFixed(0)} oy=${oy.toFixed(0)}`);
    }
  }
}

const EXPECTED = ['ambience', 'bigline', 'petals', 'vinyl', 'vertical', 'karaoke',
  'minimal', 'wordsea', 'lightriver', 'bubble', 'tilt', 'tiltmirror', 'scatter'];
check(JSON.stringify([...EXPORT_OLD_LAYOUTS]) === JSON.stringify(EXPECTED), '十三版注册表齐全');
check(isExportOldLayout('tilt') && !isExportOldLayout('starletter')
  && !isExportOldLayout('deepspace'), 'isExportOldLayout 只认旧十三版');

for (const layout of EXPECTED) {
  for (const [W, H] of [[1280, 720], [720, 1280]]) {
    const label = `${layout} ${W}x${H}`;
    const ctx = draw(layout, W, H);
    checkGeometry(ctx, W, H, label);
    const joined = ctx.records.map((r) => r.text).join('');
    check(joined.includes('奇妙'), `${label} 译文显示`);
    if (layout === 'vertical') {
      check(!joined.includes('qimiao'), `${label} 竖排罗马音不顶替译文列`);
    } else {
      check(joined.includes('qimiao'), `${label} 罗马音显示`);
    }
    // 英文整词不拆字母（竖排逐字/极简字距/漫天关键词除外，
    // 那三版全屏本就是逐字或关键词拆段）。
    if (!['vertical', 'minimal', 'scatter'].includes(layout)) {
      check(ctx.records.some((r) => r.text.trim() === 'Wonder'),
        `${label} Wonder 整词一个单位绘制`);
    }
    // 长句：折行/缩字后仍不出界不重叠。
    const longCtx = draw(layout, W, H, { lines: longLines });
    checkGeometry(longCtx, W, H, `${label} 长句`);
    // 译文/罗马音关：附属行不出现。
    const offCtx = draw(layout, W, H, { showTranslation: false, showRoma: false });
    const offJoined = offCtx.records.map((r) => r.text).join('');
    check(!offJoined.includes('奇妙') && !offJoined.includes('qimiao'),
      `${label} 关译文/罗马音不显示`);
  }
}

// 气泡：时间旁标 + 头像重音字 + 左右随机确定性。
{
  const a = draw('bubble', 1280, 720);
  const b = draw('bubble', 1280, 720);
  check(a.records.some((r) => /^\d{2}:\d{2}$/.test(r.text.trim())), 'bubble 时间旁标 mm:ss');
  check(JSON.stringify(a.records) === JSON.stringify(b.records), 'bubble 同帧确定性（左右不跳）');
}
// 侧倾 vs 镜面：投影位置不同；最下行倒影重复绘制。
{
  const tilt = draw('tilt', 1280, 720);
  const mirror = draw('tiltmirror', 1280, 720);
  const wonderX = (ctx) => ctx.records.find((r) => r.text.trim() === 'Wonder')?.x1;
  check(Math.abs(wonderX(tilt) - wonderX(mirror)) > 20, 'tilt 与 tiltmirror 镜像投影不同');
  for (const [name, ctx] of [['tilt', tilt], ['tiltmirror', mirror]]) {
    const lastLineSegs = ctx.records.filter((r) => '第七句梦里花开满城'.includes(r.text.trim())
      && r.text.trim().length === 1);
    check(lastLineSegs.length >= 18, `${name} 最下行有倒影（${lastLineSegs.length} 段）`);
  }
}
// 漫天星词：关键词放大 + 位置确定性。
{
  const a = draw('scatter', 1280, 720);
  const b = draw('scatter', 1280, 720);
  check(Math.max(...a.records.map((r) => r.fontPx)) > 60, 'scatter 关键词放大');
  check(JSON.stringify(a.records) === JSON.stringify(b.records), 'scatter 随机位置种子稳定');
}
// 边界：无歌词、未到首句、末句、无封面无专辑、暂停。
for (const layout of EXPECTED) {
  checkGeometry(draw(layout, 1280, 720, { lines: [], lineIndex: -1, tMs: 0 }),
    1280, 720, `${layout} 无歌词`, 1);
  checkGeometry(draw(layout, 720, 1280, { lineIndex: -1, tMs: 0 }),
    720, 1280, `${layout} 未到首句竖屏`);
  checkGeometry(draw(layout, 1280, 720, {
    lineIndex: lines.length - 1, tMs: 35500, coverImage: null, album: '',
    playing: false, nowSec: 99,
  }), 1280, 720, `${layout} 末句无封面暂停`);
}

if (failures) {
  console.error(`\n${failures} 项失败`);
  process.exit(1);
}
console.log('export-old-layouts 全部通过：13 版 × 横竖屏 × Wonder/长句/译文开关/落款带');
