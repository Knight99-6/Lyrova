// 装饰真版绘制（全屏与歌词海报共用同一份，captain 定型
// 399 气泡/409 樱吹雪/416 星河/437 雪/440 涟漪，萤火/
// 细雨 631 疏雨真质感、星轨 624 去尾真质感 captain 批准）。
// 海报定格同一份真版，不画简化版；
// 粒子封顶与密度倍率在此，帧率降级由调用方 setDegrade。
import type { FsDecorSet } from './fullscreenLayout.js';

interface P { x: number; y: number; s: number; v: number; ph: number; a: number; rot: number; vr: number; hue: number }

function make(n: number, sMin: number, sMax: number): P[] {
  return Array.from({ length: Math.max(0, Math.round(n)) }, () => ({
    x: Math.random(), y: Math.random(),
    s: sMin + Math.random() * (sMax - sMin),
    v: 0.4 + Math.random(), ph: Math.random() * Math.PI * 2,
    a: 0.45 + Math.random() * 0.5, rot: Math.random() * Math.PI * 2,
    vr: (Math.random() - 0.5) * 0.02, hue: Math.random(),
  }));
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rgb: string, a: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${a})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}

export class DecorRenderer {
  private decor: FsDecorSet;
  private degrade = 1;
  private snow: P[]; private petals: P[]; private flies: P[];
  private stars: P[]; private bigBubbles: P[];
  // 631 细雨如丝：三层景深疏雨（远78/中54/近25）+地面细涟漪。
  private rainDrops: { layer: number; x: number; y: number; len: number; wid: number; spd: number; alpha: number; sway: number }[];
  private rainRipples: { x: number; y: number; r: number; max: number; a: number; age: number; life: number }[] = [];
  // 624 星轨漫游：真星沿轨慢转 + 极淡轨道线（去尾）。
  private trailStars: { r: number; a: number; mag: number; temp: number; tw: number }[];
  private trailDust: { x: number; y: number; s: number; o: number; temp: number }[];
  // 流星随机触发：间隔 4–11 秒，1–3 颗，统一右上往左下。
  private meteorNext = 1.5 + Math.random() * 3;
  private meteors: { start: number; x0: number; y0: number }[] = [];

  constructor(decor: FsDecorSet, densityScale: number) {
    this.decor = decor;
    const cap = (base: number, max: number) => Math.min(max, Math.round(base * densityScale));
    this.snow = make(cap(110, 170), 0.8, 4);
    this.petals = make(cap(42, 64), 3, 7.5);
    this.flies = make(cap(36, 54), 1.4, 3);
    this.stars = make(cap(200, 300), 0.4, 2.1);
    // 631 原画参数移植：疏雨六成、三层景深、无白点、风偏、
    // 地面细涟漪；密度倍率缩放、每层封顶 1.5 倍。
    const RAIN_LAYERS = [
      { n: 78, capN: 117, len: [7, 15], wid: [0.5, 0.8], spd: [260, 420], alpha: [0.05, 0.13] },
      { n: 54, capN: 81, len: [13, 26], wid: [0.7, 1.1], spd: [430, 650], alpha: [0.10, 0.22] },
      { n: 25, capN: 38, len: [24, 44], wid: [1.1, 1.7], spd: [680, 980], alpha: [0.18, 0.34] },
    ];
    const rr = (a: number, b: number) => a + Math.random() * (b - a);
    this.rainDrops = RAIN_LAYERS.flatMap((L, li) =>
      Array.from({ length: cap(L.n, L.capN) }, () => ({
        layer: li, x: Math.random() * 1.15 - 0.07, y: Math.random() * 1.1 - 0.1,
        len: rr(L.len[0], L.len[1]), wid: rr(L.wid[0], L.wid[1]),
        spd: rr(L.spd[0], L.spd[1]), alpha: rr(L.alpha[0], L.alpha[1]),
        sway: rr(0, Math.PI * 2),
      })));
    for (let i = 0; i < 16; i++) {
      const life = rr(0.7, 1.3);
      this.rainRipples.push({ x: Math.random(), y: rr(0.87, 0.985), r: rr(1, 3), max: rr(9, 26), a: rr(0.10, 0.24), age: Math.random() * life, life });
    }
    this.bigBubbles = make(cap(20, 30), 4, 20);
    // 624 原画参数移植：确定性种子构图、150 真星（密度倍率
    // 缩放、封顶 225）+ 260 尘星（封顶 390）。
    let seed = 20261216;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    this.trailStars = Array.from({ length: cap(150, 225) }, () => ({
      r: 0.06 + Math.pow(rnd(), 1.35) * 0.62,
      a: rnd() * Math.PI * 2,
      mag: Math.pow(rnd(), 2.6),
      temp: Math.min(4, Math.floor(rnd() * 5)),
      tw: rnd() * Math.PI * 2,
    }));
    this.trailDust = Array.from({ length: cap(260, 390) }, () => ({
      x: rnd(), y: rnd(), s: 0.4 + rnd() * 0.9, o: 0.10 + rnd() * 0.30,
      temp: Math.floor(rnd() * 5),
    }));
  }

