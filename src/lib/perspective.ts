// 透视四版全屏绘制：真三维投影、字朝向压扁剪切、
// 唱到放大1.35转正点亮无圈无光晕、130星尘、安全边距
// 软限位、暮光不提前淡出。改画法只改这里。
//
// 2026-12-16 审计修复（captain 报英文 Wonder 重叠）：
// 1. 英文单词用 measureText 真实宽度算半宽。旧公式
//    halfW=size*0.62*sqrt(字母数) 把 6 字母词真实半宽
//    （约 0.55em/字母）低估约 1.5 倍，软限位拦不住、
//    相邻词互相压。长句 fit 改按有效宽度（中文=1、
//    英文词≈真实 em 宽）算，英文长句不再按词数误判短句。
// 2. 上/下句与当前句同几何叠画是重叠主因：上句在当前句
//    开唱时 fade 仍为 1、0.7s 才退完，下句提前 0.6s
//    淡入，三句同空间。现上/下句推远一层（z+280/380、
//    纵向错开、透明度封顶），上句在当前句开唱前 0.3s
//    开始加速退、开唱后 0.2s 退干净，下句只提前 0.35s
//    预淡入。当前句几何/字号/颜色不变。
// 3. 屏幕空间重叠分离：同深度层（|Δz|≤240）的字盒
//    重叠时迭代推开，当前字不动、上/下句让位最多；
//    深空掠影只纵向推（横向飞出是设计动作不拦）。
//    分离后仍压住当前句的上/下句字再压暗，不抢读。
// 6. 2026-12-16 captain 要星团原来的：轨道/颜色/字形/
//    透明度/压扁/分层/分离参数全还原原版，只留必需
//    最小修——防吞字只改轨道 z 整圈在相机前（旧公式
//    sin 负半圈到相机后透明度归零），防重叠只改抖动
//    种子带句号+分离不看深度差（旧 |Δz|>240 跳过，
//    轨道 z 跨度 700 多数字对根本没分离）。
// 5. 2026-12-16 captain 报星团吞字/深空卡/末字跳出：
//    深空 tMs 父层 33ms 节流、画布 60fps 步进
//    卡顿，组件内插值补帧；唱过飞出镜头淡出按推远前
//    z 算，句切换 zPush 不把已飞出字推回画面跳出来，
//    当前字放大/转正/点亮改 120ms 平滑不瞬跳。
// 8. 2026-12-16 captain 报暮光字上升卡卡不协调：
//    重叠分离每帧从零重算，推开轴在横/纵间翻转时
//    字单帧跳几十像素（模拟实测最大 97px/帧）；当前
//    字放大/转正/点亮瞬跳、字号取整步进也一顿一顿。
//    现暮光分离位移时域平滑（时间常数低通，翻转
//    变成滑行）、强调 120ms 平滑进出（同深空）、
//    字号不取整。螺旋形状/转速/颜色/字形原样。
// 7. 2026-12-16 captain 批修暮光三句叠/潮汐飘散，
//    原样式不变：暮光三句同螺旋几何，zPush 280/380
//    超分离深度门槛 240，三句基本不分离也不压暗；
//    潮汐同理且 z 种子不带句号三句同深度。现暮光/
//    潮汐分离不看深度差、压住当前句的背景字不看
//    深度压暗（同星团口径）；潮汐 z 种子带句号，
//    漂移/镜头横摇幅度减半字不飘散，散布位置、
//    螺旋/潮汐形状、转速、颜色、字形全原样。
// 9. 2026-12-17 captain 定暮光旋升/星团环绕唱到当前
//    字只要高亮、不要字抖动：这两版强调只走颜色/透明
//    度，不再放大 1.35 倍、不再转正（星团原瞬切放大
//    转正最跳）；星团高亮也改 120ms 平滑。轨道/螺旋
//    形状、转速、颜色、字形及其余两版全原样。
// 10. 2026-12-17 captain 定潮汐/深空也不要抖，且暮光/
//    星团修了还是乱抖。模拟量化（60fps 三句连唱含句
//    切换）改前最大单帧位移深空 196/星团 86/暮光 68/
//    潮汐 88px，全出在句切换帧：上一句分层进度锚点
//    提前 300ms 起算，切换瞬间进度已 62% 推远/压暗
//    瞬跳；压住当前句的背景字压暗是开关瞬切；星团
//    分层瞬切、分离位移只有暮光平滑；当前字分离权重
//    0/1 翻转；唱完透明度基数瞬跳；潮汐强调瞬切放大
//    转正、深空仍放大转正。现四版强调形变恒 0 只高
//    亮、强调全 120ms 平滑；上一句分层/淡出从切换
//    时刻起算渐退；压暗按重叠深度连续；分离位移四
//    版全时域平滑、权重随强调/分层连续；唱完透明度
//    150ms 渐变；字号四版全不取整。各版形状/转速/
//    颜色/字形/终态分层量全原样，只去跳变。
// 11. 2026-12-17 captain 看四版预览仍指暮光/星团乱抖
//    重查：上一批只去瞬跳，60fps 量化加速度 p99 仍
//    暮光 6.2/星团 5.4px/帧²。两源：一阶分离平滑只
//    限速不限加速度，目标翻转速度当帧反向；句切换
//    分层 350/500ms 拉近推远太快，下一句字加速冲
//    镜头（单帧步长涨到 13px）。现分离改二阶弹簧
//    限加速度+限速，分层过渡拉长到 800/900ms 摊匀；
//    改后加速度 p99 暮光 0.44/星团 0.40、步长 p99
//    5.5/3.9px。各版形状/转速/颜色/字形/终态分层原样。
// 12. 2026-12-17 captain 指星团/暮光上一句没完全消失
//    下一句就出来了：上一句 520ms 渐退、下一句提前
//    480ms 预淡入，两头都拖长、三句长时间同屏。现透明
//    度与分层几何解耦：几何仍 480–520ms 平滑推拉不回
//    抖，透明度上一句切换后 300ms 退净、下一句只提前
//    150ms 露头且开唱后 200ms 才全亮（入场曲线 slot2/
//    slot1 共用，切换帧连续不跳）；句长 ≥450ms 时上一
//    句退净前下一句绝不露头，三句不再同屏。
// 4. 字号基准改 refDim=min(W,H)：旧 H*0.085 在竖屏
//    720×1280 竖屏里字号是横屏的 1.78 倍，词宽占屏
//    过大。横屏/常规全屏 refDim=H，观感不变。
// 13. 2026-12-26 captain 批准潮汐 v5 预览：逐字唱完
//    即碎成星尘（最后 90ms 亮成星核、字形采样约 115
//    颗径向爆开、潮汐带走 0.85–1.45s 消散），没唱到
//    的字留原地；字密改散布间距保底（softLimit 先行
//    再分离，免边缘字被软限位压堆）+ 长句缓缩提前到
//    12 字。只动 mode 3，漂移/横摇/配色/背景星尘与
//    其他三版零改动。粉碎年龄按歌词时间 tMs 算：暂停
//    冻结、拖进度/切歌自动对齐，无粒子状态残留。
// 14. 2026-12-26 captain 定删星团环绕，这套搬深空
//    掠影（space5+高亮A去点批准）：黑太空星空照片
//    缓慢漂移+星闪、细粉边从远处飞来边组成字、出屏
//    碎成细粉飘出、粉字交叉淡化过渡协调、银白渐变
//    高亮无星芒点、自定义背景星空滤色融合交相辉映、
//    降密字不抖。只动 mode 0，暮光/潮汐零改动。阶段
//    按歌词时间算：暂停冻结、seek 对齐无残留。
import type { LyricLine } from './lyrics.js';
import { fsCharCells } from './fullscreenLayout.js';
import type { FsLayout } from './fullscreenLayout.js';

export type PerspectiveMode = 0 | 3; // 暮光旋升 mode 2 已删（captain 2026-12-27 定）

export function perspectiveMode(layout: FsLayout): PerspectiveMode {
  switch (layout) {
    case 'tidedust': return 3;
    default: return 0; // deepspace
  }
}

interface PreparedLine {
  absIndex: number;
  startMs: number;
  endMs: number;
  lastCellEndMs: number;
  cells: { ch: string; start: number; end: number }[];
}

