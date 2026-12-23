import type { ReactNode } from 'react';
import type { FsLayout, FsSubFit } from '../lib/fullscreenLayout';
import type { LyricLine } from '../lib/lyrics';
import StarLetter from './newlayouts/StarLetter';
import RainPoem from './newlayouts/RainPoem';
import FallFlower from './newlayouts/FallFlower';
import PerspectiveLayout from './newlayouts/PerspectiveLayout';
import { NeonBlinds, Prism, ShadowDuet } from './newlayouts/TrioLayouts';

// 新版式（captain 2026-12-15 定型，13:31 要求与预览百分百
// 复刻）：星轨折信/雨落成诗/落花化蝶（星河落字同日删）
// + 透视空间四版深空掠影/星团环绕/暮光旋升/潮汐星尘
// （554–557 原画）。各自独立组件，本文件只做分发。
interface Palette { accent: string; body: string; theme: string }

export default function FullscreenNewLayout(props: {
  layout: FsLayout;
  line?: LyricLine;
  prevLine?: LyricLine;
  nextLine?: LyricLine;
  lineIndex: number;
  tMs: number;
  palette: Palette;
  watermarkOpacity: number;
  sub?: ReactNode;
  subFit?: FsSubFit;
  onSeek?: () => void;
  nextColor?: string;
  customBg?: boolean;
}) {
  const { layout, subFit, customBg, ...rest } = props;
  // subFit 全版式译文适配（captain 2026-12-23 实报有些版式
  // 罗马音/译文挡正文：透视/三版此前没接，长句向上换行压字）。
  switch (layout) {
    case 'rainpoem': return <RainPoem {...rest} subFit={subFit} />;
    case 'fallflower': return <FallFlower {...rest} subFit={subFit} />;
    case 'deepspace':
    case 'starcluster':
    case 'twilightrise':
    case 'tidedust':
      return <PerspectiveLayout layout={layout} {...rest} subFit={subFit} />;
    case 'neonblinds': return <NeonBlinds {...rest} subFit={subFit} customBg={customBg} />;
    case 'prism': return <Prism {...rest} subFit={subFit} />;
    case 'shadowduet': return <ShadowDuet {...rest} subFit={subFit} />;
    default: return <StarLetter {...rest} subFit={subFit} />;
  }
}
