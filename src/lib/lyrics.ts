// verbatim LRC 解析器。
//
// sidecar 返回的歌词分两种：
//  1. KRC 逐字歌词转成的 verbatim LRC：
//     [00:00.00]晴[00:00.16]天[00:00.32] [00:00.48]-...[00:02.24]
//     每个词前面是开始时间戳、后面是结束时间戳，行尾是行结束时间戳。
//  2. 普通 LRC（KRC 不可用时回退）：
//     [00:10.00]一行歌词
//     只有行级时间戳，整行算一个词。
//
// KRC 带 [language:] 轨道时，music-lib 的 ConvertVerbatimLRC
// （DefaultDisplayOrder = orig/roma/ts）把同一行拆成至多三行交错输出：
// 原文、罗马音、翻译，三行起止时间戳相同（百分秒精度）。
// 罗马音逐词继承原文的逐字时间戳（词数可少于原文，数据缺尾时截断）；
// 翻译是整行一个词。解析时把同开始时间戳的附属行合并回原文行，
// 逐字高亮仍走原文；没有附属行的歌与合并前完全一致。
export interface LyricWord {
  start: number; // ms
  end: number; // ms
  text: string;
}

// 声部标记（合唱模式分色用）：男/女/合唱，没标记缺省。
export type LyricVoice = 'male' | 'female' | 'chorus';

export interface LyricLine {
  start: number; // ms
  end: number; // ms
  text: string;
  words: LyricWord[];
  // 附属文本（KRC language 轨道）：翻译 / 罗马音，没有则缺省。
  translation?: string;
  roma?: string;
  // 行首「男：/女：/合：」等声部标记解析结果：标记文本
  // 照旧从正文剥掉不显示，声部留在这里给合唱模式分色。
  voice?: LyricVoice;
}

export interface ParsedLyric {
  tags: Record<string, string>;
  lines: LyricLine[];
}

const TS_RE = /\[(\d+):(\d+)\.(\d+)\]/g;

function toMs(m: string, s: string, frac: string): number {
  // frac 可能是 2 位（百分秒）或 3 位（毫秒）。
  const ms = frac.length === 2 ? parseInt(frac, 10) * 10 : parseInt(frac.padEnd(3, '0'), 10);
  return parseInt(m, 10) * 60000 + parseInt(s, 10) * 1000 + ms;
}

// 制作名单/版权行判定：行首是工种名+冒号（和声：/混音师：/
// 制作统筹：/出品：…），或整行是版权声明。只认行首工种，
// 歌词正文里出现「制作」等词不误伤；「词：/曲：」也算名单。
const CREDIT_RE = /^(作词|作曲|编曲|作词作曲|词曲提供|词曲|词|曲|演唱|原唱|翻唱|歌手|专辑|和声|合声编写|合声|混音工程|混音师|混音|录音工程|录音助理|录音师|录音|母带工程师|母带|制作公司|制作团队|制作人|制作统筹|制作|出品公司|出品人|出品|发行公司|发行|监制|策划|统筹|推广|吉他|贝斯|鼓手|鼓|键盘|弦乐|管乐|文案|设计|摄影|OP|SP)\s*[:：]/;
const COPYRIGHT_RE = /未经著作权人|不得以任何方式|版权所有|未经许可|翻唱|翻录等/;
// 酷狗音乐人推广行（秋原依《错季》实证：『酷狗音乐人 •
// 星曜计划』与第一句同起点混在歌词里），不是歌词。
const PROMO_RE = /星曜计划|酷狗音乐人|全方位推广|musician@kugou/;
export function isLyricCreditLine(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return CREDIT_RE.test(t) || PROMO_RE.test(t)
    || (COPYRIGHT_RE.test(t) && /著作权|版权|许可|方式/.test(t));
}

