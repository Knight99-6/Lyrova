// 页面导航栈（captain 定）：点进详情页后返回键回上一级，
// 不回主页。侧栏一级页点击清栈（那是换区，不是下钻）。
export function sameNavView<T>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 下钻：把当前页压栈；跳到同一页不压（防重复层）。 */
export function pushNav<T>(stack: T[], current: T, next: T): T[] {
  if (sameNavView(current, next)) return stack;
  return [...stack, current];
}

/** 返回上一级：栈空回 fallback（主页）。 */
export function popNav<T>(stack: T[], fallback: T): { view: T; stack: T[] } {
  if (stack.length === 0) return { view: fallback, stack };
  return { view: stack[stack.length - 1], stack: stack.slice(0, -1) };
}
