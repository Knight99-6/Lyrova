// 私人 FM 无限连播纯逻辑：
// - 队列剩余 <= FM_REFILL_REMAINING 首就续拉；
// - 扩池：一次续拉最多打 FM_FETCH_BATCHES 批（normal/small/
// peak 轮换、种子歌逐批推进、remain 恒 0 要整批），凑够
// FM_TARGET_FRESH 首新歌才停，不再只拿服务端小池一批；
// - 去重：当前+待播+最近播过之外，再挡持久化的最近
// FM_SEEN_KEEP 个已播/已入队键（hash 与歌名|歌手双键，
// 同歌换 hash 的异版也挡），重启不丢，播来播去不再
// 十几首打转；
// - 实在拉不到全新歌时按已播新旧挑最久没播的回炉
// （pickFmFallback），而不是立刻循环队列最早一批；
// - 续拉失败退避重试；入队裁历史防队列无限涨。

export const FM_REFILL_REMAINING = 4;
export const FM_RECENT_EXCLUDE = 10;
export const FM_HISTORY_KEEP = 20;
export const FM_RECYCLE_BATCH = 5;
export const FM_SEEN_KEEP = 2000;
export const FM_FETCH_BATCHES = 8;
export const FM_TARGET_FRESH = 24;
// 扩池并行度：首批单独打（拿种子歌），其余每波最多
// 4 批并行。旧逻辑 6-10 批串行 await，每批一次酷狗
// 接口往返，换一批要等 5-8 个往返叠起来（captain
// 实报响应慢）；并行后最多 3 波往返。封顶 4 是防
// 同账号瞬间打太多批招风控，不全开。
export const FM_FETCH_CONCURRENCY = 4;
export const FM_MODES = ['normal', 'small', 'peak', 'normal'] as const;
export const FM_SEEN_STORAGE_KEY = 'lyrova-fm-seen-v1';
export const FM_STYLE_STORAGE_KEY = 'lyrova-fm-style-v1';
export type FmStyle = 'familiar' | 'fresh' | 'mixed';
export const FM_STYLES: readonly { id: FmStyle; label: string; hint: string }[] = [
{ id: 'familiar', label: '熟悉', hint: '多推常听歌手和听过的歌' },
{ id: 'fresh', label: '尝鲜', hint: '避开听过的歌，优先没听过的歌手' },
{ id: 'mixed', label: '混合', hint: '熟悉和尝鲜各一半' },
];
export function parseFmStyle(raw: string | null | undefined): FmStyle {
return raw === 'familiar' || raw === 'fresh' || raw === 'mixed' ? raw : 'mixed';
}
export function fmFetchBatches(style: FmStyle): number {
return style === 'fresh' ? 10 : style === 'familiar' ? 6 : FM_FETCH_BATCHES;
}

export interface FmSongLike {
id: string;
name?: string;
artist?: string;
}

// 扩池拉歌编排：首批单独打拿种子歌，之后每波最多
// concurrency 批并行，种子从已返回的歌里轮换取不同
// 的（保住旧串行逻辑逐批换种子扩池的多样性，不拿
// 同一种子并行打回同一批）。凑够 target 首可挑的就
// 停；一整波没新增歌也停（旧逻辑连续两批没新增停，
// 并行一波四批全没新增更说明池子见底）；单批失败
// 不拖垮整波，全失败才把 lastError 交回调用方。
export async function fetchFmPool<T extends FmSongLike>(options: {
  maxBatches: number;
  target?: number;
  concurrency?: number;
  initialSeed?: T | null;
  fetchBatch: (batch: number, seed: T | null) => Promise<T[]>;
  pickCount: (returned: T[]) => number;
}): Promise<{ returned: T[]; lastError: unknown }> {
  const target = options.target ?? FM_TARGET_FRESH;
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? FM_FETCH_CONCURRENCY));
  const initialSeed = options.initialSeed ?? null;
  const returned: T[] = [];
  let lastError: unknown = null;
  let batch = 0;
  const uniqueCount = () => new Set(returned.map((x) => x.id)).size;
  while (batch < options.maxBatches) {
    if (returned.length > 0 && options.pickCount(returned) >= target) break;
    const waveSize = batch === 0 ? 1 : Math.min(concurrency, options.maxBatches - batch);
    const seedPool = returned.filter((x) => x.id !== initialSeed?.id);
    const jobs = Array.from({ length: waveSize }, (_, j) => {
      const seed = batch === 0 || seedPool.length === 0
        ? initialSeed
        : seedPool[(batch + j) % seedPool.length];
      return options.fetchBatch(batch + j, seed).then(
        (list) => ({ list, error: null as unknown }),
        (error: unknown) => ({ list: [] as T[], error }),
      );
    });
    const before = uniqueCount();
    const results = await Promise.all(jobs);
    let waveError = false;
    for (const r of results) {
      if (r.error) { lastError = r.error; waveError = true; }
      returned.push(...r.list);
    }
    batch += waveSize;
    if (returned.length === 0) {
      // 全空且没报错是接口没歌，旧逻辑直接停；报错则
      // 继续下一波重试（首批瞬时失败不整批放弃）。
      if (!waveError) break;
      continue;
    }
    if (uniqueCount() === before) break;
  }
  return { returned, lastError };
}