// 对唱标记残行：酷狗 KRC 常把「合：/男：/女：」做成独立
// 带时间戳的行，或缀在歌词行首。独立残行不是歌词（captain
// 截图竖排次行只剩「合：」），过滤掉；缀在行首的剥掉标记
// 保留正文。只认行首标记+冒号，正文不误伤。
// 第 2 批合唱模式：标记文本照旧不显示，但声部记到行上
// （男/女/合唱），独立标记行记给紧跟的下一行正文。
const VOICE_MARKER_RE = /^(合唱|合|男声|女声|男|女|对唱|齐唱|伴唱|领唱)\s*[:：]\s*/;
export function stripVoiceMarker(text: string): string {
  return text.replace(VOICE_MARKER_RE, '');
}
export function voiceOfMarker(marker: string): LyricVoice | undefined {
  if (marker === '男' || marker === '男声') return 'male';
  if (marker === '女' || marker === '女声') return 'female';
  if (marker === '合' || marker === '合唱' || marker === '齐唱') return 'chorus';
  // 对唱/伴唱/领唱分不清具体声部：不记，合唱模式按行交替。
  return undefined;
}
function voiceMarkerOf(text: string): LyricVoice | undefined {
  const m = VOICE_MARKER_RE.exec(text.trimStart());
  return m ? voiceOfMarker(m[1]) : undefined;
}
// 返回清洗后的行；独立标记行返回 null，声部经 pending
// 传给下一行（调用方处理）。
function cleanVoiceMarkerLine(
  line: LyricLine,
  pending: LyricVoice | undefined,
): { line: LyricLine | null; pending: LyricVoice | undefined } {
  const markerVoice = voiceMarkerOf(line.text);
  const rest = stripVoiceMarker(line.text.trimStart());
  if (rest === line.text.trimStart()) {
    return {
      line: pending && !line.voice ? { ...line, voice: pending } : line,
      pending: undefined,
    };
  }
  if (!rest.trim()) {
    // 独立标记行：不显示，声部留给下一行正文。
    return { line: null, pending: markerVoice ?? pending };
  }
  // 剥掉标记占的字符数，words 同步去掉对应前缀。
  let drop = line.text.length - rest.length;
  const words: LyricWord[] = [];
  for (const w of line.words) {
    if (drop >= w.text.length) { drop -= w.text.length; continue; }
    words.push(drop > 0 ? { ...w, text: w.text.slice(drop) } : w);
    drop = 0;
  }
  const voice = markerVoice ?? pending;
  return {
    line: {
      ...line, text: rest,
      words: words.length ? words : [{ start: line.start, end: line.end, text: rest }],
      ...(voice ? { voice } : {}),
    },
    pending: undefined,
  };
}

