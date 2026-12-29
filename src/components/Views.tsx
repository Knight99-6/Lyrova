import { memo, useEffect, useRef, useState } from 'react';
import { api, sidecarBase } from '../lib/api';
import { applePlaylists, applePlaylistSongs } from '../lib/appleCompanion';
import { normalizeSongMemory } from '../lib/songMemory';
import { OPEN_FONT_DOWNLOADS, downloadOpenFont } from '../lib/customFonts';
import { usePlayer, usePlayerSettings } from '../lib/player';
import { albumAudioId, formatBytes, formatDuration, songIdOf } from '../lib/types';
import ShortcutSettings from './ShortcutSettings';
import Dropdown from './Dropdown';
import { askConfirm } from './ConfirmDialog';
import { AddToPlaylistButton, DownloadButton, PlayNextButton } from './SongActions';
import { EQ_FREQUENCIES, EQ_MAX_DB, EQ_MIN_DB, EQ_PRESETS, presetGains } from '../lib/equalizer';
import { normalizeQuality, qualityLabel } from '../lib/quality';
import { filterHistoryByQuery } from '../lib/historySearch';
import { APP_THEMES } from '../lib/appTheme';
import { TRANSLATION_FONT_MAX, TRANSLATION_FONT_MIN } from '../lib/lyrics';
import { FS_FONT_SCALE_MAX, FS_FONT_SCALE_MIN, FS_LAYOUTS } from '../lib/fullscreenLayout';
import { LYRIC_ANIM_STYLES } from '../lib/lyricAnim';
import type { LyricAnimStyle } from '../lib/lyricAnim';
import { DL_COLOR_SWATCHES, DL_DEFAULT_STYLE, DL_FONTS, DL_PRESET_CARDS, DL_FONT_SIZE_MAX, DL_FONT_SIZE_MIN, DL_HIGHLIGHT_SWATCHES, DL_LETTER_SPACING_MAX, DL_LETTER_SPACING_MIN, DL_BADGES, DL_VARIANTS, DL_VARIANT_DEFAULT_COLORS, dlCustomColors, dlDisplayColors, dlFontFamily } from '../lib/desktopLyricStyle';
import type { Artist, AuthStatus, CacheStatus, CachedItem, FavoriteItem, HistoryItem, LocalPlaylist, Playlist, Song, TopList } from '../lib/types';
import { DISCLAIMER_PARAGRAPHS } from '../lib/disclaimer';
import { AUTO_UPDATE_KEY, CURRENT_VERSION, autoUpdateEnabled, checkForUpdate } from '../lib/updateCheck';
import type { UpdateResult } from '../lib/updateCheck';
import { filterDislikedSongs, filterRecommended } from '../lib/disliked';
import { getDislikedCache, markDisliked, useDisliked } from '../lib/dislikedStore';
import { FM_HISTORY_KEEP, FM_MODES, FM_REFILL_REMAINING, FM_SEEN_STORAGE_KEY, FM_STYLES, FM_STYLE_STORAGE_KEY, FM_TARGET_FRESH, fetchFmPool, fmFetchBatches, fmRetryDelayMs, mergeFmSeen, parseFmSeen, parseFmStyle, pickFmFallback, recycleFmBatch, selectFmByStyle } from '../lib/fm';
import type { FmStyle } from '../lib/fm';
import { parsePlaylistCoverSelection, pickPlaylistCovers, playlistCoverSelectionKey, togglePlaylistCoverSelection } from '../lib/playlistCover';
import { ALBUM_SORTS, sortAlbums } from '../lib/batch7';
import type { AlbumSort } from '../lib/batch7';
import { WEEKLY_CALIBER_NOTE, drawMonthlyReport, formatEstimatedDuration, weeklyDateSeries } from '../lib/weeklyReport';
import { FONT_PREVIEW_SAMPLE, FS_WHEEL_ACTIONS } from '../lib/batch2';
import {
  FONT_SIZE_TIERS, LOCK_SCREEN_NOTE, ONBOARDING_EVENT, ONBOARDING_SETTING_KEY,
  PROBE_BATCH_DELAY_MS, classifyProbeError, findDuplicates, fontSizeTierForScale,
  groupHistoryByDay, historyTimeLabel, isLocalSong, probeBatches,
} from '../lib/batch3';
import type { DuplicateGroup, ProbeVerdict } from '../lib/batch3';
import type { FsWheelAction, MonitorInfoLike } from '../lib/batch2';
import type { WeeklyReport } from '../lib/weeklyReport';

export type View =
  | { name: 'home' }
  | { name: 'search' }
  | { name: 'playlist'; id: string; title: string; platform?: string }
  | { name: 'album'; id: string; title: string }
  | { name: 'artist'; id: string; title: string }
  | { name: 'toplist'; id: string; title: string }
  | { name: 'my' }
  | { name: 'favorites' }
  | { name: 'history' }
  | { name: 'timeline' }
  | { name: 'weekly' }
  | { name: 'cached' }
  | { name: 'localPlaylists' }
  | { name: 'localMusic' }
  | { name: 'daily' }
  | { name: 'fm' }
  | { name: 'similar'; albumAudioId: string; title: string }
  | { name: 'settings' };

export function SongRow({ song, index, queue, onPlay, onArtist, onSimilar, onRemove, onDislike }: {
  song: Song; index?: number; queue?: Song[]; onPlay?: (s: Song) => void;
  onArtist?: (s: Song) => void;
  onSimilar?: (s: Song) => void;
  onRemove?: (s: Song) => void;
  onDislike?: (s: Song) => void;
}) {
  const p = usePlayer();
  const fav = p.favorites.has(song.id);
  const isCurrent = p.current?.id === song.id;
  return (
    <div className={`song-row ${isCurrent ? 'current' : ''}`} onClick={() => (onPlay ? onPlay(song) : void p.playSong(song, queue))}>
      {isCurrent
        ? <span className={`song-vinyl${p.playing ? ' spinning' : ''}`} aria-hidden="true"><i>▶</i></span>
        : <span className="song-idx">{index !== undefined ? index + 1 : '♪'}</span>}
      <div className="song-main">
        <span className="song-name">{song.name}{song.extra?.is_original === '1' ? <i className="orig-tag" title="原唱">原唱</i> : null}{song.is_vip ? <i className="vip-tag">VIP</i> : null}</span>
        <span className="song-artist">
          {onArtist && song.artist ? (
            <button
              className="artist-link"
              title={`查看歌手：${song.artist}`}
              onClick={(e) => { e.stopPropagation(); onArtist(song); }}
            >
              {song.artist}
            </button>
          ) : song.artist}
          {song.album ? ` · ${song.album}` : ''}
        </span>
      </div>
      {isCurrent && p.playing && (
        <span className="song-bars" aria-hidden="true"><i /><i /><i /></span>
      )}
      <span className="song-dur">{formatDuration(song.duration)}</span>
      <PlayNextButton song={song} />
      {onSimilar && (
        <button
          className="btn ghost sm"
          title="找相似歌曲"
          onClick={(e) => { e.stopPropagation(); onSimilar(song); }}
        >
          相似
        </button>
      )}
      {/* 不感兴趣都加上（captain 定）：每行都有。父级给了
          onDislike 就走父级（移出当前列表/FM garbage 上报）；
          没给走默认：记黑名单 + 移出播放队列（当前歌跳下一首）。 */}
      <button
        className="btn ghost sm"
        title={`不感兴趣：移除「${song.name}」并减少推荐同歌手`}
        onClick={(e) => {
          e.stopPropagation();
          if (onDislike) onDislike(song);
          else { markDisliked(song); p.removeFromQueue(song.id); }
        }}
      >
        不感兴趣
      </button>
      <AddToPlaylistButton song={song} />
      <DownloadButton song={song} />
      {onRemove && (
        <button
          className="icon-btn sm"
          title="从这个歌单移除"
          onClick={(e) => { e.stopPropagation(); onRemove(song); }}
        >
          ✕
        </button>
      )}
      <button
        className="icon-btn sm"
        title={fav ? '取消收藏' : '收藏'}
        onClick={(e) => { e.stopPropagation(); void p.toggleFavorite(song); }}
      >
        {fav ? '♥' : '♡'}
      </button>
    </div>
  );
}

export function goSimilar(go: (v: View) => void, song: Song) {
  // 没种子也照样打开相似页，由页面明说无种子，不在这里吞掉点击。
  go({ name: 'similar', albumAudioId: albumAudioId(song), title: song.name });
}

export function goArtist(go: (v: View) => void, song: Song) {
  if (!song.artist) return;
  go({ name: 'artist', id: song.extra?.artist_id || '', title: song.artist });
}

function PlaylistCard({ pl, onOpen }: { pl: Playlist; onOpen: () => void }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!pl.cover) return;
    let alive = true;
    void api.coverUrl(pl.cover).then((u) => { if (alive) setSrc(u); });
    return () => { alive = false; };
  }, [pl.cover]);
  return (
    <div className="pl-card" onClick={onOpen}>
      {src ? <img src={src} alt="" loading="lazy" onError={() => setSrc('')} /> : <div className="pl-cover-ph">♪</div>}
      <div className="pl-name">{pl.name}</div>
      <div className="pl-sub">{pl.creator || ''}{pl.play_count ? ` · ▶ ${pl.play_count}` : ''}</div>
    </div>
  );
}

// 首页缓存（模块级+localStorage）：进来先显上次内容秒开，
// 后台分段更新；旧整包等最慢一路（榜单超时 20s）整页白等。
interface HomeCache { playlists: Playlist[]; toplists: TopList[]; hot: Song[]; at: number }
let homeCacheMem: HomeCache | null = null;
// 上次进主页换推荐歌单的时间：进主页后台换下一批（captain
// 实报每次进主页同一批），但 2 分钟内返回（如从歌单详情
// 回来）不换，免得正挑歌单列表跳走。重启模块状态清零，
// 首次进主页必换（页码后端落盘，不回第一批）。
let lastHomePlaylistEntryAt = 0;
function readHomeCache(): HomeCache | null {
  if (homeCacheMem) return homeCacheMem;
  try {
    const raw = localStorage.getItem('lyrova-home-cache');
    if (raw) homeCacheMem = JSON.parse(raw) as HomeCache;
  } catch { /* 忽略 */ }
  return homeCacheMem;
}
function writeHomeCache(c: HomeCache) {
  homeCacheMem = c;
  try { localStorage.setItem('lyrova-home-cache', JSON.stringify(c)); } catch { /* 忽略 */ }
}

export function HomeView({ go }: { go: (v: View) => void }) {
  const cached = readHomeCache();
  const [playlists, setPlaylists] = useState<Playlist[]>(cached?.playlists || []);
  const [toplists, setToplists] = useState<TopList[]>(cached?.toplists || []);
  const [hot, setHot] = useState<Song[]>(cached?.hot || []);
  const [partErrors, setPartErrors] = useState<Record<string, string>>({});
  const [partLoading, setPartLoading] = useState<Record<string, boolean>>({ playlists: !cached, toplists: !cached, hot: !cached });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState('');
  const p = usePlayer();
  const disliked = useDisliked();
  const visibleHot = filterRecommended(hot, disliked);
  const stateRef = useRef({ playlists, toplists, hot });
  stateRef.current = { playlists, toplists, hot };

  const applyPart = (part: 'playlists' | 'toplists' | 'hot', data: Playlist[] | TopList[] | Song[]) => {
    if (part === 'playlists') setPlaylists(data as Playlist[]);
    if (part === 'toplists') setToplists(data as TopList[]);
    if (part === 'hot') setHot(data as Song[]);
    const cur = { ...stateRef.current, [part]: data } as unknown as HomeCache;
    writeHomeCache({ playlists: cur.playlists || [], toplists: cur.toplists || [], hot: cur.hot || [], at: Date.now() });
  };

  const loadPart = async (part: 'playlists' | 'toplists' | 'hot', refresh = false) => {
    const res = await api.homePart(part, refresh);
    const data = (part === 'playlists' ? res.playlists : part === 'toplists' ? res.toplists : res.hot_songs) || [];
    if (data.length > 0) applyPart(part, data as Playlist[]);
    setPartErrors((e) => ({ ...e, [part]: res.errors?.join('；') || '' }));
    return res;
  };

  useEffect(() => {
    // 三段并行独立渲染，哪段先到先显。推荐歌单进主页后台
    // force 换下一批（本地缓存先显，不白等）；榜单/热门走
    // 缓存。2 分钟内返回不换批，见 lastHomePlaylistEntryAt。
    const rotatePlaylists = Date.now() - lastHomePlaylistEntryAt > 120_000;
    if (rotatePlaylists) lastHomePlaylistEntryAt = Date.now();
    (['playlists', 'toplists', 'hot'] as const).forEach((part) => {
      void loadPart(part, part === 'playlists' && rotatePlaylists)
        .catch((e) => setPartErrors((prev) => ({ ...prev, [part]: e instanceof Error ? e.message : '加载失败' })))
        .finally(() => setPartLoading((prev) => ({ ...prev, [part]: false })));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 换一换：后端随机抽没用过的页（1-20 不重复）混三种
  // 排序取 12，必换一批。分页失败回退时后端带回 errors
  // 但歌单已更新，小字如实提示，不报假失败也不假装成功。
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshNote('正在换一批…');
    try {
      const res = await loadPart('playlists', true);
      const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      if ((res.playlists || []).length > 0) {
        setRefreshNote(res.errors?.length ? `已换一换 ${t}（${res.errors.join('；')}）` : `已换一换 ${t}`);
      } else {
        setRefreshNote(`换一换失败，显示上次内容（${t}）`);
      }
    } catch (e) {
      setRefreshNote(`换一换失败：${e instanceof Error ? e.message : '未知错误'}，显示上次内容`);
    } finally {
      setRefreshing(false);
    }
  };

  const skeleton = (n: number) => (
    <div className="pl-grid">{Array.from({ length: n }).map((_, i) => <div key={i} className="pl-skeleton" />)}</div>
  );
  return (
    <div className="view">
      <h1>首页</h1>
      <div className="view-head-row">
        <h2>推荐歌单</h2>
        <button className="btn ghost sm" disabled={refreshing} onClick={() => void refresh()}>
          <span className={refreshing ? 'spin-icon' : ''}>⟳</span> {refreshing ? '换一换中…' : '换一换'}
        </button>
        {refreshNote && <span className="hint small">{refreshNote}</span>}
      </div>
      {partErrors.playlists && playlists.length > 0 && <p className="hint small">{partErrors.playlists}</p>}
      {playlists.length === 0
        ? (partLoading.playlists ? skeleton(6) : <p className="hint">暂无推荐歌单{partErrors.playlists ? `（${partErrors.playlists}）` : ''}</p>)
        : (
          <div className="pl-grid">
            {playlists.slice(0, 12).map((pl) => (
              <PlaylistCard key={pl.id} pl={pl} onOpen={() => go({ name: 'playlist', id: pl.id, title: pl.name })} />
            ))}
          </div>
        )}
      <h2>榜单</h2>
      <div className="toplist-row">
        {toplists.slice(0, 8).map((t) => (
          <button key={t.id} className="chip" onClick={() => go({ name: 'toplist', id: t.id, title: t.name })}>
            {t.name}
          </button>
        ))}
        {toplists.length === 0 && <p className="hint">{partLoading.toplists ? '榜单加载中…' : `暂无榜单${partErrors.toplists ? `（${partErrors.toplists}）` : ''}`}</p>}
      </div>
      <h2>热门歌曲</h2>
      {visibleHot.length === 0 && <p className="hint">{partLoading.hot ? '热门歌曲加载中…' : '暂无热门歌曲'}</p>}
      {visibleHot.map((s, i) => <SongRow key={s.id + i} song={s} index={i} queue={visibleHot} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} onDislike={(song) => { markDisliked(song); p.removeFromQueue(song.id); }} />)}
      <p className="hint small">播放会从这首开始，队列就是这份热门列表。</p>
      <p className="hint small">当前播放：{p.current ? `${p.current.name} - ${p.current.artist}` : '无'}</p>
    </div>
  );
}

type SearchType = 'song' | 'playlist' | 'album' | 'artist';

function ArtistRow({ artist, onOpen }: { artist: Artist; onOpen: () => void }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!artist.cover) return;
    let alive = true;
    void api.coverUrl(artist.cover).then((u) => { if (alive) setSrc(u); });
    return () => { alive = false; };
  }, [artist.cover]);
  const meta = [
    artist.song_count ? `${artist.song_count} 首歌` : '',
    artist.album_count ? `${artist.album_count} 张专辑` : '',
    artist.fans_count ? `${artist.fans_count} 粉丝` : '',
  ].filter(Boolean).join(' · ');
  return (
    <div className="song-row artist-row" data-artist-id={artist.id} onClick={onOpen} title={`查看歌手：${artist.name}`}>
      {src ? <img className="artist-avatar" src={src} alt="" loading="lazy" onError={() => setSrc('')} /> : <span className="song-idx">♪</span>}
      <div className="song-main">
        <span className="song-name">{artist.name}</span>
        <span className="song-artist">{meta || artist.description}</span>
      </div>
    </div>
  );
}

