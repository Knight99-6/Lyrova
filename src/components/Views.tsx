import { memo, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { usePlayer, usePlayerSettings } from '../lib/player';
import { albumAudioId, formatBytes, formatDuration, songIdOf } from '../lib/types';
import ShortcutSettings from './ShortcutSettings';
import { AddToPlaylistButton, DownloadButton } from './SongActions';
import { EQ_FREQUENCIES, EQ_MAX_DB, EQ_MIN_DB, EQ_PRESETS, presetGains } from '../lib/equalizer';
import { normalizeQuality, qualityLabel } from '../lib/quality';
import { APP_THEMES } from '../lib/appTheme';
import { TRANSLATION_FONT_MAX, TRANSLATION_FONT_MIN } from '../lib/lyrics';
import { FS_FONT_SCALE_MAX, FS_FONT_SCALE_MIN } from '../lib/fullscreenLayout';
import { DL_COLOR_SWATCHES, DL_DEFAULT_STYLE, DL_FONTS, DL_FONT_SIZE_MAX, DL_FONT_SIZE_MIN, DL_HIGHLIGHT_SWATCHES, DL_LETTER_SPACING_MAX, DL_LETTER_SPACING_MIN, DL_VARIANTS, DL_VARIANT_DEFAULT_COLORS, dlCustomColors, dlDisplayColors } from '../lib/desktopLyricStyle';
import type { Artist, AuthStatus, CacheStatus, CachedItem, FavoriteItem, HistoryItem, LocalPlaylist, Playlist, Song, TopList } from '../lib/types';
import { DISCLAIMER_PARAGRAPHS } from '../lib/disclaimer';
import { filterDislikedSongs, filterRecommended } from '../lib/disliked';
import { getDislikedCache, markDisliked, useDisliked } from '../lib/dislikedStore';
import { FM_HISTORY_KEEP, FM_REFILL_REMAINING, fmRetryDelayMs, recycleFmBatch, selectFmFresh } from '../lib/fm';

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
      <span className="song-idx">{index !== undefined ? index + 1 : isCurrent && p.playing ? '▶' : '♪'}</span>
      <div className="song-main">
        <span className="song-name">{song.name}{song.is_vip ? <i className="vip-tag">VIP</i> : null}</span>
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
      <span className="song-dur">{formatDuration(song.duration)}</span>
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

  // 刷新只重拉推荐歌单（force 绕缓存），立即有反馈，
  // 成功报时间、失败留旧内容报错，不再像没点上。
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshNote('正在重新拉推荐歌单…');
    try {
      const res = await loadPart('playlists', true);
      const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setRefreshNote(res.errors?.length ? `刷新失败，显示上次内容（${t}）` : `已刷新 ${t}`);
    } catch (e) {
      setRefreshNote(`刷新失败：${e instanceof Error ? e.message : '未知错误'}，显示上次内容`);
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
          <span className={refreshing ? 'spin-icon' : ''}>⟳</span> {refreshing ? '刷新中…' : '刷新'}
        </button>
        {refreshNote && <span className="hint small">{refreshNote}</span>}
      </div>
      {partErrors.playlists && playlists.length > 0 && <p className="hint small">推荐歌单更新失败，显示上次内容。</p>}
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
    const load = view.name === 'playlist' && view.platform ? api.platformPlaylistSongs(view.platform, view.id)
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
      <h2>专辑</h2>
      {albums.length === 0 && !loading && <p className="hint">暂无专辑</p>}
      <div className="pl-grid">
        {albums.map((pl) => (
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
] as const;

export function MyView({ go, onLogin }: { go: (v: View) => void; onLogin: () => void }) {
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
        void (async () => {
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

  useEffect(refresh, []);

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
          酷狗 App 登录已被顶掉（多为手机端登录互踢或风控，不是自然过期）：高音质取链和云歌单暂时不可用，网页登录不受影响。重新扫码可恢复，但会反过来顶掉手机端，请自行决定。
          {' '}<button className="btn ghost sm" onClick={onLogin}>重新扫码</button>
        </p>
      )}
      {auth?.logged_in && auth.cookie_source === 'web' && (
        <p className="hint">
          当前仅网页登录，拿不到真实的我的歌单。用酷狗 App 扫码补上 App 登录字段后会自动导入。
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
      <p className="hint">B站/酷我/波点没有可用的用户歌单接口，暂不能导入歌单（补播不受影响）。</p>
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
  const p = usePlayer();
  const disliked = useDisliked();
  useEffect(() => {
    void api.history().then((r) => setItems(r.items)).finally(() => setLoading(false));
  }, []);
  const songs: Song[] = items.map((i) => ({ id: i.hash, name: i.name, artist: i.artist, album: i.album, cover: i.cover, duration: i.duration, source: i.source || 'kugou', extra: i.extra }));
  const visible = filterDislikedSongs(songs, disliked);
  const visibleItems = items.filter((i) => visible.some((s) => s.id === i.hash));
  return (
    <div className="view">
      <h1>播放历史</h1>
      {loading && <p className="hint">加载中…</p>}
      {error && <p className="error">{error}</p>}
      {!loading && items.length === 0 && <p className="hint">还没播过歌。</p>}
      {visible.length > 0 && (
        <div className="history-actions">
          <button className="btn" onClick={() => void p.playSong(visible[0], visible)}>播放全部</button>
          <button
            className="btn ghost"
            onClick={() => {
              void api.clearHistory()
                .then(() => setItems([]))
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
        听过的歌会自动缓存到本地，点这里的歌直接从本地播，断网也能听。
        {items.length > 0 && `共 ${items.length} 首 / ${formatBytes(totalBytes)}。`}
        想换个音质重新下载，先删掉这首的缓存再播。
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
      <p className="hint">导入本地音频文件或整个文件夹，拷进数据目录保存，之后点歌直接播。支持 mp3/flac/wav/ogg/m4a/aac/opus/wma。</p>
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
  return (
    <>
      <section className="setting-block">
        <h2>模组</h2>
        <p className="hint">模组放数据目录 mods/ 下（每个模组一个文件夹，含 mod.json，可带 mod.css/mod.js），启用后重启或刷新生效。只加载你自己放的模组，示例模组默认禁用。目录：{modsDir}</p>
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
          开启后同一局域网的手机/电脑打开下面地址（带配对码），能看当前播放并遥控上一首/播放暂停/下一首。关闭立即停监听。
          {lan?.enabled && <>地址：{lan.url}</>}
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
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <optgroup label="系统字体">
        {DL_FONTS.map((f) => (
          <option key={f.id} value={f.id}>{f.label}</option>
        ))}
      </optgroup>
      {customFonts.length > 0 && (
        <optgroup label="自定义导入">
          {customFonts.map((f) => (
            <option key={f.id} value={`custom:${f.id}`}>{f.name}</option>
          ))}
        </optgroup>
      )}
    </select>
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
      <div className="setting-row">
        <label>字体下载</label>
        {FONT_DOWNLOADS.map((d) => (
          <button key={d.url} className="btn sm ghost" onClick={() => void openDownload(d.url)}>
            {d.label}
          </button>
        ))}
        <span>下载字体文件后在上面导入</span>
      </div>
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
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [downloadDirErr, setDownloadDirErr] = useState('');
  const [cache, setCache] = useState<CacheStatus | null>(null);
  const [msg, setMsg] = useState('');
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
        <p className="hint">
          自定义上传图片或视频作主界面背景，界面半透明叠在上面，视频循环静音播放；
          文件存数据目录（D 盘），上限 200MB。{p.appThemeBgName ? `当前背景：${p.appThemeBgName}` : '还没上传背景。'}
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
          上传图片或视频作全屏歌词背景（视频循环静音，上限 200MB，存 D 盘数据目录，与主界面背景分开）。
          开启后替代版式渐变/封面底；全屏「透明」滑杆控制它透出桌面的程度，装饰仍叠在背景上面，歌词在最上层。
          {p.fullscreenBgName ? `当前：${p.fullscreenBgName}` : '还没上传。'}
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
          每首歌单独记住版式、装饰、透明度、歌词位置、音质、全屏自定义背景（音量是全局的，不按歌记），以及桌面/全屏各自的颜色、字间距、翻译设置和桌面歌词样式，
          调好自动存，下次播这首直接按记好的效果播；没记过的歌用全局设置。
          关闭后不套用也不记录，全局设置照常。
        </p>
      </section>
      <section className="setting-block">
        <h2>音质</h2>
        <select value={currentQuality} onChange={(e) => void save({ quality: e.target.value })}>
          <option value="auto">自动（VIP 优先）</option>
          {qualityOptions.map((q) => (
            <option key={q.value} value={q.value}>{qualityLabel(q.value)}{q.vip ? ' · VIP' : ''}</option>
          ))}
        </select>
        <p className="hint">只列服务端真实有的四档：标准 128k、高品质 320k、无损、Hi-Res。实际拿到什么以播放条显示为准，取不到所选档位时自动回退（可能返回更高音质）。</p>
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
          打开应用时把上次的队列、歌曲和进度放回播放条，暂停等你按播放，不自动出声。
          关闭时会清掉已保存的播放状态。
        </p>
      </section>
      <section className="setting-block">
        <h2>已播缓存</h2>
        {cache && (
          <p className="hint">
            已缓存 {cache.count} 首 / {formatBytes(cache.bytes)}，上限 {cache.max_count} 首 / {formatBytes(cache.max_bytes)}
            <br />目录：{cache.dir}
          </p>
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
        <p className="hint">超出上限按最久没播的顺序淘汰（LRU）。已缓存的歌在左侧「已缓存」页里，点播直接走本地，断网也能听。</p>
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
          默认目录：{settings.download_dir_default || '数据目录下的 downloads 文件夹'}（Lyrova 数据目录里的 downloads 文件夹）。
          点「选择文件夹」在弹窗里点选即可，不用粘贴路径；选完立即保存。点歌曲后面的 ⬇ 下载到这里，完成会显示落盘路径。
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
        <p className="hint">
          全屏歌词的字体、颜色、字号、字间距、翻译与桌面歌词分开设置，互不影响；
          全屏页顶栏颜色圆点、「A−/A+」、「距−/距+」、「译」与这里同步。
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
          透明置顶的歌词条贴在桌面上，逐字高亮；可拖动改位置（会记住），
          主窗口最小化到托盘时继续显示。鼠标悬停歌词条会出现工具条
          （切歌/喜欢/随机/循环/锁定）和关闭按钮。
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
          <label>样式</label>
          <select
            value={p.desktopLyricStyle.variant}
            onChange={(e) => p.setDesktopLyricStyle({ variant: e.target.value as typeof p.desktopLyricStyle.variant })}
          >
            {DL_VARIANTS.map((v) => (
              <option key={v.id} value={v.id}>{v.label}</option>
            ))}
          </select>
        </div>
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
            onClick={() => p.setDesktopLyricStyle({ highlightColor: DL_DEFAULT_STYLE.highlightColor, highlightCustom: false })}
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
          <label>背景透明度</label>
          <input
            type="range" min={0} max={100} step={1}
            value={p.desktopLyricStyle.opacity}
            onChange={(e) => p.setDesktopLyricStyle({ opacity: Number(e.target.value) })}
          />
          <span>{p.desktopLyricStyle.opacity}%</span>
        </div>
        <p className="hint">
          样式、字体、字号、字间距、颜色、透明度改完即时生效，不用重开桌面歌词；字间距 0 为各样式基础字距，桌面歌词工具条「距−/距+」和「式」样式菜单也能调，与这里同步。
          正文颜色是未唱部分，高亮颜色是已唱覆盖那层；未改色时显示当前样式定版色（樱花粉/冰晶蓝等），改色后显示自定义色，点样式默认色块回定版；
          全部样式都支持双色：正文色管未唱/次行，高亮色管已唱/当前/角标/粒子；未自定义时镭射与竖排四版保持定版配色，改了哪色哪色立即跟随，点样式默认回定版。
          双行/竖排的次行有译文时显示译文，没有才显示下一句。
          背景透明度 0 为全透明，调高给歌词加深色衬底。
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
          锁定后歌词窗鼠标穿透：拖不动、点不着，不挡桌面操作，
          悬停工具条（切歌/喜欢/随机/循环/锁定）也不再出现。
          解锁在这里或托盘菜单「解锁桌面歌词」，任一处都行。
        </p>
      </section>
      <section className="setting-block">
        <h2>全局快捷键</h2>
        <ShortcutSettings />
        <p className="hint">
          应用内快捷键（窗口在前时）：空格 播放/暂停 · ← 上一首 · → 下一首
          · ↑ 音量加 · ↓ 音量减。在搜索框等输入框里打字时不触发。
          全屏歌词（默认 Ctrl+Alt+Shift+F）和桌面歌词（默认 Ctrl+Alt+Shift+L）是全局快捷键，
          应用内外都能开关，可在上面改绑。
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
          10 段均衡，预设或手动滑杆，设置会保存、重启恢复。
          平直等于关闭（不接音频处理链）；选了非平直才启用，
          播放中调整立即生效。
        </p>
      </section>
      <ModsLanSection />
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
        <h2>关于</h2>
        <p className="hint">
          Lyrova v0.1.0-mvp · 音源：酷狗音乐（第三方封装的私有接口，非官方开放 API，随时可能因官方改接口而失效）
          <br />本地没音乐时，首页靠推荐和榜单填充；登录状态、播放历史、收藏、歌词缓存存在本机 SQLite。
          <br />本地导入、AI主题、模组、局域网同步已支持。
        </p>
      </section>
      {msg && <p className="hint">{msg}</p>}
    </div>
  );
});

// ---- 本地歌单 ----
export function LocalPlaylistsView({ go }: { go: (v: View) => void }) {
  const p = usePlayer();
  const disliked = useDisliked();
  const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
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

  const loadList = async () => {
    setPlaylists(await api.localPlaylists());
  };

  useEffect(() => {
    void loadList()
      .catch((e) => setError(e instanceof Error ? e.message : '本地歌单加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const run = async (fn: () => Promise<void>, failMsg: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : failMsg);
    } finally {
      setBusy(false);
    }
  };

  const create = () => {
    const name = newName.trim();
    if (!name) return;
    void run(async () => {
      await api.createLocalPlaylist(name);
      setNewName('');
      await loadList();
    }, '新建歌单失败');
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

  const removePlaylist = (pl: LocalPlaylist) => {
    if (!window.confirm(`删除本地歌单「${pl.name}」？歌单里的歌本身不受影响。`)) return;
    void run(async () => {
      await api.deleteLocalPlaylist(pl.id);
      if (selected?.id === pl.id) { setSelected(null); setItems([]); }
      await loadList();
    }, '删除歌单失败');
  };

  const open = (pl: LocalPlaylist) => {
    setSelected(pl);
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

  const openImport = () => {
    setImportOpen((v) => !v);
    setImportMsg('');
    if (importOpen) return;
    const secs = [{ platform: 'kugou', name: '酷狗' }, ...PLATFORM_PLAYLIST_SECTIONS];
    for (const sec of secs) {
      void (async () => {
        const all: Playlist[] = [];
        const seen = new Set<string>();
        for (let page = 1; page <= 20; page++) {
          const r = sec.platform === 'kugou'
            ? await api.userPlaylists(page, 50)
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
      const r = await api.importLocalPlaylist(platform, pl.id, pl.name);
      setImportMsg(`已导入「${r.name}」${r.added} 首${r.skipped ? `，跳过 ${r.skipped} 首` : ''}`);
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
      <form
        className="search-box"
        onSubmit={(e) => { e.preventDefault(); create(); }}
      >
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="新歌单名…" />
        <button className="btn" type="submit" disabled={busy || !newName.trim()}>新建歌单</button>
        <button className="btn ghost" type="button" onClick={openImport}>导入</button>
      </form>
      {importMsg && <p className="hint">{importMsg}</p>}
      {importOpen && (
        <div>
          <p className="hint">从已登录平台导入歌单为本地歌单（酷狗/网易云/QQ音乐/汽水），歌曲来源会保存，播放走来源直取或严格补播。</p>
          {[{ platform: 'kugou', name: '酷狗' }, ...PLATFORM_PLAYLIST_SECTIONS].map((sec) => (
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
      {!loading && playlists.length === 0 && !error && <p className="hint">还没有本地歌单。先在上面建一个，再点歌曲后面的「＋」加进来。</p>}
      {playlists.map((pl) => (
        <div key={pl.id} className="song-row" onClick={() => open(pl)}>
          <span className="song-idx">▤</span>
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
  const fetchingRef = useRef(false);
  const attemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);
  // 续拉回来时核对还是不是 FM 队列（中途切去别的歌单，
  // 别把 FM 歌塞进人家队列）。
  const playerRef = useRef(p);
  playerRef.current = p;

  const fmBody = (action: string, remain: number) => ({
    action,
    remain,
    hash: p.current?.id || '',
    songid: p.current ? songIdOf(p.current) : '',
    playtime: Math.floor(p.currentTime || 0),
    mode: 'normal',
  });

  const loadInitial = async () => {
    loadedRef.current = true;
    setLoading(true);
    setError('');
    try {
      const list = await api.fm({ action: 'play', remain: 0, hash: '', songid: '', playtime: 0, mode: 'normal' });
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
    void p.playSong(list[0], list, { source: 'fm' });
  };

  const visible = filterRecommended(songs, disliked);
  const remaining = p.queue.length - 1 - p.index;
  const fmActive = p.queueSource === 'fm' && !!p.current;

  const scheduleRetry = (why: string) => {
    const delay = fmRetryDelayMs(attemptRef.current);
    attemptRef.current += 1;
    setMsg(`${why}，${Math.round(delay / 1000)} 秒后自动重试（播到尾会循环旧歌不断播）。`);
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => setRetryTick((t) => t + 1), delay);
  };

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
    void api.fm(fmBody('play', Math.max(0, remaining)))
      .then((list) => {
        if (playerRef.current.queueSource !== 'fm') return;
        const fresh = filterRecommended(selectFmFresh(list, queueAtFetch, indexAtFetch), getDislikedCache());
        if (fresh.length === 0) {
          scheduleRetry('FM 没拉到新歌');
          return;
        }
        attemptRef.current = 0;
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
        setSongs((prev) => [...prev, ...fresh.filter((s) => !prev.some((x) => x.id === s.id))].slice(-60));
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
      const fresh = filterRecommended(selectFmFresh(list, prefix, p.index), getDislikedCache());
      if (fresh.length === 0) {
        setMsg('不喜欢已上报，但没拉到新歌，先切下一首。');
        void p.next();
        return;
      }
      attemptRef.current = 0;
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
        <button className="btn ghost sm" disabled={loading} onClick={() => void loadInitial()}>
          {loading ? '加载中…' : '换一批'}
        </button>
      </div>
      <p className="hint">
        按你的口味无限连播，队列快播完自动续拉。
        {fmActive ? `当前队列还剩 ${Math.max(0, remaining)} 首。` : '点播放全部或任意一首开始。'}
      </p>
      {error && (
        <p className="error">{error} <button className="btn ghost sm" onClick={() => void loadInitial()}>重试</button></p>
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