export function parseLyric(raw: string): ParsedLyric {
  const tags: Record<string, string> = {};
  const lines: LyricLine[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    // 标签行：[ti:xxx] / [ar:xxx] / [offset:0]，没有时间戳。
    const tagMatch = /^\[([A-Za-z]+):([^\]]*)\]$/.exec(line);
    if (tagMatch && !/^\[\d+:/.test(line)) {
      tags[tagMatch[1]] = tagMatch[2];
      continue;
    }
    const stamps: { ms: number; index: number; len: number }[] = [];
    let m: RegExpExecArray | null;
    TS_RE.lastIndex = 0;
    while ((m = TS_RE.exec(line)) !== null) {
      stamps.push({ ms: toMs(m[1], m[2], m[3]), index: m.index, len: m[0].length });
    }
    if (stamps.length === 0) continue;
    if (stamps.length === 1) {
      // 普通 LRC：整行一个词。
      const text = line.slice(stamps[0].index + stamps[0].len).trim();
      if (!text) continue;
      lines.push({ start: stamps[0].ms, end: stamps[0].ms, text, words: [{ start: stamps[0].ms, end: stamps[0].ms, text }] });
      continue;
    }
    // verbatim：时间戳之间夹的文本就是一个词。
    const words: LyricWord[] = [];
    for (let i = 0; i < stamps.length - 1; i++) {
      const text = line.slice(stamps[i].index + stamps[i].len, stamps[i + 1].index);
      if (text === '') continue;
      words.push({ start: stamps[i].ms, end: stamps[i + 1].ms, text });
    }
    if (words.length === 0) continue;
    const text = words.map((w) => w.text).join('');
    lines.push({ start: stamps[0].ms, end: stamps[stamps.length - 1].ms, text, words });
  }
  const mergedAll = mergeAttachedLines(lines);
  // 制作名单/版权行不是歌词：酷狗 KRC 常把和声/混音师/制作
  // 统筹/出品/未经著作权人…做成带时间戳的行混在歌词里，
  // 全屏滚动和桌面歌词都会把名单当歌词唱（captain 截图
  // 《小半》实证，歌词本身对版、名单占了顶部）。解析层统一
  // 过滤，全屏与桌面同一份 lines 一起干净；全过滤完会空的
  // 极端情况保留原行，不把歌词滤没。
  let pendingVoice: LyricVoice | undefined;
  const merged = mergedAll
    .filter((l) => !isLyricCreditLine(l.text))
    .map((l) => {
      const out = cleanVoiceMarkerLine(l, pendingVoice);
      pendingVoice = out.pending;
      return out.line;
    })
    .filter((l): l is LyricLine => l !== null)
    .map((l) => {
      // 附属行（翻译/罗马音）里的标记残行同样清掉，
      // 免得次行显示「合：」。
      const out = { ...l };
      if (out.translation && !stripVoiceMarker(out.translation).trim()) delete out.translation;
      else if (out.translation) out.translation = stripVoiceMarker(out.translation);
      if (out.roma && !stripVoiceMarker(out.roma).trim()) delete out.roma;
      else if (out.roma) out.roma = stripVoiceMarker(out.roma);
      return out;
    });
  const kept = merged.length > 0 ? merged : mergedAll;
  kept.sort((a, b) => a.start - b.start);
  // 补普通 LRC 行的结束时间：下一行开始。
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].words.length === 1 && kept[i].end === kept[i].start) {
      kept[i].end = i + 1 < kept.length ? kept[i + 1].start : kept[i].start + 5000;
      kept[i].words[0].end = kept[i].end;
    }
  }
  return { tags, lines: kept };
}

type AttachedKind = 'roma' | 'translation' | 'duplicate' | null;

// 判断同开始时间戳的后一行是不是原文的附属行（罗马音/翻译）。
// 依据 music-lib ConvertVerbatimLRC 的输出形态：
//  - 罗马音逐词继承原文逐字时间戳（可截断、个别词为空跳过），
//    所以每个词的起止都与原文某个词完全一致；
//  - 翻译整行一个词，起止与原文行相同；
//  - 普通 LRC 双语文件是同时间戳两行单戳文本，按翻译处理。
// 对不上任何一种形态的行不合并，留作独立行（容错：时间戳
// 不完全对齐、下一行原文恰好同起点的歌不被误吞）。
function classifyAttached(orig: LyricLine, extra: LyricLine): AttachedKind {
  const extraText = extra.text.trim();
  if (!extraText) return null;
  if (extraText === orig.text.trim()) return 'duplicate';
  const plainDup = orig.words.length === 1 && extra.words.length === 1
    && orig.end === orig.start && extra.end === extra.start;
  if (plainDup) return 'translation';
  const mirrors = extra.words.length > 0 && extra.words.every(
    (w) => orig.words.some((o) => o.start === w.start && o.end === w.end),
  );
  if (extra.words.length > 1) return mirrors ? 'roma' : null;
  // 单词附属行：整行跨度的是翻译（原文也只有一个词时与罗马音
  // 不可区分，按翻译处理——默认开翻译，能看见）；只占原文前段
  // 且时间戳对得上的是截断的罗马音。
  // 实证（Call your name）：译文行尾是下一句开始、比原文行尾
  // 长（原文唱完有间奏），旧判定只认 end 相等，译文没合并成
  // 独立行——翻译开关管不住它，竖排还把译文当原文主列。
  // 同起点单词行 end>=原文 end 一律按翻译合并。
  if (extra.words[0].end >= orig.end) return 'translation';
  return mirrors ? 'roma' : null;
}

function attachedText(kind: 'roma' | 'translation', extra: LyricLine): string {
  if (kind === 'roma') {
    // 罗马音逐词 token 直接拼接会粘成一串（ni+hao），词间补空格。
    return extra.words.map((w) => w.text.trim()).filter(Boolean).join(' ');
  }
  return extra.text.trim();
}

