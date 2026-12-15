// 队列第 4 批（最后一批）纯逻辑：歌词接龙判分、专注计时
// 状态机、歌曲故事卡制作名单解析与本地缓存。UI 分别在
// components/Batch4.tsx（接龙/故事卡）与 player.tsx（专注
// 计时状态）/ PlayerBar / FullscreenPlayer（入口与剩余显示）。

// ---------- 1 歌词接龙 ----------
// 规则（面板里明说）：去掉标点、空格后比较；猜对的字数
// （按顺序对上的字，LCS 口径）达到下一句字数一半以上
// 算答对。全对 20 分，答对但没全对 10 分，答错/揭晓 0 分。
export const RELAY_RULE_TEXT =
  '规则：猜下一句歌词。标点和空格不算；对上的字达到下一句一半以上算答对（全对 20 分，答对 10 分）。';

export function normalizeGuess(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

// 最长公共子序列长度：猜的字按顺序对上多少个。
export function lcsLength(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (!x.length || !y.length) return 0;
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      cur[j] = x[i - 1] === y[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return prev[y.length];
}

export interface RelayResult {
  correct: boolean;
  exact: boolean;
  matched: number; // 对上的字数
  total: number; // 下一句字数（去标点空格后）
  points: number;
}

export function scoreRelayGuess(guess: string, target: string): RelayResult {
  const g = normalizeGuess(guess);
  const t = normalizeGuess(target);
  const total = Array.from(t).length;
  const matched = lcsLength(g, t);
  const exact = total > 0 && g === t;
  const correct = total > 0 && matched * 2 >= total;
  return {
    correct,
    exact,
    matched,
    total,
    points: exact ? 20 : correct ? 10 : 0,
  };
}

// 选题：以当前唱到的行为题面、下一行为答案。还没唱到
// 第一句（activeIdx<0）从第一句出题；唱到最后一句或
// 暂停时连着出题越过末尾则绕回开头。歌词少于 2 行
// 出不了题返回 null。prevTargetIdx 是上一题答案行号：
// 暂停时下一题题面就是上一题答案，不重复同一题；
// 播放中已唱过上一题则以当前行为准。
export function pickRelayQuestion(
  lineCount: number,
  activeIdx: number,
  prevTargetIdx = -1,
): { promptIdx: number; targetIdx: number } | null {
  if (lineCount < 2) return null;
  let promptIdx = Math.max(activeIdx, prevTargetIdx, 0);
  if (promptIdx + 1 >= lineCount) promptIdx = 0;
  return { promptIdx, targetIdx: promptIdx + 1 };
}

// ---------- 2 专注计时（番茄钟）----------
export const FOCUS_MINUTE_OPTIONS = [25, 45, 60] as const;

export type FocusStatus = 'idle' | 'running' | 'paused' | 'done';
export interface FocusState {
  status: FocusStatus;
  totalMs: number;
  endsAt: number | null; // running 时的到期时刻 epoch ms
  remainingMs: number; // paused/done/idle 时的剩余
}

export const FOCUS_IDLE: FocusState = {
  status: 'idle', totalMs: 0, endsAt: null, remainingMs: 0,
};

export function startFocus(minutes: number, now: number): FocusState {
  const totalMs = Math.max(0, Math.round(minutes)) * 60_000;
  if (totalMs <= 0) return FOCUS_IDLE;
  return { status: 'running', totalMs, endsAt: now + totalMs, remainingMs: totalMs };
}

export function focusRemainingMs(f: FocusState, now: number): number {
  if (f.status === 'running' && f.endsAt !== null) {
    return Math.max(0, f.endsAt - now);
  }
  return Math.max(0, f.remainingMs);
}

export function pauseFocus(f: FocusState, now: number): FocusState {
  if (f.status !== 'running') return f;
  return { ...f, status: 'paused', endsAt: null, remainingMs: focusRemainingMs(f, now) };
}

export function resumeFocus(f: FocusState, now: number): FocusState {
  if (f.status !== 'paused' || f.remainingMs <= 0) return f;
  return { ...f, status: 'running', endsAt: now + f.remainingMs };
}

// tick：running 且到期转 done（调用方据此响提示音）；
// 其余状态原样返回，引用不变方便调用方判变化。
export function tickFocus(f: FocusState, now: number): FocusState {
  if (f.status !== 'running') return f;
  if (focusRemainingMs(f, now) > 0) return f;
  return { ...f, status: 'done', endsAt: null, remainingMs: 0 };
}

export function formatFocusRemaining(ms: number): string {
  const totalSec = Math.ceil(Math.max(0, ms) / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ---------- 3 歌曲故事卡 ----------
// sidecar 没有歌曲信息接口（只有 /api/lyric 等，核对过
// server.go 路由表），制作名单只能从歌词原文的名单行
// 解析（parseLyric 会把名单行过滤掉，所以这里吃原文），
// 专辑/年份再叠已有字段（song.album / extra 里的发行
// 时间）。拿不到的字段留空，UI 明说「暂无」，不编。
export interface SongStory {
  lyricist: string; // 作词
  composer: string; // 作曲
  arranger: string; // 编曲
  album: string;
  year: string; // 发行年份
  producer: string; // 制作人（有才显示）
}

export const EMPTY_STORY: SongStory = {
  lyricist: '', composer: '', arranger: '', album: '', year: '', producer: '',
};

const CREDIT_LABELS: Record<string, keyof SongStory | 'both'> = {
  作词: 'lyricist', 词: 'lyricist',
  作曲: 'composer', 曲: 'composer',
  编曲: 'arranger',
  作词作曲: 'both', 词曲: 'both', 词曲提供: 'both',
  专辑: 'album',
  制作人: 'producer', 制作: 'producer',
  发行: 'year', 发行时间: 'year', 发行日期: 'year',
};
// 长标签在前，免得「作词作曲」被「作词」先吃掉。
const CREDIT_RE = new RegExp(
  `(${Object.keys(CREDIT_LABELS).sort((a, b) => b.length - a.length).join('|')})\\s*[:：]\\s*`,
  'g',
);

function cleanCreditValue(v: string): string {
  return v.replace(/[\s/、,，;；]+$/u, '').trim();
}

function yearOf(text: string): string {
  const m = /(19|20)\d{2}/.exec(text || '');
  return m ? m[0] : '';
}

export interface StorySongFields {
  album?: string;
  extra?: Record<string, string>;
}

export function parseSongStory(rawLyric: string, song: StorySongFields): SongStory {
  const story: SongStory = { ...EMPTY_STORY };
  for (const rawLine of (rawLyric || '').split('\n')) {
    // 去时间戳与标签，只留文本；一行里可能连排多项
    // （作词：X 作曲：Y），按标签位置切段逐项取。
    const line = rawLine.replace(/\[[^\]]*\]/g, '').trim();
    if (!line) continue;
    CREDIT_RE.lastIndex = 0;
    const hits: { label: string; valueStart: number; labelStart: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = CREDIT_RE.exec(line)) !== null) {
      // 标签须在行首或空白/分隔符后，正文里出现「词：」
      // 之类不误认（名单行都是行首或连排）。
      if (m.index > 0 && !/[\s/、,，;；|]/.test(line[m.index - 1])) continue;
      hits.push({ label: m[1], valueStart: m.index + m[0].length, labelStart: m.index });
    }
    // 只认名单行：第一个标签必须在行首。
    if (!hits.length || hits[0].labelStart !== 0) continue;
    for (let i = 0; i < hits.length; i++) {
      const end = i + 1 < hits.length ? hits[i + 1].labelStart : line.length;
      const value = cleanCreditValue(line.slice(hits[i].valueStart, end));
      if (!value) continue;
      const field = CREDIT_LABELS[hits[i].label];
      if (field === 'both') {
        if (!story.lyricist) story.lyricist = value;
        if (!story.composer) story.composer = value;
      } else if (field === 'year') {
        if (!story.year) story.year = yearOf(value);
      } else if (!story[field]) {
        story[field] = value;
      }
    }
  }
  if (!story.album && song.album) story.album = song.album;
  if (!story.year && song.extra) {
    for (const key of ['publish_time', 'publish_date', 'publishtime', 'release_date', 'year']) {
      const y = yearOf(song.extra[key] || '');
      if (y) { story.year = y; break; }
    }
  }
  return story;
}

export function storyHasAny(story: SongStory): boolean {
  return Object.values(story).some((v) => !!v);
}

// 本地缓存：查过的故事卡存 localStorage，下次打开直接
// 用，不再请求歌词。最多留 200 首，超了删最旧的。
export const STORY_CACHE_KEY = 'lyrova_song_story_cache_v1';
export const STORY_CACHE_MAX = 200;

export interface StoryCacheEntry { story: SongStory; savedAt: number }
export type StoryCache = Record<string, StoryCacheEntry>;

export function storyCacheKey(song: { id?: string; name: string; artist: string }): string {
  return song.id ? `id:${song.id}` : `${song.name} ${song.artist}`;
}

export function parseStoryCache(raw: string | null): StoryCache {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out: StoryCache = {};
    for (const [k, v] of Object.entries(obj)) {
      const e = v as Partial<StoryCacheEntry> | null;
      if (!e || typeof e !== 'object' || !e.story) continue;
      out[k] = {
        story: { ...EMPTY_STORY, ...(e.story as SongStory) },
        savedAt: typeof e.savedAt === 'number' ? e.savedAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function upsertStoryCache(
  cache: StoryCache,
  key: string,
  story: SongStory,
  now: number,
): StoryCache {
  const next: StoryCache = { ...cache, [key]: { story, savedAt: now } };
  const keys = Object.keys(next);
  if (keys.length > STORY_CACHE_MAX) {
    keys
      .sort((a, b) => next[a].savedAt - next[b].savedAt)
      .slice(0, keys.length - STORY_CACHE_MAX)
      .forEach((k) => delete next[k]);
  }
  return next;
}