export function SearchView({ go }: { go: (v: View) => void }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState<SearchType>('song');
  const [songs, setSongs] = useState<Song[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [artists, setArtists] = useState<Artist[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [moreError, setMoreError] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [searched, setSearched] = useState('');
  const disliked = useDisliked();
  const visibleSongs = filterDislikedSongs(songs, disliked);

  useEffect(() => {
    void api.searchHistory().then((r) => setHistory(r.items)).catch(() => undefined);
  }, []);

  const fetchPage = async (kw: string, t: SearchType, pg: number) => {
    if (t === 'song') {
      const res = await api.searchSongs(kw, pg);
      setSongs((prev) => pg === 1 ? res.songs : [...prev, ...res.songs.filter((s) => !prev.some((x) => x.id === s.id))]);
      return res.has_more;
    }
    if (t === 'artist') {
      const res = await api.searchArtists(kw, pg);
      setArtists((prev) => pg === 1 ? res.artists : [...prev, ...res.artists.filter((a) => !prev.some((x) => x.id === a.id))]);
      return res.has_more;
    }
    const res = t === 'playlist' ? await api.searchPlaylists(kw, pg) : await api.searchAlbums(kw, pg);
    const items = t === 'playlist'
      ? (res as Awaited<ReturnType<typeof api.searchPlaylists>>).playlists
      : (res as Awaited<ReturnType<typeof api.searchAlbums>>).albums;
    setPlaylists((prev) => pg === 1 ? items : [...prev, ...items.filter((pl) => !prev.some((x) => x.id === pl.id))]);
    return res.has_more;
  };

  const run = async (keyword: string, t: SearchType) => {
    const kw = keyword.trim();
    if (!kw) return;
    setLoading(true);
    setError('');
    setMoreError('');
    try {
      const more = await fetchPage(kw, t, 1);
      setPage(1);
      setHasMore(more);
      setSearched(kw);
      setHistory((h) => [kw, ...h.filter((x) => x !== kw)].slice(0, 10));
    } catch (e) {
      setError(e instanceof Error ? e.message : '搜索失败');
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    if (!searched || loadingMore) return;
    setLoadingMore(true);
    setMoreError('');
    try {
      const next = page + 1;
      const more = await fetchPage(searched, type, next);
      setPage(next);
      setHasMore(more);
    } catch (e) {
      // 弱网失败保留已加载结果，按钮还在，可直接重试。
      setMoreError(e instanceof Error ? e.message : '加载更多失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const resultCount = type === 'song' ? songs.length : type === 'artist' ? artists.length : playlists.length;

  return (
    <div className="view">
      <h1>搜索</h1>
      <form
        className="search-box"
        onSubmit={(e) => { e.preventDefault(); void run(q, type); }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜歌曲、歌手、歌单、专辑…" autoFocus />
        <button className="btn" type="submit" disabled={loading}>{loading ? '搜…' : '搜索'}</button>
      </form>
      <div className="tabs">
        {(['song', 'artist', 'playlist', 'album'] as const).map((t) => (
          <button key={t} className={type === t ? 'active' : ''} onClick={() => { setType(t); if (q.trim()) void run(q, t); }}>
            {t === 'song' ? '歌曲' : t === 'artist' ? '歌手' : t === 'playlist' ? '歌单' : '专辑'}
          </button>
        ))}
      </div>
      {history.length > 0 && resultCount === 0 && !loading && (
        <div className="history-chips">
          <span className="hint">最近搜索：</span>
          {history.map((h) => (
            <span key={h} className="chip history-chip">
              <button className="history-chip-main" onClick={() => { setQ(h); void run(h, type); }}>{h}</button>
              <button
                className="history-chip-x"
                title="删除这条搜索记录"
                onClick={() => {
                  setHistory((list) => list.filter((x) => x !== h));
                  void api.removeSearchHistory(h).catch(() => undefined);
                }}
              >×</button>
            </span>
          ))}
          <button
            className="btn sm ghost"
            onClick={() => {
              setHistory([]);
              void api.clearSearchHistory().catch(() => undefined);
            }}
          >清空</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {loading && <p className="hint">搜索中…（酷狗接口偶尔限流，空结果会自动重试）</p>}
      {type === 'song' && visibleSongs.map((s, i) => <SongRow key={s.id + i} song={s} index={i} queue={visibleSongs} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />)}
      {type === 'artist' && artists.map((a) => <ArtistRow key={a.id} artist={a} onOpen={() => go({ name: 'artist', id: a.id, title: a.name })} />)}
      {(type === 'playlist' || type === 'album') && playlists.map((pl) => (
        <div
          key={pl.id}
          className="song-row"
          onClick={() => go(type === 'album'
            ? { name: 'album', id: pl.id, title: pl.name }
            : { name: 'playlist', id: pl.id, title: pl.name })}
        >
          <span className="song-idx">▤</span>
          <div className="song-main">
            <span className="song-name">{pl.name}</span>
            <span className="song-artist">{pl.creator || ''}{pl.track_count ? ` · ${pl.track_count} 首` : ''}</span>
          </div>
        </div>
      ))}
      {!loading && !error && resultCount === 0 && searched && <p className="hint">没搜到，换个关键词试试。</p>}
      {moreError && <p className="error">加载更多失败：{moreError}（已加载的结果还在，点下面按钮重试）</p>}
      {hasMore && resultCount > 0 && (
        <button className="btn ghost" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? '加载中…' : moreError ? '重试加载更多' : '加载更多'}
        </button>
      )}
    </div>
  );
}

export function ListView({ view, go, onBack }: { view: Extract<View, { name: 'playlist' | 'album' | 'toplist' }>; go: (v: View) => void; onBack: () => void }) {
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const p = usePlayer();
  const disliked = useDisliked();
  const visible = filterDislikedSongs(songs, disliked);

  useEffect(() => {
    setLoading(true);
    setError('');
    const load = view.name === 'playlist' && view.platform === 'apple'
      ? applePlaylistSongs(view.id).then((songs) => ({ songs })).catch(async (e) => {
          // 官方路（自备密钥）歌单经 sidecar，伴侣窗没登录时回退。
          try { return await api.platformPlaylistSongs('apple', view.id); }
          catch { throw e; }
        })
      : view.name === 'playlist' && view.platform ? api.platformPlaylistSongs(view.platform, view.id)
      : view.name === 'playlist' ? api.playlistSongs(view.id)
      : view.name === 'album' ? api.albumSongs(view.id)
      : api.toplistSongs(view.id);
    void load.then((r) => setSongs(r.songs))
      .catch((e) => setError(e instanceof Error ? e.message : '加载失败'))
      .finally(() => setLoading(false));
  }, [view.name, view.id, view.name === 'playlist' ? view.platform : undefined]);

  return (
    <div className="view">
      <button className="btn ghost" onClick={onBack}>← 返回</button>
      <h1>{view.title}</h1>
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {!loading && songs.length === 0 && !error && <p className="hint">这个歌单是空的，或者酷狗没返回歌曲。</p>}
      {visible.map((s, i) => <SongRow key={s.id + i} song={s} index={i} queue={visible} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />)}
      {visible.length > 0 && <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>}
    </div>
  );
}


export function ArtistView({ view, go, onBack }: { view: Extract<View, { name: 'artist' }>; go: (v: View) => void; onBack: () => void }) {
  const [artist, setArtist] = useState<Artist | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [albums, setAlbums] = useState<Playlist[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const p = usePlayer();
  const disliked = useDisliked();
  const visibleSongs = filterDislikedSongs(songs, disliked);
  const [coverSrc, setCoverSrc] = useState('');
  const [albumSort, setAlbumSort] = useState<AlbumSort>('newest');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErrors([]);
    void (async () => {
      try {
        let id = view.id;
        if (!id) {
          // 歌曲列表里常没有歌手 id：按名字搜歌手，优先同名。
          const res = await api.searchArtists(view.title, 1);
          const hit = res.artists.find((a) => a.name === view.title) || res.artists[0];
          if (!hit) throw new Error(`没找到歌手「${view.title}」`);
          id = hit.id;
        }
        const res = await api.artist(id, view.title);
        if (!alive) return;
        setArtist(res.artist);
        setSongs(res.songs || []);
        setAlbums(res.albums || []);
        setErrors(res.errors || []);
      } catch (e) {
        if (alive) setErrors([e instanceof Error ? e.message : '歌手页加载失败']);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [view.id, view.title]);

  useEffect(() => {
    if (!artist?.cover) return;
    let alive = true;
    void api.coverUrl(artist.cover).then((u) => { if (alive) setCoverSrc(u); });
    return () => { alive = false; };
  }, [artist?.cover]);

  return (
    <div className="view">
      <button className="btn ghost" onClick={onBack}>← 返回</button>
      <div className="artist-head">
        {coverSrc ? <img className="artist-cover" src={coverSrc} alt="" onError={() => setCoverSrc('')} /> : <div className="artist-cover ph">♪</div>}
        <div>
          <h1>{artist?.name || view.title}</h1>
          <p className="hint">
            {[
              artist?.song_count ? `${artist.song_count} 首歌` : '',
              artist?.album_count ? `${artist.album_count} 张专辑` : '',
              artist?.fans_count ? `${artist.fans_count} 粉丝` : '',
            ].filter(Boolean).join(' · ')}
          </p>
          {artist?.description && <p className="hint">{artist.description}</p>}
        </div>
      </div>
      {loading && <p className="hint">加载中…</p>}
      {errors.length > 0 && <p className="error">部分内容没拉到：{errors.join('；')}</p>}
      <h2>热门歌曲</h2>
      {!loading && songs.length === 0 && <p className="hint">暂无歌曲（接口可能没返回，稍后重试）。</p>}
      {visibleSongs.map((s, i) => (
        <SongRow key={s.id + i} song={s} index={i} queue={visibleSongs} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />
      ))}
      {visibleSongs.length > 0 && <button className="btn" onClick={() => void p.playSong(visibleSongs[0], visibleSongs)}>播放全部</button>}
      <div className="view-head-row">
        <h2>专辑</h2>
        {albums.length > 1 && (
          <Dropdown value={albumSort} ariaLabel="专辑排序" align="right"
            options={ALBUM_SORTS.map((x) => ({ value: x.id, label: x.label }))}
            onChange={(val) => setAlbumSort(val as AlbumSort)} />
        )}
      </div>
      {albums.length === 0 && !loading && <p className="hint">暂无专辑</p>}
      <div className="pl-grid">
        {sortAlbums(albums, albumSort).map((pl) => (
          <PlaylistCard key={pl.id} pl={pl} onOpen={() => go({ name: 'album', id: pl.id, title: pl.name })} />
        ))}
      </div>
    </div>
  );
}

const PLATFORM_PLAYLIST_SECTIONS = [
  { platform: 'netease', name: '网易云' },
  { platform: 'qq', name: 'QQ音乐' },
  { platform: 'soda', name: '汽水' },
  { platform: 'spotify', name: 'Spotify' },
  { platform: 'apple', name: 'Apple Music' },
] as const;

export function MyView({ go, onLogin, refreshKey = 0 }: { go: (v: View) => void; onLogin: () => void; refreshKey?: number }) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [error, setError] = useState('');
  const [platformLists, setPlatformLists] = useState<Record<string, Playlist[]>>({});
  const [platformErrors, setPlatformErrors] = useState<Record<string, string>>({});
  const [platformLoggedIn, setPlatformLoggedIn] = useState<Record<string, boolean>>({});

  const refresh = () => {
    void api.authStatus().then((a) => {
      setAuth(a);
      if (a.logged_in) {
        // 分页拉全：以前只拉第一页 20 个，歌单多的账号后面的
        // 原歌单根本没导入。50/页逐页拉到短页为止，上限 20 页
        // （1000 个）防接口异常时无限循环；按 id 去重防翻页重叠。
        void (async () => {
          const all: Playlist[] = [];
          const seen = new Set<string>();
          for (let page = 1; page <= 20; page++) {
            const r = await api.userPlaylists(page, 50);
            if (r.warning) setError(r.warning);
            let added = 0;
            for (const pl of r.playlists) {
              if (!seen.has(pl.id)) { seen.add(pl.id); all.push(pl); added++; }
            }
            // 接口不认页码时每页回同一批：无新项就停，别白拉 20 页。
            if (r.playlists.length < 50 || added === 0) break;
          }
          setPlaylists(all);
        })().catch((e) => setError(e instanceof Error ? e.message : '取我的歌单失败'));
      }
    }).catch((e) => setError(e instanceof Error ? e.message : '登录状态获取失败'));
    // 其他平台歌单：已登录的网易云/QQ/汽水各拉自己的，
    // 分页拉全；B站/酷我/波点没有用户歌单接口，不展示假歌单。
    void api.platforms().then((states) => {
      for (const sec of PLATFORM_PLAYLIST_SECTIONS) {
        const logged = !!states[sec.platform]?.logged_in;
        setPlatformLoggedIn((prev) => ({ ...prev, [sec.platform]: logged }));
        if (!logged) continue;
        // 重拉前清旧报错：重扫登录后成功时不能还挂着
        // 「登录已失效」旧错误（captain 重扫仍没歌单）。
        setPlatformErrors((prev) => ({ ...prev, [sec.platform]: '' }));
        void (async () => {
          if (sec.platform === 'apple') {
            // 网页登录歌单经伴侣窗；失败再试官方路 sidecar。
            try {
              const pls = await applePlaylists();
              setPlatformLists((prev) => ({ ...prev, apple: pls }));
              return;
            } catch {
              const r = await api.platformPlaylists('apple', 1, 50);
              setPlatformLists((prev) => ({ ...prev, apple: r.playlists }));
              return;
            }
          }
          const all: Playlist[] = [];
          const seen = new Set<string>();
          for (let page = 1; page <= 20; page++) {
            const r = await api.platformPlaylists(sec.platform, page, 50);
            let added = 0;
            for (const pl of r.playlists) {
              if (!seen.has(pl.id)) { seen.add(pl.id); all.push(pl); added++; }
            }
            if (r.playlists.length < 50 || added === 0) break;
          }
          setPlatformLists((prev) => ({ ...prev, [sec.platform]: all }));
        })().catch((e) => setPlatformErrors((prev) => ({
          ...prev, [sec.platform]: e instanceof Error ? e.message : '取歌单失败',
        })));
      }
    }).catch(() => undefined);
  };

  // 登录/退出后 authTick 变化也要重拉：页面不卸载时只挂载
  // 拉一次，重扫完还显示旧报错/空歌单。
  useEffect(refresh, [refreshKey]);

  return (
    <div className="view">
      <h1>我的音乐</h1>
      {auth && !auth.logged_in && (
        <div className="login-card">
          <p>还没登录酷狗。登录后才能看我的歌单和收藏（云端歌单在酷狗账号里）。</p>
          <button className="btn" onClick={onLogin}>扫码登录酷狗</button>
        </div>
      )}
      {auth?.logged_in && (
        <p className="hint">
          已登录{auth.user_id ? ` · 用户 ID ${auth.user_id}` : ''} · {auth.vip ? 'VIP ✓' : auth.vip_error ? 'VIP 状态暂未确认（酷狗 VIP 接口不稳定，稍后刷新看看）' : '非 VIP（部分高音质不可用）'}
          {auth.cookie_source === 'merged' ? ' · 网页登录已合并（songinfo v2 可用）' : auth.cookie_source === 'web' ? ' · 仅网页登录（V5/我的歌单需扫码登录补 App 字段）' : ''}
          {' '}<button className="btn ghost sm" onClick={() => { void api.logout().then(refresh); }}>退出登录</button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {auth?.logged_in && auth.app_expired && (
        <p className="hint">
          酷狗 App 登录被顶掉了，重新扫码能恢复，但会顶掉手机端。
          {' '}<button className="btn ghost sm" onClick={onLogin}>重新扫码</button>
        </p>
      )}
      {auth?.logged_in && auth.cookie_source === 'web' && (
        <p className="hint">
          只网页登录看不到我的歌单，用酷狗 App 扫码补登录后自动导入。
          {' '}<button className="btn ghost sm" onClick={onLogin}>扫码补登录</button>
        </p>
      )}
      <h2>我的歌单</h2>
      {playlists.length === 0 && <p className="hint">{auth?.logged_in ? '暂无歌单' : '登录后可见'}</p>}
      <div className="pl-grid">
        {playlists.map((pl) => (
          <PlaylistCard key={pl.id} pl={pl} onOpen={() => go({ name: 'playlist', id: pl.id, title: pl.name })} />
        ))}
      </div>
      {PLATFORM_PLAYLIST_SECTIONS.map((sec) => (
        <div key={sec.platform}>
          <h2>{sec.name}歌单</h2>
          {!platformLoggedIn[sec.platform] && <p className="hint">还没登录{sec.name}，登录后自动导入歌单。</p>}
          {platformErrors[sec.platform] && <p className="error">{platformErrors[sec.platform]}</p>}
          {platformLoggedIn[sec.platform] && !platformErrors[sec.platform]
            && (platformLists[sec.platform]?.length ?? 0) === 0 && <p className="hint">暂无歌单或加载中…</p>}
          <div className="pl-grid">
            {(platformLists[sec.platform] || []).map((pl) => (
              <PlaylistCard key={pl.id} pl={pl} onOpen={() => go({ name: 'playlist', id: pl.id, title: pl.name, platform: sec.platform })} />
            ))}
          </div>
        </div>
      ))}
      <p className="hint">B站、酷我、波点的歌单导入不了，不影响补播。</p>
    </div>
  );
}

export function FavoritesView({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<FavoriteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const p = usePlayer();
  const disliked = useDisliked();
  useEffect(() => {
    void api.favorites().then((r) => setItems(r.items)).finally(() => setLoading(false));
  }, []);
  const songs: Song[] = items.map((i) => ({ id: i.hash, name: i.name, artist: i.artist, album: i.album, cover: i.cover, duration: i.duration, source: i.source || 'kugou', extra: i.extra }));
  const visible = filterDislikedSongs(songs, disliked);
  return (
    <div className="view">
      <h1>收藏</h1>
      {loading && <p className="hint">加载中…</p>}
      {!loading && items.length === 0 && <p className="hint">还没有收藏，点歌后面的 ♡ 就能收进来。</p>}
      {visible.map((s, i) => <SongRow key={s.id + i} song={s} index={i} queue={visible} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />)}
      {visible.length > 0 && <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>}
    </div>
  );
}

export function HistoryView({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const p = usePlayer();
  const disliked = useDisliked();
  useEffect(() => {
    // 取最近 500 条供搜索（原只取 50，搜不到更早的）。
    void api.history(500).then((r) => setItems(r.items)).finally(() => setLoading(false));
  }, []);
  const matched = filterHistoryByQuery(items, query);
  const songs: Song[] = matched.map((i) => ({ id: i.hash, name: i.name, artist: i.artist, album: i.album, cover: i.cover, duration: i.duration, source: i.source || 'kugou', extra: i.extra }));
  const visible = filterDislikedSongs(songs, disliked);
  const visibleItems = matched.filter((i) => visible.some((s) => s.id === i.hash));
  return (
    <div className="view">
      <h1>播放历史</h1>
      {items.length > 0 && (
        <form className="search-box" onSubmit={(e) => e.preventDefault()}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="在历史里搜歌名、歌手、专辑…" />
          {query && <button className="btn ghost" type="button" onClick={() => setQuery('')}>清除</button>}
        </form>
      )}
      {query.trim() && !loading && (
        <p className="hint">找到 {visible.length} 首（最近 {items.length} 条里搜）</p>
      )}
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {!loading && items.length === 0 && <p className="hint">还没播过歌。</p>}
      {!loading && items.length > 0 && query.trim() && visible.length === 0 && (
        <p className="hint">历史里没搜到「{query.trim()}」，换个词试试。</p>
      )}
      {visible.length > 0 && (
        <div className="history-actions">
          <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>
          <button
            className="btn ghost"
            onClick={() => {
              void api.clearHistory()
                .then(() => { setItems([]); setQuery(''); })
                .catch((e) => setError(e instanceof Error ? e.message : '清空播放历史失败'));
            }}
          >清空历史</button>
        </div>
      )}
      {visible.map((s, i) => (
        <div key={s.id + i}>
          <SongRow song={s} index={i} queue={visible} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />
          <span className="hint small" style={{ marginLeft: 44 }}>{new Date(visibleItems[i].played_at * 1000).toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}


// ---- 听歌足迹（队列第 3 批）：复用 history 数据，
// 按天分组的时间轴，点任意一首从那首开始播（队列为
// 全部足迹歌曲）。取最近 500 条，足迹只读不清历史
// （清空在播放历史页）。
export function TimelineView({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const p = usePlayer();
  const disliked = useDisliked();

  const load = () => {
    setLoading(true);
    setError('');
    void api.history(500)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e instanceof Error ? e.message : '听歌足迹加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const toSong = (i: HistoryItem): Song => ({
    id: i.hash, name: i.name, artist: i.artist, album: i.album,
    cover: i.cover, duration: i.duration, source: i.source || 'kugou', extra: i.extra,
  });
  // 先算好可见条目与队列序号再渲染：不感兴趣的歌剔除，
  // 点播队列与页面顺序一致，序号精确到同一首的第几次出现。
  const visibleIds = new Set(
    filterDislikedSongs(items.map(toSong), disliked).map((s) => s.id),
  );
  const visibleSongs: Song[] = [];
  const groups = groupHistoryByDay(items)
    .map((group) => ({
      ...group,
      entries: group.items
        .filter((item) => visibleIds.has(item.hash))
        .map((item) => {
          const song = toSong(item);
          const queueIndex = visibleSongs.length;
          visibleSongs.push(song);
          return { item, song, queueIndex };
        }),
    }))
    .filter((group) => group.entries.length > 0);

  return (
    <div className="view">
      <h1>听歌足迹</h1>
      <p className="hint">按天回看听过什么，点任意一首从那首开始播。显示最近 500 条播放记录。</p>
      {loading && <p className="hint">加载中…</p>}
      {error && (
        <p className="error">
          {error}{' '}
          <button className="btn ghost sm" onClick={load}>重试</button>
        </p>
      )}
      {!loading && !error && items.length === 0 && (
        <p className="hint">还没有播放记录，播几首歌再来回看足迹。</p>
      )}
      {groups.map((group) => (
        <section key={group.key} className="timeline-day">
          <h2 className="timeline-day-label">
            {group.label}
            <span className="hint small"> · {group.entries.length} 首</span>
          </h2>
          <div className="timeline-list">
            {group.entries.map(({ item, song, queueIndex }, i) => (
              <div key={`${item.hash}-${item.played_at}-${i}`} className="timeline-item">
                <span className="timeline-dot" aria-hidden="true" />
                <span className="timeline-time">{historyTimeLabel(item.played_at)}</span>
                <div className="timeline-song">
                  <SongRow
                    song={song}
                    queue={visibleSongs}
                    onPlay={(s) => void p.playSong(s, visibleSongs, { index: queueIndex })}
                    onArtist={(s) => goArtist(go, s)}
                    onSimilar={(s) => goSimilar(go, s)}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---- 听歌周报（队列第 1 批）：最近 7 个自然日播放次数
// 聚合（sidecar /api/history/weekly）。真实收听时长没记录，
// 时长按歌曲全长累计估算，口径文案明说（WEEKLY_CALIBER_NOTE）。
export function WeeklyView({ go }: { go: (v: View) => void }) {
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    setError('');
    void api.weeklyReport(7)
      .then(setReport)
      .catch((e) => setError(e instanceof Error ? e.message : '听歌周报加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const topSongs: Song[] = (report?.top_songs ?? []).map((s) => ({
    id: s.hash, name: s.name, artist: s.artist, album: s.album,
    cover: s.cover, duration: s.duration, source: s.source || 'kugou', extra: s.extra,
  }));
  const maxArtistPlays = Math.max(1, ...(report?.top_artists ?? []).map((a) => a.plays));
  const dailyMap = new Map((report?.daily ?? []).map((d) => [d.date, d.plays]));
  const dates = weeklyDateSeries(report?.days ?? 7, new Date());
  const maxDaily = Math.max(1, ...dates.map((d) => dailyMap.get(d) ?? 0));

  return (
    <div className="view">
      <h1>听歌周报</h1>
      <p className="hint small">{WEEKLY_CALIBER_NOTE}</p>
      <button className="btn" onClick={() => { void (async () => {
        try {
          const monthly = await api.weeklyReport(30);
          const canvas = document.createElement('canvas');
          drawMonthlyReport(canvas, monthly);
          const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
          if (!blob) throw new Error('月报图生成失败');
          const { path } = await api.savePosterPng(blob, 'lyrova-monthly-report.png');
          setError(`月报分享图已保存到 ${path}`);
        } catch (e) { setError(e instanceof Error ? e.message : '月报生成失败'); }
      })(); }}>生成听歌月报分享图（30 天）</button>
      {loading && <p className="hint">加载中…</p>}
      {error && (
        <p className="error">
          {error}{' '}
          <button className="btn ghost sm" onClick={load}>重试</button>
        </p>
      )}
      {report && !loading && report.total_plays === 0 && (
        <p className="hint">最近 7 天还没有播放记录，播几首歌再来看周报。</p>
      )}
      {report && report.total_plays > 0 && (
        <>
          <div className="weekly-cards">
            <div className="weekly-card">
              <strong>{report.total_plays}</strong>
              <span>播放次数</span>
            </div>
            <div className="weekly-card">
              <strong>{report.distinct_songs}</strong>
              <span>听过的歌</span>
            </div>
            <div className="weekly-card">
              <strong>{report.distinct_artists}</strong>
              <span>听过的歌手</span>
            </div>
            <div className="weekly-card">
              <strong>{formatEstimatedDuration(report.estimated_seconds)}</strong>
              <span>估算时长（按全长）</span>
            </div>
          </div>

          <h2>每天听了多少次</h2>
          <div className="weekly-daily">
            {dates.map((date) => {
              const plays = dailyMap.get(date) ?? 0;
              return (
                <div key={date} className="weekly-day" title={`${date}：${plays} 次`}>
                  <span className="weekly-day-count">{plays || ''}</span>
                  <span
                    className="weekly-day-bar"
                    style={{ height: `${Math.max(4, (plays / maxDaily) * 72)}px` }}
                  />
                  <span className="weekly-day-label">{date.slice(5)}</span>
                </div>
              );
            })}
          </div>

          <h2>常听歌手</h2>
          {report.top_artists.length === 0 && <p className="hint">暂无歌手数据。</p>}
          {report.top_artists.map((a) => (
            <div key={a.artist} className="weekly-artist-row">
              <span className="weekly-artist-name">{a.artist}</span>
              <span className="weekly-artist-bar">
                <i style={{ width: `${(a.plays / maxArtistPlays) * 100}%` }} />
              </span>
              <span className="hint small">{a.plays} 次 · {a.songs} 首</span>
            </div>
          ))}

          <h2>常听歌曲</h2>
          {topSongs.map((s, i) => (
            <div key={s.id + i}>
              <SongRow song={s} index={i} queue={topSongs} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />
              <span className="hint small" style={{ marginLeft: 44 }}>
                最近 7 天播了 {report.top_songs[i].plays} 次
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export function CachedView({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<CachedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const p = usePlayer();
  const disliked = useDisliked();

  const refresh = () => {
    setLoading(true);
    void api.cacheList()
      .then((r) => setItems(r.items))
      .catch((e) => setError(e instanceof Error ? e.message : '已缓存列表加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(refresh, []);

  const songs: Song[] = items.map((i) => ({
    id: i.hash,
    name: i.name || `未知歌曲（${i.hash.slice(0, 8)}…）`,
    artist: i.artist, album: i.album, cover: i.cover,
    duration: i.duration, source: 'kugou',
  }));
  const visible = filterDislikedSongs(songs, disliked);
  const visibleItems = items.filter((i) => visible.some((s) => s.id === i.hash));
  const totalBytes = items.reduce((sum, i) => sum + i.size, 0);

  const remove = async (hash: string) => {
    try {
      await api.deleteCacheItem(hash);
      setItems((list) => list.filter((i) => i.hash !== hash));
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除缓存失败');
    }
  };

  return (
    <div className="view">
      <h1>已缓存</h1>
      <p className="hint">
        听过的歌会自动存到本地，断网也能听{items.length > 0 ? `（共 ${items.length} 首 / ${formatBytes(totalBytes)}）` : ''}，想换音质先删掉缓存再播。
      </p>
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {!loading && items.length === 0 && !error && (
        <p className="hint">还没有缓存的歌。播一首歌，播完它就会出现在这里。</p>
      )}
      {visible.map((s, i) => (
        <div key={s.id + i}>
          <SongRow song={s} index={i} queue={visible} onArtist={(song) => goArtist(go, song)} onSimilar={(song) => goSimilar(go, song)} />
          <span className="hint small" style={{ marginLeft: 44 }}>
            {qualityLabel(visibleItems[i].quality)} · {visibleItems[i].ext.toUpperCase()} · {formatBytes(visibleItems[i].size)}
            {' · '}缓存于 {new Date(visibleItems[i].downloaded_at * 1000).toLocaleString()}
            {' '}
            <button
              className="btn ghost sm"
              title="删除这首的缓存"
              onClick={() => void remove(visibleItems[i].hash)}
            >
              删除缓存
            </button>
          </span>
        </div>
      ))}
      {visible.length > 0 && <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>}
    </div>
  );
}


// 本地导入（captain 追加）：选文件/文件夹导入本地音频，
// 拷进数据目录按内容哈希存，列表点播、删除。
export function LocalMusicView() {
  const p = usePlayer();
  const disliked = useDisliked();
  const [songs, setSongs] = useState<Song[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => { void api.localMusic().then((r) => setSongs(r.songs)).catch(() => undefined); };
  useEffect(refresh, []);
  const visible = filterDislikedSongs(songs, disliked);
  const doImport = async (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    if (!files.length) return;
    setBusy(true); setMsg('');
    try {
      const r = await api.importLocalMusic(files);
      setSongs(r.songs);
      setMsg(`导入 ${r.imported} 首${r.skipped ? `，跳过 ${r.skipped} 个非音频/失败文件` : ''}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导入失败');
    } finally { setBusy(false); }
  };
  return (
    <div className="view">
      <h1>本地音乐</h1>
      <p className="hint">导入文件或整个文件夹，支持 mp3/flac/wav/ogg/m4a/aac/opus/wma，导入后点歌直接播。</p>
      <div className="setting-row local-import-row">
        <label className="local-import-field"><span>导入文件</span><input type="file" multiple accept="audio/*,.flac,.wma" disabled={busy}
          onChange={(e) => { void doImport(e.target.files); e.target.value = ''; }} /></label>
        <label className="local-import-field"><span>导入文件夹</span><input type="file" multiple disabled={busy}
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={(e) => { void doImport(e.target.files); e.target.value = ''; }} /></label>
        {visible.length > 0 && <button className="btn sm" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>}
      </div>
      {busy && <p className="hint">导入中…</p>}
      {msg && <p className="hint">{msg}</p>}
      {songs.length === 0 && !busy && <p className="hint">还没有本地歌曲，先导入。</p>}
      {visible.map((song, i) => (
        <SongRow key={song.id} song={song} index={i} queue={visible}
          onRemove={() => { void api.deleteLocalMusic(song.id).then((r) => setSongs(r.songs)).catch(() => undefined); }} />
      ))}
    </div>
  );
}

// 模组 + 局域网同步设置区块（captain 追加）。
function ModsLanSection() {
  const [mods, setMods] = useState<import('../lib/api').ModInfo[]>([]);
  const [modsDir, setModsDir] = useState('');
  const [lan, setLan] = useState<{ enabled: boolean; code: string; url: string } | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void api.mods().then((r) => { setMods(r.mods); setModsDir(r.dir); }).catch(() => undefined);
    void api.lan().then(setLan).catch(() => undefined);
  }, []);
  // 官方模组页：走现有安全外链函数（主进程只放行固定地址，
  // 系统默认浏览器打开），打不开给可复制的完整链接。
  const openOfficialMods = async () => {
    const url = 'https://github.com/Knight99-6/Lyrova/tree/main/mods';
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_font_download', { url });
    } catch {
      if (!window.open(url, '_blank', 'noopener')) {
        setMsg('打开浏览器失败，复制这个链接到浏览器打开：' + url);
      }
    }
  };
  return (
    <>
      <section className="setting-block">
        <h2>模组</h2>
        <p className="hint">模组放 {modsDir}（每个模组一个文件夹，含 mod.json，可带 mod.css/mod.js），启用后刷新生效，只加载你自己放的，示例模组默认禁用。</p>
        <div className="setting-row">
          <span className="hint">官方模组在 GitHub 仓库 mods/ 目录（歌词柔光、界面字号加大、全屏顶栏自动隐藏），下载后把文件夹放进上面的目录再启用；模组 JS 以本机权限运行，只装可信来源。</span>
          <button className="btn sm ghost" onClick={() => void openOfficialMods()}>打开官方模组页（GitHub）</button>
        </div>
        {mods.map((m) => (
          <div className="setting-row" key={m.id}>
            <label>{m.name} {m.version}</label>
            <span className="hint">{m.description}</span>
            <button className={`btn sm ${m.enabled ? '' : 'ghost'}`}
              onClick={() => void api.setModEnabled(m.id, !m.enabled).then((r) => { setMods(r.mods); setMsg('模组状态已保存，刷新界面生效'); }).catch(() => undefined)}>
              {m.enabled ? '已启用，点击禁用' : '已禁用，点击启用'}
            </button>
          </div>
        ))}
        {mods.length === 0 && <p className="hint">暂无模组。</p>}
      </section>
      <section className="setting-block">
        <h2>局域网同步</h2>
        <div className="setting-row">
          <label>局域网遥控</label>
          <button className={`btn sm ${lan?.enabled ? '' : 'ghost'}`}
            onClick={() => void api.setLan(!lan?.enabled).then(setLan).catch((e) => setMsg(e instanceof Error ? e.message : '开启失败'))}>
            {lan?.enabled ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后同一 Wi-Fi 下的手机打开下面地址就能遥控播放，关闭立即停。{lan?.enabled && <>地址：{lan.url}</>}
        </p>
        {msg && <p className="hint">{msg}</p>}
      </section>
    </>
  );
}


// 歌词字体选择：Windows 系统字体 + 自定义导入字体，桌面/
// 全屏共用同一字体库、各自选各自的。
function LyricFontSelect({ value, customFonts, onChange }: {
  value: string;
  customFonts: { id: string; name: string }[];
  onChange: (font: string) => void;
}) {
  return (
    <>
      <Dropdown value={value} ariaLabel="歌词字体" onChange={onChange}
        options={[
          ...DL_FONTS.map((f) => ({ value: f.id, label: f.label, group: '系统字体' })),
          ...customFonts.map((f) => ({ value: `custom:${f.id}`, label: f.name, group: '自定义导入' })),
        ]} />
      {/* 实时预览：选哪个字体，样字就用哪个字体渲染。 */}
      <span
        className="lyric-font-preview"
        style={{ fontFamily: dlFontFamily(value) }}
        title="字体预览"
      >
        {FONT_PREVIEW_SAMPLE}
      </span>
    </>
  );
}

// ---- 备份文件（歌曲记忆 / 搜索历史）：无云服务器的等效方案 ----
// Lyrova 没有云服务器，不做也不假装自动跨设备同步；换设备靠
// 导出 JSON 文件、到另一台导入合并。格式带 app/kind/version，
// 导入时逐项校验，格式不对明说哪不对，不静默吞。

export interface SongMemoryBackupEntry { hash: string; config: Record<string, unknown> }

export function buildSongMemoryBackup(entries: SongMemoryBackupEntry[]): string {
  return JSON.stringify({
    app: 'Lyrova', kind: 'song-memory', version: 1,
    exported_at: new Date().toISOString(), entries,
  }, null, 2);
}

export function parseSongMemoryBackup(text: string): SongMemoryBackupEntry[] {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('导入失败：这不是合法的 JSON 文件。'); }
  const list: unknown = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).entries : undefined);
  if (!Array.isArray(list)) {
    throw new Error('导入失败：找不到 entries 列表，这不像 Lyrova 导出的歌曲记忆备份。');
  }
  if (!Array.isArray(raw)) {
    const head = raw as Record<string, unknown>;
    if (head.kind !== undefined && head.kind !== 'song-memory') {
      throw new Error(`导入失败：这是「${String(head.kind)}」备份，不是歌曲记忆备份。`);
    }
    if (typeof head.version === 'number' && head.version > 1) {
      throw new Error(`导入失败：备份版本 v${head.version} 比当前应用新，先升级 Lyrova 再导入。`);
    }
  }
  if (list.length > 5000) throw new Error(`导入失败：备份里有 ${list.length} 条，超过上限 5000 条。`);
  const byHash = new Map<string, SongMemoryBackupEntry>();
  list.forEach((item, i) => {
    const e = item as Record<string, unknown> | null;
    if (!e || typeof e !== 'object' || typeof e.hash !== 'string' || !e.hash.trim() || e.hash.length > 200) {
      throw new Error(`导入失败：第 ${i + 1} 条缺有效的歌曲 hash。`);
    }
    if (!e.config || typeof e.config !== 'object' || Array.isArray(e.config)) {
      throw new Error(`导入失败：第 ${i + 1} 条（${e.hash}）的 config 不是对象。`);
    }
    byHash.set(e.hash, { hash: e.hash, config: e.config as Record<string, unknown> });
  });
  if (byHash.size === 0) throw new Error('导入失败：备份里一条歌曲记忆都没有。');
  return [...byHash.values()];
}

export function buildSearchHistoryBackup(items: string[]): string {
  return JSON.stringify({
    app: 'Lyrova', kind: 'search-history', version: 1,
    exported_at: new Date().toISOString(), items,
  }, null, 2);
}

export function parseSearchHistoryBackup(text: string): string[] {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('导入失败：这不是合法的 JSON 文件。'); }
  const list: unknown = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).items : undefined);
  if (!Array.isArray(list)) {
    throw new Error('导入失败：找不到 items 列表，这不像 Lyrova 导出的搜索历史备份。');
  }
  if (!Array.isArray(raw)) {
    const head = raw as Record<string, unknown>;
    if (head.kind !== undefined && head.kind !== 'search-history') {
      throw new Error(`导入失败：这是「${String(head.kind)}」备份，不是搜索历史备份。`);
    }
    if (typeof head.version === 'number' && head.version > 1) {
      throw new Error(`导入失败：备份版本 v${head.version} 比当前应用新，先升级 Lyrova 再导入。`);
    }
  }
  const out: string[] = [];
  list.forEach((item, i) => {
    if (typeof item !== 'string') throw new Error(`导入失败：第 ${i + 1} 条搜索词不是文字。`);
    const q = item.trim();
    if (q && q.length <= 200 && !out.includes(q)) out.push(q);
  });
  if (out.length === 0) throw new Error('导入失败：备份里一条搜索词都没有。');
  return out;
}

// 合并去重：本机现有在前（保持本机最近顺序），导入里没有的
// 按导入顺序接在后面；上限 50 与 sidecar 存储口径一致。
export function mergeSearchHistory(current: string[], imported: string[], limit = 50): string[] {
  const out: string[] = [];
  for (const q of [...current, ...imported]) {
    const t = q.trim();
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

// 缓存容量水位（583）：体积与数量两个比例取高者，
// >=100% 满、>=85% 接近满。上限为 0（不限/未设）不报满。
export function cacheCapacity(cache: CacheStatus): { ratio: number; level: 'ok' | 'near' | 'full' } {
  const byteRatio = cache.max_bytes > 0 ? cache.bytes / cache.max_bytes : 0;
  const countRatio = cache.max_count > 0 ? cache.count / cache.max_count : 0;
  const ratio = Math.max(byteRatio, countRatio);
  return { ratio, level: ratio >= 1 ? 'full' : ratio >= 0.85 ? 'near' : 'ok' };
}

function downloadTextFile(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('复制失败，请改用「下载 JSON」。');
}

// 歌曲记忆能枚举到的 hash：sidecar 没有「列全部/删全部」接口
// （只有按 hash 读/存），只能从播放历史（最近 500）+收藏+
// 已缓存里收集 hash 逐个探。没出现在这三处的歌枚举不到，
// 导出/清除覆盖不到——界面上明说，不假装全量。
async function collectSongMemoryEntries(): Promise<{ entries: SongMemoryBackupEntry[]; probed: number }> {
  const { entries } = await api.songMemoryAll();
  return { entries, probed: entries.length };
}

function SongMemoryManage() {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const exportBackup = async (mode: 'download' | 'copy') => {
    setBusy('export'); setMsg('');
    try {
      const { entries } = await collectSongMemoryEntries();
      if (entries.length === 0) {
        setMsg(`还没有歌曲记忆记录，没有可导出的。`);
        return;
      }
      const text = buildSongMemoryBackup(entries);
      if (mode === 'download') downloadTextFile('lyrova-song-memory.json', text);
      else await copyText(text);
      setMsg(`已${mode === 'download' ? '下载' : '复制'} ${entries.length} 首歌的全部歌曲记忆备份。全屏背景图片文件不在备份内，换设备要重新上传。`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导出失败');
    } finally { setBusy(''); }
  };

  const importBackup = async (text: string) => {
    setBusy('import'); setMsg('');
    try {
      const entries = parseSongMemoryBackup(text);
      let ok = 0;
      const failed: string[] = [];
      for (const e of entries) {
        try {
          // 归一化后再存：非法字段回默认、已删版式回退，不把脏数据写进库。
          await api.saveSongMemory(e.hash, normalizeSongMemory(e.config));
          ok++;
        } catch { failed.push(e.hash); }
      }
      setMsg(`导入完成：恢复 ${ok} 首${failed.length ? `，${failed.length} 首保存失败` : ''}。同 hash 的旧记录已被备份覆盖；全屏背景图片不在备份里，缺图时重新上传即可。`);
      setPaste(''); setShowPaste(false);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导入失败');
    } finally { setBusy(''); }
  };

  const clearAll = async () => {
    if (!confirmClear) { setConfirmClear(true); return; }
    setConfirmClear(false);
    setBusy('clear'); setMsg('');
    try {
      const { deleted } = await api.clearSongMemoryAll();
      setMsg(deleted === 0 ? '没有歌曲记忆记录，无可清除。' : `已批量清除全部 ${deleted} 首的歌曲记忆。`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '清除失败');
    } finally { setBusy(''); }
  };

  return (
    <>
      <div className="setting-row backup-row">
        <label>备份管理</label>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => void exportBackup('download')}>
          {busy === 'export' ? '导出中…' : '导出 JSON 备份'}
        </button>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => void exportBackup('copy')}>复制 JSON</button>
        <label className="btn sm ghost backup-file-btn">
          导入 JSON 恢复
          <input
            type="file" accept=".json,application/json" hidden disabled={!!busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void f.text().then(importBackup).catch(() => setMsg('读文件失败，换个文件试试。'));
            }}
          />
        </label>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => setShowPaste(!showPaste)}>粘贴导入</button>
        <button className="btn sm danger" disabled={!!busy} onClick={() => void clearAll()}>
          {busy === 'clear' ? '清除中…' : confirmClear ? '确认清除全部？再点一次' : '批量清除全部'}
        </button>
      </div>
      {showPaste && (
        <div className="setting-row backup-row">
          <label>粘贴备份</label>
          <textarea
            className="backup-paste" value={paste} rows={4}
            placeholder="把复制的歌曲记忆 JSON 粘贴到这里"
            onChange={(e) => setPaste(e.target.value)}
          />
          <button className="btn sm" disabled={!!busy || !paste.trim()} onClick={() => void importBackup(paste)}>
            导入恢复
          </button>
        </div>
      )}
      <p className="hint">
        导出包含全部歌曲记忆；清除会删掉全部记录，之后每首歌跟随全局/默认。
      </p>
      {msg && <p className="hint backup-msg">{msg}</p>}
    </>
  );
}

function SearchHistoryBackup() {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);

  const exportBackup = async (mode: 'download' | 'copy') => {
    setBusy('export'); setMsg('');
    try {
      const { items } = await api.searchHistory();
      if (items.length === 0) { setMsg('本机还没有搜索历史，没有可导出的。'); return; }
      const text = buildSearchHistoryBackup(items);
      if (mode === 'download') downloadTextFile('lyrova-search-history.json', text);
      else await copyText(text);
      setMsg(`已${mode === 'download' ? '下载' : '复制'} ${items.length} 条搜索历史。把文件带到另一台设备，在那里导入即可合并。`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导出失败');
    } finally { setBusy(''); }
  };

  const importBackup = async (text: string) => {
    setBusy('import'); setMsg('');
    try {
      const imported = parseSearchHistoryBackup(text);
      const { items: current } = await api.searchHistory();
      const merged = mergeSearchHistory(current, imported);
      const added = merged.filter((q) => !current.includes(q));
      // sidecar 按写入时间排最近在前：逆序写入，合并后的
      // 第一条最后写、排最前，顺序不乱。只写新增的，不动旧的。
      const base = await sidecarBase();
      for (const q of [...added].reverse()) {
        const res = await fetch(`${base}/api/search-history`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q }),
        });
        if (!res.ok) throw new Error(`写入搜索词「${q}」失败（HTTP ${res.status}），已写入的保留，可重试导入。`);
      }
      setMsg(`导入完成：备份 ${imported.length} 条，与本机合并去重后共 ${merged.length} 条（新增 ${added.length} 条，搜索页显示最近 20 条）。`);
      setPaste(''); setShowPaste(false);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导入失败');
    } finally { setBusy(''); }
  };

  return (
    <section className="setting-block">
      <h2>搜索历史备份</h2>
      <p className="hint">
        搜索历史只存本机，换设备导出备份文件导入合并。
      </p>
      <div className="setting-row backup-row">
        <label>备份文件</label>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => void exportBackup('download')}>
          {busy === 'export' ? '导出中…' : '导出备份文件'}
        </button>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => void exportBackup('copy')}>复制 JSON</button>
        <label className="btn sm ghost backup-file-btn">
          导入备份合并
          <input
            type="file" accept=".json,application/json" hidden disabled={!!busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void f.text().then(importBackup).catch(() => setMsg('读文件失败，换个文件试试。'));
            }}
          />
        </label>
        <button className="btn sm ghost" disabled={!!busy} onClick={() => setShowPaste(!showPaste)}>粘贴导入</button>
      </div>
      {showPaste && (
        <div className="setting-row backup-row">
          <label>粘贴备份</label>
          <textarea
            className="backup-paste" value={paste} rows={4}
            placeholder="把复制的搜索历史 JSON 粘贴到这里"
            onChange={(e) => setPaste(e.target.value)}
          />
          <button className="btn sm" disabled={!!busy || !paste.trim()} onClick={() => void importBackup(paste)}>
            导入合并
          </button>
        </div>
      )}
      {msg && <p className="hint backup-msg">{msg}</p>}
    </section>
  );
}

// 字体文件下载地址：点开用系统默认浏览器（主进程只放行这三个）。
const FONT_DOWNLOADS = [
  { label: 'Google Fonts', url: 'https://fonts.google.com/' },
  { label: '思源黑体', url: 'https://github.com/adobe-fonts/source-han-sans' },
  { label: '思源宋体', url: 'https://github.com/adobe-fonts/source-han-serif' },
];

function CustomFontImport({ p }: { p: ReturnType<typeof usePlayerSettings> }) {
  const [err, setErr] = useState('');
  const [downloading, setDownloading] = useState('');
  const [fontMsg, setFontMsg] = useState('');
  // 一键下载安装：fetch 官方直链转 File，走现有 importCustomFont
  // 导入注册（与手动导入同一条路）。失败原样报原因，不假装装好。
  const installOpenFont = async (id: string) => {
    const entry = OPEN_FONT_DOWNLOADS.find((f) => f.id === id);
    if (!entry || downloading) return;
    if (p.customFonts.some((f) => f.name === entry.filename.replace(/\.[^.]+$/, ''))) {
      setFontMsg(`${entry.label}已经导入过了，在字体下拉的「自定义导入」里选它即可。`);
      return;
    }
    setDownloading(id); setErr(''); setFontMsg(`正在下载${entry.label}（${entry.sizeLabel}），下完自动导入…`);
    try {
      const file = await downloadOpenFont(entry);
      await p.importCustomFont(file);
      setFontMsg(`${entry.label}已下载并导入，在字体下拉的「自定义导入」里选它即可。`);
    } catch (ex) {
      setFontMsg('');
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally { setDownloading(''); }
  };
  const openDownload = async (url: string) => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_font_download', { url });
    } catch {
      // 非 Tauri 环境（浏览器预览）走新标签页；真机 invoke 失败也兜底试一次。
      if (!window.open(url, '_blank', 'noopener')) {
        setErr('打开浏览器失败，请手动复制链接：' + url);
      }
    }
  };
  return (
    <>
      <div className="setting-row">
        <label>导入字体</label>
        <input
          type="file"
          accept=".ttf,.otf,.woff,.woff2,.ttc"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setErr('');
            p.importCustomFont(f).catch((ex) => setErr(ex instanceof Error ? ex.message : String(ex)));
          }}
        />
        <span>ttf/otf/woff/woff2/ttc，上限 50MB，存数据目录</span>
      </div>
      <div className="setting-row backup-row">
        <label>一键安装</label>
        {OPEN_FONT_DOWNLOADS.map((f) => (
          <button
            key={f.id} className="btn sm ghost" disabled={!!downloading}
            title={`${f.label}（${f.license}，${f.sizeLabel}），点一下下载并自动导入`}
            onClick={() => void installOpenFont(f.id)}
          >
            {downloading === f.id ? `下载${f.label}中…` : `下载安装${f.label}`}
          </button>
        ))}
        <span>开源字体（SIL OFL），下完自动导入注册</span>
      </div>
      <div className="setting-row">
        <label>字体下载</label>
        {FONT_DOWNLOADS.map((d) => (
          <button key={d.url} className="btn sm ghost" onClick={() => void openDownload(d.url)}>
            {d.label}
          </button>
        ))}
        <span>一键下载失败时，点官网链接用浏览器下载后在上面手动导入</span>
      </div>
      {fontMsg && <p className="hint backup-msg">{fontMsg}</p>}
      {err && <p className="hint">{err}</p>}
      {p.customFonts.map((f) => (
        <div className="setting-row" key={f.id}>
          <label>自定义字体</label>
          <span>{f.name}</span>
          <button className="btn" onClick={() => { void p.deleteCustomFont(f.id).catch(() => undefined); }}>删除</button>
        </div>
      ))}
    </>
  );
}

export const SettingsView = memo(function SettingsView() {
  const p = usePlayerSettings(); // 不随歌词/进度重渲染，布局稳定
  const [autoUpdate, setAutoUpdate] = useState(() => autoUpdateEnabled(localStorage));
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateResult | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [downloadDirErr, setDownloadDirErr] = useState('');
  const [cache, setCache] = useState<CacheStatus | null>(null);
  const [cacheDismissed, setCacheDismissed] = useState(false);
  const [cacheCleaning, setCacheCleaning] = useState(false);
  const [cacheMsg, setCacheMsg] = useState('');
  const [msg, setMsg] = useState('');
  const [monitors, setMonitors] = useState<MonitorInfoLike[]>([]);
  const refreshMonitors = () => {
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        setMonitors(await invoke<MonitorInfoLike[]>('list_monitors'));
      } catch { setMonitors([]); }
    })();
  };
  useEffect(refreshMonitors, []);
  const [qualities, setQualities] = useState<{ value: string; label: string; vip?: boolean }[]>([]);
  const [allQualities, setAllQualities] = useState<{ value: string; label: string; vip?: boolean }[]>([]);

  const refresh = () => {
    void api.settings().then(setSettings).catch(() => undefined);
    void api.cacheStatus().then(setCache).catch(() => undefined);
    // 下拉列全档位表（all）：之前只列 available，实测登录态 available
    // 只有 lossless，songinfo v2 接通后能出的 standard 被藏起来了，
    // 用户在界面上根本选不到。当前保存的档位即使不在列表里也保留
    // 为一个选项，避免下拉显示空白。
    void api.qualities().then((q) => { setQualities(q.all); setAllQualities(q.all); }).catch(() => undefined);
  };
  useEffect(refresh, []);

  // 已删假档位 low/higher 先映射到真实档位，不让保留逻辑加回来。
  const currentQuality = normalizeQuality(settings.quality || 'auto');
  const qualityOptions = qualities.some((q) => q.value === currentQuality) || currentQuality === 'auto'
    ? qualities
    : [...qualities, allQualities.find((q) => q.value === currentQuality) ?? { value: currentQuality, label: currentQuality }];

  const save = async (patch: Record<string, string>) => {
    const normalizedPatch = patch.quality
      ? { ...patch, quality: normalizeQuality(patch.quality) }
      : patch;
    try {
      await api.saveSettings(normalizedPatch);
      setSettings((s) => ({ ...s, ...normalizedPatch }));
      setMsg('已保存');
      setTimeout(() => setMsg(''), 2000);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存失败');
    }
  };

  // 一键清理旧缓存（583）：按最久没播顺序删，直到体积与数量
  // 都降到上限 70% 以下；删不动的（正播着被占用等）计数报明。
  const cleanOldCache = async () => {
    if (!cache || cacheCleaning) return;
    setCacheCleaning(true); setCacheMsg('');
    try {
      const { items } = await api.cacheList();
      const oldest = [...items].sort((a, b) =>
        (a.last_played_at || a.downloaded_at) - (b.last_played_at || b.downloaded_at));
      let bytes = cache.bytes;
      let count = cache.count;
      const byteTarget = cache.max_bytes > 0 ? cache.max_bytes * 0.7 : 0;
      const countTarget = cache.max_count > 0 ? cache.max_count * 0.7 : 0;
      let deleted = 0;
      let failed = 0;
      for (const item of oldest) {
        if (bytes <= byteTarget && count <= countTarget) break;
        try {
          await api.deleteCacheItem(item.hash);
          bytes -= item.size; count--; deleted++;
        } catch { failed++; }
      }
      setCacheMsg(deleted === 0 && failed === 0
        ? '没有可清理的旧缓存。'
        : `已清理最久没播的 ${deleted} 首旧缓存${failed ? `，${failed} 首删不动（可能正播着）` : ''}。`);
      refresh();
    } catch (e) {
      setCacheMsg(e instanceof Error ? e.message : '清理旧缓存失败');
    } finally { setCacheCleaning(false); }
  };
  const cacheCap = cache ? cacheCapacity(cache) : null;

  return (
    <div className="view">
      <h1>设置</h1>
      <section className="setting-block">
        <h2>主题</h2>
        <div className="setting-row">
          <label>主界面主题</label>
          {APP_THEMES.map((t) => (
            <button key={t.value} className={`btn sm ${p.appTheme === t.value ? '' : 'ghost'}`}
              onClick={() => p.setAppTheme(t.value)}>{t.label}</button>
          ))}
        </div>
        <div className="setting-row">
          <label>自定义背景</label>
          <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              void api.uploadThemeBackground(f)
                .then((r) => { p.refreshAppThemeBg(r.type, r.name); setMsg('背景已更新'); })
                .catch((err) => setMsg(err instanceof Error ? err.message : '上传失败'));
              e.target.value = '';
            }} />
        </div>
        <div className="setting-row">
          <label>背景暗遮罩</label>
          <input type="range" min={0} max={80} step={5} value={p.appThemeBgShade}
            onChange={(e) => p.setAppThemeBgShade(Number(e.target.value))} />
          <span className="hint">{p.appThemeBgShade}%</span>
        </div>
        <p className="hint">
          上传图片或视频作主界面背景（上限 200MB），太亮看不清字就调大暗遮罩{p.appThemeBgName ? `，当前：${p.appThemeBgName}` : ''}。
        </p>
      </section>
      <section className="setting-block">
        <h2>全屏歌词背景</h2>
        <div className="setting-row">
          <label>自定义背景</label>
          <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void p.uploadFullscreenBg(f)
                .then(() => setMsg('全屏背景已更新'))
                .catch((err) => setMsg(err instanceof Error ? err.message : '上传失败'));
            }} />
          {p.fullscreenBgType && (
            <button className="btn sm ghost" onClick={() => p.setFullscreenBgEnabled(!p.fullscreenBgEnabled)}>
              {p.fullscreenBgEnabled ? '已开启，点击关闭' : '已关闭，点击开启'}
            </button>
          )}
          {p.fullscreenBgType && (
            <button className="btn sm ghost" onClick={() => { void p.clearFullscreenBg().then(() => setMsg('全屏背景已清除')).catch(() => setMsg('清除失败')); }}>
              清除
            </button>
          )}
        </div>
        <p className="hint">
          上传图片或视频作全屏歌词背景（上限 200MB，与主界面背景分开），开启后替代版式背景，装饰和歌词仍在上面{p.fullscreenBgName ? `，当前：${p.fullscreenBgName}` : ''}。
        </p>
        <div className="setting-row">
          <label>封面背景（{FS_LAYOUTS.find((l) => l.id === p.fullscreenLayout)?.label ?? p.fullscreenLayout}）</label>
          <button className="btn" onClick={() => p.setCoverBg(p.fullscreenLayout, !p.coverBgOn(p.fullscreenLayout))}>
            {p.coverBgOn(p.fullscreenLayout) ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          每个版式各一份开关，这里切换的是当前版式（全屏「背景」菜单里也能切）。开启时用当前歌曲封面高清压暗作背景，关闭后用原版式背景。自定义背景开启时以自定义背景为准。
        </p>
      </section>
      <section className="setting-block">
        <h2>歌曲记忆</h2>
        <div className="setting-row">
          <label>歌曲记忆</label>
          <button
            className="btn"
            onClick={() => p.setSongMemory(!p.songMemory)}
          >
            {p.songMemory ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          每首歌单独记住版式、装饰、背景、颜色等设置，下次播这首自动套用，没记过的用全局设置。
        </p>
        <div className="setting-row">
          <label>全局模式</label>
          <button
            className="btn"
            onClick={() => p.setGlobalMode(!p.globalMode)}
          >
            {p.globalMode ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后所有歌都用当前这套版式、装饰和背景，不再按每首歌的记忆切换，关掉恢复按歌套用。
        </p>
        <div className="setting-row">
          <label>新歌自动推荐版式</label>
          <button
            className="btn"
            onClick={() => p.setAutoRecommendLayout(!p.autoRecommendLayout)}
          >
            {p.autoRecommendLayout ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          第一次播的歌按曲风自动选版式并记进歌曲记忆，你手动改过就以手动为准，需要歌曲记忆开启。
        </p>
        <SongMemoryManage />
      </section>
      <SearchHistoryBackup />
      <section className="setting-block">
        <h2>音质</h2>
        <Dropdown value={currentQuality} ariaLabel="音质"
          options={[
            { value: 'auto', label: '自动（VIP 优先）' },
            ...qualityOptions.map((q) => ({ value: q.value, label: qualityLabel(q.value), badge: q.vip ? 'VIP' : undefined })),
          ]}
          onChange={(val) => void save({ quality: val })} />
        <p className="hint">拿不到所选音质会自动降档，实际音质看播放条。</p>
        <div className="setting-row">
          <label>弱网自动降音质</label>
          <button className="btn" onClick={() => p.setQualityNetworkAuto(!p.qualityNetworkAuto)}>
            {p.qualityNetworkAuto ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">弱网自动降档只影响当前这首。</p>
      </section>
      <section className="setting-block">
        <h2>重启恢复</h2>
        <div className="setting-row">
          <label>恢复上次播放</label>
          <button
            className="btn"
            onClick={() => void save(settings.restore_playback === '0'
              ? { restore_playback: '1' }
              : { restore_playback: '0', playback_state: '' })}
          >
            {settings.restore_playback === '0' ? '已关闭，点击开启' : '已开启，点击关闭'}
          </button>
        </div>
        <p className="hint">
          打开应用时恢复上次的队列、歌曲和进度，暂停等你按播放，不自动出声。
        </p>
      </section>
      <section className="setting-block">
        <h2>已播缓存</h2>
        {cache && cacheCap && (
          <>
            <p className="hint">
              已缓存 {cache.count} 首 / {formatBytes(cache.bytes)}，上限 {cache.max_count} 首 / {formatBytes(cache.max_bytes)}
              <br />目录：{cache.dir}
            </p>
            <div
              className={`cache-capacity cache-capacity-${cacheCap.level}`}
              role="progressbar"
              aria-valuenow={Math.round(cacheCap.ratio * 100)}
              aria-valuemin={0} aria-valuemax={100}
              aria-label="缓存容量"
            >
              <div className="cache-capacity-fill" style={{ width: `${Math.min(100, cacheCap.ratio * 100)}%` }} />
              <span className="cache-capacity-text">{Math.round(cacheCap.ratio * 100)}%</span>
            </div>
            {cacheCap.level !== 'ok' && !cacheDismissed && (
              <div className="glass-alert-card cache-full-card" role="alert">
                <div className="glass-alert-title">
                  {cacheCap.level === 'full' ? '缓存已满' : '缓存接近满了'}
                </div>
                <p className="glass-alert-body">
                  已用 {formatBytes(cache.bytes)} / {formatBytes(cache.max_bytes)}（{cache.count}/{cache.max_count} 首）。
                  满了之后新歌会按最久没播的顺序自动淘汰旧缓存；也可以现在一键清理旧缓存，降到上限 70% 以下。
                </p>
                <div className="glass-alert-actions">
                  <button className="btn sm" disabled={cacheCleaning} onClick={() => void cleanOldCache()}>
                    {cacheCleaning ? '清理中…' : '一键清理旧缓存'}
                  </button>
                  <button className="btn sm ghost" disabled={cacheCleaning} onClick={() => setCacheDismissed(true)}>
                    稍后
                  </button>
                </div>
              </div>
            )}
            {cacheMsg && <p className="hint backup-msg">{cacheMsg}</p>}
          </>
        )}
        <div className="setting-row">
          <label>数量上限（首）</label>
          <input
            type="number" min={0} max={500} value={settings.cache_max_count || '50'}
            onChange={(e) => void save({ cache_max_count: e.target.value })}
          />
        </div>
        <div className="setting-row">
          <label>体积上限（GB）</label>
          <input
            type="number" min={0} max={50} step={0.5}
            value={settings.cache_max_bytes ? String(Math.round(Number(settings.cache_max_bytes) / (1 << 30) * 10) / 10) : '2'}
            onChange={(e) => void save({ cache_max_bytes: String(Math.round(Number(e.target.value) * (1 << 30))) })}
          />
        </div>
        <p className="hint">超出上限先删最久没播的，已缓存的歌断网也能听。</p>
        <button className="btn danger" onClick={() => { void api.clearCache().then(refresh); }}>清空缓存</button>
      </section>
      <section className="setting-block">
        <h2>下载与播放</h2>
        <div className="setting-row">
          <label>下载目录</label>
          <span className="setting-path">{settings.download_dir || settings.download_dir_default || '数据目录下的 downloads 文件夹'}</span>
          <button
            className="btn sm"
            onClick={() => {
              void (async () => {
                try {
                  const { invoke } = await import('@tauri-apps/api/core');
                  const picked = await invoke<string | null>('pick_download_dir');
                  if (picked) await save({ download_dir: picked });
                } catch (ex) {
                  setDownloadDirErr(ex instanceof Error ? ex.message : String(ex));
                }
              })();
            }}
          >
            选择文件夹
          </button>
          {settings.download_dir && (
            <button className="btn sm ghost" onClick={() => void save({ download_dir: '' })}>
              恢复默认
            </button>
          )}
        </div>
        <p className="hint">
          点歌曲后面的 ⬇ 就下载到这里，默认是 {settings.download_dir_default || '数据目录下的 downloads 文件夹'}，选完立即保存。
        </p>
        {downloadDirErr && <p className="hint">{downloadDirErr}</p>}
        <div className="setting-row">
          <label>淡入淡出</label>
          <input
            type="range" min={0} max={10} step={0.5}
            value={p.crossfadeSeconds}
            onChange={(e) => p.setCrossfadeSeconds(parseFloat(e.target.value) || 0)}
          />
          <span>{p.crossfadeSeconds} 秒</span>
        </div>
        <p className="hint">切歌时两首歌交叉淡化的秒数，0 为关闭（直接切）。</p>
        <div className="setting-row">
          <label>迷你播放器</label>
          <button
            className="btn"
            onClick={() => void p.setMiniPlayer(!p.miniPlayer)}
          >
            {p.miniPlayer ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">置顶小窗遥控播放（封面/切歌/进度/音量），播放栏「迷你」按钮也可开关；展开按钮回主窗。</p>
      </section>
      <section className="setting-block">
        <h2>全屏歌词</h2>
        <div className="setting-row">
          <label>正文颜色</label>
          <input type="color" value={p.fullscreenLyricStyle.color}
            onChange={(e) => p.setFullscreenLyricStyle({ color: e.target.value })} />
          <span>{p.fullscreenLyricStyle.color}{p.fullscreenLyricStyle.colorCustom ? '（自定义）' : '（版式默认）'}</span>
        </div>
        <div className="setting-row">
          <label>高亮颜色</label>
          <input type="color" value={p.fullscreenLyricStyle.highlightColor}
            onChange={(e) => p.setFullscreenLyricStyle({ highlightColor: e.target.value })} />
          <span>{p.fullscreenLyricStyle.highlightColor}{p.fullscreenLyricStyle.highlightCustom ? '（自定义）' : '（版式默认）'}</span>
        </div>
        <div className="setting-row">
          <label>字体</label>
          <LyricFontSelect value={p.fullscreenLyricStyle.font} customFonts={p.customFonts}
            onChange={(font) => p.setFullscreenLyricStyle({ font })} />
        </div>
        <CustomFontImport p={p} />
        <div className="setting-row">
          <label>字间距</label>
          <input type="range" min={DL_LETTER_SPACING_MIN} max={DL_LETTER_SPACING_MAX} step={1}
            value={p.fullscreenLyricStyle.letterSpacing}
            onChange={(e) => p.setFullscreenLyricStyle({ letterSpacing: Number(e.target.value) })} />
          <span>{(p.fullscreenLyricStyle.letterSpacing / 100).toFixed(2)}em</span>
        </div>
        <div className="setting-row">
          <label>歌词翻译</label>
          <button className="btn" onClick={() => p.setFullscreenLyricTranslation(!p.fullscreenLyricTranslation)}>
            {p.fullscreenLyricTranslation ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <div className="setting-row">
          <label>译文字号</label>
          <input type="range" min={TRANSLATION_FONT_MIN} max={TRANSLATION_FONT_MAX} step={1}
            value={p.fullscreenLyricTranslationFontSize}
            onChange={(e) => p.setFullscreenLyricTranslationFontSize(parseInt(e.target.value, 10))} />
          <span>{p.fullscreenLyricTranslationFontSize}px</span>
        </div>
        <div className="setting-row">
          <label>歌词字号</label>
          <input type="range" min={FS_FONT_SCALE_MIN} max={FS_FONT_SCALE_MAX} step={5}
            value={p.fullscreenLyricFontScale}
            onChange={(e) => p.setFullscreenLyricFontScale(parseInt(e.target.value, 10))} />
          <span>{p.fullscreenLyricFontScale}%</span>
        </div>
        <div className="setting-row">
          <label>罗马音</label>
          <button className="btn" onClick={() => p.setFullscreenLyricRoma(!p.fullscreenLyricRoma)}>
            {p.fullscreenLyricRoma ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <div className="setting-row">
          <label>滚轮动作</label>
          <Dropdown value={p.fullscreenWheelAction} ariaLabel="滚轮动作"
            options={FS_WHEEL_ACTIONS.map((a) => ({ value: a.id, label: a.label }))}
            onChange={(val) => p.setFullscreenWheelAction(val as FsWheelAction)} />
        </div>
        <p className="hint">
          选全屏页滚轮是切句还是调音量，菜单打开时滚轮照常滚菜单。
        </p>
        <div className="setting-row">
          <label>合唱模式</label>
          <button className="btn" onClick={() => p.setDuetMode(!p.duetMode)}>
            {p.duetMode ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后对唱歌词按声部分两种颜色显示，合唱句用两色混合。
        </p>
        <p className="hint">
          全屏的字体、颜色、字号、字间距和翻译与桌面歌词分开设置，互不影响。
        </p>
      </section>
      <section className="setting-block">
        <h2>多屏歌词</h2>
        <div className="setting-row">
          <label>多屏歌词</label>
          <button
            className="btn"
            disabled={p.multiLyricPending}
            onClick={() => void p.setMultiLyric(!p.multiLyric)}
          >
            {p.multiLyricPending ? '处理中…' : p.multiLyric ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <div className="setting-row">
          <label>显示屏幕</label>
          <Dropdown value={p.multiMonitorIndex} ariaLabel="显示屏幕"
            options={[
              { value: -1, label: '自动（第二块屏）' },
              ...monitors.map((m) => ({
                value: m.index,
                label: `屏幕 ${m.index + 1}${m.name ? ` · ${m.name}` : ''} · ${m.width}×${m.height}${m.primary ? '（主屏）' : ''}`,
              })),
            ]}
            onChange={(val) => p.setMultiMonitorIndex(val)} />
          <button className="btn sm ghost" onClick={refreshMonitors}>刷新屏幕列表</button>
        </div>
        <p className="hint">
          在选的屏幕上全屏显示歌词、跟主窗口同步播放，只有一块屏时会盖住主窗口，关掉即可回来。{monitors.length === 0 ? '当前读不到显示器列表。' : ''}
        </p>
      </section>
      <section className="setting-block">
        <h2>桌面歌词</h2>
        <div className="setting-row">
          <label>桌面歌词</label>
          <button
            className="btn"
            disabled={p.desktopLyricPending}
            onClick={() => void p.setDesktopLyric(!p.desktopLyric)}
          >
            {p.desktopLyricPending ? '处理中…' : p.desktopLyric ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          透明歌词条贴在桌面上逐字高亮，可拖动，悬停出现工具条，主窗口收起也继续显示。
        </p>
        <div className="setting-row">
          <label>同步全屏配色</label>
          <button
            className="btn"
            onClick={() => p.setDlSyncFsColor(!p.dlSyncFsColor)}
          >
            {p.dlSyncFsColor ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后桌面歌词颜色跟随全屏，手动改桌面颜色会自动关掉同步。
        </p>
        <div className="setting-row">
          <label>歌词翻译</label>
          <button className="btn" onClick={() => p.setDesktopLyricTranslation(!p.desktopLyricTranslation)}>
            {p.desktopLyricTranslation ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <div className="setting-row">
          <label>罗马音</label>
          <button className="btn" onClick={() => p.setDesktopLyricRoma(!p.desktopLyricRoma)}>
            {p.desktopLyricRoma ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <div className="setting-row">
          <label>多行模式</label>
          <button className="btn" onClick={() => p.setDesktopLyricStyle({ multiLine: !p.desktopLyricStyle.multiLine })}>
            {p.desktopLyricStyle.multiLine ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">开启后桌面歌词同时显示上一句、当前句、下一句（当前句最亮，前后句小字淡显）；翻译/罗马音照常。默认关。</p>
        <div className="setting-row">
          <label>颜色加深</label>
          <input
            type="range" min={0} max={100} step={1}
            value={p.desktopLyricStyle.colorDeepenLevel}
            aria-label="颜色加深深度"
            onChange={(e) => p.setDesktopLyricStyle({ colorDeepenLevel: Number(e.target.value) })}
          />
          <span>{p.desktopLyricStyle.colorDeepenLevel}%</span>
        </div>
        <p className="hint">歌词太淡就拉大，越大颜色越浓，默认 0 是关。</p>
        <div className="setting-row">
          <label>样式</label>
          <Dropdown value={p.desktopLyricStyle.variant} ariaLabel="桌面歌词样式"
            options={DL_VARIANTS.map((x) => ({ value: x.id, label: x.label }))}
            onChange={(val) => p.setDesktopLyricStyle({ variant: val as typeof p.desktopLyricStyle.variant })} />
        </div>
        <div className="setting-row">
          <label>字角标</label>
          <Dropdown value={p.desktopLyricStyle.badge} ariaLabel="字角标"
            options={DL_BADGES.map((x) => ({ value: x.id, label: x.label }))}
            onChange={(val) => p.setDesktopLyricStyle({ badge: val as typeof p.desktopLyricStyle.badge })} />
        </div>
        <p className="hint">
          字角标是唱到的字右上角的小装饰，可选跟随样式、无或具体角标。
        </p>
        <div className="setting-row">
          <label>歌词动画</label>
          <Dropdown value={p.lyricAnim} ariaLabel="歌词动画"
            options={LYRIC_ANIM_STYLES.map((a) => ({ value: a.id, label: a.label }))}
            onChange={(val) => p.setLyricAnim(val as LyricAnimStyle)} />
        </div>
        <p className="hint">
          桌面和全屏共用这套逐字动画，自带动画的版式不叠加。
        </p>
        <div className="setting-row">
          <label>字体</label>
          <LyricFontSelect value={p.desktopLyricStyle.font} customFonts={p.customFonts}
            onChange={(font) => p.setDesktopLyricStyle({ font })} />
        </div>
        <div className="setting-row">
          <label>字号</label>
          <input
            type="range" min={DL_FONT_SIZE_MIN} max={DL_FONT_SIZE_MAX} step={1}
            value={p.desktopLyricStyle.fontSize}
            onChange={(e) => p.setDesktopLyricStyle({ fontSize: Number(e.target.value) })}
          />
          <span>{p.desktopLyricStyle.fontSize}px</span>
        </div>
        <div className="setting-row">
          <label>字间距</label>
          <input
            type="range" min={DL_LETTER_SPACING_MIN} max={DL_LETTER_SPACING_MAX} step={1}
            value={p.desktopLyricStyle.letterSpacing}
            onChange={(e) => p.setDesktopLyricStyle({ letterSpacing: Number(e.target.value) })}
          />
          <span>{(p.desktopLyricStyle.letterSpacing / 100).toFixed(2)}em</span>
        </div>
        <div className="setting-row">
          <label>正文颜色</label>
          <input
            type="color"
            value={dlDisplayColors(p.desktopLyricStyle).body}
            onChange={(e) => p.setDesktopLyricStyle({ color: e.target.value })}
          />
          <button
            className={`dl-swatch ${!dlCustomColors(p.desktopLyricStyle).body ? 'selected' : ''}`}
            title={`样式默认 ${DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].body}`}
            style={{ background: DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].body }}
            onClick={() => p.setDesktopLyricStyle({ color: DL_DEFAULT_STYLE.color, colorCustom: false })}
          />
          {DL_COLOR_SWATCHES.filter((c) => c !== DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].body).map((c) => (
            <button
              key={c}
              className={`dl-swatch ${dlCustomColors(p.desktopLyricStyle).body && p.desktopLyricStyle.color === c ? 'selected' : ''}`}
              title={c}
              style={{ background: c }}
              onClick={() => p.setDesktopLyricStyle({ color: c })}
            />
          ))}
          <span>{dlDisplayColors(p.desktopLyricStyle).body}{dlCustomColors(p.desktopLyricStyle).body ? '（自定义）' : '（样式默认）'}</span>
        </div>
        <div className="setting-row">
          <label>高亮颜色</label>
          <input
            type="color"
            value={dlDisplayColors(p.desktopLyricStyle).highlight}
            onChange={(e) => p.setDesktopLyricStyle({ highlightColor: e.target.value })}
          />
          <button
            className={`dl-swatch ${!dlCustomColors(p.desktopLyricStyle).highlight ? 'selected' : ''}`}
            title={`样式默认 ${DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].highlight}`}
            style={{ background: DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].highlight }}
            onClick={() => p.setDesktopLyricStyle({ highlightColor: DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].highlight, highlightCustom: false })}
          />
          {DL_HIGHLIGHT_SWATCHES.filter((c) => c !== DL_VARIANT_DEFAULT_COLORS[p.desktopLyricStyle.variant].highlight).map((c) => (
            <button
              key={c}
              className={`dl-swatch ${dlCustomColors(p.desktopLyricStyle).highlight && p.desktopLyricStyle.highlightColor === c ? 'selected' : ''}`}
              title={c}
              style={{ background: c }}
              onClick={() => p.setDesktopLyricStyle({ highlightColor: c })}
            />
          ))}
          <span>{dlDisplayColors(p.desktopLyricStyle).highlight}{dlCustomColors(p.desktopLyricStyle).highlight ? '（自定义）' : '（样式默认）'}</span>
        </div>
        <div className="setting-row">
          <label>预设色卡</label>
          {DL_PRESET_CARDS.map((card) => (
            <button
              key={card.name}
              className={`dl-preset-card ${dlCustomColors(p.desktopLyricStyle).body && dlCustomColors(p.desktopLyricStyle).highlight && p.desktopLyricStyle.color === card.body && p.desktopLyricStyle.highlightColor === card.highlight ? 'selected' : ''}`}
              title={`${card.name} 正文 ${card.body} · 高亮 ${card.highlight}`}
              onClick={() => p.setDesktopLyricStyle({ color: card.body, highlightColor: card.highlight })}
            >
              <span className="dl-preset-card-dots">
                <span style={{ background: card.body }} />
                <span style={{ background: card.highlight }} />
              </span>
              {card.name}
            </button>
          ))}
        </div>
        <div className="setting-row">
          <label>背景透明度</label>
          <input
            type="range" min={0} max={100} step={1}
            value={p.desktopLyricStyle.opacity}
            onChange={(e) => p.setDesktopLyricStyle({ opacity: Number(e.target.value) })}
          />
          <span>{p.desktopLyricStyle.opacity}%</span>
        </div>
        <p className="hint">
          样式、字体、字号、字间距、颜色和透明度改完立即生效，工具条里调的与这里同步。
        </p>
        <div className="setting-row">
          <label>锁定桌面歌词</label>
          <button
            className="btn"
            onClick={() => void p.setDesktopLyricLocked(!p.desktopLyricLocked)}
          >
            {p.desktopLyricLocked ? '已锁定，点击解锁' : '未锁定，点击锁定'}
          </button>
        </div>
        <p className="hint">
          锁定后鼠标穿透、不挡桌面操作，解锁在这里或托盘菜单。
        </p>
        <div className="setting-row">
          <label>强制覆盖所有窗口</label>
          <button
            className="btn"
            onClick={() => void p.setForceTopmost(!p.forceTopmost)}
          >
            {p.forceTopmost ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后迷你播放器和桌面歌词尽量盖在所有窗口之上，独占全屏游戏仍可能盖过它。
        </p>
      </section>
      <section className="setting-block">
        <h2>全局快捷键</h2>
        <ShortcutSettings />
        <p className="hint">
          窗口在前时：空格播放/暂停，←/→切歌，↑/↓调音量，全屏时 L/Shift+L 换版式，输入框打字时不触发；全屏/桌面歌词的全局快捷键在上面改绑。
        </p>
      </section>
      <section className="setting-block">
        <h2>均衡器</h2>
        <div className="eq-presets">
          {EQ_PRESETS.map((preset) => (
            <button
              key={preset.value}
              className={`chip ${p.eqPreset === preset.value ? 'active' : ''}`}
              onClick={() => p.setEqualizer(preset.value, presetGains(preset.value))}
            >
              {preset.label}
            </button>
          ))}
          {p.eqPreset === 'custom' && <span className="chip active">自定义</span>}
        </div>
        <div className="eq-sliders">
          {EQ_FREQUENCIES.map((freq, i) => (
            <div className="eq-band" key={freq}>
              <span className="eq-gain">{p.eqGains[i] > 0 ? `+${p.eqGains[i]}` : p.eqGains[i]} dB</span>
              <input
                type="range"
                min={EQ_MIN_DB}
                max={EQ_MAX_DB}
                step={1}
                value={p.eqGains[i]}
                aria-label={`${freq} Hz`}
                onChange={(e) => {
                  const gains = [...p.eqGains];
                  gains[i] = Number(e.target.value);
                  p.setEqualizer('custom', gains);
                }}
              />
              <span className="eq-freq">{freq >= 1000 ? `${freq / 1000}k` : freq} Hz</span>
            </div>
          ))}
        </div>
        <p className="hint">
          选预设或手动拉滑杆立即生效，歌曲记忆开时按歌记，平直等于关闭。
        </p>
      </section>
      <ModsLanSection />
      <section className="setting-block">
        <h2>无障碍与注音</h2>
        <div className="setting-row">
          <label>减少动画</label>
          <button className="btn" onClick={() => p.setReduceMotion(!p.reduceMotion)}>
            {p.reduceMotion ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后关掉装饰和逐字动画，歌词进度照常显示。
        </p>
        <div className="setting-row">
          <label>歌词字号档位</label>
          {FONT_SIZE_TIERS.map((tier) => (
            <button
              key={tier.id}
              className={`btn sm ${fontSizeTierForScale(p.fullscreenLyricFontScale) === tier.id ? '' : 'ghost'}`}
              onClick={() => p.setFullscreenLyricFontScale(tier.scale)}
            >
              {tier.label} {tier.scale}%
            </button>
          ))}
          <span>当前 {p.fullscreenLyricFontScale}%</span>
        </div>
        <p className="hint">
          全屏歌词字号快捷档位，与上面「全屏歌词」里的字号滑杆同一设置，
          滑杆可细调 60–160%。
        </p>
        <div className="setting-row">
          <label>拼音注音</label>
          <button className="btn" onClick={() => p.setFullscreenPinyin(!p.fullscreenPinyin)}>
            {p.fullscreenPinyin ? '已开启，点击关闭' : '已关闭，点击开启'}
          </button>
        </div>
        <p className="hint">
          开启后全屏歌词汉字上方标拼音，查不到的字不标，多音字取最常见读音。
        </p>
      </section>
      <section className="setting-block">
        <h2>锁屏与系统媒体</h2>
        <p className="hint">{LOCK_SCREEN_NOTE}</p>
      </section>
      <section className="setting-block">
        <h2>音量与上手引导</h2>
        <div className="setting-row">
          <label>当前输出设备</label>
          <span>{p.audioOutputLabel}</span>
        </div>
        <p className="hint">
          音量按输出设备分别记忆：插耳机、切扬声器/蓝牙时自动恢复那台设备
          上次的音量，声音始终跟系统默认设备走。若系统不给设备名（标签为空），
          统一按「默认输出设备」记一份，换设备不会分开——这是拿不到设备名时的限制。
        </p>
        <div className="setting-row">
          <label>新用户三步上手</label>
          <button
            className="btn"
            onClick={() => {
              void api.saveSettings({ [ONBOARDING_SETTING_KEY]: '' })
                .catch(() => undefined)
                .finally(() => window.dispatchEvent(new Event(ONBOARDING_EVENT)));
            }}
          >
            重新看三步上手
          </button>
        </div>
        <p className="hint">
          首次启动的三步引导（登录平台/选版式装饰/快捷键）可随时跳过，
          跳过后不再自动弹；想重看点这里。
        </p>
      </section>
      <section className="setting-block">
        <h2>免责声明</h2>
        <details>
          <summary>点开看完整免责声明（首次打开已点同意）</summary>
          <div className="hint">
            {DISCLAIMER_PARAGRAPHS.map((text) => <p key={text.slice(0, 4)}>{text}</p>)}
          </div>
        </details>
      </section>
      <section className="setting-block">
        <h2>关于与更新</h2>
        <div className="setting-row">
          <label>检查更新</label>
          <button className="btn" disabled={updateChecking} onClick={() => {
            setUpdateChecking(true); setUpdateResult(null);
            void checkForUpdate().then(setUpdateResult).finally(() => setUpdateChecking(false));
          }}>{updateChecking ? '检查中…' : '检查更新'}</button>
          {updateResult?.kind === 'update' && (
            <button className="btn" onClick={() => { if (!window.open(updateResult.info.downloadUrl, '_blank', 'noopener')) setMsg('打开下载页失败，手动去 GitHub 的 Lyrova 发布页下载。'); }}>
              下载新版安装包
            </button>
          )}
        </div>
        {updateResult && (
          <p className="hint">{updateResult.kind === 'error' ? updateResult.message
            : updateResult.kind === 'update'
              ? (updateResult.reason === 'version'
                ? `有新版本 v${updateResult.info.version}（当前 v${CURRENT_VERSION}），点「下载新版安装包」下载后覆盖安装即可，设置和登录不丢。`
                : `v${updateResult.info.version} 安装包已更新（修 bug 覆盖发布，当前 v${CURRENT_VERSION}），点「下载新版安装包」下载后覆盖安装即可，设置和登录不丢。`)
              : `已是最新版 v${CURRENT_VERSION}。`}</p>
        )}
        <div className="setting-row">
          <label>自动检查更新</label>
          <button className="btn" onClick={() => {
            const next = !autoUpdate; setAutoUpdate(next);
            try { localStorage.setItem(AUTO_UPDATE_KEY, next ? 'on' : 'off'); } catch { /* 存不了只影响开关记忆 */ }
          }}>{autoUpdate ? '已开启，点击关闭' : '已关闭，点击开启'}</button>
        </div>
        <p className="hint">
          自动检查开启时每天最多查一次，有新版只提示不自动下载。
        </p>
        <p className="hint">
          Lyrova，音源为各平台非官方接口、随时可能失效，登录、历史、收藏和缓存都存在本机。
        </p>
      </section>
      {msg && <p className="hint">{msg}</p>}
    </div>
  );
});

// ---- 本地歌单 ----
// 智能封面（队列第 1 批）：本地歌单没有自己的封面，用前
// 四首歌的封面拼 2×2；只有一张就整格显示，零张显 ♪ 占位，
// 2–3 张缺的格子用 ♪ 占位补齐。urls 已是 sidecar 代理地址。
function LocalPlaylistCover({ urls }: { urls: string[] }) {
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const visible = urls.filter((u) => !failed.has(u));
  if (visible.length === 0) {
    return <span className="lp-cover lp-cover-ph" aria-hidden="true">♪</span>;
  }
  if (visible.length === 1) {
    return (
      <span className="lp-cover" aria-hidden="true">
        <img src={visible[0]} alt="" loading="lazy" onError={() => setFailed(new Set([visible[0]]))} />
      </span>
    );
  }
  const cells = [...visible.slice(0, 4)];
  while (cells.length < 4) cells.push('');
  return (
    <span className="lp-cover lp-cover-grid" aria-hidden="true">
      {cells.map((u, i) => (u
        ? <img key={i} src={u} alt="" loading="lazy" onError={() => setFailed((prev) => new Set(prev).add(u))} />
        : <span key={i} className="lp-cover-cell-ph">♪</span>))}
    </span>
  );
}


// ---- 歌单去重 / 失效检测（队列第 3 批）----
// 去重：同歌名+歌手+时长（或同 id）判重，保留第一份，
// 其余可逐组/一键清理。失效检测：逐首取链探活，并发 3、
// 批间间隔限速，可取消；网络/超时判「未知」不建议删，
// 取链失败（无版权/下架）判「失效」可清理；本地歌不探。
function PlaylistTools({ songs, onRemoveSongs }: {
  songs: Song[];
  onRemoveSongs: (songs: Song[]) => Promise<void>;
}) {
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[] | null>(null);
  const [probe, setProbe] = useState<{
    running: boolean;
    done: number;
    total: number;
    results: { song: Song; verdict: ProbeVerdict; message: string }[];
  } | null>(null);
  const probeCancelRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const runDedupe = () => {
    setMsg('');
    setDupGroups(findDuplicates(songs));
  };

  // 去重清理防误删：后端按 hash 删，若重复份与保留份
  // 同 id（主键保证实际不会发生），删重复会连保留份
  // 一起删，这里先把保留份 id 剔出清理名单。
  const cleanDuplicates = (targets: Song[], label: string) => {
    const keepIds = new Set((dupGroups ?? []).map((g) => g.keep.id));
    void cleanSongs(targets.filter((t) => !keepIds.has(t.id)), label);
  };

  const cleanSongs = async (targets: Song[], label: string) => {
    if (busy || targets.length === 0) return;
    const ok = await askConfirm({
      title: '从歌单移除',
      message: `${label}共 ${targets.length} 首，确定从歌单移除？歌曲本身不受影响。`,
      confirmText: '移除',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await onRemoveSongs(targets);
      setMsg(`已移除 ${targets.length} 首。`);
      setDupGroups(null);
      setProbe(null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '清理失败');
    } finally {
      setBusy(false);
    }
  };

  const runProbe = async () => {
    if (probe?.running) return;
    probeCancelRef.current = false;
    setMsg('');
    const targets = songs;
    setProbe({ running: true, done: 0, total: targets.length, results: [] });
    const results: { song: Song; verdict: ProbeVerdict; message: string }[] = [];
    for (const batch of probeBatches(targets)) {
      if (probeCancelRef.current) break;
      await Promise.all(batch.map(async (song) => {
        if (isLocalSong(song)) {
          results.push({ song, verdict: 'local', message: '本地歌曲，不探活' });
          return;
        }
        try {
          await api.songUrl(song, 'standard');
          results.push({ song, verdict: 'ok', message: '取链正常' });
        } catch (e) {
          const message = e instanceof Error ? e.message : '取链失败';
          results.push({ song, verdict: classifyProbeError(message), message });
        }
      }));
      setProbe({
        running: true, done: results.length, total: targets.length,
        results: [...results],
      });
      // 限速：批间停一停，不打爆平台接口。
      await new Promise((r) => setTimeout(r, PROBE_BATCH_DELAY_MS));
    }
    setProbe({
      running: false, done: results.length, total: targets.length,
      results: [...results],
    });
    if (probeCancelRef.current) setMsg('失效检测已取消，下面是已检测部分的结果。');
  };

  const dead = probe?.results.filter((r) => r.verdict === 'dead') ?? [];
  const unknown = probe?.results.filter((r) => r.verdict === 'unknown') ?? [];
  const okCount = probe?.results.filter((r) => r.verdict === 'ok' || r.verdict === 'local').length ?? 0;
  const dupCount = dupGroups?.reduce((n, g) => n + g.duplicates.length, 0) ?? 0;

  return (
    <div className="playlist-tools">
      <div className="history-actions">
        <button className="btn ghost" disabled={busy || songs.length === 0} onClick={runDedupe}>
          去重检测
        </button>
        <button
          className="btn ghost"
          disabled={busy || songs.length === 0 || probe?.running}
          onClick={() => void runProbe()}
        >
          {probe?.running ? `失效检测中 ${probe.done}/${probe.total}…` : '失效检测'}
        </button>
        {probe?.running && (
          <button className="btn ghost" onClick={() => { probeCancelRef.current = true; }}>
            取消检测
          </button>
        )}
      </div>
      {msg && <p className="hint">{msg}</p>}
      {dupGroups !== null && (
        <div className="playlist-tools-panel">
          {dupGroups.length === 0
            ? <p className="hint">没有重复歌曲（按同歌名+歌手+时长判定）。</p>
            : (
              <>
                <p className="hint">
                  找到 {dupGroups.length} 组重复、共 {dupCount} 首多余（每组保留第一份）：
                </p>
                {dupGroups.map((g) => (
                  <div key={g.key} className="playlist-tools-row">
                    <span>
                      《{g.keep.name}》{g.keep.artist ? ` · ${g.keep.artist}` : ''}
                      {g.keep.duration ? ` · ${formatDuration(g.keep.duration)}` : ''}
                      {' '}× {g.duplicates.length + 1}
                    </span>
                    <button
                      className="btn ghost sm" disabled={busy}
                      onClick={() => cleanDuplicates(g.duplicates, `移除《${g.keep.name}》的重复`)}
                    >
                      移除重复 {g.duplicates.length} 首
                    </button>
                  </div>
                ))}
                <button
                  className="btn" disabled={busy}
                  onClick={() => cleanDuplicates(
                    dupGroups.flatMap((g) => g.duplicates), '一键清理全部重复')}
                >
                  一键清理全部重复（{dupCount} 首）
                </button>
              </>
            )}
        </div>
      )}
      {probe && !probe.running && (
        <div className="playlist-tools-panel">
          <p className="hint">
            检测完成 {probe.done}/{probe.total}：正常 {okCount} 首、
            失效 {dead.length} 首、未知 {unknown.length} 首
            （未知多为网络/超时，不建议据此删歌）。
          </p>
          {dead.map((r, i) => (
            <div key={`dead-${r.song.id}-${i}`} className="playlist-tools-row">
              <span>《{r.song.name}》{r.song.artist ? ` · ${r.song.artist}` : ''} — {r.message}</span>
              <button
                className="btn ghost sm" disabled={busy}
                onClick={() => void cleanSongs([r.song], `移除失效歌曲《${r.song.name}》`)}
              >
                移除
              </button>
            </div>
          ))}
          {unknown.map((r, i) => (
            <div key={`unknown-${r.song.id}-${i}`} className="playlist-tools-row">
              <span>《{r.song.name}》{r.song.artist ? ` · ${r.song.artist}` : ''} — 未知：{r.message}</span>
            </div>
          ))}
          {dead.length > 0 && (
            <button
              className="btn" disabled={busy}
              onClick={() => void cleanSongs(dead.map((r) => r.song), '一键清理全部失效歌曲')}
            >
              一键清理全部失效（{dead.length} 首）
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function LocalPlaylistsView({ go }: { go: (v: View) => void }) {
  const p = usePlayer();
  const disliked = useDisliked();
  const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<LocalPlaylist | null>(null);
  const [items, setItems] = useState<Song[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [renameName, setRenameName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importLists, setImportLists] = useState<Record<string, Playlist[]>>({});
  const [importErrors, setImportErrors] = useState<Record<string, string>>({});
  const [importMsg, setImportMsg] = useState('');
  const [importTarget, setImportTarget] = useState(''); // ''=新建，否则合并进已有本地歌单 id
  // 智能封面：歌单 id -> 前四首歌封面的代理地址（2×2 拼图）。
  const [covers, setCovers] = useState<Record<string, string[]>>({});
  const [coverPickOpen, setCoverPickOpen] = useState(false);
  const [coverPick, setCoverPick] = useState<string[]>([]);

  const loadList = async () => {
    const list = await api.localPlaylists();
    setPlaylists(list);
    // 并行取每个歌单的歌曲算封面；单个失败只影响它自己
    // 的封面（显占位），不拖垮列表。
    void Promise.all(list.map(async (pl) => {
      try {
        const items = await api.localPlaylistItems(pl.id);
        const urls = await Promise.all(
          pickPlaylistCovers(items, 4, parsePlaylistCoverSelection(
            typeof localStorage !== 'undefined' ? localStorage.getItem(playlistCoverSelectionKey(pl.id)) : null,
          )).map((c) => api.coverUrl(c)),
        );
        return [pl.id, urls] as const;
      } catch {
        return [pl.id, []] as const;
      }
    })).then((entries) => setCovers(Object.fromEntries(entries)));
  };

  useEffect(() => {
    void loadList()
      .catch((e) => setError(e instanceof Error ? e.message : '本地歌单加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const run = async (fn: () => Promise<void>, failMsg: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : failMsg);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const create = () => {
    const name = newName.trim();
    if (!name || busy) return;
    void run(async () => {
      await api.createLocalPlaylist(name);
      setNewName('');
      await loadList();
    }, '新建歌单失败').then((ok) => { if (ok) setCreateOpen(false); });
  };

  const rename = (pl: LocalPlaylist) => {
    const name = renameName.trim();
    if (!name) return;
    void run(async () => {
      await api.renameLocalPlaylist(pl.id, name);
      setEditingId('');
      if (selected?.id === pl.id) setSelected({ ...selected, name });
      await loadList();
    }, '改名失败');
  };

  const removePlaylist = async (pl: LocalPlaylist) => {
    const ok = await askConfirm({
      title: '删除本地歌单',
      message: `删除本地歌单「${pl.name}」？歌单里的歌本身不受影响。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    void run(async () => {
      await api.deleteLocalPlaylist(pl.id);
      if (selected?.id === pl.id) { setSelected(null); setItems([]); }
      await loadList();
    }, '删除歌单失败');
  };

  const open = (pl: LocalPlaylist) => {
    setSelected(pl);
    setCoverPickOpen(false);
    setCoverPick(parsePlaylistCoverSelection(
      typeof localStorage !== 'undefined' ? localStorage.getItem(playlistCoverSelectionKey(pl.id)) : null,
    ));
    setItems([]);
    setItemsLoading(true);
    setError('');
    void api.localPlaylistItems(pl.id)
      .then(setItems)
      .catch((e) => setError(e instanceof Error ? e.message : '歌单歌曲加载失败'))
      .finally(() => setItemsLoading(false));
  };

  const removeItem = (song: Song) => {
    if (!selected) return;
    void run(async () => {
      await api.removeLocalPlaylistItem(selected.id, song.id);
      setItems((list) => list.filter((x) => x.id !== song.id));
      void loadList().catch(() => undefined);
    }, '移除歌曲失败');
  };

  // 去重/失效清理批量移除：同 id 多份只调一次接口
  // （后端按 hash 删，重复份一并没了）；逐首串行删，
  // 失败抛给工具面板明说，不静默吞。
  const removeItemsBatch = async (targets: Song[]) => {
    if (!selected) return;
    const ids = [...new Set(targets.map((s) => s.id))];
    for (const id of ids) {
      await api.removeLocalPlaylistItem(selected.id, id);
    }
    setItems((list) => list.filter((x) => !ids.includes(x.id)));
    void loadList().catch(() => undefined);
  };

  const openImport = () => {
    setImportOpen((v) => !v);
    setImportMsg('');
    if (importOpen) return;
    const secs = [{ platform: 'kugou', name: '酷狗' }, { platform: 'kugou-lite', name: '酷狗概念版' }, ...PLATFORM_PLAYLIST_SECTIONS];
    for (const sec of secs) {
      void (async () => {
        if (sec.platform === 'apple') {
          try {
            const pls = await applePlaylists();
            setImportLists((prev) => ({ ...prev, apple: pls }));
            return;
          } catch {
            const r = await api.platformPlaylists('apple', 1, 50);
            setImportLists((prev) => ({ ...prev, apple: r.playlists }));
            return;
          }
        }
        const all: Playlist[] = [];
        const seen = new Set<string>();
        for (let page = 1; page <= 20; page++) {
          const r = sec.platform === 'kugou' || sec.platform === 'kugou-lite'
            ? await api.userPlaylists(page, 50, sec.platform === 'kugou-lite' ? 'lite' : 'app')
            : await api.platformPlaylists(sec.platform, page, 50);
          let added = 0;
          for (const pl of r.playlists) {
            if (!seen.has(pl.id)) { seen.add(pl.id); all.push(pl); added++; }
          }
          if (r.playlists.length < 50 || added === 0) break;
        }
        setImportLists((prev) => ({ ...prev, [sec.platform]: all }));
      })().catch((e) => setImportErrors((prev) => ({
        ...prev, [sec.platform]: e instanceof Error ? e.message : '取歌单失败',
      })));
    }
  };

  const doImport = (platform: string, pl: Playlist) => {
    void run(async () => {
      // Apple 网页登录歌曲经伴侣窗取，随导入请求进 sidecar。
      const songs = platform === 'apple'
        ? await applePlaylistSongs(pl.id).catch(() => undefined)
        : undefined;
      const r = await api.importLocalPlaylist(platform, pl.id, pl.name, importTarget || undefined, songs);
      setImportMsg(`${r.merged ? '已合并进' : '已导入'}「${r.name}」新增 ${r.added} 首${r.duplicates ? `，重复跳过 ${r.duplicates} 首` : ''}${r.skipped ? `，无标识跳过 ${r.skipped} 首` : ''}`);
      await loadList();
    }, '导入失败');
  };

  const visibleItems = filterDislikedSongs(items, disliked);
  if (selected) {
    return (
      <div className="view">
        <button className="btn ghost" onClick={() => { setSelected(null); setItems([]); }}>← 返回</button>
        <h1>{selected.name}</h1>
        {error && <p className="error">{error}</p>}
        {itemsLoading && <p className="hint">加载中…</p>}
        {!itemsLoading && items.length === 0 && !error && (
          <p className="hint">这个歌单还是空的。点任意歌曲后面的「＋」，选这个歌单就能加进来。</p>
        )}
        {items.length > 0 && (
          <PlaylistTools songs={items} onRemoveSongs={removeItemsBatch} />
        )}
        {items.length > 0 && (
          <div>
            <button className="btn ghost sm" onClick={() => setCoverPickOpen((v) => !v)}>
              {coverPickOpen ? '收起拼图选歌' : `拼图封面选四首（已选 ${coverPick.length}/4）`}
            </button>
            {coverPickOpen && (
              <div>
                <p className="hint">最多选四首拼成 2×2 封面，不选就自动用前四首有封面的歌。</p>
                {items.filter((x) => x.cover).map((x) => (
                  <label key={x.id} className="setting-row">
                    <input
                      type="checkbox"
                      checked={coverPick.includes(x.id)}
                      disabled={!coverPick.includes(x.id) && coverPick.length >= 4}
                      onChange={() => {
                        const next = togglePlaylistCoverSelection(coverPick, x.id);
                        setCoverPick(next);
                        try { localStorage.setItem(playlistCoverSelectionKey(selected.id), JSON.stringify(next)); } catch { /* 存不了只影响拼图 */ }
                        void loadList().catch(() => undefined);
                      }}
                    />
                    <span>{coverPick.includes(x.id) ? `${coverPick.indexOf(x.id) + 1}. ` : ''}{x.name} · {x.artist}</span>
                  </label>
                ))}
                {coverPick.length > 0 && (
                  <button className="btn ghost sm" onClick={() => {
                    setCoverPick([]);
                    try { localStorage.removeItem(playlistCoverSelectionKey(selected.id)); } catch { /* 忽略 */ }
                    void loadList().catch(() => undefined);
                  }}>恢复自动拼图</button>
                )}
              </div>
            )}
          </div>
        )}
        {visibleItems.map((s, i) => (
          <SongRow
            key={s.id + i} song={s} index={i} queue={visibleItems}
            onArtist={(song) => goArtist(go, song)}
            onSimilar={(song) => goSimilar(go, song)}
            onRemove={removeItem}
          />
        ))}
        {visibleItems.length > 0 && (
          <button className="btn" onClick={() => void p.playSong(visibleItems[0], visibleItems)}>播放全部</button>
        )}
      </div>
    );
  }

  return (
    <div className="view">
      <h1>本地歌单</h1>
      <p className="hint">只存在这台电脑，不同步到任何平台账号。点任意歌曲后面的「＋」就能加进来。</p>
      <div className="search-box">
        <button className="btn" type="button" onClick={() => { setError(''); setCreateOpen(true); }}>新建歌单</button>
        <button className="btn ghost" type="button" onClick={openImport}>导入</button>
      </div>
      {createOpen && (
        <div className="modal-backdrop confirm-backdrop" onClick={() => { if (!busy) setCreateOpen(false); }}>
          <form
            className="glass-alert-card confirm-card create-playlist-card"
            role="dialog"
            aria-modal="true"
            aria-label="新建歌单"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); create(); }}
            onKeyDown={(e) => { if (e.key === 'Escape' && !busy) setCreateOpen(false); }}
          >
            <div className="confirm-head">
              <span className="confirm-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="8.6" />
                  <path d="M4.6 7.7a8.6 8.6 0 0 1 3.8-3.5" stroke="#efa9ba" />
                  <path d="M14.8 7.6a5.1 5.1 0 1 1-6.9 6.2" opacity=".55" />
                  <circle cx="12" cy="12" r="1.9" />
                </svg>
              </span>
              <div className="confirm-copy">
                <div className="glass-alert-title confirm-title">新建歌单</div>
                <p className="glass-alert-body confirm-message">只存在这台电脑，不同步到任何平台账号。</p>
              </div>
            </div>
            <label className="create-playlist-label" htmlFor="create-playlist-name">歌单名</label>
            <input
              id="create-playlist-name"
              className="create-playlist-input"
              value={newName}
              autoFocus
              maxLength={60}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="新歌单名…"
            />
            {error && <p className="error create-playlist-error">{error}</p>}
            <div className="glass-alert-actions confirm-actions">
              <button className="btn ghost" type="button" disabled={busy} onClick={() => setCreateOpen(false)}>取消</button>
              <button className="btn" type="submit" disabled={busy || !newName.trim()}>{busy ? '创建中…' : '创建'}</button>
            </div>
          </form>
        </div>
      )}
      {importMsg && <p className="hint">{importMsg}</p>}
      {importOpen && (
        <div>
          <p className="hint">把已登录平台（酷狗/概念版/网易云/QQ音乐/汽水/Spotify/Apple Music）的歌单导入成本地歌单，播放时优先用原平台、取不到再补播。</p>
          <label className="hint">导入到：
            <Dropdown value={importTarget} ariaLabel="导入到"
              options={[
                { value: '', label: '新建本地歌单' },
                ...playlists.map((pl) => ({ value: pl.id, label: `合并进「${pl.name}」` })),
              ]}
              onChange={setImportTarget} />
          </label>
          {[{ platform: 'kugou', name: '酷狗' }, { platform: 'kugou-lite', name: '酷狗概念版' }, ...PLATFORM_PLAYLIST_SECTIONS].map((sec) => (
            <div key={sec.platform}>
              <h2>{sec.name}歌单</h2>
              {importErrors[sec.platform] && <p className="error">{importErrors[sec.platform]}</p>}
              {!importErrors[sec.platform] && (importLists[sec.platform]?.length ?? 0) === 0 && (
                <p className="hint">暂无歌单或加载中…（未登录先去登录）</p>
              )}
              {(importLists[sec.platform] || []).map((pl) => (
                <div key={pl.id} className="song-row">
                  <span className="song-idx">▤</span>
                  <div className="song-main">
                    <span className="song-name">{pl.name}</span>
                    <span className="song-artist">{pl.track_count !== undefined ? `${pl.track_count} 首` : ''}</span>
                  </div>
                  <button className="btn sm" disabled={busy} onClick={() => doImport(sec.platform, pl)}>导入</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {loading && <p className="hint">加载中…</p>}
      {!loading && playlists.length === 0 && !error && <p className="hint">还没有本地歌单。点「新建歌单」建一个，再点歌曲后面的「＋」加进来。</p>}
      {playlists.map((pl) => (
        <div key={pl.id} className="song-row" onClick={() => open(pl)}>
          <LocalPlaylistCover urls={covers[pl.id] ?? []} />
          <div className="song-main">
            {editingId === pl.id ? (
              <input
                className="rename-input"
                value={renameName}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') rename(pl); }}
              />
            ) : (
              <span className="song-name">{pl.name}</span>
            )}
            <span className="song-artist">
              {pl.track_count !== undefined ? `${pl.track_count} 首` : ''}
            </span>
          </div>
          {editingId === pl.id ? (
            <>
              <button className="btn sm" disabled={busy || !renameName.trim()}
                onClick={(e) => { e.stopPropagation(); rename(pl); }}>保存</button>
              <button className="btn ghost sm"
                onClick={(e) => { e.stopPropagation(); setEditingId(''); }}>取消</button>
            </>
          ) : (
            <>
              <button className="btn ghost sm"
                onClick={(e) => { e.stopPropagation(); setEditingId(pl.id); setRenameName(pl.name); }}>
                改名
              </button>
              <button className="btn ghost sm" disabled={busy}
                onClick={(e) => { e.stopPropagation(); removePlaylist(pl); }}>
                删除
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

// ---- 每日推荐 ----
export function DailyView({ go }: { go: (v: View) => void }) {
  const p = usePlayer();
  const disliked = useDisliked();
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  // 标过不感兴趣的歌/歌手不再出现（本地黑名单过滤）。
  const visible = filterRecommended(songs, disliked);
  const dislike = (song: Song) => {
    markDisliked(song);
    p.removeFromQueue(song.id);
    setMsg(`已移除「${song.name}」，后续推荐减少同歌手。`);
  };

  useEffect(() => {
    void api.dailyRecommend()
      .then(setSongs)
      .catch((e) => setError(e instanceof Error ? e.message : '每日推荐加载失败'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="view">
      <h1>每日推荐</h1>
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {msg && <p className="hint">{msg}</p>}
      {!loading && visible.length === 0 && !error && (
        <p className="hint">今天没拉到推荐（可能要先登录酷狗），稍后再来。</p>
      )}
      {visible.map((s, i) => (
        <SongRow key={s.id + i} song={s} index={i} queue={visible}
          onArtist={(song) => goArtist(go, song)}
          onSimilar={(song) => goSimilar(go, song)}
          onDislike={dislike} />
      ))}
      {visible.length > 0 && (
        <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>
      )}
    </div>
  );
}

// ---- 相似歌曲 ----
export function SimilarView({ view, go, onBack }: {
  view: Extract<View, { name: 'similar' }>; go: (v: View) => void; onBack: () => void;
}) {
  const p = usePlayer();
  const disliked = useDisliked();
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const visible = filterRecommended(songs, disliked);

  useEffect(() => {
    if (!view.albumAudioId) { setLoading(false); return; }
    setLoading(true);
    setError('');
    void api.similarSongs(view.albumAudioId)
      .then(setSongs)
      .catch((e) => setError(e instanceof Error ? e.message : '相似歌曲加载失败'))
      .finally(() => setLoading(false));
  }, [view.albumAudioId]);

  return (
    <div className="view">
      <button className="btn ghost" onClick={onBack}>← 返回</button>
      <h1>与「{view.title}」相似</h1>
      {!view.albumAudioId && (
        <p className="error">
          这首歌没有 album_audio_id 种子，找不了相似（收藏/历史/缓存里回填的歌常缺这个字段，
          从搜索或歌单里点这首歌再试）。
        </p>
      )}
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {view.albumAudioId && !loading && songs.length === 0 && !error && (
        <p className="hint">没找到相似歌曲。</p>
      )}
      {visible.map((s, i) => (
        <SongRow key={s.id + i} song={s} index={i} queue={visible}
          onArtist={(song) => goArtist(go, song)}
          onSimilar={(song) => goSimilar(go, song)} />
      ))}
      {visible.length > 0 && (
        <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>
      )}
    </div>
  );
}

// ---- 私人 FM ----
// 无限连播：队列剩 <=4 首自动续拉下一批入队（appendQueue
// 不打断当前歌，入队时裁历史防队列无限涨）。去重只挡当前/
// 待播/最近播过，更早的歌可循环回来（旧逻辑拿全部历史
// 去重，接口回重复歌就断）。续拉失败/没新歌退避重试；
// 实在拉不到且播到队列尾，循环最早一批旧歌兜底不断播
// （睡眠定时/单曲循环/列表循环时不兜底，尊重原规则）。
// 组件在 App 里常驻挂载（切走只隐藏、重启恢复 FM 队列
// 没进过 FM 页也能续拉），首批列表等第一次打开页面才拉。
export function FmView({ go, active }: { go: (v: View) => void; active: boolean }) {
  const p = usePlayer();
  const disliked = useDisliked();
  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [garbageBusy, setGarbageBusy] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [fmStyle, setFmStyle] = useState<FmStyle>(() => parseFmStyle(
    typeof localStorage !== 'undefined' ? localStorage.getItem(FM_STYLE_STORAGE_KEY) : null));
  const fmStyleRef = useRef(fmStyle);
  fmStyleRef.current = fmStyle;
  const historyRef = useRef<{ at: number; songs: Song[] }>({ at: 0, songs: [] });
  const fetchingRef = useRef(false);
  const attemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);
  // 已播/已入队记忆（持久化 2000 键）：去重不只看当前队列，
  // 重启/换一批也不再把刚播过的歌推回来打转。
  const seenRef = useRef<string[] | null>(null);
  if (seenRef.current === null) {
    seenRef.current = parseFmSeen(
      typeof localStorage !== 'undefined' ? localStorage.getItem(FM_SEEN_STORAGE_KEY) : null);
  }
  const rememberFm = (list: Song[]) => {
    if (list.length === 0) return;
    seenRef.current = mergeFmSeen(seenRef.current || [], list);
    try { localStorage.setItem(FM_SEEN_STORAGE_KEY, JSON.stringify(seenRef.current)); } catch { /* 存不了只影响去重记忆 */ }
  };
  // 续拉回来时核对还是不是 FM 队列（中途切去别的歌单，
  // 别把 FM 歌塞进人家队列）。
  const playerRef = useRef(p);
  playerRef.current = p;

  const loadFmHistory = async (): Promise<Song[]> => {
    if (Date.now() - historyRef.current.at < 5 * 60_000) return historyRef.current.songs;
    try {
      const r = await api.history(200);
      const songs = r.items.map((x) => ({ ...x, id: x.id || x.hash }));
      historyRef.current = { at: Date.now(), songs };
      return songs;
    } catch { return historyRef.current.songs; }
  };

  const fmBody = (action: string, remain: number, seed?: Song | null, mode = 'normal') => ({
    action,
    remain,
    hash: seed ? seed.id : (p.current?.id || ''),
    songid: seed ? songIdOf(seed) : (p.current ? songIdOf(p.current) : ''),
    playtime: seed && seed.id !== p.current?.id
      ? Math.floor(seed.duration || 0)
      : Math.floor(p.currentTime || 0),
    mode,
  });

  // 扩池拉歌：真机每批只回 5 首，旧四批最多 20 首凑不满
  // 24 首目标。按风格打 6-10 批、模式起点轮换，先攒候选
  // 池再按熟悉/尝鲜/混合挑，不再每批先到先得。批与批
  // 并行打（首批单独拿种子、其余每波 4 批，种子轮换），
  // 旧串行逐批 await 要等 5-8 个接口往返，换一批明显慢。
  const fetchFmExpanded = async (
    queue: Song[], index: number, seed: Song | null, style = fmStyleRef.current,
  ): Promise<{ fresh: Song[]; returned: Song[] }> => {
    const history = await loadFmHistory();
    const maxBatches = fmFetchBatches(style);
    const modeOffset = Math.floor(Math.random() * FM_MODES.length);
    const pickFrom = (returned: Song[]) => filterRecommended(
      selectFmByStyle(returned, queue, index, seenRef.current || [], history, style),
      getDislikedCache());
    const { returned, lastError } = await fetchFmPool<Song>({
      maxBatches,
      initialSeed: seed,
      fetchBatch: (i, curSeed) => api.fm(fmBody(
        i === 0 && !curSeed ? 'login' : 'play', 0, curSeed,
        FM_MODES[(modeOffset + i) % FM_MODES.length])),
      pickCount: (list) => pickFrom(list).length,
    });
    const fresh = pickFrom(returned);
    if (fresh.length === 0 && returned.length === 0 && lastError) throw lastError;
    return { fresh, returned };
  };

  const loadInitial = async (style = fmStyleRef.current) => {
    loadedRef.current = true;
    setLoading(true);
    setError('');
    try {
      const { fresh, returned } = await fetchFmExpanded(songs, 0, null, style);
      const list = fresh.length > 0 ? fresh
        : filterRecommended(pickFmFallback(returned, songs, 0, seenRef.current || [], FM_TARGET_FRESH), getDislikedCache());
      // 只显示不入队不记已播：旧逻辑换一批就把整批记成
      // 已播，池子被自己烧小、回炉总挑回同一批。
      setSongs(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : '私人 FM 加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (active && !loadedRef.current) void loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
  }, []);

  const playAll = (list: Song[]) => {
    if (list.length === 0) return;
    attemptRef.current = 0;
    setMsg('');
    rememberFm(list);
    void p.playSong(list[0], list, { source: 'fm' });
  };

  const remaining = p.queue.length - 1 - p.index;
  const fmActive = p.queueSource === 'fm' && !!p.current;
  // FM 在播时列表直接跟队列走（当前+待播），续拉自动出现；
  // 旧逻辑停在首批列表，看着像一直那一批歌。
  const visible = filterRecommended(fmActive ? p.queue.slice(p.index) : songs, disliked);

  // 换一批：在播时列表跟队列走，只 setSongs 界面看不见
  // （captain 实报点了没反应）——必须把待播整批换掉，
  // 当前歌不动；没在播才走首批列表刷新。
  const refreshBatch = async () => {
    if (loading) { return; }
    if (!fmActive) { void loadInitial(); return; }
    setLoading(true);
    setError('');
    setMsg('正在换一批…');
    try {
      const { fresh: expanded, returned } = await fetchFmExpanded(p.queue, p.index, p.current);
      if (playerRef.current.queueSource !== 'fm') return;
      const fresh = expanded.length > 0 ? expanded
        : filterRecommended(
          pickFmFallback(returned, p.queue, p.index, seenRef.current || [], FM_TARGET_FRESH),
          getDislikedCache());
      if (fresh.length === 0) {
        setMsg('没拉到新歌，待播先不变，再点换一批重试。');
        return;
      }
      attemptRef.current = 0;
      rememberFm(fresh);
      p.replaceUpcomingQueue(fresh);
      setMsg(`已换一批 ${fresh.length} 首，当前歌播完接新批。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '换一批失败');
    } finally {
      setLoading(false);
    }
  };

  const scheduleRetry = (why: string) => {
    const delay = fmRetryDelayMs(attemptRef.current);
    attemptRef.current += 1;
    setMsg(`${why}，${Math.round(delay / 1000)} 秒后自动重试（播到尾会循环旧歌不断播）。`);
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => setRetryTick((t) => t + 1), delay);
  };

  // 当前播到的记进已播记忆（手动点播/重启恢复的也算）。
  useEffect(() => {
    if (fmActive && p.current) rememberFm([p.current]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fmActive, p.current?.id]);

  // 自动续拉：FM 在播且队列剩余 <=4，失败退避重试不放弃。
  useEffect(() => {
    if (!fmActive || remaining > FM_REFILL_REMAINING || fetchingRef.current) return;
    // 暂停时不后台打接口重试；例外是已播到尾停住且之前
    // 续拉失败过（单首 FM 等），拉到新歌要能自动接上。
    const stoppedAtEnd = !p.playing && !p.loading && remaining === 0
      && p.duration > 0 && p.currentTime >= p.duration - 1.5 && attemptRef.current > 0;
    if (!p.playing && !p.loading && !stoppedAtEnd) return;
    fetchingRef.current = true;
    const queueAtFetch = p.queue;
    const indexAtFetch = p.index;
    void fetchFmExpanded(queueAtFetch, indexAtFetch, playerRef.current.current)
      .then(({ fresh: expanded, returned }) => {
        if (playerRef.current.queueSource !== 'fm') return;
        // 全新歌拉不到就挑最久没播的回炉，不立刻循环刚播的。
        const fresh = expanded.length > 0 ? expanded
          : filterRecommended(
            pickFmFallback(returned, queueAtFetch, indexAtFetch, seenRef.current || []),
            getDislikedCache());
        if (fresh.length === 0) {
          scheduleRetry('FM 没拉到新歌');
          return;
        }
        attemptRef.current = 0;
        rememberFm(fresh);
        const cur = playerRef.current;
        if (!cur.playing && !cur.loading && cur.index === cur.queue.length - 1
          && cur.duration > 0 && cur.currentTime >= cur.duration - 1.5
          && cur.sleep.mode === 'off' && cur.repeat === 'off') {
          // 已播到尾停住才拉到新歌：直接接上播，不用手动点。
          const base = cur.queue.slice(Math.max(0, cur.index - FM_HISTORY_KEEP));
          void p.playSong(fresh[0], [...base, ...fresh], { source: 'fm', index: base.length });
        } else {
          p.appendQueue(fresh, FM_HISTORY_KEEP);
        }
        setMsg(`已续拉 ${fresh.length} 首进队列，无限连播中。`);
      })
      .catch((e) => {
        if (playerRef.current.queueSource !== 'fm') return;
        scheduleRetry(`FM 续拉失败：${e instanceof Error ? e.message : '未知错误'}`);
      })
      .finally(() => { fetchingRef.current = false; });
    // fmBody/songs/p 随渲染变，这里只在队列位置/重试时判断。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fmActive, remaining, p.current?.id, p.playing, p.loading, retryTick]);

  // 兜底不断播：续拉拉不到、队列播到尾且已停住时，循环
  // 最早一批旧歌接着播；续拉重试在后台继续，拉到新歌
  // 照常入队。睡眠定时开着/重复模式非 off 时不插手。
  useEffect(() => {
    if (!fmActive || remaining !== 0 || fetchingRef.current || attemptRef.current === 0) return;
    if (p.playing || p.loading) return;
    if (p.sleep.mode !== 'off' || p.repeat !== 'off') return;
    if (!p.duration || p.currentTime < p.duration - 1.5) return;
    const batch = filterRecommended(recycleFmBatch(p.queue, p.index), getDislikedCache());
    if (batch.length === 0) return;
    const base = p.queue.slice(Math.max(0, p.index - FM_HISTORY_KEEP));
    setMsg('FM 续拉暂未拉到新歌，先循环旧歌不断播，拉到新歌自动接上。');
    void p.playSong(batch[0], [...base, ...batch], { source: 'fm', index: base.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fmActive, remaining, p.playing, p.loading, p.index, p.queue, p.currentTime, p.duration, p.sleep.mode, p.repeat]);

  // 不喜欢：action garbage 上报当前歌，拉回的新歌直接换上播，
  // 队列里当前歌之前的历史保留。
  const garbage = async () => {
    if (garbageBusy || !p.current) return;
    const dislikedSong = p.current;
    // 本地黑名单先记：酷狗 garbage 上报之外，后续续拉也
    // 过滤这首歌/减少同歌手，不只靠服务端记性。
    markDisliked(dislikedSong);
    setGarbageBusy(true);
    setMsg('');
    try {
      const list = await api.fm(fmBody('garbage', Math.max(0, remaining)));
      const prefix = p.queue.slice(0, p.index + 1);
      const fresh0 = filterRecommended(
        selectFmByStyle(list, prefix, p.index, seenRef.current || [],
          await loadFmHistory(), fmStyleRef.current), getDislikedCache());
      const fresh = fresh0.length > 0 ? fresh0
        : filterRecommended(pickFmFallback(list, prefix, p.index, seenRef.current || []), getDislikedCache());
      if (fresh.length === 0) {
        setMsg('不喜欢已上报，但没拉到新歌，先切下一首。');
        void p.next();
        return;
      }
      attemptRef.current = 0;
      rememberFm(fresh);
      const curPos = songs.findIndex((s) => s.id === p.current?.id);
      setSongs(curPos >= 0 ? [...songs.slice(0, curPos + 1), ...fresh] : fresh);
      void p.playSong(fresh[0], [...prefix, ...fresh], { source: 'fm' });
    } catch (e) {
      // 上报失败也本地跳过这首（黑名单已记），不卡在不喜欢的歌上。
      p.removeFromQueue(dislikedSong.id);
      setMsg(`不喜欢上报失败，已本地移除并跳过：${e instanceof Error ? e.message : '未知错误'}`);
    } finally {
      setGarbageBusy(false);
    }
  };

  return (
    <div className="view">
      <div className="view-head-row">
        <h1>私人 FM</h1>
        <button className="btn ghost sm" disabled={loading} onClick={() => void refreshBatch()}>
          {loading ? '加载中…' : '换一批'}
        </button>
      </div>
      <div className="tabs" role="tablist" aria-label="私人 FM 风格">
        {FM_STYLES.map((x) => (
          <button key={x.id} role="tab" aria-selected={fmStyle === x.id}
            className={fmStyle === x.id ? 'active' : ''} disabled={loading}
            onClick={() => {
              setFmStyle(x.id); fmStyleRef.current = x.id;
              try { localStorage.setItem(FM_STYLE_STORAGE_KEY, x.id); } catch { /* 存不了只影响记忆 */ }
              if (!fmActive) void loadInitial(x.id);
            }}>{x.label}</button>
        ))}
      </div>
      <p className="hint">
        {FM_STYLES.find((x) => x.id === fmStyle)?.hint}，队列快播完自动续拉。
        {fmActive ? `当前队列还剩 ${Math.max(0, remaining)} 首，换风格从下一批续拉生效。` : '点播放全部或任意一首开始。'}
      </p>
      {error && (
        <p className="error">{error} <button className="btn ghost sm" onClick={() => void refreshBatch()}>重试</button></p>
      )}
      {msg && <p className="hint">{msg}</p>}
      {loading && visible.length === 0 && <p className="hint">加载中…</p>}
      {!loading && visible.length === 0 && !error && (
        <p className="hint">FM 没返回歌曲（可能要先登录酷狗），点换一批重试。</p>
      )}
      {visible.map((s, i) => (
        <SongRow
          key={s.id + i} song={s} index={i} queue={visible}
          onPlay={(song) => {
            attemptRef.current = 0;
            rememberFm(visible);
            void p.playSong(song, visible, { source: 'fm' });
          }}
          onArtist={(song) => goArtist(go, song)}
          onSimilar={(song) => goSimilar(go, song)}
          onDislike={(song) => {
            // 当前在播的走酷狗 garbage 上报+换歌；其余本地
            // 记黑名单并移出列表/队列。
            if (fmActive && p.current?.id === song.id) void garbage();
            else { markDisliked(song); p.removeFromQueue(song.id); setMsg(`已移除「${song.name}」，后续 FM 减少同歌手。`); }
          }}
        />
      ))}
      {visible.length > 0 && (
        <div className="view-head-row">
          <button className="btn" onClick={() => playAll(visible)}>播放全部</button>
          <button
            className="btn ghost"
            disabled={garbageBusy || !p.current}
            title={p.current ? `不喜欢「${p.current.name}」，换一首` : '先播一首再点'}
            onClick={() => void garbage()}
          >
            {garbageBusy ? '换歌中…' : '👎 不喜欢，换一首'}
          </button>
        </div>
      )}
    </div>
  );
}
