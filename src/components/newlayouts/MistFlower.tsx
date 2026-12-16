import { useEffect, useRef } from 'react';

// 雾里看花 665 朦胧深邃（captain 2026-12-16 定换）：
// 移植 layout-665.html 参数——96x56 低分柔焦雾场放大
// 晕开（中景/前景两层）、花影柔焦打底+微清轮廓若隐
// 若现、深黛青底。画布铺满整窗，透明度跟背景滑杆，
// 自定义背景时不铺底渐变只叠雾花，透桌面不被挡。
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ss = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (x: number, y: number) => {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
};
function noise(x: number, y: number) {
  const ix = Math.floor(x); const iy = Math.floor(y);
  const fx = x - ix; const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx); const uy = fy * fy * (3 - 2 * fy);
  return lerp(
    lerp(hash(ix, iy), hash(ix + 1, iy), ux),
    lerp(hash(ix, iy + 1), hash(ix + 1, iy + 1), ux), uy,
  );
}
function fbm(x: number, y: number) {
  let v = 0; let amp = 0.58; let f = 1;
  for (let i = 0; i < 3; i++) { v += amp * noise(x * f, y * f); f *= 1.9; amp *= 0.44; }
  return v;
}

const FW = 96; const FH = 56;
interface FogBuf { c: HTMLCanvasElement; g: CanvasRenderingContext2D; img: ImageData }
function makeBuf(): FogBuf {
  const c = document.createElement('canvas');
  c.width = FW; c.height = FH;
  const g = c.getContext('2d')!;
  return { c, g, img: g.createImageData(FW, FH) };
}

export function MistFlowerCanvas({ customBg, reduceMotion }: {
  customBg?: boolean; reduceMotion?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const mid = makeBuf();
    const front = makeBuf();
    const fog = (t: number) => {
      const layers: [FogBuf, number, number, number, number, number][] = [
        [mid, 0.035, 134, 152, 166, 0.68],
        [front, 0.055, 172, 188, 200, 0.5],
      ];
      layers.forEach(([b, sp, r0, g0, b0, maxA], li) => {
        const d = b.img.data;
        for (let y = 0; y < FH; y++) {
          const ny = y / (FH - 1);
          const alt = 0.72 + 0.28 * Math.sin(ny * Math.PI * 0.9 + 0.15);
          for (let x = 0; x < FW; x++) {
            const nx = x / (FW - 1);
            const raw = fbm(nx * 1.65 - t * sp + li * 6, ny * 2.15 + Math.sin(nx * 2.2 + t * sp) * 0.14);
            const den = Math.min(0.7, ss(0.28, 0.82, raw) * alt * maxA);
            const i = (y * FW + x) * 4;
            d[i] = r0 + raw * 36; d[i + 1] = g0 + raw * 34; d[i + 2] = b0 + raw * 32;
            d[i + 3] = den * 255;
          }
        }
        b.g.putImageData(b.img, 0, 0);
      });
    };
    const flower = (W: number, H: number, cx: number, cy: number, R: number, rot: number, alpha: number) => {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
      for (let i = 0; i < 6; i++) {
        ctx.save(); ctx.rotate((i / 6) * Math.PI * 2);
        const len = R; const wid = R * 0.55;
        const g = ctx.createLinearGradient(0, 0, 0, -len);
        g.addColorStop(0, `rgba(96,114,126,${alpha * 0.1})`);
        g.addColorStop(0.55, `rgba(174,190,200,${alpha * 0.23})`);
        g.addColorStop(1, `rgba(222,204,210,${alpha * 0.28})`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-wid * 0.68, -len * 0.28, -wid * 0.84, -len * 0.72, 0, -len);
        ctx.bezierCurveTo(wid * 0.8, -len * 0.68, wid * 0.6, -len * 0.26, 0, 0);
        ctx.fill(); ctx.restore();
      }
      ctx.restore();
      void W; void H;
    };
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = reduceMotion ? 2.5 : (now - t0) / 1000;
      const W = cv.clientWidth; const H = cv.clientHeight;
      if (W > 0 && H > 0) {
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        ctx.clearRect(0, 0, W, H);
        if (!customBg) {
          const g = ctx.createLinearGradient(0, 0, 0, H);
          g.addColorStop(0, 'rgba(38,50,59,1)');
          g.addColorStop(0.46, 'rgba(24,33,40,1)');
          g.addColorStop(1, 'rgba(14,20,26,1)');
          ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        }
        fog(t);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = 0.52;
        ctx.drawImage(mid.c, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
        ctx.globalAlpha = 1;
        const R = Math.min(W, H) * 0.16;
        ctx.filter = 'blur(6px)';
        flower(W, H, W * 0.25, H * 0.42, R, -0.35, 0.9);
        flower(W, H, W * 0.78, H * 0.45, R * 0.94, 0.42, 0.85);
        ctx.filter = 'none';
        flower(W, H, W * 0.25, H * 0.42, R * 0.83, -0.35, 0.5);
        flower(W, H, W * 0.78, H * 0.45, R * 0.78, 0.42, 0.45);
        ctx.globalAlpha = 0.82;
        ctx.drawImage(mid.c, 0, 0, W, H);
        ctx.globalAlpha = 0.5;
        ctx.drawImage(front.c, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }
      if (!reduceMotion) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [customBg, reduceMotion]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{
        position: 'absolute', inset: 0, width: '100%', height: '100%',
        pointerEvents: 'none', zIndex: 0, opacity: 'var(--fs-bg-opacity, 1)',
      }}
    />
  );
}