// 把原文行后面紧跟的同开始时间戳附属行（至多罗马音+翻译两行，
// 顺序由 ConvertVerbatimLRC 保证 orig→roma→ts）合并进原文行。
function mergeAttachedLines(lines: LyricLine[]): LyricLine[] {
  const merged: LyricLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const orig = lines[i];
    const extras: { kind: 'roma' | 'translation'; line: LyricLine; index: number }[] = [];
    let j = i + 1;
    while (j < lines.length && lines[j].start === orig.start && extras.length < 2) {
      const kind = classifyAttached(orig, lines[j]);
      if (kind === null) break;
      // 名单/推广行不吞同起点的正文（秋原依《错季》：推广行
      // 与第一句同为 34.65 秒，普通 LRC 形态下第一句会被当
      // 推广行的翻译合并、再随推广行一起过滤掉）。只吞同为
      // 名单的行和逐词镜像的罗马音（名单自己的附属轨）；
      // 正文留作独立行，后面名单过滤只删名单本身。
      if (isLyricCreditLine(orig.text) && !isLyricCreditLine(lines[j].text)
        && !(kind === 'roma' && lines[j].words.length > 1)) break;
      j++;
      if (kind === 'duplicate') continue;
      extras.push({ kind, line: lines[j - 1], index: j - 1 });
    }
    if (extras.length === 2 && extras[0].kind === 'translation' && orig.words.length > 1) {
      // 第一行已是整行翻译，第二行不可能是同一原文的罗马音
      // （顺序应为罗马音在前），只合并第一行，第二行独立成行。
      orig.translation = attachedText('translation', extras[0].line);
      i = extras[1].index - 1;
    } else if (extras.length === 2) {
      // 顺序即身份：罗马音在前、翻译在后（单词原文时单行形态
      // 不可区分，靠这个顺序定性）。
      orig.roma = attachedText('roma', extras[0].line);
      orig.translation = attachedText('translation', extras[1].line);
      i = j - 1;
    } else if (extras.length === 1) {
      orig[extras[0].kind] = attachedText(extras[0].kind, extras[0].line);
      i = j - 1;
    } else if (j > i + 1) {
      i = j - 1; // 只吞掉了重复行
    }
    merged.push(orig);
  }
  return merged;
}

export function activeLineIndex(lines: LyricLine[], tMs: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].start <= tMs) idx = i;
    else break;
  }
  return idx;
}

export function activeWordIndex(line: LyricLine, tMs: number): number {
  let idx = -1;
  for (let i = 0; i < line.words.length; i++) {
    if (line.words[i].start <= tMs) idx = i;
    else break;
  }
  return idx;
}

/**
 * 竖排次列分词（captain 2026-12-12 定）：
 * - 译文/罗马音（isTranslation=true）：按词竖排——英文等
 *   拉丁词整词一个单元逐词向下，绝不拆字母；中文逐字；
 *   数字整串；标点独立。空格只作分隔不渲染（列 gap 代替）。
 * - 下一句（isTranslation=false）：保持原逐字竖排不变，
 *   含空格原样逐字，不受译文改法影响。
 */
export function verticalSubTokens(text: string, isTranslation: boolean): string[] {
  if (!isTranslation) return [...text];
  const tokens: string[] = [];
  const re = /[A-Za-zÀ-ÖØ-öø-ÿĀ-ſƀ-ɏ]+(?:['’\-][A-Za-zÀ-ÖØ-öø-ÿĀ-ſƀ-ɏ]+)*|\d+(?:[.,]\d+)*|\S/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) tokens.push(m[0]);
  return tokens;
}

/** 译文字号（captain 定可调）：10–32px，默认 16。 */
export const TRANSLATION_FONT_MIN = 10;
export const TRANSLATION_FONT_MAX = 32;
export const TRANSLATION_FONT_DEFAULT = 16;
export function normalizeTranslationFontSize(v: unknown): number {
  const n = typeof v === 'string' ? parseInt(v, 10) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n)) return TRANSLATION_FONT_DEFAULT;
  return Math.min(TRANSLATION_FONT_MAX, Math.max(TRANSLATION_FONT_MIN, Math.round(n)));
}

