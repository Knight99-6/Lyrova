// 导出歌词视频六版式 canvas 绘制测试（桩 ctx 记录 fillText）。
// 跑法：node scripts/test-export-new-layouts.mjs
// 覆盖：6 版式 × 英文长句竖屏 720x1280（captain 截图
// Wonder 重叠场景）+ 横屏 1280x720 + 中文长句 + 单词
// Wonder；断言整词不拆、主字互不重叠、不出界、上一句
// 退干净、译文不压歌词、无字阴影、measureText 真量宽。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/exportNewLayouts.ts',
  '--outDir', path.join(os.tmpdir(), 'export-new-layouts-out'),
  '--module', 'esnext',
  '--target', 'es2022',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const mod = await import(pathToFileURL(
  path.join(os.tmpdir(), 'export-new-layouts-out', 'exportNewLayouts.js'),
).href);

// ---- 桩 ctx：变换矩阵栈 + 记录每次 fillText 的绝对位置/字号/透明度 ----
function charEm(ch) {
  if (/[\u1100-\u9fff\uf900-\ufaff]/.test(ch)) return 1;
  if (ch === ' ') return 0.3;
  if (/[.,'’!?-]/.test(ch)) return 0.35;
  if (/[mwMW]/.test(ch)) return 0.85;
  if (/[iljtfI]/.test(ch)) return 0.32;
  return 0.55;
}
const textEm = (t) => [...t].reduce((a, ch) => a + charEm(ch), 0);

class StubCtx {
  constructor() {
    this.m = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.texts = [];
    this.measureCalls = 0;
    this.shadowBlurSets = [];
    this.font = '10px sans-serif';
    this.fillStyle = '#fff';
    this.strokeStyle = '#fff';
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
    this.textAlign = 'left';
    this.textBaseline = 'alphabetic';
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.filter = 'none';
    this._shadowBlur = 0;
    this.shadowColor = 'transparent';
  }
  get shadowBlur() { return this._shadowBlur; }
  set shadowBlur(v) { this.shadowBlurSets.push(v); this._shadowBlur = v; }
  save() {
    this.stack.push({
      m: [...this.m], font: this.font, fillStyle: this.fillStyle,
      globalAlpha: this.globalAlpha, op: this.globalCompositeOperation,
      filter: this.filter, shadowBlur: this._shadowBlur,
    });
  }
  restore() {
    const s = this.stack.pop();
    if (!s) return;
    this.m = s.m; this.font = s.font; this.fillStyle = s.fillStyle;
    this.globalAlpha = s.globalAlpha; this.globalCompositeOperation = s.op;
    this.filter = s.filter; this._shadowBlur = s.shadowBlur;
  }
  mul(n) {
    const [a, b, c, d, e, f] = this.m;
    const [g, h, i, j, k, l] = n;
    this.m = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  }
  translate(x, y) { this.mul([1, 0, 0, 1, x, y]); }
  rotate(r) { this.mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]); }
  scale(x, y) { this.mul([x, 0, 0, y, 0, 0]); }
  setTransform(a, b, c, d, e, f) { this.m = [a, b, c, d, e, f]; }
  fontPx() { return parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? '10'); }
  measureText(t) {
    this.measureCalls++;
    return { width: textEm(t) * this.fontPx() };
  }
  fillText(text, x, y) {
    const [a, b, c, d, e, f] = this.m;
    const px = a * x + c * y + e;
    const py = b * x + d * y + f;
    const scaleX = Math.hypot(a, b);
    const scaleY = Math.hypot(c, d);
    const fontPx = this.fontPx() * scaleY;
    const w = textEm(text) * this.fontPx() * scaleX;
    // fillStyle 里的 alpha 与 globalAlpha 相乘才是实际透明度。
    const styleAlpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(String(this.fillStyle))?.[1];
    this.texts.push({
      text, x: px, y: py, w, h: fontPx, fontPx,
      rot: Math.atan2(b, a),
      alpha: this.globalAlpha * (styleAlpha ? parseFloat(styleAlpha) : 1),
    });
  }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  beginPath() {} moveTo() {} lineTo() {} quadraticCurveTo() {}
  bezierCurveTo() {} closePath() {} arc() {} ellipse() {}
  fill() {} stroke() {} fillRect() {} clearRect() {}
}

