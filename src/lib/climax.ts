// 高潮段估算（captain 定：进度条上标记，不弹窗）。
// 酷狗现有接口数据里没有高潮/副歌时间字段（Song/歌词结构
// 核过），这里用歌词重复段本地估算：副歌通常整段重复出现，
// 找重复出现的最长连续歌词块，把它每次出现的位置标成
// 高潮段。只是估算——重复的主歌/桥段也可能被标，准确度
// 有限，界面提示里明说「歌词重复估算」；找不到重复段
// （纯音乐/歌词不重复/无歌词）返回空，不显示标记不报错。

export interface ClimaxSegment {
  start: number; // 秒
  end: number; // 秒
}

interface LyricLineLike {
  start: number; // ms
  end: number; // ms
  text: string;
}

function normalizeLine(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

// 两次出现至少隔这么久才算重复段（紧挨着的重复唱句不算
// 副歌复现，避免把句内重复标成高潮）。
const MIN_REPEAT_GAP_MS = 15000;
// 标记覆盖超过全曲这个比例视为不可信（整首循环同一段），
// 不显示，免得进度条整条高亮没意义。
const MAX_COVERAGE = 0.6;

export function estimateClimaxSegments(
  lines: LyricLineLike[] | null | undefined,
  durationSec: number,
): ClimaxSegment[] {
  if (!lines || lines.length === 0 || !(durationSec > 0)) return [];
  const usable = lines
    .map((l) => ({ start: l.start, end: l.end, key: normalizeLine(l.text) }))
    .filter((l) => l.key.length >= 3 && l.end > l.start);
  if (usable.length < 4) return [];

  // 找重复出现的最长连续块：任意两处起点往后逐行比对。
  let best: { len: number; chars: number; block: string[] } | null = null;
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      if (usable[j].start - usable[i].start < MIN_REPEAT_GAP_MS) continue;
      if (usable[i].key !== usable[j].key) continue;
      let len = 0;
      while (
        i + len < usable.length && j + len < usable.length
        && usable[i + len].key === usable[j + len].key
      ) len++;
      const chars = usable.slice(i, i + len).reduce((n, l) => n + l.key.length, 0);
      if (!best || len > best.len || (len === best.len && chars > best.chars)) {
        best = { len, chars, block: usable.slice(i, i + len).map((l) => l.key) };
      }
    }
  }

  let occurrences: { start: number; end: number }[] = [];
  if (best && best.len >= 3) {
    // 选定块的全部出现位置都标（副歌唱几次标几段）。
    const block = best.block;
    for (let i = 0; i + block.length <= usable.length; i++) {
      if (block.every((k, t) => usable[i + t].key === k)) {
        occurrences.push({
          start: usable[i].start,
          end: usable[i + block.length - 1].end,
        });
        i += block.length - 1;
      }
    }
  } else {
    // 没有整段重复：退到重复 >=3 次的单句 hook（够长才算）。
    const byKey = new Map<string, { start: number; end: number }[]>();
    for (const l of usable) {
      if (l.key.length < 6) continue;
      const arr = byKey.get(l.key) ?? [];
      arr.push({ start: l.start, end: l.end });
      byKey.set(l.key, arr);
    }
    let hook: { start: number; end: number }[] | null = null;
    for (const arr of byKey.values()) {
      if (arr.length >= 3 && arr[arr.length - 1].start - arr[0].start >= MIN_REPEAT_GAP_MS) {
        if (!hook || arr.length > hook.length) hook = arr;
      }
    }
    if (hook) occurrences = hook;
  }
  if (occurrences.length < 2) return [];

  const segments: ClimaxSegment[] = [];
  for (const o of occurrences) {
    const start = Math.max(0, o.start / 1000);
    const end = Math.min(durationSec, o.end / 1000);
    if (!(end > start)) continue;
    const last = segments[segments.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else segments.push({ start, end });
  }
  const covered = segments.reduce((n, s) => n + (s.end - s.start), 0);
  if (segments.length === 0 || covered / durationSec > MAX_COVERAGE) return [];
  return segments;
}

export function climaxTitle(segments: ClimaxSegment[], format: (sec: number) => string): string {
  const ranges = segments.map((s) => `${format(s.start)}–${format(s.end)}`).join('、');
  return `高潮段（歌词重复估算）${ranges}`;
}

// 高潮段一键跳（captain 批准队列第 1 批）：找当前位置之后
// 的下一段高潮起点。正在某段高潮里时跳再下一段（不原地
// 重跳本段）；已过最后一段时绕回第一段并标 wrapped，
// 界面明说。没有高潮段返回 null，界面明说估算不出来。
export interface NextClimax {
  start: number; // 秒
  wrapped: boolean;
}

export function nextClimaxStart(
  segments: ClimaxSegment[],
  currentSec: number,
): NextClimax | null {
  if (!segments.length) return null;
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  // 留 1 秒余量：刚跳到段首连点时不把本段当「下一段」。
  const next = sorted.find((s) => s.start > currentSec + 1);
  if (next) return { start: next.start, wrapped: false };
  return { start: sorted[0].start, wrapped: true };
}
