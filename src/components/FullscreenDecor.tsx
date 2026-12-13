import { useEffect, useRef } from 'react';
import type { FsDecorSet } from '../lib/fullscreenLayout';

// 透明装饰 canvas（89/90 定版）：纯素不渲染，其余五版适中亮、
// 稀疏点缀桌面但元素清晰可见，不喧宾夺主、不成片，歌词区不抢字。
// 性能节制：粒子数封顶、rAF 节流 33ms、暂停留静止帧、
// 页面隐藏停、卸载清理。装饰不随背景透明度淡出——透明
// 正是它叠桌面的场景。
interface P { x: number; y: number; s: number; v: number; ph: number; a: number; rot: number; vr: number; hue: number }

function make(n: number, sMin: number, sMax: number): P[] {
  return Array.from({ length: n }, () => ({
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

export default function FullscreenDecor({ decor, playing }: { decor: FsDecorSet; playing: boolean }) {
  const decorKey = decor.join(',');
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!decor.length) return;
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0; let w = 0; let h = 0;
    const resize = () => { w = canvas.clientWidth; h = canvas.clientHeight; canvas.width = w; canvas.height = h; };
    resize();
    window.addEventListener('resize', resize);
    const snow = make(90, 1.2, 5);
    const petals = make(48, 5, 13);
    const flies = make(36, 1.4, 3);
    const stars = make(170, 0.7, 2.3);
    const bubbles = make(24, 1.5, 5);
    const rain = make(110, 9, 22);
    const bigBubbles = make(34, 6, 27);
    const trailStars = make(150, 0.6, 2.1);
    let last = performance.now();
    const t0 = last;

    const draw = (t: number) => {
      const dt = Math.min(50, t - last); last = t;
      const time = (t - t0) / 1000;
      ctx.clearRect(0, 0, w, h);
      if (decor.includes('ripple')) {
        // 底部涟漪扩散高光弧 + 水面微光 + 气泡上升。
        const g = ctx.createLinearGradient(0, h * 0.72, 0, h);
        g.addColorStop(0, 'rgba(90,170,255,0)'); g.addColorStop(1, 'rgba(90,170,255,0.16)');
        ctx.fillStyle = g; ctx.fillRect(0, h * 0.72, w, h * 0.28);
        for (let k = 0; k < 4; k++) {
          const cx = w * (0.16 + k * 0.22); const cy = h * (0.86 + (k % 2) * 0.05);
          for (let rI = 0; rI < 3; rI++) {
            const frac = ((time * 0.22 + k * 0.23 + rI / 3) % 1);
            ctx.beginPath();
            ctx.ellipse(cx, cy, 30 + frac * 190, (30 + frac * 190) * 0.24, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(170,220,255,${(0.4 * (1 - frac)).toFixed(3)})`;
            ctx.lineWidth = 1.6; ctx.stroke();
          }
        }
        for (const b of bubbles) {
          b.y -= b.v * dt / 16.7 / 900; if (b.y < 0.55) { b.y = 1.02; b.x = Math.random(); }
          const x = (b.x + Math.sin(time + b.ph) * 0.006) * w; const y = b.y * h;
          ctx.beginPath(); ctx.arc(x, y, b.s, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(200,235,255,${(b.a * 0.7).toFixed(3)})`; ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath(); ctx.arc(x - b.s * 0.3, y - b.s * 0.3, Math.max(0.6, b.s * 0.22), 0, Math.PI * 2); ctx.fill();
        }
      }
      if (decor.includes('snow')) {
        for (const s of snow) {
          s.y += s.v * dt / 16.7 / 650; s.ph += 0.01 * dt / 16.7;
          if (s.y > 1.03) { s.y = -0.03; s.x = Math.random(); }
          const x = (s.x + Math.sin(s.ph) * 0.012) * w; const y = s.y * h;
          if (s.s > 3.4) {
            // 近景六角枝雪花
            ctx.save(); ctx.translate(x, y); ctx.rotate(s.rot + time * 0.15);
            ctx.strokeStyle = `rgba(240,248,255,${s.a.toFixed(3)})`; ctx.lineWidth = 1.1;
            for (let i = 0; i < 6; i++) {
              ctx.rotate(Math.PI / 3);
              ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s.s * 1.9);
              ctx.moveTo(0, -s.s * 1.1); ctx.lineTo(-s.s * 0.55, -s.s * 1.65);
              ctx.moveTo(0, -s.s * 1.1); ctx.lineTo(s.s * 0.55, -s.s * 1.65);
              ctx.stroke();
            }
            ctx.restore();
          } else {
            glow(ctx, x, y, s.s * 2.2, '235,245,255', s.a * 0.5);
            ctx.fillStyle = `rgba(245,250,255,${s.a.toFixed(3)})`;
            ctx.beginPath(); ctx.arc(x, y, s.s * 0.7, 0, Math.PI * 2); ctx.fill();
          }
        }
        const g = ctx.createLinearGradient(0, h * 0.9, 0, h);
        g.addColorStop(0, 'rgba(235,245,255,0)'); g.addColorStop(1, 'rgba(235,245,255,0.20)');
        ctx.fillStyle = g; ctx.fillRect(0, h * 0.9, w, h * 0.1);
      }
      if (decor.includes('firefly')) {
        // 235 萤火之森（captain 定）：底下三层波浪雾带去掉，
        // 只留萤火三层光晕呼吸游走，直接透桌面/背景。
        for (const f of flies) {
          f.ph += 0.008 * dt / 16.7;
          const x = (f.x + Math.sin(time * 0.22 * f.v + f.ph) * 0.035) * w;
          const y = (0.25 + f.y * 0.68 + Math.cos(time * 0.3 * f.v + f.ph * 1.7) * 0.03) * h;
          const breathe = 0.35 + 0.65 * Math.abs(Math.sin(time * f.v * 0.9 + f.ph));
          glow(ctx, x, y, f.s * 9, '255,224,140', 0.16 * breathe);
          glow(ctx, x, y, f.s * 4, '255,236,170', 0.35 * breathe);
          ctx.fillStyle = `rgba(255,248,210,${(0.9 * breathe).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(x, y, f.s * 0.8, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (decor.includes('sakura')) {
        for (const pt of petals) {
          pt.y += pt.v * dt / 16.7 / 520; pt.ph += 0.012 * dt / 16.7; pt.rot += pt.vr * dt / 16.7;
          if (pt.y > 1.05) { pt.y = -0.05; pt.x = Math.random(); }
          const x = (pt.x + Math.sin(pt.ph) * 0.02) * w; const y = pt.y * h;
          const squash = 0.45 + 0.55 * Math.abs(Math.sin(time * pt.v + pt.ph));
          ctx.save(); ctx.translate(x, y); ctx.rotate(pt.rot); ctx.scale(squash, 1);
          const g = ctx.createLinearGradient(0, -pt.s, 0, pt.s);
          g.addColorStop(0, `rgba(255,214,230,${pt.a})`);
          g.addColorStop(1, `rgba(247,140,185,${pt.a})`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(0, -pt.s);
          ctx.bezierCurveTo(pt.s * 0.9, -pt.s * 0.3, pt.s * 0.7, pt.s * 0.8, 0, pt.s);
          ctx.bezierCurveTo(-pt.s * 0.7, pt.s * 0.8, -pt.s * 0.9, -pt.s * 0.3, 0, -pt.s);
          ctx.fill();
          ctx.strokeStyle = `rgba(255,240,246,${pt.a * 0.7})`; ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(0, -pt.s * 0.8); ctx.lineTo(0, pt.s * 0.8); ctx.stroke();
          ctx.restore();
        }
      }
      if (decor.includes('galaxy')) {
        // 银河斜带星云柔光 + 星点闪烁十字芒 + 流星。
        ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.42);
        for (let i = 0; i < 26; i++) {
          const gx = (i / 25 - 0.5) * w * 1.25;
          const gy = Math.sin(i * 1.7) * h * 0.05;
          glow(ctx, gx, gy, h * 0.16, i % 3 ? '150,170,255' : '220,180,255', 0.035);
        }
        ctx.restore();
        for (const s of stars) {
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(time * s.v + s.ph));
          ctx.fillStyle = `rgba(235,242,255,${(s.a * tw).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.s * 0.65, 0, Math.PI * 2); ctx.fill();
          if (s.s > 1.9) {
            ctx.strokeStyle = `rgba(220,235,255,${(0.5 * tw).toFixed(3)})`; ctx.lineWidth = 0.8;
            const r = s.s * 4;
            ctx.beginPath();
            ctx.moveTo(s.x * w - r, s.y * h); ctx.lineTo(s.x * w + r, s.y * h);
            ctx.moveTo(s.x * w, s.y * h - r); ctx.lineTo(s.x * w, s.y * h + r);
            ctx.stroke();
          }
        }
        const meteorFrac = (time % 7) / 7;
        if (meteorFrac < 0.14) {
          const f = meteorFrac / 0.14;
          const mx = w * (0.85 - f * 0.45); const my = h * (0.08 + f * 0.3);
          const g = ctx.createLinearGradient(mx, my, mx + 130, my - 78);
          g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = g; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(mx + 130, my - 78); ctx.stroke();
        }
      }
      if (decor.includes('rain')) {
        // 117 雨丝：斜落细雨丝 + 底部涟漪椭圆。
        ctx.lineCap = 'round';
        for (const r of rain) {
          r.y += r.v * dt / 16.7 / 340; r.x -= r.v * dt / 16.7 / 2600;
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
      if (decor.includes('bubble')) {
        // 118 气泡：半透明气泡上浮带高光。
        for (const b of bigBubbles) {
          b.y -= b.v * dt / 16.7 / 1100; b.ph += 0.008 * dt / 16.7;
          if (b.y < -0.06) { b.y = 1.06; b.x = Math.random(); }
          const x = (b.x + Math.sin(b.ph) * 0.008) * w; const y = b.y * h;
          ctx.beginPath(); ctx.arc(x, y, b.s, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(170,205,245,${(0.05 + b.a * 0.05).toFixed(3)})`; ctx.fill();
          ctx.strokeStyle = `rgba(205,228,250,${(b.a * 0.65).toFixed(3)})`;
          ctx.lineWidth = 1.2; ctx.stroke();
          ctx.fillStyle = `rgba(255,255,255,${(b.a * 0.8).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x - b.s * 0.38, y - b.s * 0.42, Math.max(1.2, b.s * 0.16), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (decor.includes('startrail')) {
        // 123 星轨：星点绕中心弧线轨迹 + 闪烁（captain 定不要月亮）。
        // captain 定不要乱动：全体同一角速度缓慢匀速同向转动，
        // 不按各自随机速度乱窜（约 8 分钟一圈）。
        const cx = w * 0.52; const cy = h * 0.42;
        const spin = time * 0.013;
        for (const s of trailStars) {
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
    };
    let lastFrame = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - lastFrame < 33) return;
      lastFrame = t;
      draw(t);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [decorKey, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!decor.length) return null;
  return <canvas ref={ref} className="fs-decor" aria-hidden="true" />;
}