// ---- 造歌词行（逐词时间戳，同 KRC 口径） ----
function makeLine(startMs, text, wordMs = 450, extra = {}) {
  const tokens = text.includes(' ') ? text.split(' ') : [...text];
  const words = tokens.map((tok, i) => ({
    start: startMs + i * wordMs,
    end: startMs + (i + 1) * wordMs,
    text: text.includes(' ') && i < tokens.length - 1 ? `${tok} ` : tok,
  }));
  return {
    start: startMs,
    end: startMs + tokens.length * wordMs,
    text, words, ...extra,
  };
}

const EN_LONG = 'Wonder why the morning light keeps falling over every quiet harbor town tonight';
const EN_WORDS = EN_LONG.split(' ');
const ZH_LONG = '月光落在安静的海面上我们并肩走过漫长的海岸线听潮声慢慢退远';
const ZH_CHARS = [...ZH_LONG];

function scenario(curText, wordMs) {
  const prev = makeLine(0, 'Yesterday shadows linger softly', 400);
  const cur = makeLine(4000, curText, wordMs, {
    translation: '想知道为什么清晨的光一直洒落在每个安静的海港小镇上今夜也是如此',
    roma: 'xiang zhi dao wei shen me qing chen de guang yi zhi sa luo zai mei ge an jing de hai gang',
  });
  const next = makeLine(cur.end + 6000, 'Zephyr quivers beyond midnight', 400);
  return { lines: [prev, cur, next], cur };
}

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 主字识别：同词多层绘制（叠影/光谱影/辉光层 alpha<=0.38）只留
// 主层；影随声至正文+影子两行 alpha 都高，两行都算主字查互压。
function primaryGlyphs(ctx, words) {
  const out = [];
  for (const word of words) {
    const draws = ctx.texts.filter((t) => t.text === word && t.fontPx <= 110);
    if (!draws.length) continue;
    const strong = draws.filter((t) => t.alpha >= 0.4);
    if (strong.length) out.push(...strong);
    else {
      // 刚开始坠入/聚字、透明度近零的字还不算可见，不查互压。
      const best = draws.reduce((a, b) => (b.alpha > a.alpha ? b : a));
      if (best.alpha >= 0.08) out.push(best);
    }
  }
  return out;
}
function aabb(t) {
  const hw = (Math.abs(Math.cos(t.rot)) * t.w + Math.abs(Math.sin(t.rot)) * t.h) / 2;
  const hh = (Math.abs(Math.sin(t.rot)) * t.w + Math.abs(Math.cos(t.rot)) * t.h) / 2;
  return { x0: t.x - hw, x1: t.x + hw, y0: t.y - hh, y1: t.y + hh };
}
const overlaps = (a, b, pad = 1) =>
  a.x0 < b.x1 - pad && b.x0 < a.x1 - pad && a.y0 < b.y1 - pad && b.y0 < a.y1 - pad;

