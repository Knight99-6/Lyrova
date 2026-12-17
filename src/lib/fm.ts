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
export const FM_SEEN_KEEP = 300;
export const FM_FETCH_BATCHES = 4;
export const FM_TARGET_FRESH = 24;
export const FM_MODES = ['normal', 'small', 'peak', 'normal'] as const;
export const FM_SEEN_STORAGE_KEY = 'lyrova-fm-seen-v1';

export interface FmSongLike {
id: string;
name?: string;
artist?: string;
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
