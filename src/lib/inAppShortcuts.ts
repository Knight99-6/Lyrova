// 应用内快捷键（窗口在前时裸键控制）：空格播放/暂停、
// 左右方向键切歌、上下方向键音量。判断逻辑抽成纯函数方便离线测；
// 实际监听在 player.tsx，复用现成播放器方法。

export type InAppAction = 'toggle' | 'next' | 'prev' | 'volume-up' | 'volume-down';

export interface InAppKeyEvent {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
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
 * - 其余只认空格和四个方向键。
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
  return KEY_ACTIONS[e.code] ?? null;
}
