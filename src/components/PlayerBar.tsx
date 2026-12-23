import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { usePlayer } from '../lib/player';
import { BEDTIME_MINUTE_OPTIONS, SLEEP_MINUTE_OPTIONS, formatSleepRemaining } from '../lib/sleepTimer';
import { normalizeQuality, qualityLabel } from '../lib/quality';
import { sourcePlatformLabel } from '../lib/sourcePlatform';
import { pressHandlers } from '../lib/pressAction';
import type { QualityOption, Song } from '../lib/types';
import type { CSSProperties } from 'react';
import PlayPauseButton, { RepeatIcon, ShuffleIcon } from './PlayPauseButton';
import VolumeControl from './VolumeControl';
import QueuePanel from './QueuePanel';
import ProgressBar from './ProgressBar';
import { FocusMenu } from './Batch4';
import { formatFocusRemaining } from '../lib/batch4';
import ErrorBanner from './ErrorBanner';
import LockIcon from './LockIcon';

export default function PlayerBar({ onArtist, onSimilar }: {
  onArtist?: (song: Song) => void;
  onSimilar?: (song: Song) => void;
}) {
  const p = usePlayer();
  const [coverSrc, setCoverSrc] = useState('');
  const [coverRetry, setCoverRetry] = useState(0);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const song = p.current;
  // 播放栏主题色跟主界面主题（--app-accent，自定义背景取
  // 背景主色、取不到中性），不跟全屏歌词高亮色——captain
  // 实报换主题播放栏还是粉（粉是全屏高亮自定义色）。
  // 栏内 CSS 沿用 --fs-accent 名，这里只换来源。
  const barStyle = {
    '--fs-accent': 'var(--app-accent, var(--btn-bg, #7d8fd0))',
  } as CSSProperties;

  useEffect(() => {
    // 菜单列全档位表（all），与全屏播放器、设置页一致。
    void api.qualities().then((q) => setQualities(q.all)).catch(() => undefined);
  }, []);

  // 当前档位不在列表里时也保留为选项，避免菜单里没有已选中的项。
  // 已删假档位 low/higher 先映射到真实档位，不让保留逻辑加回来。
  const selectedQuality = normalizeQuality(p.quality);
  const qualityOptions = qualities.some((q) => q.value === selectedQuality) || selectedQuality === 'auto'
    ? qualities
    : [...qualities, { value: selectedQuality, label: selectedQuality, format: '' }];

  useEffect(() => {
    setCoverRetry(0);
    if (!song?.cover) {
      setCoverSrc('');
      return;
    }
    let alive = true;
    void api.coverUrl(song.cover).then((u) => { if (alive) setCoverSrc(u); });
    return () => { alive = false; };
  }, [song?.cover]);

  // 封面加载失败重试 2 次（代理瞬时失败/部署重启期），
  // 仍失败显占位音符，不留破图常驻（captain 截图）。
  const onCoverError = () => {
    if (coverRetry >= 2) { setCoverSrc(''); return; }
    const next = coverRetry + 1;
    setCoverRetry(next);
    window.setTimeout(() => {
      setCoverSrc((u) => (u ? `${u.split('&retry=')[0]}&retry=${next}` : u));
    }, 600 * next);
  };


  // 音质按钮常驻（captain：一开始就露出来）：无歌曲/未解析时显示
  // 当前设置档位中文名，可点开选档存设置，播歌后生效；有歌曲已
  // 解析时显示实际档位。菜单向上展开，overlay 挡点击穿透。
  const qualityButton = (
    <div className="pb-quality-wrap">
      <button
        className="quality-tag pb-quality-btn"
        title="切换音质"
        onClick={() => setMenuOpen((v) => !v)}
      >
        {qualityLabel(p.qualityResolved || selectedQuality)} ▾
      </button>
      {menuOpen && (
        <>
          <div className="pb-quality-overlay" onClick={() => setMenuOpen(false)} />
          <div className="pb-quality-menu">
            <button
              className={selectedQuality === 'auto' ? 'active' : ''}
              onClick={() => { setMenuOpen(false); void p.changeQuality('auto'); }}
            >
              {selectedQuality === 'auto' ? '✓ ' : ''}自动（VIP 优先）
            </button>
            {qualityOptions.map((q) => (
              <button
                key={q.value}
                className={selectedQuality === q.value ? 'active' : ''}
                onClick={() => { setMenuOpen(false); void p.changeQuality(q.value); }}
              >
                {selectedQuality === q.value ? '✓ ' : ''}{qualityLabel(q.value)}{q.vip ? ' · VIP' : ''}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );

  // 专注计时（第 4 批）：播放栏小字常显剩余，点开可选
  // 25/45/60、暂停/继续/取消；结束出提示（提示音在
  // player 上下文响），不停歌。
  const focusButton = (
    <div className="pb-quality-wrap">
      <button
        className={`quality-tag pb-focus-btn ${p.focus.status === 'running' ? 'sleep-on' : ''}`}
        title="专注计时（番茄钟 25/45/60 分钟）"
        aria-expanded={focusOpen}
        onClick={() => setFocusOpen((v) => !v)}
      >
        {p.focus.status === 'running' && p.focusRemaining !== null
          ? `🍅 ${formatFocusRemaining(p.focusRemaining)}`
          : p.focus.status === 'paused'
            ? `🍅 暂停 ${formatFocusRemaining(p.focus.remainingMs)}`
            : p.focus.status === 'done' ? '🍅 已结束' : '🍅 专注'}
      </button>
      {focusOpen && (
        <>
          <div className="pb-quality-overlay" onClick={() => setFocusOpen(false)} />
          <div className="pb-quality-menu batch4-focus-pop">
            <FocusMenu onDone={() => setFocusOpen(false)} />
          </div>
        </>
      )}
    </div>
  );

  // 桌面歌词锁定/解锁（captain 2026-12-16 纠正：加在播放栏，
  // 不是播放列表面板）：紧挨「词」开关，与设置页/托盘/迷你
  // 同一状态同一入口 setDesktopLyricLocked，锁定后歌词窗
  // 鼠标穿透。空播放栏也常驻，桌面歌词开着时随时能锁。
  const desktopLyricLockButton = (
    <button
      className="icon-btn pb-desktop-lock"
      aria-pressed={p.desktopLyricLocked}
      onClick={() => void p.setDesktopLyricLocked(!p.desktopLyricLocked)}
      title={p.desktopLyricLocked ? '桌面歌词已锁定（鼠标穿透），点击解锁' : '锁定桌面歌词（鼠标穿透，不挡桌面操作）'}
      aria-label={p.desktopLyricLocked ? '解锁桌面歌词' : '锁定桌面歌词'}
    >
      <LockIcon locked={p.desktopLyricLocked} />
    </button>
  );

  if (!song) {
    return (
      <footer className="playerbar empty" style={barStyle}>
        <span className="pb-empty-hint">还没有播放的歌 — 去首页或搜索一首吧</span>
        <div className="pb-right">{desktopLyricLockButton}{focusButton}<VolumeControl volume={p.volume} setVolume={p.setVolume} toggleMute={p.toggleMute} />{qualityButton}</div>
      </footer>
    );
  }

  return (
    <footer className="playerbar" style={barStyle}>
      <div className="pb-song" onClick={() => p.setFullscreen(true)} title="打开全屏歌词">
        {coverSrc ? <img src={coverSrc} alt="" onError={onCoverError} /> : <div className="pb-cover-ph">♪</div>}
        <div>
          <div className="pb-name">{song.name}</div>
          <div
            className="pb-artist"
            title={onArtist && song.artist ? `查看歌手：${song.artist}` : undefined}
            onClick={onArtist && song.artist ? (e) => { e.stopPropagation(); onArtist(song); } : undefined}
          >
            {song.artist}
          </div>
        </div>
        <button
          className="icon-btn"
          title="收藏"
          onClick={(e) => { e.stopPropagation(); void p.toggleFavorite(song); }}
        >
          {p.favorites.has(song.id) ? '♥' : '♡'}
        </button>
      </div>
      <div className="pb-center">
        <div className="pb-controls">
          <button className={`icon-btn ${p.shuffle ? 'active' : ''}`} onClick={() => p.toggleShuffle()} title={p.shuffle ? '随机播放：开' : '随机播放：关'} aria-label="随机播放">
            <ShuffleIcon />
          </button>
          <button className="icon-btn" {...pressHandlers(() => void p.prev())} title="上一首">⏮</button>
          <PlayPauseButton playing={p.playing} loading={p.loading} onClick={p.togglePlay} />
          <button className="icon-btn" {...pressHandlers(() => void p.next())} title="下一首">⏭</button>
          <button className={`icon-btn ${p.repeat !== 'off' ? 'active' : ''}`} onClick={p.cycleRepeat} title={p.repeat === 'one' ? '单曲循环' : p.repeat === 'all' ? '列表循环' : '顺序播放'} aria-label="循环模式">
        <RepeatIcon mode={p.repeat} />
      </button>
        </div>
        <div className="pb-progress">
          <ProgressBar
            currentTime={p.currentTime} duration={p.duration}
            lyricLines={p.lyric?.lines} onSeek={p.seek}
            currentLabel={p.loading ? '正在找播放源…' : p.buffering ? '缓冲中…' : undefined}
          />
        </div>
      </div>
      <div className="pb-right">
        {onSimilar && (
          <button
            className="quality-tag"
            title={`找与「${song.name}」相似的歌`}
            onClick={() => onSimilar(song)}
          >
            相似
          </button>
        )}
        <span className="pb-source-label" title={sourcePlatformLabel(p.sourcePlatform, p.sourceKind) ? '当前音频来源' : undefined}>
          {sourcePlatformLabel(p.sourcePlatform, p.sourceKind)}
        </span>
        {qualityButton}
        <VolumeControl volume={p.volume} setVolume={p.setVolume} toggleMute={p.toggleMute} />
        {focusButton}
        <div className="pb-quality-wrap">
          <button
            className={`quality-tag pb-sleep-btn ${p.sleep.mode !== 'off' ? 'sleep-on' : ''}`}
            title={p.sleep.bedtime ? '睡前模式：音量渐弱、全屏歌词变暗，到期暂停' : '睡眠定时 / 睡前模式'}
            onClick={() => setSleepOpen((v) => !v)}
          >
            {p.sleep.mode === 'minutes' && p.sleepRemaining !== null
              ? `${p.sleep.bedtime ? '🌙' : '⏲'} ${formatSleepRemaining(p.sleepRemaining)}`
              : p.sleep.mode === 'song' ? '⏲ 播完' : '⏲'}
          </button>
          {sleepOpen && (
            <>
              <div className="pb-quality-overlay" onClick={() => setSleepOpen(false)} />
              <div className="pb-quality-menu">
                <button
                  className={p.sleep.mode === 'off' ? 'active' : ''}
                  onClick={() => { setSleepOpen(false); p.setSleepTimer(null); }}
                >
                  {p.sleep.mode === 'off' ? '✓ ' : ''}关闭
                </button>
                {SLEEP_MINUTE_OPTIONS.map((m) => (
                  <button
                    key={m}
                    onClick={() => { setSleepOpen(false); p.setSleepTimer(m); }}
                  >
                    {m} 分钟后停
                  </button>
                ))}
                <button
                  className={p.sleep.mode === 'song' ? 'active' : ''}
                  onClick={() => { setSleepOpen(false); p.setSleepTimer('song'); }}
                >
                  {p.sleep.mode === 'song' ? '✓ ' : ''}播完当前歌曲
                </button>
                <div className="pb-sleep-head">睡前模式（渐弱 + 全屏变暗）</div>
                {BEDTIME_MINUTE_OPTIONS.map((m) => (
                  <button
                    key={`bedtime-${m}`}
                    className={p.sleep.bedtime && p.sleep.totalMs === m * 60_000 ? 'active' : ''}
                    onClick={() => { setSleepOpen(false); p.setSleepTimer(m, { bedtime: true }); }}
                  >
                    {p.sleep.bedtime && p.sleep.totalMs === m * 60_000 ? '✓ ' : ''}🌙 {m} 分钟睡前
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className={`icon-btn ${queueOpen ? 'active' : ''}`} onClick={() => setQueueOpen((v) => !v)} title="播放列表" aria-label="播放列表">☰</button>
        <button
          className={`icon-btn ${p.desktopLyric ? 'active' : ''}`}
          disabled={p.desktopLyricPending}
          onClick={() => void p.setDesktopLyric(!p.desktopLyric)}
          title={p.desktopLyricPending ? '桌面歌词：处理中…' : p.desktopLyric ? '桌面歌词：开（点击关闭）' : '桌面歌词：关（点击开启）'}
        >
          词
        </button>
        {desktopLyricLockButton}
        <button
          className={`icon-btn ${p.miniPlayer ? 'active' : ''}`}
          onClick={() => void p.setMiniPlayer(!p.miniPlayer)}
          title={p.miniPlayer ? '迷你播放器：开（点击关闭）' : '迷你播放器：关（点击开启）'}
        >
          迷你
        </button>
        <button className="icon-btn" onClick={() => p.setFullscreen(true)} title="全屏歌词">⛶</button>
      </div>
      {queueOpen && (
        <QueuePanel
          queue={p.queue} index={p.index}
          onPick={(i) => void p.playAt(i)}
          onClose={() => setQueueOpen(false)}
          onSimilar={onSimilar}
        />
      )}
      {p.focus.status === 'done' && (
        <div className="pb-error batch4-focus-done" role="status">
          专注计时结束，休息一下吧。
          <button onClick={p.dismissFocusDone}>知道了</button>
        </div>
      )}
      <ErrorBanner variant="bar" />
    </footer>
  );
}