/**
 * 102 竖排译文列：字母正立逐个向下（截图同款竖法），
 * 空格保留作词间小空；填充按字符序号同步覆盖。
 */
export function verticalTranslationChars(text: string): string[] {
  return [...text.trim()];
}

// 逐字版式分词单位（captain 2026-12-15 定）：中文逐字，
// 其他语言按单词/词组，不拆字母——英文等空格语言整词
// 一个单位，日语按词组分词（Intl.Segmenter），韩语按
// 空格词组，泰语等无空格语言按分词器。标点贴前词。
const TRAILING_PUNCT_RE = /^['’ʼ,.!?;:%）)\]}>、。，！？；：」』】〉》…·]+$/u;
export function lyricTextUnits(text: string): string[] {
  if (!text) return [];
  let raw: string[];
  const segLocale = /[\u3040-\u30ff]/.test(text) ? 'ja'
    : /[\u0e00-\u0e7f]/.test(text) ? 'th'
    : /[\u0e80-\u0eff]/.test(text) ? 'lo'
    : /[\u1780-\u17ff]/.test(text) ? 'km'
    : /[\u1000-\u109f]/.test(text) ? 'my' : '';
  const Segmenter = (Intl as unknown as { Segmenter?: new (l: string, o: object) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  if (segLocale && Segmenter) {
    const seg = new Segmenter(segLocale, { granularity: 'word' });
    raw = [...seg.segment(text)].map((s) => s.segment);
  } else {
    const re = /\p{Script=Han}|\p{Script=Hangul}+|(?:(?!\p{Script=Han}|\p{Script=Hangul}|\p{Script=Hiragana}|\p{Script=Katakana})[\p{L}\p{M}])+(?:['’ʼ-](?:(?!\p{Script=Han}|\p{Script=Hangul})[\p{L}\p{M}])+)*|\p{N}+(?:[.,]\p{N}+)*|\s+|./gsu;
    raw = text.match(re) ?? [];
  }
  const units: string[] = [];
  for (const tok of raw) {
    if (units.length && TRAILING_PUNCT_RE.test(tok) && units[units.length - 1].trim()) {
      units[units.length - 1] += tok;
    } else {
      units.push(tok);
    }
  }
  return units;
}

export interface TimedLyricUnit { text: string; start: number; end: number }

// 带时间的分词单位：先把每字时间铺开（词内均分），再按
// lyricTextUnits 切单位，单位起止 = 首尾字起止——英文词
// 即使被 KRC 拆成逐字母的 word 也能跨词合并回整词，
// 时间按字母原时间合并。keepSpaces 时空格保留占位
// （双层对齐用），否则空格不占槽位。
export function timedLyricUnits(
  words: { start: number; end: number; text: string }[],
  keepSpaces = false,
): TimedLyricUnit[] {
  const chars: { ch: string; start: number; end: number }[] = [];
  for (const w of words) {
    const cs = [...w.text];
    if (!cs.length) continue;
    const dur = Math.max(0, w.end - w.start) / cs.length;
    cs.forEach((ch, i) => {
      chars.push({ ch, start: w.start + dur * i, end: w.start + dur * (i + 1) });
    });
  }
  if (!chars.length) return [];
  const units: TimedLyricUnit[] = [];
  let at = 0;
  for (const tok of lyricTextUnits(chars.map((c) => c.ch).join(''))) {
    const n = [...tok].length;
    const slice = chars.slice(at, at + n);
    at += n;
    if (!slice.length) continue;
    if (!keepSpaces && tok.trim() === '') continue;
    // 保留空格时空格逐个占位，与旧逐字对齐口径一致。
    if (keepSpaces && tok.trim() === '' && n > 1) {
      for (const c of slice) units.push({ text: c.ch, start: c.start, end: c.end });
      continue;
    }
    units.push({ text: tok, start: slice[0].start, end: slice[slice.length - 1].end });
  }
  return units;
}
