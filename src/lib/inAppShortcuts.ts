// 应用内快捷键（窗口在前时裸键控制）：空格播放/暂停、
// 左右方向键切歌、上下方向键音量、全屏时 L 轮换版式
// （Shift+L 反向；L 是空闲键，不跟现有裸键和全局快捷键
// Ctrl+Alt+Shift+F/L 冲突——全局带修饰键，这里裸键放行
// 修饰组合）、全屏时 Shift+D 轮换单装饰/素心（裸 D
// 放行，免得打字/搜索时被抢；全局默认组合都是
// Ctrl+Alt+Shift+…，Shift+D 不与之冲突）。判断逻辑抽成
// 纯函数方便离线测；实际监听在 player.tsx，复用现成播放器
// 方法，版式轮换只在全屏时生效。装饰轮换与版式/装饰随机抽取
// 的纯逻辑也放这里（全屏组件本地监听 Shift+D 执行，
// 不经 player 分发，见 FullscreenPlayer）。

export type InAppAction = 'toggle' | 'next' | 'prev' | 'volume-up' | 'volume-down'
  | 'layout-next' | 'layout-prev' | 'decor-next';

export interface InAppKeyEvent {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey?: boolean;
}

export interface InAppTarget {
  tagName?: string;
  isContentEditable?: boolean;
}

const KEY_ACTIONS: Record<string, InAppAction> = {
  Space: 'toggle',
  ArrowRight: 'next',
  ArrowLeft: 'prev',
  ArrowUp: 'volume-up',
  ArrowDown: 'volume-down',
};

/**
 * 这次 keydown 是否应拦截为应用内快捷键，返回动作或 null（放行）：
 * - 打字时不触发：目标是 input/textarea/select/contentEditable
 *   直接放行，搜索框、设置输入框里空格/方向键必须正常；
 * - 按住 Ctrl/Alt/Meta 不触发，不跟全局快捷键和系统组合打架；
 * - Shift 只对 L（反向轮换版式）和 D（轮换装饰）有意义，
 *   其余键带 Shift 照常，裸 D 放行；
 * - 其余只认空格、四个方向键、L 和 Shift+D。
 */
export function inAppActionForKey(
  e: InAppKeyEvent,
  target: InAppTarget | null,
): InAppAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  if (target) {
    const tag = (target.tagName ?? '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null;
    if (target.isContentEditable) return null;
  }
  if (e.code === 'KeyL') return e.shiftKey ? 'layout-prev' : 'layout-next';
  if (e.code === 'KeyD') return e.shiftKey ? 'decor-next' : null;
  return KEY_ACTIONS[e.code] ?? null;
}

/**
 * Shift+D 装饰轮换的下一步：素心（空集）→ 第一个装饰 →
 * … → 最后一个 → 回素心，永远是单装饰或素心。当前是
 * 多选叠加（菜单里勾的）时从第一个单装饰重新轮，界面
 * toast 明说切到了哪个，不静默吞掉多选状态。decorIds
 * 传不含素心的装饰 id 表（FS_DECORS 去掉 plain 的顺序）。
 */
export function nextSingleDecor<T extends string>(
  current: readonly T[],
  decorIds: readonly T[],
): T[] {
  if (!decorIds.length) return [];
  if (current.length === 1) {
    const idx = decorIds.indexOf(current[0]);
    if (idx >= 0) {
      return idx + 1 < decorIds.length ? [decorIds[idx + 1]] : [];
    }
  }
  return [decorIds[0]];
}

/**
 * 版式随机抽一个：从 ids 里均匀抽，排除 exclude 里的
 * （当前显示的/上一首抽到的），保证每首换一个样子；
 * 全被排除（池子只剩排除项）时回退全池抽，不卡死。
 * rand 可注入方便离线测，默认 Math.random。
 */
export function pickRandomLayoutId<T extends string>(
  ids: readonly T[],
  exclude: T | readonly T[],
  rand: () => number = Math.random,
): T | null {
  if (!ids.length) return null;
  const excluded = new Set(Array.isArray(exclude) ? exclude : [exclude]);
  const pool = ids.filter((id) => !excluded.has(id));
  const from = pool.length ? pool : ids;
  const idx = Math.min(from.length - 1, Math.max(0, Math.floor(rand() * from.length)));
  return from[idx];
}

/** 装饰随机档位：single 每首抽一个，multi 每首抽 2–3 个叠加。 */
export type DecorRandomMode = 'single' | 'multi';

/**
 * 装饰随机抽一组：从 ids（不含素心）里不重复抽，single 抽
 * 1 个、multi 抽 2–3 个（池子不够时抽满池子）。尽量避开
 * excludeSets 里已有的整组（当前显示/这首原本的/上一首抽到
 * 的），保证切歌换样子；重试多次仍撞组就接受，不卡死。
 * rand 可注入方便离线测，默认 Math.random。返回按 ids 原
 * 顺序排好的组，与菜单/存储口径一致。
 */
export function pickRandomDecorSet<T extends string>(
  ids: readonly T[],
  mode: DecorRandomMode,
  excludeSets: readonly (readonly T[])[] = [],
  rand: () => number = Math.random,
): T[] {
  if (!ids.length) return [];
  const count = mode === 'single'
    ? 1
    : Math.min(ids.length, 2 + Math.floor(Math.min(0.999999, Math.max(0, rand())) * 2));
  const excluded = excludeSets.map((set) => new Set(set));
  const sameSet = (picked: readonly T[]) => excluded.some(
    (set) => set.size === picked.length && picked.every((id) => set.has(id)),
  );
  let picked: T[] = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    const pool = [...ids];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(Math.max(0, rand()) * (i + 1)));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    picked = ids.filter((id) => pool.slice(0, count).includes(id));
    if (!sameSet(picked)) break;
  }
  return picked;
}
