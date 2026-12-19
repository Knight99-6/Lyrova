// 氛围预设（captain 批准）：版式+装饰+背景类型一键套用，
// 双色一律用版式定版色（captain 2026-12-15 定：预设的字体
// 颜色和高亮颜色要是样式默认，不带保存时的自定义色）。
// 内置七套不可删；自建预设存设置 fullscreen_presets（JSON 串）。
// 星河落字已删：原「星空」预设改套深空掠影（id 不变），
// 自建预设存的 starriver/lightriver 经 normalizeFsLayout 回退默认。
// 背景类型：default=版式渐变/封面底（关自定义背景）、
// custom=用户上传的自定义背景、transparent=透桌面（透明度 0）。
import {
  FS_LAYOUT_DEFAULT_COLORS, normalizeFsDecors, normalizeFsLayout, normalizeFsOpacity,
} from './fullscreenLayout.js';
import type { FsDecorSet, FsLayout } from './fullscreenLayout.js';

export type FsPresetBg = 'default' | 'custom' | 'transparent';

export interface FsPreset {
  id: string;
  name: string;
  builtin?: boolean;
  layout: FsLayout;
  decor: FsDecorSet;
  bg: FsPresetBg;
  opacity: number; // 背景透明度 0–100（transparent 时为 0）
  body: string;
  highlight: string;
  // 双色固定版式定版：body/highlight 恒为定版色、custom 恒
  // false，字段保留兼容旧存档/套用代码。
  bodyCustom: boolean;
  highlightCustom: boolean;
}

function builtin(
  id: string, name: string, layout: FsLayout, decor: FsDecorSet, bg: FsPresetBg, opacity: number,
): FsPreset {
  const c = FS_LAYOUT_DEFAULT_COLORS[layout];
  return {
    id, name, builtin: true, layout, decor, bg, opacity,
    body: c.body, highlight: c.highlight, bodyCustom: false, highlightCustom: false,
  };
}

export const FS_BUILTIN_PRESETS: FsPreset[] = [
  builtin('preset-rain-night', '雨夜', 'rainpoem', ['rain'], 'default', 100),
  builtin('preset-starry', '深空掠影', 'deepspace', ['galaxy'], 'default', 100),
  builtin('preset-starcluster', '星团环绕', 'starcluster', ['startrail'], 'default', 100),
  builtin('preset-twilightrise', '暮光旋升', 'twilightrise', ['firefly'], 'default', 100),
  builtin('preset-tidedust', '潮汐星尘', 'tidedust', ['ripple'], 'default', 100),
  builtin('preset-sakura', '樱花季', 'fallflower', ['sakura'], 'default', 100),
  builtin('preset-plain', '素心', 'minimal', [], 'transparent', 0),
];

// 单个预设归一化：非法字段回退到该版式定版，不整条丢弃；
// 名字为空或 id 缺失才丢（没法在菜单里认）。
export function normalizeFsPreset(raw: unknown): FsPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 24) : '';
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 64) : '';
  if (!name || !id) return null;
  const layout = normalizeFsLayout(r.layout);
  const def = FS_LAYOUT_DEFAULT_COLORS[layout];
  const bg: FsPresetBg = r.bg === 'custom' || r.bg === 'transparent' ? r.bg : 'default';
  return {
    id,
    name,
    builtin: r.builtin === true,
    layout,
    decor: normalizeFsDecors(r.decor),
    bg,
    opacity: bg === 'transparent' ? 0 : normalizeFsOpacity(r.opacity),
    // 旧自建预设存的自定义双色一并纠正回版式定版。
    body: def.body,
    highlight: def.highlight,
    bodyCustom: false,
    highlightCustom: false,
  };
}

// 自建预设列表归一化：接受 JSON 串或数组；与内置 id 撞名、
// 重复 id 的丢弃；上限 24 个防设置膨胀。
export function normalizeFsPresets(raw: unknown): FsPreset[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return [];
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set(FS_BUILTIN_PRESETS.map((p) => p.id));
  const out: FsPreset[] = [];
  for (const item of list) {
    const p = normalizeFsPreset(item);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ ...p, builtin: false });
    if (out.length >= 24) break;
  }
  return out;
}

export function serializeFsPresets(list: FsPreset[]): string {
  return JSON.stringify(normalizeFsPresets(list));
}

// 当前全屏状态拼成预设（保存当前为预设用）：只记版式/装饰/
// 背景，双色不记当前自定义色，套用时回版式定版。
export function fsPresetFromCurrent(
  id: string,
  name: string,
  cur: {
    layout: FsLayout; decor: FsDecorSet; bgEnabled: boolean; opacity: number;
    body: string; highlight: string; bodyCustom: boolean; highlightCustom: boolean;
  },
): FsPreset {
  const bg: FsPresetBg = cur.bgEnabled ? 'custom' : cur.opacity <= 0 ? 'transparent' : 'default';
  return normalizeFsPreset({
    id, name, layout: cur.layout, decor: cur.decor, bg,
    opacity: cur.opacity, body: cur.body, highlight: cur.highlight,
    bodyCustom: cur.bodyCustom, highlightCustom: cur.highlightCustom,
  }) as FsPreset;
}