// 逐帧 prepare 三句旧版每帧重切字分配数组（60fps GC
// 抖动源之一）：按 line 对象身份缓存 cells/末字时刻，
// 歌词行对象解析后不变，WeakMap 不留旧歌。
const preparedCache = new WeakMap<object, { cells: PreparedLine['cells']; lastCellEndMs: number }>();
function prepareLine(line: LyricLine | undefined, absIndex: number): PreparedLine | null {
  if (!line) return null;
  let hit = preparedCache.get(line);
  if (!hit) {
    const cells = fsCharCells(line);
    if (!cells.length) return null;
    hit = { cells, lastCellEndMs: Math.max(...cells.map((c) => c.end)) };
    preparedCache.set(line, hit);
  }
  return {
    absIndex,
    startMs: line.start,
    endMs: line.end,
    lastCellEndMs: hit.lastCellEndMs,
    cells: hit.cells,
  };
}

function hash(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// 字号/间距基准边：横屏 = H（与定版一致），竖屏 = W，
// 不让竖屏字号随高度膨胀。
export function perspectiveRefDim(W: number, H: number): number {
  return Math.max(1, Math.min(W, H));
}

// 句淡入淡出：0.6s 入、0.7s 出。淡出锚点取行尾与末字
// 结束的较晚者——当前句没唱完（末字未结束）绝不开始淡出，
// 行尾时间戳早于末字时也不提前（captain 2026-12-15 实测
// 暮光旋升长句末字提前淡出）。
export function perspectiveLineFade(
  startMs: number,
  endMs: number,
  lastCellEndMs: number,
  tMs: number,
): number {
  const fadeOutStart = Math.max(endMs, lastCellEndMs);
  return clamp((tMs - (startMs - 600)) / 600)
    * clamp((fadeOutStart + 700 - tMs) / 700);
}

// 三句分层淡化：slot 0=上一句、1=当前句、2=下一句。
// captain 2026-12-17 指星团/暮光上一句没完全消失下
// 一句就出来了：透明度与分层几何解耦，几何仍走
// perspectiveSlotBlend 的 480–520ms 平滑推拉（不回抖），
// 透明度收紧——上一句锚当前句开唱时刻、切换后 300ms
// 退净；入场句（slot2 下一句 / slot1 当前句共用同一条
// 曲线）只提前 150ms 露头、开唱后 200ms 才全亮，slot
// 在开唱时刻翻转时因子连续不跳。句长 ≥450ms 时上一句
// 退净（+300）前下一句绝不露头（下句开唱-150），三句
// 不再同屏。anchor：slot0=当前句开唱，slot1/2=本句开唱；
// ownStartMs=本句开唱，短句上一句因子不超它入场时的
// 亮度，免切换瞬间整句变亮。anchor 缺失退回原 fade。
const smoothstep = (v: number) => { const k = clamp(v); return k * k * (3 - 2 * k); };
export function perspectiveSlotFade(
  slot: 0 | 1 | 2,
  fade: number,
  tMs: number,
  anchorMs: number | undefined,
  ownStartMs?: number,
): number {
  if (anchorMs === undefined || !Number.isFinite(anchorMs)) return fade;
  if (slot === 0) {
    let factor = 1 - smoothstep((tMs - anchorMs) / 300);
    if (ownStartMs !== undefined && Number.isFinite(ownStartMs)) {
      factor = Math.min(factor, smoothstep((tMs - (ownStartMs - 150)) / 350));
    }
    return fade * factor;
  }
  return fade * smoothstep((tMs - (anchorMs - 150)) / 350);
}

// 上/下句透明度封顶倍率：退到背景层，不与当前句抢读。
export function perspectiveSlotAlphaScale(slot: 0 | 1 | 2): number {
  return slot === 0 ? 0.5 : slot === 2 ? 0.65 : 1;
}

// 上/下句纵深推远量（3D z）：投影自然缩小+空气透视变淡。
export function perspectiveSlotZPush(slot: 0 | 1 | 2): number {
  return slot === 0 ? 280 : slot === 2 ? 380 : 0;
}

// 句切换分层量平滑过渡：旧版 slot 一变 zPush/yShift/
// 透明度封顶瞬跳——深空已唱字飞出镜头淡没了，切成
// 上一句 z+280 又被推回相机前「跳出来一下」（captain
// 2026-12-16 实报后两字唱完跳出）。上一句自切换时刻
// 起 900ms 渐推远，下一句开唱前 800ms 渐拉近
// 到当前层，切换瞬间几何连续、速度摊匀不冲（见头 11）。
// anchor 缺失退回定值。
export function perspectiveSlotBlend(
  slot: 0 | 1 | 2,
  tMs: number,
  anchorMs: number | undefined,
): { zPush: number; yFactor: number; alphaScale: number } {
  const full = {
    zPush: perspectiveSlotZPush(slot),
    yFactor: slot === 1 ? 0 : 1,
    alphaScale: perspectiveSlotAlphaScale(slot),
  };
  if (slot === 1 || anchorMs === undefined || !Number.isFinite(anchorMs)) return full;
  // 上一句进度从切换时刻起算：旧口径提前 300ms，切换
  // 瞬间进度已 62% 推远瞬跳几十上百像素（见头 10）。
  const raw = slot === 0
    ? clamp((tMs - anchorMs) / 520)
    : clamp((tMs - (anchorMs - 480)) / 480);
  // 上一句 progress 0→1 推远；下一句 progress 0→1 拉近。
  const k = slot === 0 ? raw : 1 - raw;
  const eased = k * k * (3 - 2 * k);
  return {
    zPush: full.zPush * eased,
    yFactor: eased,
    alphaScale: 1 + (full.alphaScale - 1) * eased,
  };
}

// 潮汐长句缓缩（v5 预览定版）：12 字内原样，超过按
// sqrt(12/N) 缓缩封底 0.62（19 字 0.79、24 字 0.71，
// 与预览 40/46、36/46 同量级）。只 mode 3 用，其他
// 三版字号口径不变。n 取字数与有效宽度较大者，英文
// 长词句同样收。
export function tideFitScale(n: number): number {
  if (!(n > 12)) return 1;
  return Math.max(0.62, Math.sqrt(12 / n));
}

// 潮汐逐字粉碎阶段（v5）：唱完前最后 90ms 亮成星核
// （短字封顶半个字时长，免整字都在亮），唱完那刻整
// 字碎开，星尘最长活 1.45s 后 gone 不再画。年龄按
// 歌词时间算，暂停冻结、seek 自动对齐。
export type TideShatterPhase =
  | { state: 'glyph' }
  | { state: 'core'; k: number }
  | { state: 'burst'; ageSec: number }
  | { state: 'gone' };
export const TIDE_CORE_MS = 90;
export const TIDE_PARTICLE_MAX_LIFE_SEC = 1.45;
export function tideShatterPhase(tMs: number, startMs: number, endMs: number): TideShatterPhase {
  if (tMs >= endMs) {
    const ageSec = (tMs - endMs) / 1000;
    return ageSec < TIDE_PARTICLE_MAX_LIFE_SEC ? { state: 'burst', ageSec } : { state: 'gone' };
  }
  const coreMs = Math.min(TIDE_CORE_MS, Math.max(0, (endMs - startMs) / 2));
  if (coreMs > 0 && tMs >= endMs - coreMs) {
    return { state: 'core', k: clamp((tMs - (endMs - coreMs)) / coreMs) };
  }
  return { state: 'glyph' };
}

// 每字粒子数：定版约 115 颗；快速连唱多字同时碎时
// 按活跃字数摊薄，总量封顶约 2600 颗不卡，单字保底
// 24 颗不碎成稀点。
export const TIDE_PARTICLES_PER_CELL = 115;
export const TIDE_PARTICLE_BUDGET = 2600;
export function tideParticleCount(activeCells: number): number {
  if (!(activeCells > 1)) return TIDE_PARTICLES_PER_CELL;
  return Math.max(24, Math.min(TIDE_PARTICLES_PER_CELL,
    Math.floor(TIDE_PARTICLE_BUDGET / activeCells)));
}

// 粒子确定性参数（同句同字同颗每帧一致，不闪不跳）：
// 初速 60–600px/s 量级多数慢少数快（r^2.2 拉开速度
// 差，不像烟花圆环）、9% 亮星点、寿命 0.85–1.45s。
export function tideParticleParams(si: number, gi: number, k: number): {
  angle: number; speed: number; life: number; bright: boolean; sz: number; pick: number;
} {
  const seed = si * 131 + gi * 17 + k * 7;
  const r1 = hash(seed + 1); const r2 = hash(seed + 2); const r3 = hash(seed + 3);
  const r4 = hash(seed + 4); const r5 = hash(seed + 5); const r6 = hash(seed + 6);
  return {
    angle: r1 * Math.PI * 2,
    speed: 60 + 540 * Math.pow(r2, 2.2),
    life: 0.85 + 0.6 * r3,
    bright: r4 < 0.09,
    sz: 0.7 + 0.65 * r5,
    pick: r6,
  };
}

// 深空细粉阶段（space5 定版）：字开唱前 900ms 细粉
// 从远处飞来途中逐步凝字，开唱实体；唱完出屏 900ms
// 碎成细粉飘出。粉字交叉淡化（见绘制）过渡协调无突变。
export type DeepPowderPhase =
  | { state: 'glyph' }
  | { state: 'waiting' }
  | { state: 'burst'; ageSec: number; k: number }
  | { state: 'gather'; k: number }
  | { state: 'gone' };
export const DEEP_BURST_MS = 900;
export const DEEP_GATHER_MS = 900;
export function deepPowderPhase(tMs: number, cellStartMs: number, cellEndMs: number): DeepPowderPhase {
  if (tMs >= cellEndMs) {
    const age = tMs - cellEndMs;
    return age < DEEP_BURST_MS
      ? { state: 'burst', ageSec: age / 1000, k: age / DEEP_BURST_MS }
      : { state: 'gone' };
  }
  const k = (tMs - (cellStartMs - DEEP_GATHER_MS)) / DEEP_GATHER_MS;
  if (k < 0) return { state: 'waiting' };
  return k < 1 ? { state: 'gather', k } : { state: 'glyph' };
}
// 每字细粉数：细粒降密约 140 颗，总量封顶 2600 保底 24。
export const DEEP_PARTICLES_PER_CELL = 140;
export function deepParticleCount(activeCells: number): number {
  if (!(activeCells > 1)) return DEEP_PARTICLES_PER_CELL;
  return Math.max(24, Math.min(DEEP_PARTICLES_PER_CELL,
    Math.floor(TIDE_PARTICLE_BUDGET / activeCells)));
}
export function deepParticleParams(si: number, gi: number, k: number): {
  angle: number; speed: number; dist: number; spin: number;
  sz: number; bright: number; pick: number;
} {
  const seed = si * 149 + gi * 19 + k * 11;
  return {
    angle: hash(seed + 1) * Math.PI * 2,
    speed: 30 + 200 * Math.pow(hash(seed + 2), 2),
    dist: 1.2 + 2.2 * hash(seed + 3),
    spin: (hash(seed + 4) < 0.5 ? -1 : 1) * (1.2 + 1.6 * hash(seed + 5)),
    sz: 0.35 + 0.55 * hash(seed + 6),
    bright: 0.35 + 0.65 * hash(seed + 7),
    pick: hash(seed + 8),
  };
}

// 字形采样点缓存：100px 基准字号离屏画字、取墨迹点
// 转 em 偏移（相对字中心），绘制时按实际字号缩放，
// 字号/深度变不重采样。画布按词宽+四周 0.35em 留边，
// 笔画不触边被裁（v4 预览裁字教训）。无 document
// （测试环境）退回确定性圆环点，不崩。
const glyphSampleCache = new Map<string, { x: number; y: number }[]>();
function tideGlyphSamples(
  ch: string, widthEm: number, fontFamily: string,
): { x: number; y: number }[] {
  const key = `${fontFamily}|${ch}`;
  const hit = glyphSampleCache.get(key);
  if (hit) return hit;
  let pts: { x: number; y: number }[] = [];
  if (typeof document !== 'undefined') {
    try {
      const base = 100; const pad = 35;
      const w = Math.ceil((Math.max(0.4, widthEm) + 0.7) * base);
      const h = base + pad * 2;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const g = cv.getContext('2d');
      if (g) {
        g.font = `600 ${base}px ${fontFamily}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = '#fff';
        g.fillText(ch, w / 2, h / 2);
        const data = g.getImageData(0, 0, w, h).data;
        for (let y = 0; y < h; y += 2) {
          for (let x = 0; x < w; x += 2) {
            if (data[(y * w + x) * 4 + 3] > 110) {
              pts.push({ x: (x - w / 2) / base, y: (y - h / 2) / base });
            }
          }
        }
      }
    } catch {
      pts = [];
    }
  }
  if (!pts.length) {
    pts = Array.from({ length: 64 }, (_, i) => {
      const a = hash(i * 3 + ch.length) * Math.PI * 2;
      const r = 0.12 + hash(i * 5 + 1) * 0.3;
      return { x: Math.cos(a) * r * Math.max(0.4, widthEm), y: Math.sin(a) * r };
    });
  }
  if (glyphSampleCache.size > 600) glyphSampleCache.clear();
  glyphSampleCache.set(key, pts);
  return pts;
}

// 当前字强调量 0–1：字首/字尾 120ms 平滑进出。旧版
// 唱到瞬间放大 1.35+转正+点亮、唱完瞬间缩回，末字
// 像跳出来一下；平滑后放大/转正/透明度/颜色同步渐变。
export function perspectiveEmphasis(tMs: number, startMs: number, endMs: number): number {
  if (!(tMs >= startMs && tMs < endMs)) return 0;
  const k = clamp(Math.min((tMs - startMs) / 120, (endMs - tMs) / 120));
  return k * k * (3 - 2 * k);
}

// 强调的形变分量（放大/转正）：captain 定四版当前字
// 只要高亮不要抖动（暮光/星团 2026-12-17 先定，潮汐/
// 深空同日追加），形变恒 0，强调只留给颜色/透明度。
// 深空飞掠/潮汐漂移等版式自身运动原样。
export function perspectiveEmphasisMotion(_mode: PerspectiveMode, _emph: number): number {
  return 0;
}

// 唱完透明度基数渐变进度：字尾后 150ms 内 0→1。旧版
// 唱完瞬间基数从未唱跳到已唱（暮光 0.62→0.82、其余
// 0.30→0.51），每字唱完亮度跳一下（见头 10）。
export function perspectiveSungBlend(tMs: number, cellEndMs: number): number {
  return clamp((tMs - cellEndMs) / 150);
}

// 重叠分离移动权重（连续版）：当前句字随强调 1→0.1
// （唱到基本不动、进出平滑），上/下句随分层进度
// 1→2.2 让位。旧版当前字权重 0、其余 1/2.2，唱到哪
// 字哪字权重翻转，分离解瞬跳（见头 10）。
export function perspectiveSeparationWeight(
  slot: 0 | 1 | 2,
  emph: number,
  blendYFactor: number,
): number {
  if (slot === 1) return 1 - 0.9 * clamp(emph);
  return 1 + 1.2 * clamp(blendYFactor);
}

// tMs 插值补帧：父层平滑时钟 33ms 节流重渲染，画布
// rAF 60fps 直用 prop 时歌词位置 30fps 步进，深空飞掠
// 速度最快卡顿最明显。播放中按墙钟外推最多 50ms 补齐
// 节流间隔；暂停/跳变（playing=false）原样不外推。
export function perspectiveInterpolatedTimeMs(
  anchorTMs: number,
  anchorAtMs: number,
  nowMs: number,
  playing: boolean,
): number {
  if (!playing) return anchorTMs;
  return anchorTMs + clamp(nowMs - anchorAtMs, 0, 50);
}

// 字透明度（暮光旋升 mode 2 已删，captain 2026-12-27 定；
// 深空/潮汐口径不变）。
export function perspectiveCharAlpha(
  _mode: PerspectiveMode,
  cur: boolean,
  on: boolean,
  depthA: number,
  fade: number,
  emphasis?: number,
  sungBlend?: number,
): number {
  // 唱完基数按 sungBlend 渐变（缺省退回 on 瞬切旧口径，
  // 绘制路径恒传渐变值，见头 10）。
  const sungK = sungBlend === undefined ? (on ? 1 : 0) : clamp(sungBlend);
  // 星团透明度原版口径（captain 要原来的）；防吞字靠
  // 轨道 z 整圈相机前，不抬透明度下限改观感。
  const base = 0.55 * 0.55 + (0.92 * 0.55 - 0.55 * 0.55) * sungK;
  const emph = emphasis ?? (cur ? 1 : 0);
  return fade * depthA * (base + (1 - base) * clamp(emph));
}

// 朝向横向压扁下限 0.18（原版字形），防吞字靠轨道 z。
export function perspectiveSquishX(_mode: PerspectiveMode, rotY: number): number {
  return Math.max(0.18, Math.abs(Math.cos(rotY)));
}

// 安全边距软限位（captain 2026-12-15 实测：字上下空间不够
// 被挤出画面不显示）。投影坐标超出中心 72% 半幅后用 tanh
// 平滑压缩、渐近半幅 extent，保序不堆边；extent 已扣字
// 半宽，字形整体不出画布。72% 内原样不动，空间感不损。
export function softLimit(v: number, center: number, extent: number): number {
  if (extent <= 0) return center;
  const d = (v - center) / extent;
  const k = 0.72;
  if (Math.abs(d) <= k) return v;
  const over = (Math.abs(d) - k) / (1 - k);
  return center + Math.sign(d) * extent * (k + (1 - k) * Math.tanh(over));
}

/**
 * 保留区软限位：以保留区中心为中心、半宽为 extent 走
 * softLimit 渐近压缩，越界字保序贴近边界不越界。旧硬
 * 钳把所有越界字堆在同一条边界线上成串；不传 safe*
 * 时不走这里，观感零变化。
 */
export function perspectiveSafeLimit(v: number, lo: number, hi: number): number {
  if (hi <= lo) return (lo + hi) / 2;
  return softLimit(v, (lo + hi) / 2, (hi - lo) / 2);
}

// 无 measureText 时的宽度估算（em）：CJK/假名/谚文 1、
// 拉丁字母 0.55、数字 0.56、空格 0.3、其余标点 0.35。
export function perspectiveEstimateWidthEm(text: string): number {
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ch === ' ' || ch === '\t') w += 0.3;
    else if (
      (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x2e80 && cp <= 0x9fff)
      || (cp >= 0xa000 && cp <= 0xa4ff) || (cp >= 0xac00 && cp <= 0xd7af)
      || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f)
      || (cp >= 0xff00 && cp <= 0xff60) || cp >= 0x20000
    ) w += 1;
    else if (/[0-9]/.test(ch)) w += 0.56;
    else if (/[\p{L}\p{M}]/u.test(ch)) w += 0.55;
    else w += 0.35;
  }
  return w;
}

// 真实测宽（em，100px 基准测一次缓存）：英文词半宽、
// 长句 fit 都以它为准。letterSpacingEm 计入每字间距。
const widthCache = new Map<string, number>();
export function perspectiveCellWidthEm(
  ctx: CanvasRenderingContext2D | null,
  text: string,
  fontFamily: string,
  letterSpacingEm = 0,
): number {
  const key = `${fontFamily}|${letterSpacingEm}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  let em = perspectiveEstimateWidthEm(text);
  if (ctx && typeof ctx.measureText === 'function') {
    try {
      const prevFont = ctx.font;
      const prevSpacing = (ctx as { letterSpacing?: string }).letterSpacing;
      ctx.font = `600 100px ${fontFamily}`;
      if (prevSpacing !== undefined) {
        (ctx as { letterSpacing?: string }).letterSpacing = `${letterSpacingEm * 100}px`;
      }
      const w = ctx.measureText(text).width;
      ctx.font = prevFont;
      if (prevSpacing !== undefined) {
        (ctx as { letterSpacing?: string }).letterSpacing = prevSpacing;
      }
      if (Number.isFinite(w) && w > 0) em = w / 100;
    } catch {
      // 测宽失败退估算，不让绘制崩。
    }
  }
  if (widthCache.size > 4000) widthCache.clear();
  widthCache.set(key, em);
  return em;
}

// 长句字号缓缩：按有效宽度（em 总和）而非单元数。
// 中文 22 字 = 22em 与旧口径一致；英文 8 个词约 26em
// 开始缓缩，旧口径按 8 单元不缩、词宽叠满屏。
// 极端长句（>36em，如整段英文/超长中文一句）平方根
// 缓缩不够狠：60em 仍 0.61、字挤满画面贴边。36em
// 以内原公式一字不动（正常句观感不变），超过改线性
// 狠缩（36/em），60em→0.47、100em→0.28；封底 0.18
// 不让字缩到绘制下限 7px 以下被丢字。
export function perspectiveFitScale(effectiveEm: number): number {
  if (!(effectiveEm > 22)) return 1;
  if (effectiveEm <= 36) return Math.sqrt(22 / effectiveEm);
  return Math.max(0.18, Math.sqrt(22 / 36) * (36 / effectiveEm));
}

// 极端长句留边（px）：36em 以内保持旧值 6 不变，
// 超过随句长线性涨、100em 起封顶基准边 4.5%，
// 字盒整体离画面边缘留出呼吸位不贴边。
export function perspectiveEdgeMarginPx(effectiveEm: number, refDim: number): number {
  const cap = Math.max(6, refDim * 0.045);
  if (!(effectiveEm > 36)) return 6;
  const t = Math.min(1, (effectiveEm - 36) / 64);
  return 6 + t * (cap - 6);
}

// 屏幕空间重叠分离（纯函数可测）：字盒 AABB 重叠且深度
// 接近（|Δz|≤240，远字被近字遮是空间感不算重叠）时
// 沿穿透较小轴迭代推开。weight=移动意愿：0 不动（当前
// 字）、当前句 1、上/下句 2.2 让位最多。单字位移封顶
// maxDisp，不把版式推散架。onlyY 时只纵向推（深空掠影
// 横向飞出不拦）。返回分离后仍存在的最大重叠面积占比
// （相对较小字盒），供调用方压暗压住当前句的背景句字。
export interface PerspectiveBox {
  x: number; y: number; halfW: number; halfH: number;
  z: number; weight: number;
}
export function resolvePerspectiveOverlaps(
  boxes: PerspectiveBox[],
  opts: { pad?: number; maxDisp?: number; onlyY?: boolean; iterations?: number; zThreshold?: number } = {},
): number {
  const pad = opts.pad ?? 6;
  const maxDisp = opts.maxDisp ?? 160;
  const iterations = opts.iterations ?? 12;
  const zThreshold = opts.zThreshold ?? 240;
  const origin = boxes.map((b) => ({ x: b.x, y: b.y }));
  const clampDisp = (i: number) => {
    const dx = boxes[i].x - origin[i].x;
    const dy = boxes[i].y - origin[i].y;
    const d = Math.hypot(dx, dy);
    if (d > maxDisp && d > 0) {
      boxes[i].x = origin[i].x + dx / d * maxDisp;
      boxes[i].y = origin[i].y + dy / d * maxDisp;
    }
  };
  for (let iter = 0; iter < iterations; iter++) {
    let moved = false;
    let maxMove = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (Math.abs(a.z - b.z) > zThreshold) continue;
        const totalW = a.weight + b.weight;
        if (totalW <= 0) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = a.halfW + b.halfW + pad - Math.abs(dx);
        const overlapY = a.halfH + b.halfH + pad - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        maxMove = Math.max(maxMove, Math.min(overlapX, overlapY));
        if (!opts.onlyY && overlapX < overlapY) {
          const sign = dx !== 0 ? Math.sign(dx) : (i < j ? 1 : -1);
          a.x -= sign * overlapX * (a.weight / totalW);
          b.x += sign * overlapX * (b.weight / totalW);
        } else {
          const sign = dy !== 0 ? Math.sign(dy) : (i < j ? 1 : -1);
          a.y -= sign * overlapY * (a.weight / totalW);
          b.y += sign * overlapY * (b.weight / totalW);
        }
        clampDisp(i);
        clampDisp(j);
      }
    }
    if (!moved || maxMove < 0.5) break; // 推量亚像素即停，省每帧迭代
  }
  let worst = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (Math.abs(a.z - b.z) > zThreshold) continue;
      const overlapX = a.halfW + b.halfW - Math.abs(b.x - a.x);
      const overlapY = a.halfH + b.halfH - Math.abs(b.y - a.y);
      if (overlapX <= 0 || overlapY <= 0) continue;
      const smaller = Math.min(4 * a.halfW * a.halfH, 4 * b.halfW * b.halfH);
      if (smaller > 0) worst = Math.max(worst, overlapX * overlapY / smaller);
    }
  }
  return worst;
}