function normPart(s: string | undefined): string {
return (s || '')
.toLowerCase()
.replace(/[\s·・\-—_.,，。!！?？:：;；'"“”‘’()（）[\]/\\|]+/g, '');
}

// 一首歌的去重键：hash 一把，歌名|歌手一把（同歌不同
// hash/版本靠后者挡；同名不同歌手不误挡）。
export function fmSongKeys(song: FmSongLike): string[] {
const keys: string[] = [];
if (song.id) keys.push(`id:${song.id}`);
const name = normPart(song.name);
const artist = normPart(song.artist);
if (name && artist) keys.push(`na:${name}|${artist}`);
return keys;
}

function blockedKeys(
queue: readonly FmSongLike[],
index: number,
seen: readonly string[],
): Set<string> {
const from = Math.max(0, index - FM_RECENT_EXCLUDE);
const blocked = new Set<string>(seen);
for (const s of queue.slice(from)) {
for (const k of fmSongKeys(s)) blocked.add(k);
}
return blocked;
}

// 从接口返回里挑能入队的新歌：排除当前+待播+最近播过+
// 持久已播记忆，批内自去重（双键）。
export function selectFmFresh<T extends FmSongLike>(
list: T[],
queue: readonly FmSongLike[],
index: number,
seen: readonly string[] = [],
): T[] {
const blocked = blockedKeys(queue, index, seen);
const batch = new Set<string>();
return list.filter((s) => {
const keys = fmSongKeys(s);
if (keys.length === 0) return false;
if (keys.some((k) => blocked.has(k) || batch.has(k))) return false;
for (const k of keys) batch.add(k);
return true;
});
}


function artistParts(artist: string | undefined): string[] {
return (artist || '').split(/[、,，/&＆+＋;；|｜]/).map(normPart).filter(Boolean);
}

// 熟悉度只看本机播放历史：常听歌手权重高，听过的原歌
// 次之；FM 已播记忆只作轻微熟悉信号，不冒充喜好。
export function fmFamiliarityScore(
song: FmSongLike,
history: readonly FmSongLike[],
seen: readonly string[] = [],
): number {
const keys = new Set(fmSongKeys(song));
let score = 0;
for (const h of history) {
if (fmSongKeys(h).some((k) => keys.has(k))) score += 30;
const parts = new Set(artistParts(h.artist));
for (const part of artistParts(song.artist)) if (parts.has(part)) score += 4;
}
if (fmSongKeys(song).some((k) => seen.includes(k))) score += 2;
return score;
}

function fmCandidates<T extends FmSongLike>(
list: T[], queue: readonly FmSongLike[], index: number,
): T[] {
const from = Math.max(0, index - FM_RECENT_EXCLUDE);
const blocked = new Set<string>();
for (const s of queue.slice(from)) for (const k of fmSongKeys(s)) blocked.add(k);
const batch = new Set<string>();
return list.filter((s) => {
const keys = fmSongKeys(s);
if (!keys.length || keys.some((k) => blocked.has(k) || batch.has(k))) return false;
for (const k of keys) batch.add(k);
return true;
});
}

// 三种风格共用候选池：熟悉按熟悉度排；尝鲜硬挡已播记忆
// 与历史原歌、优先陌生歌手；混合把熟悉/尝鲜两路交错，
// 一路不够时另一路补齐。当前+待播+最近播过三路都挡。
export function selectFmByStyle<T extends FmSongLike>(
list: T[],
queue: readonly FmSongLike[],
index: number,
seen: readonly string[] = [],
history: readonly FmSongLike[] = [],
style: FmStyle = 'mixed',
limit = FM_TARGET_FRESH,
): T[] {
const candidates = fmCandidates(list, queue, index);
const seenSet = new Set(seen);
const historyKeys = new Set(history.flatMap((s) => fmSongKeys(s)));
const historyArtists = new Set(history.flatMap((s) => artistParts(s.artist)));
const decorated = candidates.map((song, order) => ({
song, order,
score: fmFamiliarityScore(song, history, seen),
knownSong: fmSongKeys(song).some((k) => seenSet.has(k) || historyKeys.has(k)),
knownArtist: artistParts(song.artist).some((a) => historyArtists.has(a)),
}));
const familiar = decorated.filter((x) => x.score > 0)
.sort((a, b) => b.score - a.score || a.order - b.order);
const fresh = decorated.filter((x) => !x.knownSong)
.sort((a, b) => Number(a.knownArtist) - Number(b.knownArtist)
|| a.score - b.score || a.order - b.order);
let ordered: typeof decorated;
if (style === 'familiar') {
ordered = [...familiar, ...fresh.filter((x) => !familiar.includes(x))];
} else if (style === 'fresh') {
ordered = fresh;
} else {
ordered = [];
const used = new Set<T>();
for (let i = 0; ordered.length < decorated.length; i++) {
for (const x of [fresh[i], familiar[i]]) {
if (x && !used.has(x.song)) { used.add(x.song); ordered.push(x); }
}
if (i >= fresh.length && i >= familiar.length) break;
}
for (const x of decorated) if (!used.has(x.song)) ordered.push(x);
}
return ordered.slice(0, Math.max(0, limit)).map((x) => x.song);
}

// 把一批歌记进已播记忆：键按新旧排队（越靠后越新），
// 重记的键挪到队尾，只留最近 FM_SEEN_KEEP 个。
export function mergeFmSeen(
seen: readonly string[],
songs: readonly FmSongLike[],
cap = FM_SEEN_KEEP,
): string[] {
const out = [...seen];
for (const s of songs) {
for (const k of fmSongKeys(s)) {
const at = out.indexOf(k);
if (at >= 0) out.splice(at, 1);
out.push(k);
}
}
return out.slice(-Math.max(0, cap));
}

// 扩池四批都拉不到全新歌时的回炉挑选：仍挡当前+待播+
// 最近播过，其余按已播新旧排序，最久没播的先回来，
// 没记过的排最前。最多 limit 首，批内双键去重。
export function pickFmFallback<T extends FmSongLike>(
list: T[],
queue: readonly FmSongLike[],
index: number,
seen: readonly string[] = [],
limit = FM_RECYCLE_BATCH,
): T[] {
const from = Math.max(0, index - FM_RECENT_EXCLUDE);
const blocked = new Set<string>();
for (const s of queue.slice(from)) {
for (const k of fmSongKeys(s)) blocked.add(k);
}
const age = (s: T) => Math.max(-1,...fmSongKeys(s).map((k) => seen.indexOf(k)));
const batch = new Set<string>();
const candidates = list.filter((s) => {
const keys = fmSongKeys(s);
if (keys.length === 0 || keys.some((k) => blocked.has(k) || batch.has(k))) return false;
for (const k of keys) batch.add(k);
return true;
});
candidates.sort((a, b) => age(a) - age(b));
return candidates.slice(0, Math.max(0, limit));
}

// 已播记忆存档解析：坏数据回空，不让 FM 页崩。
export function parseFmSeen(raw: string | null | undefined): string[] {
if (!raw) return [];
try {
const v: unknown = JSON.parse(raw);
if (!Array.isArray(v)) return [];
return v.filter((x): x is string => typeof x === 'string' && x.length > 0)
.slice(-FM_SEEN_KEEP);
} catch {
return [];
}
}

// 续拉重试退避：5s -> 10s -> 20s -> 30s 封顶。
export function fmRetryDelayMs(attempt: number): number {
const n = Math.max(0, Math.floor(attempt));
return Math.min(30_000, 5_000 * 2 ** n);
}

// 兜底循环批次（接口彻底拉不到歌时）：拿最早播过的一批
// 重新入队不断播。排除当前歌，批内去重。
export function recycleFmBatch<T extends { id: string}>(
queue: readonly T[],
index: number,
): T[] {
const currentId = queue[index]?.id;
const seen = new Set<string>();
const batch: T[] = [];
for (const s of queue) {
if (batch.length >= FM_RECYCLE_BATCH) break;
if (!s.id || s.id === currentId || seen.has(s.id)) continue;
seen.add(s.id);
batch.push(s);
}
return batch;
}