  setDegrade(v: number) { this.degrade = v; }
  private active<T>(arr: T[]): T[] {
    return this.degrade >= 1 ? arr : arr.slice(0, Math.ceil(arr.length * this.degrade));
  }

  // dtMs 本帧间隔毫秒（封顶 50），time 自开始秒数。
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, dtMs: number, time: number) {

if (this.decor.includes('ripple')) {
  // 440 水月镜花：去泡泡纯涟漪中间档，断续圈粗细变化。
  // captain 实报水面层太高切画面：压到八成半以下，涟漪
  // 中心随之下移，渐变减淡不留异色硬边。
  const g = ctx.createLinearGradient(0, h * 0.85, 0, h);
  g.addColorStop(0, 'rgba(90,170,255,0)'); g.addColorStop(1, 'rgba(90,170,255,0.10)');
  ctx.fillStyle = g; ctx.fillRect(0, h * 0.85, w, h * 0.15);
  for (let k = 0; k < 3; k++) {
    const cx = w * (0.2 + k * 0.3); const cy = h * (0.905 + (k % 2) * 0.04);
    for (let rI = 0; rI < 3; rI++) {
      const frac = ((time * 0.11 + k * 0.37 + rI / 3) % 1);
      const rx = 24 + frac * 170; const ry = rx * 0.22;
      for (let seg = 0; seg < 40; seg++) {
        if ((seg * 7 + k * 3 + rI) % 5 === 0) continue;
        const a0 = seg / 40 * Math.PI * 2; const a1 = (seg + 1) / 40 * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, a0, a1);
        ctx.strokeStyle = `rgba(175,222,255,${(0.34 * (1 - frac) * (0.5 + 0.5 * Math.abs(Math.sin(a0 * 1.5 + k)))).toFixed(3)})`;
        ctx.lineWidth = 0.8 + frac * 1.1; ctx.stroke();
      }
    }
  }
}
if (this.decor.includes('snow')) {
  // 437 雪落无声：柔光雪点景深虚实，亮度调暗，无六角枝。
  for (const s of this.active(this.snow)) {
    const depth = (s.s - 0.8) / 3.2;
    s.y += (0.0006 + depth * 0.0016) * dtMs / 16.7; s.ph += 0.008 * dtMs / 16.7;
    if (s.y > 1.03) { s.y = -0.03; s.x = Math.random(); }
    const x = (s.x + Math.sin(s.ph) * (0.006 + depth * 0.014)) * w; const y = s.y * h;
    const r = 0.8 + depth * 3.2;
    const a = 0.13 + depth * 0.3;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
    g.addColorStop(0, `rgba(248,251,255,${a.toFixed(3)})`);
    g.addColorStop(0.45, `rgba(235,244,255,${(a * 0.45).toFixed(3)})`);
    g.addColorStop(1, 'rgba(230,240,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, Math.PI * 2); ctx.fill();
  }
  const g = ctx.createLinearGradient(0, h * 0.9, 0, h);
  g.addColorStop(0, 'rgba(235,245,255,0)'); g.addColorStop(1, 'rgba(235,245,255,0.09)');
  ctx.fillStyle = g; ctx.fillRect(0, h * 0.9, w, h * 0.1);
}
if (this.decor.includes('firefly')) {
  for (const f of this.active(this.flies)) {
    f.ph += 0.008 * dtMs / 16.7;
    const x = (f.x + Math.sin(time * 0.22 * f.v + f.ph) * 0.035) * w;
    const y = (0.25 + f.y * 0.68 + Math.cos(time * 0.3 * f.v + f.ph * 1.7) * 0.03) * h;
    const breathe = 0.35 + 0.65 * Math.abs(Math.sin(time * f.v * 0.9 + f.ph));
    glow(ctx, x, y, f.s * 9, '255,224,140', 0.16 * breathe);
    glow(ctx, x, y, f.s * 4, '255,236,170', 0.35 * breathe);
    ctx.fillStyle = `rgba(255,248,210,${(0.9 * breathe).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x, y, f.s * 0.8, 0, Math.PI * 2); ctx.fill();
  }
}
if (this.decor.includes('sakura')) {
  // 409 樱吹雪：小花瓣、瓣尖缺口、淡色翻转明暗、慢飘。
  for (const pt of this.active(this.petals)) {
    pt.y += pt.v * dtMs / 16.7 / 1400; pt.ph += 0.012 * dtMs / 16.7; pt.rot += pt.vr * dtMs / 16.7;
    if (pt.y > 1.05) { pt.y = -0.05; pt.x = Math.random(); }
    const x = (pt.x + Math.sin(pt.ph) * 0.03) * w; const y = pt.y * h;
    const flip = Math.sin(time * pt.v + pt.ph);
    const squash = 0.3 + 0.7 * Math.abs(flip);
    const light = 0.75 + 0.25 * flip;
    ctx.save(); ctx.translate(x, y); ctx.rotate(pt.rot); ctx.scale(squash, 1);
    const s = pt.s;
    const g = ctx.createLinearGradient(0, -s, 0, s);
    g.addColorStop(0, `rgba(255,228,238,${(pt.a * light).toFixed(3)})`);
    g.addColorStop(1, `rgba(246,170,200,${(pt.a * light).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, s);
    ctx.bezierCurveTo(s * 0.85, s * 0.45, s * 0.8, -s * 0.55, s * 0.28, -s * 0.92);
    ctx.lineTo(0, -s * 0.62);
    ctx.lineTo(-s * 0.28, -s * 0.92);
    ctx.bezierCurveTo(-s * 0.8, -s * 0.55, -s * 0.85, s * 0.45, 0, s);
    ctx.fill();
    ctx.restore();
  }
}
if (this.decor.includes('galaxy')) {
  // 416 星河滚烫：真星去十字、随机闪、淡细流星随机触发。
  ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.42);
  for (let i = 0; i < 26; i++) {
    const gx = (i / 25 - 0.5) * w * 1.25;
    const gy = Math.sin(i * 1.7) * h * 0.05;
    glow(ctx, gx, gy, h * 0.16, i % 3 ? '150,170,255' : '220,180,255', 0.035);
  }
  ctx.restore();
  for (const s of this.active(this.stars)) {
    const tw = Math.max(0.12, 0.55 + 0.45 * Math.sin(time * (0.4 + s.v) + s.ph)
      + 0.25 * Math.sin(time * (0.4 + s.v) * 2.7 + s.ph * 3.1));
    const x = s.x * w; const y = s.y * h;
    const col = s.hue < 0.3 ? '255,232,200' : s.hue < 0.7 ? '240,245,255' : '190,215,255';
    if (s.s > 1.1) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, s.s * 4.5);
      g.addColorStop(0, `rgba(${col},${(0.5 * tw).toFixed(3)})`);
      g.addColorStop(0.3, `rgba(${col},${(0.14 * tw).toFixed(3)})`);
      g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, s.s * 4.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = `rgba(${col},${(0.85 * tw).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x, y, s.s * 0.62, 0, Math.PI * 2); ctx.fill();
  }
  if (time >= this.meteorNext) {
    const n = 1 + (Math.random() < 0.35 ? 1 : 0) + (Math.random() < 0.12 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      this.meteors.push({ start: time + i * (0.15 + Math.random() * 0.35), x0: 0.62 + Math.random() * 0.36, y0: 0.04 + Math.random() * 0.2 });
    }
    this.meteorNext = time + 4 + Math.random() * 7;
  }
  this.meteors = this.meteors.filter((m) => time - m.start < 1.4);
  for (const m of this.meteors) {
    const f = (time - m.start) / 1.4;
    if (f < 0) continue;
    const env = Math.sin(f * Math.PI);
    const mx = w * (m.x0 - f * 0.42); const my = h * (m.y0 + f * 0.27);
    const dx = 0.85; const dy = -0.51;
    const len = 150 * (0.4 + 0.6 * env);
    for (let k = 0; k < 26; k++) {
      const t0 = k / 26; const t1 = (k + 1) / 26;
      ctx.beginPath();
      ctx.moveTo(mx + dx * len * t0, my + dy * len * t0);
      ctx.lineTo(mx + dx * len * t1, my + dy * len * t1);
      ctx.strokeStyle = `rgba(235,242,255,${(0.38 * env * Math.pow(1 - t0, 1.8)).toFixed(3)})`;
      ctx.lineWidth = 1.1 * Math.pow(1 - t0, 1.2) + 0.2; ctx.lineCap = 'round'; ctx.stroke();
    }
    const hg = ctx.createRadialGradient(mx, my, 0, mx, my, 4);
    hg.addColorStop(0, `rgba(255,255,255,${(0.95 * env).toFixed(3)})`);
    hg.addColorStop(0.4, `rgba(220,235,255,${(0.35 * env).toFixed(3)})`);
    hg.addColorStop(1, 'rgba(220,235,255,0)');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill();
  }
}
if (this.decor.includes('rain')) {
  // 631 细雨如丝疏雨真质感（captain 批准，原画参数移植）：
  // 三层景深、每滴长短粗细落速独立、头亮尾淡渐变无白点、
  // 阵风风偏缓变、明暗呼吸不闪、地面细涟漪。
  const LAYERS = [
    { len: [7, 15], spd: [260, 420], alpha: [0.05, 0.13], blur: true },
    { len: [13, 26], spd: [430, 650], alpha: [0.10, 0.22], blur: false },
    { len: [24, 44], spd: [680, 980], alpha: [0.18, 0.34], blur: false },
  ];
  const rr = (a: number, b: number) => a + Math.random() * (b - a);
  const dt = Math.min(0.05, dtMs / 1000);
  const g = ctx.createLinearGradient(0, h * 0.84, 0, h);
  g.addColorStop(0, 'rgba(140,175,220,0)'); g.addColorStop(1, 'rgba(140,175,220,0.07)');
  ctx.fillStyle = g; ctx.fillRect(0, h * 0.84, w, h * 0.16);
  const wind = 0.10 + 0.045 * Math.sin(time * 0.37) + 0.02 * Math.sin(time * 1.13);
  ctx.lineCap = 'round';
  for (const d of this.active(this.rainDrops)) {
    const L = LAYERS[d.layer];
    d.y += d.spd * dt / h;
    d.x += wind * d.spd * dt / w * 0.55 + Math.sin(time * 2 + d.sway) * 0.00012;
    if (d.y > 1.02) {
      if (d.layer > 0 && Math.random() < 0.4 && this.rainRipples.length < 60) {
        this.rainRipples.push({ x: ((d.x % 1) + 1) % 1, y: rr(0.87, 0.985), r: rr(1, 3), max: rr(9, 26), a: rr(0.10, 0.24), age: 0, life: rr(0.7, 1.3) });
      }
      d.y = rr(-0.12, -0.02); d.x = Math.random() * 1.15 - 0.07;
      d.len = rr(L.len[0], L.len[1]); d.spd = rr(L.spd[0], L.spd[1]); d.alpha = rr(L.alpha[0], L.alpha[1]);
    }
    if (d.x > 1.08) d.x -= 1.15;
    const x = d.x * w; const y = d.y * h;
    const breathe = 0.72 + 0.28 * Math.sin(time * 0.45 + d.sway * 2.7);
    const dx = -wind * d.len; const dy = d.len;
    const lg = ctx.createLinearGradient(x - dx, y - dy, x, y);
    lg.addColorStop(0, 'rgba(190,214,240,0)');
    lg.addColorStop(0.75, `rgba(190,214,240,${(d.alpha * 0.55 * breathe).toFixed(3)})`);
    lg.addColorStop(1, `rgba(205,225,248,${(d.alpha * 0.85 * breathe).toFixed(3)})`);
    ctx.strokeStyle = lg; ctx.lineWidth = d.wid;
    if (L.blur) { ctx.shadowColor = 'rgba(170,200,235,0.35)'; ctx.shadowBlur = 2; } else ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.moveTo(x - dx, y - dy); ctx.lineTo(x, y); ctx.stroke();
  }
  ctx.shadowBlur = 0;
  for (let j = this.rainRipples.length - 1; j >= 0; j--) {
    const rp = this.rainRipples[j]; rp.age += dt;
    const p = rp.age / rp.life;
    if (p >= 1) { this.rainRipples.splice(j, 1); continue; }
    const r = rp.r + (rp.max - rp.r) * (1 - Math.pow(1 - p, 2));
    ctx.strokeStyle = `rgba(185,212,242,${(rp.a * (1 - p)).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(rp.x * w, rp.y * h, r, r * 0.30, 0, 0, Math.PI * 2); ctx.stroke();
    if (p < 0.6) {
      ctx.strokeStyle = `rgba(185,212,242,${(rp.a * 0.5 * (1 - p)).toFixed(3)})`;
      ctx.beginPath(); ctx.ellipse(rp.x * w, rp.y * h, r * 0.55, r * 0.17, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
}
if (this.decor.includes('bubble')) {
  // 399 浮光掠影：真气泡薄膜虹彩边缘+高光弧，小而密。
  for (const b of this.active(this.bigBubbles)) {
    b.y -= b.v * dtMs / 16.7 / 2400; b.ph += 0.006 * dtMs / 16.7;
    if (b.y < -0.08) { b.y = 1.08; b.x = Math.random(); }
    const x = (b.x + Math.sin(b.ph) * 0.008) * w; const y = b.y * h;
    const r = b.s * (w / 1600 + 0.55);
    for (let k = 0; k < 48; k++) {
      const a0 = k / 48 * Math.PI * 2; const a1 = (k + 1.5) / 48 * Math.PI * 2;
      const hue = (b.hue * 360 + a0 * 57 + time * 4) % 360;
      const alpha = 0.05 + 0.16 * Math.pow(Math.abs(Math.sin(a0 - 0.8)), 2);
      ctx.beginPath(); ctx.arc(x, y, r, a0, a1);
      ctx.strokeStyle = `hsla(${hue.toFixed(0)},85%,78%,${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.4; ctx.stroke();
    }
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.07)');
    g.addColorStop(0.7, 'rgba(180,210,245,0.015)');
    g.addColorStop(1, 'rgba(160,200,250,0.05)');
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, r * 0.82, -2.45, -1.75);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = Math.max(1, r * 0.07); ctx.lineCap = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, r * 0.86, 0.55, 0.95);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = Math.max(1, r * 0.05); ctx.stroke();
  }
}
if (this.decor.includes('startrail')) {
  // 624 星轨漫游去尾真质感（captain 批准，原画参数移植）：
  // 6 条极淡椭圆轨道线近亮远淡、150 真星小核+极短柔光
  // 沿轨慢转（整圈约 5 分钟）、260 尘星打底，无月亮不闪。
  const TEMPS = [
    ['255,244,224', '255,214,160'], ['255,255,255', '205,222,255'],
    ['219,233,255', '150,185,255'], ['255,227,192', '255,190,120'],
    ['198,220,255', '130,170,255'],
  ];
  const TILT = 0.44; const ROT = 0.021;
  const cx = w * 0.5; const cy = h * 0.46; const R = Math.max(w, h) * 0.78;
  const pos = (r: number, a: number) => ({
    x: cx + Math.cos(a) * r * R,
    y: cy + Math.sin(a) * r * R * TILT,
    depth: Math.sin(a),
  });
  for (const d of this.active(this.trailDust)) {
    ctx.fillStyle = `rgba(${TEMPS[d.temp][0]},${d.o.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(d.x * w, d.y * h, d.s, 0, Math.PI * 2); ctx.fill();
  }
  ctx.lineCap = 'round';
  for (const ring of [0.14, 0.22, 0.31, 0.40, 0.50, 0.60]) {
    for (let j = 0; j < 72; j++) {
      const a0 = j / 72 * Math.PI * 2; const a1 = (j + 1) / 72 * Math.PI * 2;
      const p0 = pos(ring, a0); const p1 = pos(ring, a1);
      const near = 0.5 + 0.5 * ((p0.depth + p1.depth) / 2);
      ctx.strokeStyle = `rgba(165,190,235,${(0.018 + 0.035 * near).toFixed(3)})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }
  }
  const order = this.active(this.trailStars).slice()
    .sort((p, q) => Math.sin(p.a + time * ROT) - Math.sin(q.a + time * ROT));
  for (const s of order) {
    const p = pos(s.r, s.a + time * ROT);
    if (p.x < -30 || p.x > w + 30 || p.y < -30 || p.y > h + 30) continue;
    const breathe = 1 + 0.05 * Math.sin(time * 0.5 + s.tw);
    const near = 0.72 + 0.28 * p.depth;
    const coreR = (0.55 + s.mag * 1.25) * breathe * (0.85 + 0.15 * p.depth);
    const haloR = coreR * (3.6 + s.mag * 2.4);
    const a = (0.35 + s.mag * 0.65) * near;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
    g.addColorStop(0, `rgba(${TEMPS[s.temp][1]},${(0.50 * a).toFixed(3)})`);
    g.addColorStop(0.25, `rgba(${TEMPS[s.temp][1]},${(0.20 * a).toFixed(3)})`);
    g.addColorStop(0.55, `rgba(${TEMPS[s.temp][1]},${(0.06 * a).toFixed(3)})`);
    g.addColorStop(1, `rgba(${TEMPS[s.temp][1]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = `rgba(${TEMPS[s.temp][0]},${Math.min(1, a + 0.25).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, coreR, 0, Math.PI * 2); ctx.fill();
  }
}
      }
}
