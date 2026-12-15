// 装饰真版绘制（全屏与导出视频共用同一份，captain 定型
// 399 气泡/409 樱吹雪/416 星河/437 雪/440 涟漪，萤火/
// 细雨/星轨原样）。导出不再画简化版，画面与全屏一致；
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
  private stars: P[]; private rain: P[]; private bigBubbles: P[];
  private trailStars: P[];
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
    this.rain = make(cap(110, 165), 9, 22);
    this.bigBubbles = make(cap(20, 30), 4, 20);
    this.trailStars = make(cap(150, 225), 0.6, 2.1);
  }

  setDegrade(v: number) { this.degrade = v; }
  private active<T>(arr: T[]): T[] {
    return this.degrade >= 1 ? arr : arr.slice(0, Math.ceil(arr.length * this.degrade));
  }

  // dtMs 本帧间隔毫秒（封顶 50），time 自开始秒数。
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, dtMs: number, time: number) {

if (this.decor.includes('ripple')) {
  // 440 水月镜花：去泡泡纯涟漪中间档，断续圈粗细变化。
  const g = ctx.createLinearGradient(0, h * 0.72, 0, h);
  g.addColorStop(0, 'rgba(90,170,255,0)'); g.addColorStop(1, 'rgba(90,170,255,0.14)');
  ctx.fillStyle = g; ctx.fillRect(0, h * 0.72, w, h * 0.28);
  for (let k = 0; k < 3; k++) {
    const cx = w * (0.2 + k * 0.3); const cy = h * (0.86 + (k % 2) * 0.05);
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
  ctx.lineCap = 'round';
  for (const r of this.active(this.rain)) {
    r.y += r.v * dtMs / 16.7 / 340; r.x -= r.v * dtMs / 16.7 / 2600;
    if (r.y > 1.03) { r.y = -0.03; r.x = Math.random() * 1.05; }
    const x = r.x * w; const y = r.y * h;
    ctx.strokeStyle = `rgba(175,205,240,${(r.a * 0.75).toFixed(3)})`;
    ctx.lineWidth = r.s > 17 ? 1.6 : 1.1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - r.s * 0.14, y + r.s); ctx.stroke();
  }
  for (let k = 0; k < 7; k++) {
    const frac = ((time * 0.35 + k * 0.17) % 1);
    const cx = w * (0.08 + k * 0.14); const cy = h * (0.94 + (k % 2) * 0.025);
    ctx.beginPath();
    ctx.ellipse(cx, cy, 8 + frac * 42, (8 + frac * 42) * 0.22, 0, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(170,205,240,${(0.35 * (1 - frac)).toFixed(3)})`;
    ctx.lineWidth = 1.1; ctx.stroke();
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
  const cx = w * 0.52; const cy = h * 0.42;
  const spin = time * 0.013;
  for (const s of this.active(this.trailStars)) {
    const ang = s.ph + spin;
    const rad = (0.08 + s.hue * 0.62) * Math.max(w, h);
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad * 0.72;
    if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(time * s.v + s.ph * 3));
    ctx.strokeStyle = `rgba(205,218,245,${(0.38 * tw).toFixed(3)})`;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rad, rad * 0.72, 0, ang - 0.045, ang);
    ctx.stroke();
    ctx.fillStyle = `rgba(238,243,255,${(s.a * tw).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(x, y, s.s * 0.75, 0, Math.PI * 2); ctx.fill();
  }
}
      }
}