// 分离位移时域平滑：分离每帧从零重算，三句同几何
// 叠画（暮光螺旋/星团轨道三句同相位）时推开轴横/纵
// 翻转、配对增减，位移目标帧间跳几十像素。旧一阶
// 低通只限速度不限加速度：目标一翻转，位移速度当帧
// 反向到封顶 360px/s，60fps 模拟加速度 p99 达
// 5–6px/帧²（正常运动中位步长仅约 1.5px/帧），
// captain 实看暮光/星团还是乱抖（2026-12-17）。
// 现改二阶临界阻尼弹簧带速度状态：加速度封顶
// 1400px/s²（60fps 每帧速度变化 ≤0.4px/帧）、速度
// 封顶 180px/s，目标怎么翻转字都只能平滑加速减速
// 滑过去，不窜不抖；间隔过大（切歌/seek/首帧）直接
// 吸附不拖影。纯函数可测。
export function perspectiveSmoothDisp(
  prev: { dx: number; dy: number; vx?: number; vy?: number } | null,
  target: { dx: number; dy: number },
  dtSec: number,
): { dx: number; dy: number; vx: number; vy: number } {
  if (!prev || !(dtSec > 0) || dtSec > 0.5) {
    return { dx: target.dx, dy: target.dy, vx: 0, vy: 0 };
  }
  const omega = 6; // 弹簧固有频率 rad/s，约 0.45s 收敛
  const maxAccel = 1400;
  const maxSpeed = 180;
  let { dx, dy } = prev;
  let vx = prev.vx ?? 0;
  let vy = prev.vy ?? 0;
  // 子步积分：帧率低（30fps/掉帧）也不失稳不跳步。
  const steps = Math.max(1, Math.ceil(dtSec / (1 / 240)));
  const h = dtSec / steps;
  for (let s = 0; s < steps; s++) {
    let ax = omega * omega * (target.dx - dx) - 2 * omega * vx;
    let ay = omega * omega * (target.dy - dy) - 2 * omega * vy;
    const a = Math.hypot(ax, ay);
    if (a > maxAccel) { ax *= maxAccel / a; ay *= maxAccel / a; }
    vx += ax * h;
    vy += ay * h;
    const v = Math.hypot(vx, vy);
    if (v > maxSpeed) { vx *= maxSpeed / v; vy *= maxSpeed / v; }
    dx += vx * h;
    dy += vy * h;
  }
  return { dx, dy, vx, vy };
}