function runCase({ layout, W, H, curText, words, wordMs = 450, label }) {
  const { lines, cur } = scenario(curText, wordMs);
  const ctx = new StubCtx();
  const tMs = cur.start + Math.floor(words.length * wordMs / 2) + 120;
  const ok = mod.drawExportNewLayout({
    ctx, W, H, layout, lines, lineIndex: 1, tMs, nowSec: 37.5,
    bodyColor: '#ffffff', accentColor: '#8fd0ff',
    fontFamily: "'Noto Serif SC',serif", watermark: 18,
    showTranslation: true, showRoma: true,
  });
  const tag = `${label}/${layout} ${W}x${H}`;
  check(ok === true, `${tag} 返回 true`);
  check(ctx.measureCalls > 0, `${tag} 用 measureText 量真实字宽`);
  check(ctx.shadowBlurSets.every((v) => v === 0), `${tag} 无字阴影 shadowBlur 恒 0`);

  const prim = primaryGlyphs(ctx, words);
  // 雨落/落花未唱到的字还没坠入/聚字（定版机制），只要求
  // 入场窗内的字齐全；其余版式整句同台。
  const expectWords = ['rainpoem', 'fallflower'].includes(layout)
    ? words.filter((_, i) => cur.start + i * wordMs <= tMs + (layout === 'rainpoem' ? 450 : 200))
    : words;
  check(prim.length >= expectWords.length,
    `${tag} 主字齐全 ${prim.length}>=${expectWords.length}（英文整词不拆）`);
  // 整词不拆：主字号档位里不应出现把 Wonder 拆成的单字母
  //（水印巨字 fontPx>110 已排除；中文逐字本身就是单字）。
  if (words[0].length > 1) {
    const split = ctx.texts.filter((t) => t.fontPx <= 110 && t.text.length === 1
      && /[A-Za-z]/.test(t.text) && t.alpha >= 0.4);
    check(split.length === 0, `${tag} 英文不拆字母 ${JSON.stringify(split.map((s) => s.text))}`);
  }
  // 不出界 + 互不重叠。
  for (const t of prim) {
    const b = aabb(t);
    check(b.x0 >= -1 && b.x1 <= W + 1 && b.y0 >= -1 && b.y1 <= H + 1,
      `${tag} 「${t.text}」不出界 ${JSON.stringify([b.x0, b.y0, b.x1, b.y1].map(Math.round))}`);
  }
  for (let i = 0; i < prim.length; i++) {
    for (let j = i + 1; j < prim.length; j++) {
      if (prim[i].text === prim[j].text
        && Math.hypot(prim[i].x - prim[j].x, prim[i].y - prim[j].y) < 4) continue;
      check(!overlaps(aabb(prim[i]), aabb(prim[j])),
        `${tag} 「${prim[i].text}@${Math.round(prim[i].x)},${Math.round(prim[i].y)}」与「${prim[j].text}@${Math.round(prim[j].x)},${Math.round(prim[j].y)}」不重叠`);
    }
  }
  // 上一句退干净：星轨/雨落/落花当前句中段不应再有上一句字；
  // 三版上一句是上下小字（定版），只查不压主字（下方统一查）。
  const prevWords = ['Yesterday', 'shadows', 'linger', 'softly'];
  if (['starletter', 'rainpoem', 'fallflower'].includes(layout)) {
    const stale = ctx.texts.filter((t) => prevWords.includes(t.text) && t.alpha > 0.02);
    check(stale.length === 0, `${tag} 上一句退干净，残留 ${stale.map((s) => s.text)}`);
    const early = ctx.texts.filter((t) => ['Zephyr', 'quivers', 'midnight'].includes(t.text)
      && t.alpha > 0.02);
    check(early.length === 0, `${tag} 下一句未提前压场 ${early.map((s) => s.text)}`);
  }
  // 译文/罗马音在底部独立区，不压主字、不出界。
  const subs = ctx.texts.filter((t) => /想知道|xiang/.test(t.text));
  check(subs.length >= 2, `${tag} 译文+罗马音都画了 ${subs.length}`);
  for (const s of subs) {
    const b = aabb(s);
    check(b.x0 >= -1 && b.x1 <= W + 1 && b.y1 <= H + 1, `${tag} 译文不出界`);
    for (const t of prim) {
      check(!overlaps(b, aabb(t)), `${tag} 译文不压「${t.text}」`);
    }
  }
  // 三版上下句小字不压主字。
  const sides = ctx.texts.filter((t) => /Yesterday|Zephyr/.test(t.text));
  for (const s of sides) {
    for (const t of prim) {
      check(!overlaps(aabb(s), aabb(t)), `${tag} 上下句小字不压「${t.text}」`);
    }
  }
  return ctx;
}

const LAYOUTS = ['starletter', 'rainpoem', 'fallflower', 'neonblinds', 'prism', 'shadowduet'];
check(JSON.stringify(mod.EXPORT_NEW_LAYOUTS) === JSON.stringify(LAYOUTS), '六版式注册表齐全');
check(mod.isExportNewLayout('prism') && !mod.isExportNewLayout('minimal'), 'isExportNewLayout 判定');

