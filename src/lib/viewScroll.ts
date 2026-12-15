// 每页独立滚动位置：所有页面共用 .main 一个滚动容器，
// 不分开记的话在私人 FM 滚下去，切到首页也停在半截。
export function viewScrollKey(view: { name: string; id?: string; title?: string }): string {
  return [view.name, view.id ?? '', view.title ?? ''].join('|');
}

export class ViewScrollMemory {
  private map = new Map<string, number>();
  save(key: string, scrollTop: number): void {
    this.map.set(key, Math.max(0, scrollTop));
  }
  restore(key: string): number {
    return this.map.get(key) ?? 0;
  }
}
