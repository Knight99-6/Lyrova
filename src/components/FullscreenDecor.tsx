import { useEffect, useRef } from 'react';
import { fsDecorDensityScale } from '../lib/fullscreenLayout';
import type { FsDecorDensity, FsDecorSet } from '../lib/fullscreenLayout';
import { DecorRenderer } from '../lib/decorDraw';

// 透明装饰 canvas：素心不渲染，其余 canvas 景深柔光叠在
// 背景层上，透明时叠桌面、歌词保持可读。绘制本体在
// lib/decorDraw，与导出视频共用同一份真版。
// 性能：粒子封顶、30fps 节流、dpr 封顶 1.5、暂停/隐藏停、
// 帧率持续低自动减粒子（降级后恢复需持续流畅，不横跳）。
export default function FullscreenDecor({ decor, density = 'normal', playing }: {
  decor: FsDecorSet; density?: FsDecorDensity; playing: boolean;
}) {
  const decorKey = decor.join(',');
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!decor.length) return;
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0; let w = 0; let h = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);
    const renderer = new DecorRenderer(decor, fsDecorDensityScale(density));
    let last = performance.now();
    const t0 = last;
    // 帧率降级：持续低于约 24fps 减半粒子，持续流畅才恢复一次。
    let degrade = 1;
    let slowFrames = 0;
    let fastFrames = 0;

    const draw = (t: number) => {
      const dt = Math.min(50, t - last); last = t;
      ctx.clearRect(0, 0, w, h);
      renderer.draw(ctx, w, h, dt, (t - t0) / 1000);
    };
    let lastFrame = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || t - lastFrame < 33) return;
      const frameMs = t - lastFrame;
      lastFrame = t;
      // 降级判定：节流后帧间隔持续 >42ms 视为低于约 24fps。
      if (frameMs > 42 && frameMs < 500) { slowFrames++; fastFrames = 0; } else if (frameMs <= 36) { fastFrames++; slowFrames = 0; }
      if (degrade >= 1 && slowFrames > 90) { degrade = 0.5; renderer.setDegrade(degrade); slowFrames = 0; fastFrames = 0; }
      else if (degrade < 1 && fastFrames > 300) { degrade = 1; renderer.setDegrade(degrade); fastFrames = 0; slowFrames = 0; }
      draw(t);
    };
    draw(performance.now());
    if (playing) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [decorKey, density, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!decor.length) return null;
  return <canvas ref={ref} className="fs-decor" aria-hidden="true" />;
}