// 分离位移平滑状态（四版共用）：按版式+句号+字序记
// 上一帧位移与速度，跨帧延续；久未见条目定期清。
const dispState = new Map<string, { dx: number; dy: number; vx: number; vy: number; at: number }>();

// 连续演唱进度：唱到第几字（含字内小数）。句前为负、
// 句后越过末字，纵深飞掠靠它把字送过镜头。
function lineIdx(pl: PreparedLine, tMs: number): number {
  const { cells } = pl;
  if (tMs < cells[0].start) return -Math.min(2, (cells[0].start - tMs) / 1000);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (tMs < c.start) {
      // 字间停顿：停在上一字末尾不前进。
      return i - 1 + 1;
    }
    if (tMs < c.end) {
      return i + (c.end > c.start ? (tMs - c.start) / (c.end - c.start) : 1);
    }
  }
  const last = cells[cells.length - 1];
  // 句后进度从 N 继续（末字唱时 idx 已到 N）：旧版
  // N-1+elapsed 让 idx 在末字结束瞬间回跳一字，深空
  // 后两字已飞过镜头又被拉回来跳出来一下（captain 实报）。
  return cells.length + Math.min(3, Math.max(0, (tMs - last.end) / 1000));
}

// 正文色→高亮色按 emph 混色（#rgb/#rrggbb），解析不了
// 退回高亮色；当前字点亮渐变不瞬切色跳一下。
function blendHex(from: string, to: string, k: number): string {
  const parse = (c: string): [number, number, number] | null => {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
    if (!m) return null;
    const h = m[1].length === 3 ? m[1].split('').map((ch) => ch + ch).join('') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const a = parse(from); const b = parse(to);
  if (!a || !b) return to;
  const mix = a.map((v, i) => Math.round(v + (b[i] - v) * clamp(k)));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
}

const STAR_SEEDS = Array.from({ length: 130 }, (_, i) => ({
  x: hash(i) - 0.5, y: hash(i + 40) - 0.5, z: hash(i + 80),
}));

export interface PerspectiveDrawOptions {
  layout: FsLayout;
  prevLine?: LyricLine; line?: LyricLine; nextLine?: LyricLine;
  lineIndex: number; tMs: number; nowSec: number;
  accent: string; body: string; nextColor?: string;
  fontFamily?: string;
  // 以下为可选增强，缺省与定版一致。
  fontScale?: number; // 歌词字号缩放倍率（100% = 1）
  letterSpacingEm?: number; // 字距（em）
  safeTopPx?: number; // 顶部保留区（字不进）
  safeBottomPx?: number; // 底部保留区（译文/落款区，字不进）
  safeLeftPx?: number;
  safeRightPx?: number;
  reduceMotion?: boolean; // 环境漂移冻结
  customBg?: boolean; // 深空：星空与自定义背景滤色融合
  bgOpacity?: number; // 背景透明度 0–1：深空星空图跟滑杆透，歌词/星尘不透
  starryImage?: CanvasImageSource & { width: number; height: number }; // 深空星空照片（Pexels 可商用）
}

interface DrawItem extends PerspectiveBox {
  ch: string; slot: 0 | 1 | 2; cur: boolean; on: boolean;
  dispKey: string; originX: number; originY: number;
  size: number; alpha: number; ry: number; rx: number; blendY: number;
  accent: string; widthEm: number; edgeMargin: number; emph: number;
  // 潮汐粉碎（仅 mode 3 非下一句）：阶段、句号/字序
  // （粒子种子）、不含句淡化的透明度（星尘不被上一句
  // 300ms 退净带走，活满自己的 0.85–1.45s）。
  si: number; gi: number; phase: TideShatterPhase | DeepPowderPhase; alphaRaw: number;
}

export function drawPerspectiveScene(ctx: CanvasRenderingContext2D, W: number, H: number, o: PerspectiveDrawOptions) {
  const MODE = perspectiveMode(o.layout);
  const t = o.reduceMotion ? 0 : o.nowSec;
  const ref = perspectiveRefDim(W, H);
  const fontFamily = o.fontFamily ?? "'Noto Serif SC','Songti SC','SimSun',serif";
  const fontScale = Number.isFinite(o.fontScale) && (o.fontScale as number) > 0
    ? Math.min(1.6, Math.max(0.6, o.fontScale as number)) : 1;
  const spacingEm = Number.isFinite(o.letterSpacingEm) ? (o.letterSpacingEm as number) : 0;
  const p = { tMs: o.tMs, palette: { accent: o.accent, body: o.body }, nextColor: o.nextColor };
  const lines = [prepareLine(o.prevLine, o.lineIndex - 1), prepareLine(o.line, o.lineIndex), prepareLine(o.nextLine, o.lineIndex + 1)];
  const proj = (x: number, y: number, z: number, W2: number, H2: number) => {
    const f = H2 * 1.15; const sc = f / Math.max(60, f + z);
    return { x: W2 / 2 + x * sc, y: H2 / 2 + y * sc, s: sc };
  };
      if (MODE === 0) {
        // 深空黑太空星空（space5）：照片缓慢漂移；自定义
        // 背景时滤色融合（暗部透星、亮部留图）交相辉映，
        // 不盖图。照片未加载完退纯黑不闪白。
        const img = o.starryImage;
        const bgAlpha = Number.isFinite(o.bgOpacity)
          ? Math.max(0, Math.min(1, o.bgOpacity as number)) : 1;
        if (o.customBg) {
          // 叠自定义/封面背景太亮（captain 2026-12-28 截图）：
          // 先压一层深色罩把底图压暗融合，星空再滤色叠，
          // 歌词/星尘在后面画不受罩影响、保持清。罩乘滑杆，
          // 透桌面时不留黑罩。
          ctx.save();
          ctx.fillStyle = `rgba(2,4,10,${(0.38 * bgAlpha).toFixed(3)})`;
          ctx.fillRect(0, 0, W, H);
          ctx.restore();
        }
        if (img && img.width > 0) {
          const scale = Math.max(W / img.width, H / img.height) * 1.06;
          const dw = img.width * scale; const dh = img.height * scale;
          const dx = (W - dw) / 2 + Math.sin(t * 0.016) * W * 0.012;
          const dy = (H - dh) / 2 + Math.cos(t * 0.013) * H * 0.010;
          ctx.save();
          // 背景透明度（captain 2026-12-28 实报新版式滑杆不管用）：
          // 星空图是画布自铺的不透明底、盖住背景层黑底，须自乘
          // 滑杆值；歌词/星尘在后面画，不跟着透。
          // 背景压暗（captain 2026-12-28 实报太亮）：星空图
          // 只出五成半亮度、底下黑底透出压暗，自定义融合
          // 同步收一档；歌词/星尘不跟着暗，滑杆照常乘。
          if (o.customBg) {
            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = 0.22 * bgAlpha;
          } else {
            ctx.globalAlpha = 0.55 * bgAlpha;
          }
          ctx.drawImage(img, dx, dy, dw, dh);
          ctx.restore();
        }
      }
      // 三维星尘粒子（原画：透视投影，远小近大）。
      // 种子预计算：旧版每帧 390 次 hash(sin) 白算。
      for (let i = 0; i < (MODE === 0 ? 42 : 130); i++) {
        const seed = STAR_SEEDS[i];
        const px = seed.x * W * 2.2;
        const py = seed.y * H * 2.0;
        const pz = (((seed.z * 900 - t * (MODE === 0 ? 260 : 40)) % 900) + 900) % 900 - 120;
        const pp = proj(px, py, pz, W, H);
        if (pp.x < -20 || pp.x > W + 20 || pp.y < -20 || pp.y > H + 20) continue;
        const tw = MODE === 0 ? 0.55 + 0.45 * Math.sin(t * (0.8 + seed.z * 1.6) + i * 2.3) : 1;
        ctx.fillStyle = `rgba(230,238,255,${((0.10 + pp.s * 0.30) * tw).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pp.x, pp.y, Math.max(0.6, 2.2 * pp.s), 0, 7);
        ctx.fill();
      }

      // 三句先全部算成字盒，统一分离重叠后再按深度画。
      const allItems: DrawItem[] = [];
      lines.forEach((pl, slotIdx) => {
        if (!pl) return;
        const slot = slotIdx as 0 | 1 | 2;
        const idx = lineIdx(pl, p.tMs);
        // 句淡入淡出（原画 fade：0.6s 入、0.7s 出），
        // 淡出不早于末字结束，当前句没唱完不淡。
        const rawFade = perspectiveLineFade(pl.startMs, pl.endMs, pl.lastCellEndMs, p.tMs);
        const anchor = slot === 0 ? lines[1]?.startMs : pl.startMs;
        // 深空细粉不吃三句淡化：爆散/聚集阶段自带
        // 透明度曲线，上一句退净 300ms 会把粉尘提前带走。
        // 深空细粉不吃三句淡化：飞入/飘出自带透明度曲线。
        const fade = MODE === 0 ? 1
          : perspectiveSlotFade(slot, rawFade, p.tMs, anchor, pl.startMs);
        if (fade <= 0.01) return;
        const si = pl.absIndex;
        const N = pl.cells.length;
        // 长句字号缓缩按有效宽度：中文同旧口径，英文词
        // 按真实 em 宽计，英文长句不再挤成一团。
        const widthEms = pl.cells.map((c) => perspectiveCellWidthEm(ctx, c.ch, fontFamily, spacingEm));
        const effectiveEm = widthEms.reduce((s, v) => s + v, 0);
        // 潮汐长句缓缩提前到 12 字（v5 字密），只 mode 3。
        const tideFit = MODE === 3 ? tideFitScale(Math.max(N, Math.round(effectiveEm))) : 1;
        const fit = perspectiveFitScale(effectiveEm) * tideFit;
        const edgeMargin = perspectiveEdgeMarginPx(effectiveEm, ref);
        const accent = slotIdx === 2 && p.nextColor ? p.nextColor : p.palette.accent;
        // 分层量四版全平滑过渡：星团旧瞬切在句切换帧
        // 整句推远/错位/压暗瞬跳（见头 10）；终态分层
        // 量与原版一致，只把跳变摊成 480–520ms 同步渐变。
        const blend = perspectiveSlotBlend(slot, p.tMs, anchor);
        const zPush = blend.zPush;
        const yShift = (slot === 0 ? -ref * 0.05 : slot === 2 ? ref * 0.05 : 0) * blend.yFactor;

        pl.cells.forEach((cell, gi) => {
          const rel = gi - idx;
          let x = 0; let y = 0; let z = 0; let ry = 0; let rx = 0;
          if (MODE === 0) { // 深空掠影：字从深处迎面飞来，掠过镜头两侧
            z = rel * 150 + 40;
            const side = gi % 2 ? 1 : -1;
            x = side * (W * 0.10 + hash(gi * 3 + si * 50) * W * 0.30) * (1 + Math.max(0, -rel) * 0.55);
            y = (hash(gi * 7 + si * 30) - 0.5) * H * 0.78; // 字不抖：无环境漂移
            ry = side * Math.min(1.15, Math.abs(rel) * 0.16 + 0.25);
            rx = (hash(gi) - 0.5) * 0.5;
          } else { // 潮汐星尘：字散布三维空间随潮汐漂移，镜头横摇视差
            x = (hash(gi * 11 + si * 70) - 0.5) * W * 1.30 + Math.sin(t * 0.35 + gi * 0.8) * W * 0.025;
            y = (hash(gi * 13 + si * 20) - 0.5) * H * 0.86 + Math.cos(t * 0.28 + gi) * H * 0.02;
            z = hash(gi * 17 + si * 41) * 620 - 40 + Math.sin(t * 0.22 + gi * 1.3) * 35;
            ry = Math.sin(t * 0.4 + gi * 0.9) * 0.85;
            rx = Math.cos(t * 0.33 + gi) * 0.35;
            x += Math.sin(t * 0.18) * W * 0.05; // 镜头横摇，近层位移大（投影自然形成视差）
          }
          // 上/下句退到背景层：推远缩小、纵向错开（平滑过渡）。
          const zRaw = z;
          z += zPush;
          y += yShift;
          const pp = proj(x, y, z, W, H);
          const cur = slot === 1 && Math.floor(idx) === gi && idx >= 0 && idx < N;
          const on = idx > gi;
          // 四版当前字强调全 120ms 平滑进出：潮汐旧瞬切
          // 点亮跳一下（见文件头 8/9/10）。
          const emph = slot === 1
            ? perspectiveEmphasis(p.tMs, cell.start, cell.end)
            : 0;
          // 形变分量四版恒 0：当前字只高亮不抖动。
          const motionEmph = perspectiveEmphasisMotion(MODE, emph);
          const depthA = Math.max(0.12, Math.min(1, pp.s * 1.15));
          // 三态透明度见 perspectiveCharAlpha：星团原版。
          const alphaRaw = perspectiveCharAlpha(MODE, cur, on, depthA, 1, emph,
            perspectiveSungBlend(p.tMs, cell.end));
          let a = alphaRaw * fade * blend.alphaScale;
          // 潮汐粉碎阶段：下一句还没唱不碎；已碎满寿命
          // 的字直接不入列（不画字形、不参与分离推挤）。
          const phase: TideShatterPhase | DeepPowderPhase = MODE === 3 && slot !== 2
            ? tideShatterPhase(p.tMs, cell.start, cell.end)
            : MODE === 0
              ? deepPowderPhase(p.tMs, cell.start, cell.end)
              : { state: 'glyph' };
          if (phase.state === 'gone' || phase.state === 'waiting') return;
          // 掠过镜头淡出按推远前 zRaw 算：已飞出字切成上
          // 一句被 zPush 推回相机前也不再跳出来（末字实报）。
          if (MODE === 0 && zRaw < -90) a *= Math.max(0, 1 - (-zRaw - 90) / 160);
          const unitLen = [...cell.ch].length;
          const widthEm = widthEms[gi];
          // 字号封顶 H*0.20：超宽屏近字透视倍率过大时
          // 字形不撑爆画面（正常比例下够不到此上限）。
          // 基准边 ref=min(W,H)：竖屏字号不再随高度膨胀；
          // 英文词再按真实词宽封顶（不超屏宽 44%），
          // 长词不横贯画面。
          let size = Math.min(H * 0.20, ref * 0.085 * pp.s * (1 + 0.35 * motionEmph) * fit * fontScale
            / (unitLen > 1 ? Math.sqrt(unitLen) : 1));
          const maxWordW = W * 0.44;
          if (widthEm * size > maxWordW) size = maxWordW / Math.max(0.1, widthEm);
          // 星尘不吃句淡化：上一句退净后尾字星尘仍活满
          // 寿命，a 被 fade 压没时 burst 字保留入列。
          if (size < 7 || (a < 0.02 && phase.state !== 'burst' && phase.state !== 'gather')) return;
          const rotY = ry * (1 - motionEmph);
          const rotX = rx * (1 - motionEmph);
          const sx = perspectiveSquishX(MODE, rotY);
          const sy = Math.max(0.35, Math.abs(Math.cos(rotX)));
          allItems.push({
            ch: cell.ch, slot, cur, on,
            dispKey: `${MODE}:${si}:${gi}`, originX: pp.x, originY: pp.y,
            x: pp.x, y: pp.y, z, ry, rx,
            // 真实半宽：测宽 em × 字号 × 压扁，再留 8% 呼吸。
            halfW: widthEm * size * sx * 0.54,
            halfH: size * sy * 0.58,
            weight: perspectiveSeparationWeight(slot, emph, blend.yFactor),
            size, alpha: a, accent, widthEm, edgeMargin, emph, blendY: blend.yFactor,
            si, gi, phase, alphaRaw,
          });
        });
      });

      // 潮汐间距保底（v5 字密）：softLimit 先行把字映射
      // 进画面再分离——旧顺序分离后软限位把边缘字压堆
      // 到同一条边上（模拟最差中心距 0.4 倍字号），先行
      // 后中位中心距约 2.3 倍字号、任意两字不挨。已碎
      // 星尘不参与分离（不推挤未唱字），位置沿用字形
      // 最后一帧的分离位移不跳。只 mode 3，其他三版
      // 顺序与参数原样。
      const sepItems = MODE === 3 || MODE === 0
        ? allItems.filter((it) => it.phase.state !== 'burst' && it.phase.state !== 'gather')
        : allItems;
      if (MODE === 0) {
        // 细粉不参与分离推挤，位置沿用字形分离位移不跳。
        for (const it of allItems) {
          if (it.phase.state === 'burst' || it.phase.state === 'gather') {
            const prev = dispState.get(it.dispKey);
            if (prev) { it.x += prev.dx; it.y += prev.dy; }
          }
        }
      }
      if (MODE === 3) {
        for (const it of allItems) {
          it.x = softLimit(it.x, W / 2, W / 2 - it.halfW - it.edgeMargin);
          it.y = softLimit(it.y, H / 2, H / 2 - it.halfH - it.edgeMargin);
          it.originX = it.x;
          it.originY = it.y;
          if (it.phase.state === 'burst') {
            const prev = dispState.get(it.dispKey);
            if (prev) { it.x += prev.dx; it.y += prev.dy; }
          }
        }
      }
      // 重叠分离：同深度层字盒推开，当前字不动。
      resolvePerspectiveOverlaps(sepItems, MODE === 3 ? {
        // pad 约 1.2 倍基准字号（模拟定版），位移上限
        // 放宽到 0.36ref 把扎堆字真推开，迭代 60 收敛。
        pad: Math.max(4, ref * 0.072),
        maxDisp: ref * 0.36,
        iterations: 60,
        zThreshold: Number.POSITIVE_INFINITY,
      } : {
        pad: Math.max(4, ref * 0.012),
        maxDisp: ref * 0.22,
        onlyY: MODE === 0,
        // 暮光/潮汐三句深度差超 240 旧门槛基本不分离
        // 三句叠画；不看深度差全分离，原样式不变。
        zThreshold: MODE === 0 ? 240 : Number.POSITIVE_INFINITY,
      });
      // 分离位移时域平滑四版全走：分离每帧从零重算，
      // 推开轴翻转/配对增减时目标位移瞬跳，旧版只有
      // 暮光平滑，星团/潮汐/深空字直接跳（见头 10）。
      // reduceMotion 时 t 冻结，nowSec 仍走，位移照常
      // 收敛到目标不抖。
      {
        const nowS = o.nowSec;
        for (const it of sepItems) {
          const prev = dispState.get(it.dispKey);
          const smoothed = perspectiveSmoothDisp(
            prev ?? null,
            { dx: it.x - it.originX, dy: it.y - it.originY },
            prev ? nowS - prev.at : 0,
          );
          dispState.set(it.dispKey, { ...smoothed, at: nowS });
          it.x = it.originX + smoothed.dx;
          it.y = it.originY + smoothed.dy;
        }
        if (dispState.size > 400) {
          for (const [key, v] of dispState) {
            if (nowS - v.at > 2) dispState.delete(key);
          }
        }
      }
      // 分离后仍压住当前句的上/下句字再压暗，背景句不
      // 抢当前句可读性。压暗按重叠深度连续（压满到
      // 35%）且随分层进度渐入渐出：旧开关式瞬切，字进
      // 出重叠区、句切换压暗资格翻转时亮度跳一下。
      const curItems = allItems.filter((it) => it.slot === 1 && it.phase.state !== 'burst' && it.phase.state !== 'gather');
      for (const it of allItems) {
        if (it.slot === 1 || it.phase.state === 'burst' || it.phase.state === 'gather') continue;
        let press = 0;
        for (const c of curItems) {
          if (!(MODE === 3 || Math.abs(c.z - it.z) <= 240)) continue;
          const ox = (c.halfW + it.halfW - Math.abs(c.x - it.x)) / Math.max(1, c.halfW + it.halfW);
          const oy = (c.halfH + it.halfH - Math.abs(c.y - it.y)) / Math.max(1, c.halfH + it.halfH);
          if (ox > 0 && oy > 0) press = Math.max(press, Math.min(ox, oy));
        }
        if (press > 0) it.alpha *= 1 - 0.65 * clamp(press * 1.2) * clamp(it.blendY);
      }

      allItems.sort((a, b) => b.z - a.z); // 远先画，近遮挡远
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // 潮汐同时碎字数 → 单字粒子数摊薄封顶（快速连唱）。
      const tideActiveCells = MODE === 3
        ? allItems.filter((it) => it.phase.state === 'burst').length : 0;
      const tidePerCell = tideParticleCount(tideActiveCells);
      const deepActiveCells = MODE === 0
        ? allItems.filter((it) => it.phase.state === 'burst' || it.phase.state === 'gather').length : 0;
      const deepPerCell = deepParticleCount(deepActiveCells);
      const safeTop = Math.max(0, o.safeTopPx ?? 0);
      const safeBottom = Math.max(0, o.safeBottomPx ?? 0);
      const safeLeft = Math.max(0, o.safeLeftPx ?? 0);
      const safeRight = Math.max(0, o.safeRightPx ?? 0);
      allItems.forEach((it) => {
        const size = it.size;
        const halfW = it.halfW;
        const halfH = it.halfH;
        // 安全边距：扣字半宽/半高软限位，字不被上下左右
        // 挤出画面。深空掠影横向是唱过飞出镜头两侧的
        // 设计动作，不拦 x，只保 y。保留区（译文/落款）
        // 再硬钳一层，字不进底部文字区。
        let drawX = MODE === 0 ? it.x
          : softLimit(it.x, W / 2, W / 2 - halfW - it.edgeMargin);
        let drawY = softLimit(it.y, H / 2, H / 2 - halfH - it.edgeMargin);
        // 保留区再叠极端长句的额外留边（正常句 extra=0 不变）。
        const extraMargin = it.edgeMargin - 6;
        if (MODE !== 0 && (safeLeft > 0 || safeRight > 0)) {
          drawX = perspectiveSafeLimit(it.x, safeLeft + halfW + extraMargin, W - safeRight - halfW - extraMargin);
        }
        if (safeTop > 0 || safeBottom > 0) {
          drawY = perspectiveSafeLimit(it.y, safeTop + halfH + extraMargin, H - safeBottom - halfH - extraMargin);
        }
        if (MODE === 3) {
          // 潮汐已 softLimit 先行+分离保距，绘制只硬钳
          // 进画面/保留区，再走软限位会把边缘字重新压堆。
          // 剪切变换把字形斜出字盒：横向多留 0.08 字号、
          // 纵向多留 0.12 字号，边缘字笔画不被裁。
          const loX = safeLeft + halfW + size * 0.08 + extraMargin;
          const hiX = W - safeRight - halfW - size * 0.08 - extraMargin;
          const loY = safeTop + halfH + size * 0.12 + extraMargin;
          const hiY = H - safeBottom - halfH - size * 0.12 - extraMargin;
          drawX = hiX > loX ? Math.max(loX, Math.min(hiX, it.x)) : W / 2;
          drawY = hiY > loY ? Math.max(loY, Math.min(hiY, it.y)) : H / 2;
        }
        // 朝向压扁+剪切（原画 drawChar）；形变分量四版
        // 恒 0，当前字只高亮不转正不抖动。
        const motionEmph = perspectiveEmphasisMotion(MODE, it.emph);
        const rotY = it.ry * (1 - motionEmph);
        const rotX = it.rx * (1 - motionEmph);
        const sx = perspectiveSquishX(MODE, rotY);
        const sy = Math.max(0.35, Math.abs(Math.cos(rotX)));
        // 暮光压扁保底后剪切同步减半，免字斜成细线。
        const shear = 1;
        ctx.save();
        ctx.translate(drawX, drawY);
        ctx.transform(sx, Math.sin(rotY) * 0.22 * shear, -Math.sin(rotY) * 0.10 * shear, sy, 0, 0);
        // 字号四版全不取整：透视字号连续变，取整 1px
        // 步进一顿一顿（见文件头 8/10）。
        ctx.font = `600 ${size.toFixed(1)}px ${fontFamily}`;
        const spacing = (ctx as { letterSpacing?: string }).letterSpacing;
        if (spacing !== undefined) {
          (ctx as { letterSpacing?: string }).letterSpacing = `${spacingEm * size}px`;
        }
        if (MODE === 0 && (it.phase.state === 'burst' || it.phase.state === 'gather')) {
          // 深空细粉（space5）：飞入途中逐步凝字、出屏
          // 碎粉飘出；粉字交叉淡化协调，细粒银白。
          const samples = tideGlyphSamples(it.ch, it.widthEm, fontFamily);
          const dustA = '#dfe7f2';
          const dustB = '#ffffff';
          const speedScale = size / 44;
          const alphaBase = clamp(it.alphaRaw * 2.2, 0, 1);
          const cPhase = it.phase as Extract<DeepPowderPhase, { state: 'burst' | 'gather' }>;
          const isBurst = cPhase.state === 'burst';
          const k = cPhase.k;
          for (let pi = 0; pi < deepPerCell; pi++) {
            const pp2 = deepParticleParams(it.si, it.gi, pi);
            const pt = samples[Math.min(samples.length - 1,
              Math.floor(pp2.pick * samples.length))];
            const gx = pt.x * size; const gy = pt.y * size;
            let px: number; let py: number; let fadeP: number;
            let tx: number; let ty: number;
            if (isBurst) {
              const age = cPhase.state === 'burst' ? cPhase.ageSec : 0;
              const damp = (1 - Math.exp(-2.2 * age)) / 2.2;
              const vx = Math.cos(pp2.angle) * pp2.speed * speedScale;
              const vy = Math.sin(pp2.angle) * pp2.speed * 0.8 * speedScale;
              px = gx + vx * damp;
              py = gy + vy * damp;
              tx = px - vx * 0.02; ty = py - vy * 0.02;
              fadeP = Math.sin(Math.min(1, k * 1.15) * Math.PI * 0.5) * (1 - k);
            } else {
              const e = 1 - Math.pow(1 - k, 3);
              const ang = pp2.angle + pp2.spin * (1 - e);
              const dist = pp2.dist * size * (1 - e);
              px = gx + Math.cos(ang) * dist;
              py = gy + Math.sin(ang) * dist * 0.8;
              tx = gx + Math.cos(ang + 0.25 * Math.sign(pp2.spin)) * dist * 1.08;
              ty = gy + Math.sin(ang + 0.25 * Math.sign(pp2.spin)) * dist * 0.86;
              fadeP = Math.sin(clamp(k) * Math.PI * 0.85);
            }
            const aP = clamp(fadeP * fadeP * alphaBase * pp2.bright);
            if (aP < 0.01) continue;
            ctx.strokeStyle = pi % 3 ? dustA : dustB;
            ctx.globalAlpha = aP * 0.5;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.fillStyle = pi % 3 ? dustA : dustB;
            ctx.globalAlpha = aP * 0.35;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.5, pp2.sz * 1.9 * (size / 46)), 0, 7);
            ctx.fill();
            ctx.globalAlpha = aP;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(0.35, pp2.sz * 0.8 * (size / 46)), 0, 7);
            ctx.fill();
          }
          // 粉字交叉淡化：聚集后段字渐显粉渐退，爆散
          // 前段字渐隐粉渐起，无突变。
          const glyphK = isBurst ? 1 - smoothstep(k / 0.35) : smoothstep((k - 0.55) / 0.45);
          if (glyphK > 0.01) {
            ctx.globalAlpha = clamp(it.alpha * glyphK);
            ctx.fillStyle = p.palette.body;
            ctx.fillText(it.ch, 0, 0);
          }
          ctx.restore();
          return;
        }
        if (MODE === 3 && it.phase.state === 'burst') {
          // 星尘：字形采样点径向爆开，阻尼减速后被潮汐
          // 横摇带走（+x 漂移），寿命内平方淡出。粒子在
          // 字形同一压扁/剪切坐标系里画，爆开形状跟字
          // 朝向走。颜色由高亮色向白混（自定义色跟随）。
          const age = it.phase.ageSec;
          const samples = tideGlyphSamples(it.ch, it.widthEm, fontFamily);
          const dustA = blendHex(it.accent, '#ffffff', 0.45);
          const dustB = blendHex(it.accent, '#ffffff', 0.8);
          const speedScale = size / 44;
          const alphaBase = clamp(it.alphaRaw * 2, 0, 1);
          for (let k = 0; k < tidePerCell; k++) {
            const pp2 = tideParticleParams(it.si, it.gi, k);
            if (age >= pp2.life) continue;
            const pt = samples[Math.min(samples.length - 1,
              Math.floor(pp2.pick * samples.length))];
            const damp = (1 - Math.exp(-2.6 * age)) / 2.6;
            const vx = Math.cos(pp2.angle) * pp2.speed * speedScale;
            const vy = Math.sin(pp2.angle) * pp2.speed * 0.82 * speedScale;
            const px = pt.x * size + vx * damp + 26 * speedScale * age;
            const py = pt.y * size + vy * damp
              + Math.sin(age * 3 + pt.x * size) * 3 * age * speedScale;
            const fadeP = 1 - age / pp2.life;
            ctx.globalAlpha = clamp(fadeP * fadeP * alphaBase);
            if (pp2.bright) {
              // 亮星点：细十字芒+小亮核（v5 定版）。
              const L = (2.2 + 3.2 * fadeP) * pp2.sz * (size / 46);
              ctx.strokeStyle = '#f0fffc';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(px - L, py); ctx.lineTo(px + L, py);
              ctx.moveTo(px, py - L); ctx.lineTo(px, py + L);
              ctx.stroke();
              ctx.fillStyle = '#ffffff';
              ctx.beginPath();
              ctx.arc(px, py, 1.6 * (size / 46), 0, 7);
              ctx.fill();
            } else {
              ctx.fillStyle = k % 3 ? dustA : dustB;
              if (age < 0.22) {
                // 爆开瞬间短拖尾。
                ctx.strokeStyle = ctx.fillStyle;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(px - vx * 0.014, py - vy * 0.014);
                ctx.lineTo(px, py);
                ctx.stroke();
              }
              const r = Math.max(0.4, pp2.sz * (0.5 + 0.5 * fadeP) * (size / 46));
              ctx.beginPath();
              ctx.arc(px, py, r, 0, 7);
              ctx.fill();
            }
          }
          ctx.restore();
          return;
        }
        ctx.globalAlpha = clamp(it.alpha);
        ctx.fillStyle = it.emph >= 1 ? it.accent : it.emph <= 0 ? p.palette.body : blendHex(p.palette.body, it.accent, it.emph);
        if (MODE === 0 && it.emph > 0) {
          // 高亮 A 银白渐变无点：上白下银灰蓝+柔光晕，
          // 按强调交叉淡化，不闪不抖。
          const grad = ctx.createLinearGradient(0, -size * 0.55, 0, size * 0.55);
          grad.addColorStop(0, '#ffffff');
          grad.addColorStop(0.55, '#e8eef7');
          grad.addColorStop(1, '#9fb2cc');
          ctx.save();
          ctx.globalAlpha = clamp(it.alpha * it.emph);
          ctx.shadowColor = 'rgba(210,225,245,0.55)';
          ctx.shadowBlur = size * 0.16;
          ctx.fillStyle = grad;
          ctx.fillText(it.ch, 0, 0);
          ctx.restore();
          ctx.globalAlpha = clamp(it.alpha * (1 - it.emph));
        }
        if (MODE === 3 && it.phase.state === 'core') {
          // 唱完前 90ms 亮成星核：字色向白提亮+中心小
          // 亮核，随即整字碎开（v5 定版，无阴影无光圈）。
          ctx.globalAlpha = clamp(Math.max(it.alpha, 0.55 + 0.45 * it.phase.k));
          ctx.fillStyle = blendHex(it.accent, '#ffffff', it.phase.k);
          ctx.fillText(it.ch, 0, 0);
          ctx.globalAlpha = clamp(Math.max(it.alpha, 0.55 + 0.45 * it.phase.k)) * 0.8 * it.phase.k;
          ctx.fillStyle = '#ebfffa';
          ctx.beginPath();
          ctx.arc(0, 0, (2 + 5 * it.phase.k) * (size / 46), 0, 7);
          ctx.fill();
        } else {
          ctx.fillText(it.ch, 0, 0);
        }
        ctx.restore();
      });
      ctx.globalAlpha = 1;
}
