import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { usePlayer } from '../lib/player';
import type { LyricLine } from '../lib/lyrics';
import type { Song } from '../lib/types';
import {
  FOCUS_MINUTE_OPTIONS, RELAY_RULE_TEXT, STORY_CACHE_KEY,
  formatFocusRemaining, parseSongStory, parseStoryCache,
  pickRelayQuestion, scoreRelayGuess, storyCacheKey,
  storyHasAny, upsertStoryCache,
} from '../lib/batch4';
import type { RelayResult, SongStory } from '../lib/batch4';

// 队列第 4 批（最后一批）UI：歌词接龙、歌曲故事卡、
// 专注计时菜单内容。接龙/故事卡是全屏内的不透明面板
// （接龙打开时全屏歌词另加模糊遮挡，见 FullscreenPlayer
// 的 fs-relay-open），退出不碰播放状态。

// ---------- 歌词接龙 ----------
export function RelayGame({ lines, activeIdx, songId, onClose }: {
  lines: LyricLine[];
  activeIdx: number;
  songId: string;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState(() => pickRelayQuestion(lines.length, activeIdx));
  const [guess, setGuess] = useState('');
  const [result, setResult] = useState<RelayResult | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 播放中的 activeIdx 实时变，出下一题时要用最新值，
  // 不能闭包里冻住打开面板那一刻的。
  const activeRef = useRef(activeIdx);
  activeRef.current = activeIdx;

  useEffect(() => { inputRef.current?.focus(); }, [question]);

  // 切歌后旧题作废：按新歌重新出题，分数保留。
  const songRef = useRef(songId);
  useEffect(() => {
    if (songRef.current === songId) return;
    songRef.current = songId;
    setQuestion(pickRelayQuestion(lines.length, activeRef.current));
    setGuess('');
    setResult(null);
    setGaveUp(false);
  }, [songId, lines.length]);

  const target = question ? lines[question.targetIdx] : undefined;
  const prompt = question ? lines[question.promptIdx] : undefined;
  const revealed = result !== null || gaveUp;

  const submit = () => {
    if (!target || revealed) return;
    if (!guess.trim()) return;
    const r = scoreRelayGuess(guess, target.text);
    setResult(r);
    setRounds((n) => n + 1);
    if (r.correct) setCorrectCount((n) => n + 1);
    setScore((n) => n + r.points);
  };

  const giveUp = () => {
    if (!target || revealed) return;
    setGaveUp(true);
    setRounds((n) => n + 1);
  };

  const nextQuestion = () => {
    setQuestion(pickRelayQuestion(lines.length, activeRef.current, question?.targetIdx ?? -1));
    setGuess('');
    setResult(null);
    setGaveUp(false);
  };

  return (
    <div className="modal-backdrop batch4-backdrop" role="dialog" aria-modal="true" aria-label="歌词接龙">
      <div className="modal batch4-modal">
        <div className="modal-head">
          <h2>歌词接龙</h2>
          <button className="btn ghost sm" onClick={onClose}>退出（不影响播放）</button>
        </div>
        <p className="batch4-note">{RELAY_RULE_TEXT}</p>
        <p className="batch4-score">
          得分 {score} · 已答 {rounds} 题 · 答对 {correctCount} 题
        </p>
        {!question || !prompt || !target ? (
          <p className="batch4-note">这首歌歌词太少（少于两句），接不了龙。换一首有歌词的歌再来。</p>
        ) : (
          <>
            <p className="batch4-prompt-label">这一句是：</p>
            <p className="batch4-prompt">{prompt.text}</p>
            <p className="batch4-prompt-label">下一句是？（已遮住，凭记忆猜）</p>
            {!revealed ? (
              <>
                <input
                  ref={inputRef}
                  className="batch4-input"
                  value={guess}
                  placeholder="输入你猜的下一句"
                  onChange={(e) => setGuess(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                />
                <div className="batch4-actions">
                  <button className="btn" disabled={!guess.trim()} onClick={submit}>提交</button>
                  <button className="btn ghost" onClick={giveUp}>想不起来，揭晓</button>
                </div>
              </>
            ) : (
              <>
                <p className={`batch4-answer ${result?.correct ? 'ok' : 'bad'}`}>
                  {gaveUp
                    ? '揭晓：'
                    : result?.exact
                      ? `全对！+${result.points} 分。下一句是：`
                      : result?.correct
                        ? `答对了（对上 ${result.matched}/${result.total} 个字）+${result.points} 分。下一句是：`
                        : `没答对（对上 ${result?.matched ?? 0}/${result?.total ?? 0} 个字，不到一半）。下一句是：`}
                </p>
                <p className="batch4-prompt">{target.text}</p>
                <div className="batch4-actions">
                  <button className="btn" onClick={nextQuestion}>下一题</button>
                  <button className="btn ghost" onClick={onClose}>退出</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- 歌曲故事卡 ----------
// 数据来源：歌词原文的制作名单行 + 已有字段（专辑/发行
// 时间），sidecar 没有歌曲信息接口。查过的结果存
// localStorage，下次打开直接用；拿不到的字段明说暂无。
export function StoryCard({ song, onClose }: {
  song: Song;
  onClose: () => void;
}) {
  const [story, setStory] = useState<SongStory | null>(null);
  const [note, setNote] = useState('正在查制作名单…');
  // 头部封面圆形裁切；没封面或加载失败退黑胶头。
  const [coverSrc, setCoverSrc] = useState('');
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverSrc('');
    setCoverFailed(false);
    if (!song.cover) return;
    let alive = true;
    void api.coverUrl(song.cover)
      .then((u) => { if (alive) setCoverSrc(u); })
      .catch(() => { if (alive) setCoverFailed(true); });
    return () => { alive = false; };
  }, [song.cover]);

  useEffect(() => {
    let alive = true;
    const key = storyCacheKey(song);
    const cache = parseStoryCache(localStorage.getItem(STORY_CACHE_KEY));
    const hit = cache[key];
    if (hit) {
      setStory(hit.story);
      setNote('本地缓存的结果（之前查过这首歌）。');
      return () => { alive = false; };
    }
    void api.lyric(song)
      .then((res) => {
        if (!alive) return;
        const parsed = parseSongStory(res.text, song);
        setStory(parsed);
        setNote(storyHasAny(parsed)
          ? '来自歌词制作名单与歌曲已有信息，已存本地缓存。'
          : '歌词里没有制作名单，这首歌暂时查不到这些信息。');
        try {
          localStorage.setItem(
            STORY_CACHE_KEY,
            JSON.stringify(upsertStoryCache(cache, key, parsed, Date.now())),
          );
        } catch { /* 存不下不影响显示 */ }
      })
      .catch(() => {
        if (!alive) return;
        // 歌词取不到也把已有字段摆出来，缺的明说暂无。
        setStory(parseSongStory('', song));
        setNote('歌词没取到，只显示歌曲已有信息；其余暂无。');
      });
    return () => { alive = false; };
  }, [song]);

  // 533 新版：资料卡片网格，歌名歌手进头部，专辑与年份
  // 合并一卡；头部封面圆形裁切，没封面退黑胶。数据口径
  // 不变，缺的明说暂无。
  const cards: [string, string][] = story ? [
    ['作词', story.lyricist],
    ['作曲', story.composer],
    ['编曲', story.arranger],
    ...(story.producer ? [['制作人', story.producer] as [string, string]] : []),
    ['专辑 · 年份', [story.album, story.year].filter(Boolean).join(' · ')],
  ] : [];

  return (
    <div className="modal-backdrop batch4-backdrop" role="dialog" aria-modal="true" aria-label="歌曲故事卡">
      <div className="modal batch4-modal story-card">
        <div className="story-head">
          {coverSrc && !coverFailed ? (
            <img
              className="story-cover"
              src={coverSrc}
              alt=""
              onError={() => setCoverFailed(true)}
            />
          ) : (
            <div className="story-vinyl" aria-hidden="true"><i>♪</i></div>
          )}
          <div className="story-head-copy">
            <div className="story-eyebrow">歌曲故事卡</div>
            <div className="story-name">{song.name}</div>
            <div className="story-artist">{song.artist}</div>
          </div>
          <button className="story-close" onClick={onClose} aria-label="关闭故事卡">×</button>
        </div>
        {story ? (
          <dl className="story-grid">
            {cards.map(([label, value]) => (
              <div key={label} className="story-cell">
                <dt>{label}</dt>
                <dd className={value ? '' : 'batch4-none'}>{value || '暂无'}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="batch4-note">正在查…</p>
        )}
        <p className="batch4-note story-note">{note}</p>
      </div>
    </div>
  );
}

// ---------- 专注计时菜单内容 ----------
// 全屏「更多」与播放栏共用同一份菜单：选 25/45/60 开始，
// 进行中可暂停/继续/取消。状态在 player 上下文，关菜单
// 关全屏都不停；结束响提示音并在播放栏/全屏出提示。
export function FocusMenu({ onDone }: { onDone?: () => void }) {
  const p = usePlayer();
  const f = p.focus;
  return (
    <span className="batch4-focus-menu">
      <span className="fs-color-title">
        专注计时（番茄钟）
        {f.status === 'running' && p.focusRemaining !== null
          ? ` · 剩余 ${formatFocusRemaining(p.focusRemaining)}`
          : f.status === 'paused'
            ? ` · 已暂停，剩余 ${formatFocusRemaining(f.remainingMs)}`
            : f.status === 'done' ? ' · 已结束' : ''}
      </span>
      <span className="batch4-focus-row">
        {FOCUS_MINUTE_OPTIONS.map((m) => (
          <button
            key={m}
            className={f.status !== 'idle' && f.totalMs === m * 60_000 ? 'active' : ''}
            onClick={() => { p.startFocusTimer(m); onDone?.(); }}
          >
            {m} 分钟
          </button>
        ))}
      </span>
      {(f.status === 'running' || f.status === 'paused') && (
        <span className="batch4-focus-row">
          {f.status === 'running'
            ? <button onClick={p.pauseFocusTimer}>暂停</button>
            : <button onClick={p.resumeFocusTimer}>继续</button>}
          <button onClick={() => { p.cancelFocusTimer(); onDone?.(); }}>取消</button>
        </span>
      )}
      <span className="fs-bg-note">剩余时间显示在播放栏；到时响提示音并出提示，不停歌。</span>
    </span>
  );
}