// 主战场：英文长句竖屏（captain 截图场景）。
for (const layout of LAYOUTS) {
  runCase({ layout, W: 720, H: 1280, curText: EN_LONG, words: EN_WORDS, label: '英文长句竖屏' });
}
// 横屏英文长句 + 中文长句竖/横屏 + 单词 Wonder。
for (const layout of LAYOUTS) {
  runCase({ layout, W: 1280, H: 720, curText: EN_LONG, words: EN_WORDS, label: '英文长句横屏' });
  runCase({ layout, W: 720, H: 1280, curText: ZH_LONG, words: ZH_CHARS, wordMs: 260, label: '中文长句竖屏' });
  runCase({ layout, W: 1280, H: 720, curText: ZH_LONG, words: ZH_CHARS, wordMs: 260, label: '中文长句横屏' });
  runCase({ layout, W: 720, H: 1280, curText: 'Wonder', words: ['Wonder'], wordMs: 1600, label: '单词Wonder竖屏' });
}

// 极端长句竖屏保底（29 词，字号缩到放得下仍不重叠/不出界）。
const EN_XLONG = 'Wonder why the morning light keeps falling over every quiet harbor town tonight while silver rivers carry all our promises toward tomorrow and beyond the fading summer skyline again';
for (const layout of LAYOUTS) {
  runCase({
    layout, W: 720, H: 1280, curText: EN_XLONG,
    words: EN_XLONG.split(' '), wordMs: 300, label: '英文极端长句竖屏',
  });
}

// 星轨四幕轮换（lineIndex%4）逐幕英文长句竖屏都查。
for (let mode = 0; mode < 4; mode++) {
  const { lines, cur } = scenario(EN_LONG, 450);
  // 垫句把当前句下标挪到 mode 对应的幕次。
  const pads = Array.from({ length: mode }, (_, i) => makeLine(-8000 + i * 1000, 'pad line here', 300));
  const all = [...pads, ...lines];
  const ctx = new StubCtx();
  mod.drawExportNewLayout({
    ctx, W: 720, H: 1280, layout: 'starletter', lines: all,
    lineIndex: mode + 1, tMs: cur.start + 2800, nowSec: 12,
    bodyColor: '#ffffff', accentColor: '#ffd98a',
    fontFamily: 'serif', watermark: 18, showTranslation: true, showRoma: false,
  });
  const prim = primaryGlyphs(ctx, EN_WORDS);
  check(prim.length >= EN_WORDS.length, `星轨第${mode}幕主字齐全`);
  for (let i = 0; i < prim.length; i++) {
    const b = aabb(prim[i]);
    check(b.x0 >= -1 && b.x1 <= 721 && b.y0 >= -1 && b.y1 <= 1281, `星轨第${mode}幕不出界`);
    for (let j = i + 1; j < prim.length; j++) {
      check(!overlaps(b, aabb(prim[j])), `星轨第${mode}幕「${prim[i].text}@${Math.round(prim[i].x)},${Math.round(prim[i].y)} f${Math.round(prim[i].fontPx)}」不压「${prim[j].text}@${Math.round(prim[j].x)},${Math.round(prim[j].y)} f${Math.round(prim[j].fontPx)}」`);
    }
  }
}

// 边界：空歌词/非法版式不画不崩；水印关不画巨字；译文关不画译文。
{
  const ctx = new StubCtx();
  check(mod.drawExportNewLayout({
    ctx, W: 720, H: 1280, layout: 'prism', lines: [], lineIndex: -1,
    tMs: 0, nowSec: 0, bodyColor: '#fff', accentColor: '#fff',
    fontFamily: 'serif', watermark: 18, showTranslation: true, showRoma: true,
  }) === false, '空歌词返回 false');
  const { lines, cur } = scenario(EN_LONG, 450);
  const ctx2 = new StubCtx();
  mod.drawExportNewLayout({
    ctx: ctx2, W: 720, H: 1280, layout: 'rainpoem', lines, lineIndex: 1,
    tMs: cur.start + 2000, nowSec: 3, bodyColor: '#fff', accentColor: '#8fd0ff',
    fontFamily: 'serif', watermark: 0, showTranslation: false, showRoma: false,
  });
  check(!ctx2.texts.some((t) => t.fontPx > 110), '水印关不画巨字');
  check(!ctx2.texts.some((t) => /想知道|xiang/.test(t.text)), '译文/罗马音关不画');
}

if (failures) {
  console.error(`\n${failures} 项失败`);
  process.exit(1);
}
console.log('exportNewLayouts 六版式导出绘制测试全过');
