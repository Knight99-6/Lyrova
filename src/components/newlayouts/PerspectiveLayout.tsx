import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { LyricLine } from '../../lib/lyrics';
import type { FsLayout, FsSubFit } from '../../lib/fullscreenLayout';
import { fsSubContainerStyle } from '../../lib/fullscreenLayout';

// 透视空间两版（captain 2026-12-15 定，预览 554–557 为原画；
// 暮光旋升 2026-12-27 captain 定删）：深空掠影（纵深飞掠）
// /潮汐星尘（景深漂浮）。真三维透视投影：
// 相机在原点看向 +z，f=H*1.15，远小近大、空气透视淡化、
// 按深度排序近遮挡远；字带朝向，横向压扁+剪切模拟转身，
// 唱到的字放大 1.35 倍、完全转正、点亮（无圈无光晕，
// captain 定）。130 颗三维星尘同投影。原画参数逐项移植，
// 适配真实歌词：逐字时间戳算连续进度 idx（中文逐字、
// 外文按单词不拆字母），上一句淡退、下一句预淡入，
// 背景透明叠版式渐变/自定义背景/透桌面；环境漂移用
// performance.now（暂停时歌词进度静止、空间照漂）。

import { drawPerspectiveScene, perspectiveInterpolatedTimeMs } from '../../lib/perspective';
// 深空星空照片：Pexels「Blue and White Starry Night Sky」
// Felix Mittermeier，Pexels License 免费可商用无需署名，
// https://www.pexels.com/photo/blue-and-white-starry-night-sky-4644812/
import deepspaceStarryB64 from '../../assets/deepspace-starry.jpg.b64?raw';
const deepspaceStarry = `data:image/jpeg;base64,${deepspaceStarryB64}`;
export { perspectiveMode, perspectiveLineFade, perspectiveCharAlpha, perspectiveSquishX, softLimit } from '../../lib/perspective';
export type { PerspectiveMode } from '../../lib/perspective';

export default function PerspectiveLayout(props: {
  layout: FsLayout;
  line?: LyricLine;
  prevLine?: LyricLine;
  nextLine?: LyricLine;
  lineIndex: number;
  tMs: number;
  palette: { accent: string; body: string; theme: string };
  sub?: ReactNode;
  subFit?: FsSubFit;
  onSeek?: () => void;
  nextColor?: string;
  customBg?: boolean;
  bgOpacity?: number; // 背景透明度 0–1（深空星空图跟滑杆）
}) {
  const { sub, subFit, onSeek } = props;

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ W: 0, H: 0, dpr: 1 });
  const latestRef = useRef(props);
  latestRef.current = props;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const starryImg = new Image();
    starryImg.src = deepspaceStarry;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = wrap.clientWidth;
      const H = wrap.clientHeight;
      sizeRef.current = { W, H, dpr };
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    // tMs 插值补帧（captain 2026-12-16 报深空卡）：父层
    // 时钟 33ms 节流，prop 歌词时间 30fps 步进、画布
    // 60fps，飞掠最快的深空一卡一卡。按 prop 更新节奏
    // 判播放中，墙钟外推最多 50ms 补齐；暂停时 prop 不
    // 变、外推封顶后冻结，seek 大跳变重置锚点不外推。
    const anchorRef = { tMs: Number.NaN, at: 0, playing: false };
    let raf = 0;
    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const { W, H, dpr } = sizeRef.current;
      if (!W || !H) return;
      const p = latestRef.current;
      if (p.tMs !== anchorRef.tMs) {
        const dTMs = p.tMs - anchorRef.tMs;
        const dWall = now - anchorRef.at;
        anchorRef.playing = Number.isFinite(dTMs) && dWall > 0
          && dTMs > 0 && dTMs < dWall * 2 + 80;
        anchorRef.tMs = p.tMs;
        anchorRef.at = now;
      }
      const tMs = perspectiveInterpolatedTimeMs(anchorRef.tMs, anchorRef.at, now, anchorRef.playing);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawPerspectiveScene(ctx, W, H, {
        layout: p.layout, prevLine: p.prevLine, line: p.line, nextLine: p.nextLine,
        lineIndex: p.lineIndex, tMs, nowSec: now / 1000,
        accent: p.palette.accent, body: p.palette.body, nextColor: p.nextColor,
        customBg: p.customBg, bgOpacity: p.bgOpacity, starryImage: starryImg,
      });
    };
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      onClick={onSeek}
      style={{
        position: 'relative', zIndex: 2,
        flex: 1,
        minHeight: 0,
        overflow: 'hidden',
        background: 'transparent',
        fontFamily: "'Noto Serif SC','Songti SC','SimSun',serif",
        userSelect: 'none',
        cursor: onSeek ? 'pointer' : undefined,
      }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />
      {sub ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 'calc(4% + 118px)',
            zIndex: 3,
            textAlign: 'center',
            fontSize: 14,
            lineHeight: 1.5,
            color: props.palette.body,
            opacity: 0.8,
            pointerEvents: 'none',
            padding: '0 24px', ...fsSubContainerStyle(subFit),
          }}
        >
          {sub}
        </div>
      ) : null}
    </div>
  );
}
