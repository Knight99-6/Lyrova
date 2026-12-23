// sidecar 客户端：前端只调本地 Go 服务，不直连酷狗。
// base URL 解析顺序：
//  1. VITE_SIDECAR_URL（开发时用，见 scripts/dev.sh）
//  2. Tauri 命令 get_sidecar_port（打包后，sidecar 由 Tauri 拉起，随机端口）
//  3. 回退 127.0.0.1:17890（本地直接跑 sidecar 时的约定端口）

let basePromise: Promise<string> | null = null;

export function sidecarBase(): Promise<string> {
  if (!basePromise) {
    basePromise = (async () => {
      const envUrl = import.meta.env?.VITE_SIDECAR_URL as string | undefined;
      if (envUrl) return envUrl.replace(/\/$/, '');
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const port = await invoke<number>('get_sidecar_port');
        return `http://127.0.0.1:${port}`;
      } catch {
        return 'http://127.0.0.1:17890';
      }
    })();
  }
  return basePromise;
}

export function resetSidecarBase() {
  basePromise = null;
}

interface ApiEnvelope<T> {
  ok: boolean;
  data: T;
  error?: {
    message: string; code?: string;
    fallback_attempts?: FallbackAttempt[];
    fallback_report?: FallbackReport;
  };
}

// 补播失败原因面板（第 6 项）：sidecar 全平台竞速的逐平台
// 尝试。category 分不开无版权/权益不足时合并一类
// （no_copyright_or_rights），不硬拆。
export interface FallbackAttempt {
  platform: string;
  platform_name: string;
  kind: 'direct' | 'search' | 'not_logged_in' | string;
  ok: boolean;
  category: string;
  category_label: string;
  reason: string;
}
export interface FallbackReport {
  song_id: string;
  song_name: string;
  artist: string;
  source: string;
  quality: string;
  ok: boolean;
  winner?: string;
  summary?: string;
  attempts: FallbackAttempt[];
  at: number; // unix 秒
}

/** 报告是否就是当前这首歌的最近一次失败（面板防串歌：
 * 旧歌的报告、成功报告、太久以前的都不展示）。 */
export function fallbackReportMatches(
  report: FallbackReport | null | undefined,
  songId: string | null | undefined,
  nowMs: number = Date.now(),
): report is FallbackReport {
  if (!report || report.ok || !Array.isArray(report.attempts) || report.attempts.length === 0) return false;
  if (songId && report.song_id !== songId) return false;
  if (typeof report.at === 'number' && report.at > 0 && nowMs - report.at * 1000 > 5 * 60_000) return false;
  return true;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await sidecarBase();
  // sidecar 侧最长单次调用约 60 秒（首页三路串行各 20 秒），
  // 前端超时放 90 秒；之前没设超时，sidecar 一挂请求就无限挂起。
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  let res: Response;
  try {
    res = await fetch(base + path, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
  } catch (e) {
    clearTimeout(timer);
    // 这次用的端口死了就丢掉缓存，下次请求重新拿端口（或回退 17890），
    // 否则前端会一直盯着一个死端口，再也不连手动起的 sidecar。
    resetSidecarBase();
    if ((e as { name?: string })?.name === 'AbortError') {
      throw new Error('sidecar 请求超时（90 秒），酷狗接口太慢或断连，稍后重试');
    }
    throw e;
  }
  clearTimeout(timer);
  const text = await res.text();
  let json: ApiEnvelope<T>;
  try {
    json = JSON.parse(text) as ApiEnvelope<T>;
  } catch {
    throw new Error(`sidecar 返回了非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }
  if (!json.ok || !res.ok) {
    const msg = json.error?.message || `请求失败（HTTP ${res.status}）`;
    const err = new Error(msg) as Error & {
      code?: string; status?: number;
      fallbackAttempts?: FallbackAttempt[]; fallbackReport?: FallbackReport;
    };
    err.code = json.error?.code;
    err.status = res.status;
    // 补播逐平台原因保留在 Error 上，调用方能拿到结构化
    // 原因，不只剩汇总字符串。
    if (json.error?.fallback_attempts) err.fallbackAttempts = json.error.fallback_attempts;
    if (json.error?.fallback_report) err.fallbackReport = json.error.fallback_report;
    throw err;
  }
  return json.data;
}


// ---- 本地歌单 / 下载 / 推荐 / FM 的响应归一 ----
// 后端契约只定了端点和 songs/job_id 等关键字段，列表包法
// （playlists/items/songs、id 是数字还是字符串、条目是裸 Song
// 还是 {song} 包一层）没写死，这里统一收口，页面只认归一结果。
type Raw = Record<string, unknown>;

function asRaw(v: unknown): Raw {
  return v && typeof v === 'object' ? (v as Raw) : {};
}

function pickArray(data: unknown, keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  const raw = asRaw(data);
  for (const k of keys) {
    if (Array.isArray(raw[k])) return raw[k] as unknown[];
  }
  return [];
}

function normalizeLocalPlaylist(v: unknown): import('./types').LocalPlaylist | null {
  const raw = asRaw(v);
  const id = raw.id ?? raw.playlist_id;
  if (id === undefined || id === null || id === '') return null;
  const count = raw.track_count ?? raw.song_count ?? raw.count;
  return {
    id: String(id),
    name: String(raw.name ?? ''),
    track_count: typeof count === 'number' ? count : undefined,
    created_at: typeof raw.created_at === 'number' ? raw.created_at : undefined,
    updated_at: typeof raw.updated_at === 'number' ? raw.updated_at : undefined,
  };
}

function normalizeSongs(data: unknown): import('./types').Song[] {
  return pickArray(data, ['songs', 'items', 'list']).map((item) => {
    const raw = asRaw(item);
    // 条目可能是 {song: {...}} 包一层，也可能是裸 Song，
    // 还可能只有 hash 没有 id（收藏/历史那种回填形状）。
    const song = asRaw(raw.song ?? raw) as unknown as import('./types').Song & Raw;
    return {
      ...song,
      id: String(song.id ?? raw.hash ?? ''),
      name: song.name || '',
      artist: song.artist || '',
      album: song.album || '',
      duration: song.duration || 0,
    };
  }).filter((s) => s.id);
}

export interface ModInfo { id: string; name: string; version: string; description: string; enabled: boolean; has_css: boolean; has_js: boolean }

export const api = {
  health: () => req<{ status: string; logged_in: boolean; vip: boolean }>('/health'),

  home: () => req<{
    playlists: import('./types').Playlist[];
    toplists: import('./types').TopList[];
    hot_songs: import('./types').Song[];
    errors?: string[];
  }>('/api/home'),
  // 首页分段：一段慢不拖整页；refresh=1 绕过 sidecar 缓存真重拉。
  homePart: (part: 'playlists' | 'toplists' | 'hot', refresh = false) =>
    req<{
      part: string; cached?: boolean; fetched_at?: number; errors?: string[];
      playlists?: import('./types').Playlist[];
      toplists?: import('./types').TopList[];
      hot_songs?: import('./types').Song[];
    }>(`/api/home?part=${part}${refresh ? '&refresh=1' : ''}`),

  searchSongs: (q: string, page = 1) =>
    req<{ type: string; songs: import('./types').Song[]; page: number; pagesize: number; total: number; has_more: boolean }>(`/api/search?q=${encodeURIComponent(q)}&type=song&page=${page}`),
  searchPlaylists: (q: string, page = 1) =>
    req<{ type: string; playlists: import('./types').Playlist[]; page: number; pagesize: number; total: number; has_more: boolean }>(`/api/search?q=${encodeURIComponent(q)}&type=playlist&page=${page}`),
  searchAlbums: (q: string, page = 1) =>
    req<{ type: string; albums: import('./types').Playlist[]; page: number; pagesize: number; total: number; has_more: boolean }>(`/api/search?q=${encodeURIComponent(q)}&type=album&page=${page}`),
  searchArtists: (q: string, page = 1) =>
    req<{ type: string; artists: import('./types').Artist[]; page: number; pagesize: number; total: number; has_more: boolean }>(`/api/search?q=${encodeURIComponent(q)}&type=artist&page=${page}`),

  playlistSongs: (id: string) =>
    req<{ id: string; songs: import('./types').Song[] }>(`/api/playlist/songs?id=${encodeURIComponent(id)}`),
  artist: (id: string, name = '') =>
    req<{ artist: import('./types').Artist; songs: import('./types').Song[]; albums: import('./types').Playlist[]; errors?: string[] }>(`/api/artist?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`),
  albumSongs: (id: string) =>
    req<{ id: string; songs: import('./types').Song[] }>(`/api/album/songs?id=${encodeURIComponent(id)}`),
  toplists: () => req<{ toplists: import('./types').TopList[] }>('/api/toplists'),
  toplistSongs: (id: string) =>
    req<{ id: string; songs: import('./types').Song[] }>(`/api/toplist/songs?id=${encodeURIComponent(id)}`),
  userPlaylists: (page = 1, limit = 20, variant?: 'app' | 'lite') =>
    req<{ playlists: import('./types').Playlist[]; page: number; stale?: boolean; warning?: string }>(`/api/user/playlists?page=${page}&limit=${limit}${variant ? `&variant=${variant}` : ''}`),

  qualities: () => req<{ all: import('./types').QualityOption[]; available: import('./types').QualityOption[]; logged_in: boolean }>('/api/qualities'),

  songUrl: (song: import('./types').Song, quality: string) =>
    req<{ url: string; quality: string; requested_quality: string; ext: string; cached: boolean; stream_url: string; source_platform?: string; source_kind?: string }>('/api/song/url', {
      method: 'POST',
      body: JSON.stringify({ song, quality }),
    }),

  // 最近一次播放取链竞速的逐平台报告（补播失败原因面板）：
  // player 只存错误字符串，ErrorBanner 报错时靠这个拉
  // 结构化原因，并用 fallbackReportMatches 防串歌。
  lastFallbackReport: () =>
    req<{ found: boolean; report: FallbackReport | null }>('/api/fallback/last'),

  lyric: (song: import('./types').Song) =>
    req<{ text: string; cached: boolean; hash: string }>('/api/lyric', {
      method: 'POST',
      body: JSON.stringify({ song }),
    }),

  coverUrl: async (cover: string) => {
    const base = await sidecarBase();
    return `${base}/api/cover?url=${encodeURIComponent(cover)}`;
  },

  // 登录
  authStatus: () => req<import('./types').AuthStatus>('/api/auth/status'),
  createQR: (variant?: 'app' | 'lite') =>
    req<{ source: string; key: string; url: string; expires_at: number }>('/api/auth/qr', { method: 'POST', body: JSON.stringify({ variant: variant ?? 'app' }) }),
  checkQR: (key: string) =>
    req<{ status: string; message: string; logged_in: boolean }>(`/api/auth/qr/check?key=${encodeURIComponent(key)}`),
  importCookie: (cookie: string) =>
    req<import('./types').CookieImportResult>('/api/auth/cookie', { method: 'POST', body: JSON.stringify({ cookie }) }),
  logout: (variant?: 'app' | 'lite') => req<{ logged_in: boolean }>('/api/auth/logout', { method: 'POST', body: JSON.stringify({ variant: variant ?? 'app' }) }),
  platforms: () => req<Record<string, { logged_in: boolean; supported?: boolean; name?: string; id?: string; avatar?: string }>>('/api/platforms'),
  platformQR: (platform: string, loginType?: string) =>
    req<{ source: string; key: string; url: string; image_url?: string }>('/api/platforms/qr', { method: 'POST', body: JSON.stringify({ platform, login_type: loginType ?? '' }) }),
  platformQRCheck: (platform: string, key: string) =>
    req<{ status: string; message: string; logged_in: boolean; extra?: Record<string, string> }>(`/api/platforms/qr/check?platform=${platform}&key=${encodeURIComponent(key)}`),
  // 酷我无扫码，网页 Cookie 导入登录；cookie 只发给本机 sidecar 加密存，不回传。
  platformCookie: (platform: string, cookie: string) =>
    req<{ platform: string; logged_in: boolean; message: string }>('/api/platforms/cookie', { method: 'POST', body: JSON.stringify({ platform, cookie }) }),
  platformLogout: (platform: string) =>
    req<{ logged_in: boolean }>('/api/platforms/logout', { method: 'POST', body: JSON.stringify({ platform }) }),
  platformPlaylists: (platform: string, page = 1, limit = 50) =>
    req<{ platform: string; playlists: import('./types').Playlist[]; page: number }>(`/api/platforms/playlists?platform=${platform}&page=${page}&limit=${limit}`),
  platformPlaylistSongs: (platform: string, id: string) =>
    req<{ platform: string; id: string; songs: import('./types').Song[] }>(`/api/platforms/playlist/songs?platform=${platform}&id=${encodeURIComponent(id)}`),
  // Apple/Spotify 官方接入：用户填自己开发者密钥，令牌加密存本机。
  spotifyStart: (clientId: string) =>
    req<{ auth_url: string; redirect_uri: string; message: string }>('/api/official/spotify/start', { method: 'POST', body: JSON.stringify({ client_id: clientId }) }),
  // Spotify 免密钥授权：不用建开发者应用，官方授权页点同意。
  spotifyWebStart: () =>
    req<{ auth_url: string; message: string }>('/api/official/spotify/web/start', { method: 'POST', body: '{}' }),
  spotifySearch: (q: string) => req<any>(`/api/official/spotify/search?q=${encodeURIComponent(q)}`),
  spotifyPlay: (uri: string) =>
    req<{ ok: boolean; message: string }>('/api/official/spotify/play', { method: 'POST', body: JSON.stringify({ uri }) }),
  appleConfig: (cfg: { team_id?: string; key_id?: string; private_key_p8?: string; developer_token?: string }) =>
    req<{ ok: boolean; message: string }>('/api/official/apple/config', { method: 'POST', body: JSON.stringify(cfg) }),
  appleDeveloperToken: () => req<{ developer_token: string }>('/api/official/apple/developer-token'),
  appleUserToken: (userToken: string) =>
    req<{ logged_in: boolean; message: string }>('/api/official/apple/user-token', { method: 'POST', body: JSON.stringify({ user_token: userToken }) }),
  appleSearch: (q: string) => req<any>(`/api/official/apple/search?q=${encodeURIComponent(q)}`),
  // Apple 网页登录标记（伴侣窗登录成功后回报，不含凭据）。
  appleWebSession: (name: string, avatar: string, storefront: string, diag = '') =>
    req<{ logged_in: boolean; message: string }>('/api/official/apple/web/session', {
      method: 'POST', body: JSON.stringify({ name, avatar, storefront, diag }),
    }),
  // YT Music 设备码 OAuth：自备 Google 客户端 ID/密钥，令牌加密存本机。
  youtubeStart: (clientId: string, clientSecret: string) =>
    req<{ key: string; user_code: string; verification_url: string; interval: number; expires_in: number; message: string }>(
      '/api/official/youtube/start', { method: 'POST', body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }) }),
  youtubeCheck: (key: string) =>
    req<{ status: string; message: string; logged_in: boolean; name?: string; id?: string; avatar?: string }>(
      '/api/official/youtube/check', { method: 'POST', body: JSON.stringify({ key }) }),
  // YT Music 浏览器登录：专用目录打开系统 Chrome/Edge 登 Google，
  // sidecar 只导入 youtube/google 域必需 Cookie 加密存本机。
  youtubeBrowserStart: () =>
    req<{ key: string; interval: number; message: string }>(
      '/api/official/youtube/browser/start', { method: 'POST', body: '{}' }),
  youtubeBrowserCheck: (key: string) =>
    req<{ status: string; message: string; logged_in: boolean; name?: string; id?: string; avatar?: string }>(
      '/api/official/youtube/browser/check', { method: 'POST', body: JSON.stringify({ key }) }),
  youtubeLibrary: () =>
    req<{ playlists: { id: string; name: string; count: number }[]; name?: string; id?: string; avatar?: string }>('/api/official/youtube/library'),

  // 历史 / 收藏 / 搜索历史
  history: (limit = 50) => req<{ items: import('./types').HistoryItem[] }>(`/api/history?limit=${limit}`),
  addHistory: (song: import('./types').Song) =>
    req<{ ok: boolean }>('/api/history', {
      method: 'POST',
      body: JSON.stringify({
        hash: song.id, name: song.name, artist: song.artist,
        album: song.album, cover: song.cover || '', duration: song.duration,
        source: song.source || 'kugou', extra: song.extra || {},
      }),
    }),
  favorites: () => req<{ items: import('./types').FavoriteItem[] }>('/api/favorites'),
  addFavorite: (song: import('./types').Song) =>
    req<{ ok: boolean }>('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({
        hash: song.id, name: song.name, artist: song.artist,
        album: song.album, cover: song.cover || '', duration: song.duration,
        source: song.source || 'kugou', extra: song.extra || {},
      }),
    }),
  removeFavorite: (hash: string) => req<{ ok: boolean }>(`/api/favorites?hash=${encodeURIComponent(hash)}`, { method: 'DELETE' }),
  searchHistory: () => req<{ items: string[] }>('/api/search-history'),
  removeSearchHistory: (q: string) =>
    req<{ ok: boolean }>(`/api/search-history?q=${encodeURIComponent(q)}`, { method: 'DELETE' }),
  clearSearchHistory: () => req<{ ok: boolean }>('/api/search-history', { method: 'DELETE' }),
  clearHistory: () => req<{ ok: boolean }>('/api/history', { method: 'DELETE' }),
  // 听歌周报：最近 days 个自然日的播放次数聚合（时长为
  // 歌曲全长累计估算，口径见 lib/weeklyReport）。
  weeklyReport: (days = 7) =>
    req<import('./weeklyReport').WeeklyReport>(`/api/history/weekly?days=${days}`),

  // 缓存 / 设置
  cacheStatus: () => req<import('./types').CacheStatus>('/api/cache/status'),
  cacheList: () => req<{ items: import('./types').CachedItem[] }>('/api/cache/list'),
  deleteCacheItem: (hash: string) =>
    req<{ ok: boolean }>(`/api/cache/item?hash=${encodeURIComponent(hash)}`, { method: 'DELETE' }),
  clearCache: () => req<{ ok: boolean }>('/api/cache/clear', { method: 'POST' }),
  // 歌曲记忆：按 hash 读/存这首歌的配置。
  songMemory: (hash: string) =>
    req<{ found: boolean; config: unknown }>(`/api/song-memory?hash=${encodeURIComponent(hash)}`),
  songMemoryAll: () => req<{ entries: { hash: string; config: Record<string, unknown> }[] }>('/api/song-memory'),
  clearSongMemoryAll: () => req<{ ok: boolean; deleted: number }>('/api/song-memory', { method: 'DELETE' }),
  saveSongMemory: (hash: string, config: unknown) =>
    req<{ ok: boolean }>('/api/song-memory', {
      method: 'POST',
      body: JSON.stringify({ hash, config }),
    }),

  // 本地歌单（sidecar 本地存，不同步酷狗）
  localPlaylists: async (): Promise<import('./types').LocalPlaylist[]> =>
    pickArray(await req<unknown>('/api/local-playlists'), ['playlists', 'items', 'list'])
      .map(normalizeLocalPlaylist)
      .filter((pl): pl is import('./types').LocalPlaylist => pl !== null),
  createLocalPlaylist: async (name: string): Promise<import('./types').LocalPlaylist | null> => {
    const data = asRaw(await req<unknown>('/api/local-playlists', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }));
    return normalizeLocalPlaylist(data.playlist ?? data.item ?? data);
  },
  renameLocalPlaylist: (id: string, name: string) =>
    req<{ ok: boolean }>(`/api/local-playlists?id=${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ id, name }),
    }),
  deleteLocalPlaylist: (id: string) =>
    req<{ ok: boolean }>(`/api/local-playlists?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  localPlaylistItems: async (playlistId: string): Promise<import('./types').Song[]> =>
    normalizeSongs(await req<unknown>(`/api/local-playlists/items?playlist_id=${encodeURIComponent(playlistId)}`)),
  addLocalPlaylistItem: (playlistId: string, song: import('./types').Song) =>
    req<{ ok: boolean }>('/api/local-playlists/items', {
      method: 'POST',
      body: JSON.stringify({ playlist_id: playlistId, hash: song.id, song }),
    }),
  // 导入平台歌单：不带 targetId 新建本地歌单；带 targetId
  // 合并进已有本地歌单（同标识去重，added/duplicates/
  // skipped 分开计数，目标歌单名不改）。合并时 added=0
  // 且 duplicates>0 也是成功（歌都已在目标歌单里）。
  importLocalPlaylist: (platform: string, playlistId: string, name: string, targetId?: string | number, songs?: import('./types').Song[]) =>
    req<{
      ok: boolean; id: number; name: string; added: number; skipped: number;
      duplicates?: number; total: number; merged?: boolean; target_id?: number;
    }>('/api/local-playlists/import', {
      method: 'POST',
      body: JSON.stringify({
        platform, playlist_id: playlistId, name,
        ...(targetId !== undefined && targetId !== '' && Number(targetId) > 0
          ? { target_id: targetId } : {}),
        ...(songs && songs.length ? { songs } : {}),
      }),
    }),
  removeLocalPlaylistItem: (playlistId: string, hash: string) =>
    req<{ ok: boolean }>(
      `/api/local-playlists/items?playlist_id=${encodeURIComponent(playlistId)}&hash=${encodeURIComponent(hash)}`,
      { method: 'DELETE' },
    ),

  // 下载到本地（异步任务，轮询 status 到终态）
  download: async (song: import('./types').Song, quality: string): Promise<string> => {
    const data = asRaw(await req<unknown>('/api/download', {
      method: 'POST',
      body: JSON.stringify({ song, quality }),
    }));
    const jobId = data.job_id ?? data.id;
    if (jobId === undefined || jobId === null || jobId === '') {
      throw new Error('下载任务没返回 job_id');
    }
    return String(jobId);
  },
  downloadStatus: (jobId: string) =>
    req<import('./types').DownloadJobStatus>(`/api/download/status?id=${encodeURIComponent(jobId)}`),

  // 每日推荐 / 相似歌曲 / 私人 FM
  dailyRecommend: async (): Promise<import('./types').Song[]> =>
    normalizeSongs(await req<unknown>('/api/recommend/daily')),
  similarSongs: async (albumAudioId: string): Promise<import('./types').Song[]> =>
    normalizeSongs(await req<unknown>(`/api/recommend/similar?album_audio_id=${encodeURIComponent(albumAudioId)}`)),
  fm: async (body: {
    action: string; remain: number; hash: string;
    songid: string; playtime: number; mode: string;
  }): Promise<import('./types').Song[]> =>
    normalizeSongs(await req<unknown>('/api/fm', {
      method: 'POST',
      body: JSON.stringify(body),
    })),
  settings: () => req<Record<string, string>>('/api/settings'),
  uploadThemeBackground: async (file: File) => {
    const base = await sidecarBase();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(base + '/api/theme/background', { method: 'POST', body: form });
    const json = await res.json().catch(() => null) as ApiEnvelope<{ type: string; name: string }> | null;
    if (!res.ok || !json?.ok) throw new Error(json?.error?.message || `上传失败（HTTP ${res.status}）`);
    return json.data;
  },
  themeBackgroundUrl: async (tick: number) => `${await sidecarBase()}/api/theme/background?t=${tick}`,
  // 本地导入 / 模组 / 局域网同步
  localMusic: () => req<{ songs: import('./types').Song[] }>('/api/local-music'),
  importLocalMusic: async (files: File[]) => {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    const base = await sidecarBase();
    const res = await fetch(`${base}/api/local-music/import`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error?.message || '本地导入失败');
    return data.data as { imported: number; skipped: number; songs: import('./types').Song[] };
  },
  deleteLocalMusic: (id: string) =>
    req<{ songs: import('./types').Song[] }>(`/api/local-music?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  mods: () => req<{ mods: ModInfo[]; dir: string }>('/api/mods'),
  setModEnabled: (id: string, enabled: boolean) =>
    req<{ mods: ModInfo[] }>('/api/mods', { method: 'POST', body: JSON.stringify({ id, enabled }) }),
  modFileUrl: async (id: string, kind: 'css' | 'js') =>
    `${await sidecarBase()}/api/mods/file?id=${encodeURIComponent(id)}&kind=${kind}`,
  lan: () => req<{ enabled: boolean; code: string; url: string }>('/api/lan'),
  setLan: (enabled: boolean) =>
    req<{ enabled: boolean; code: string; url: string }>('/api/lan', { method: 'POST', body: JSON.stringify({ enabled }) }),
  lanPushState: (snap: Record<string, unknown>) =>
    req<{ ok: boolean }>('/api/lan/state', { method: 'POST', body: JSON.stringify(snap) }),
  lanCommands: () => req<{ commands: string[]; enabled: boolean }>('/api/lan/commands'),

  uploadFullscreenBackground: async (file: File, hash?: string) => {
    const base = await sidecarBase();
    const form = new FormData();
    form.append('file', file);
    const q = hash ? `?hash=${encodeURIComponent(hash)}` : '';
    const res = await fetch(base + '/api/fullscreen/background' + q, { method: 'POST', body: form });
    const json = await res.json().catch(() => null) as ApiEnvelope<{ type: string; name: string; file: string }> | null;
    if (!res.ok || !json?.ok) throw new Error(json?.error?.message || `上传失败（HTTP ${res.status}）`);
    return json.data;
  },
  clearFullscreenBackground: (hash?: string) => req<{ ok: boolean }>(`/api/fullscreen/background${hash ? `?hash=${encodeURIComponent(hash)}` : ''}`, { method: 'DELETE' }),
  fullscreenBackgroundUrl: async (tick: number, file?: string) => `${await sidecarBase()}/api/fullscreen/background?t=${tick}${file ? `&file=${encodeURIComponent(file)}` : ''}`,
  fonts: () => req<{ fonts: CustomFont[] }>('/api/fonts'),
  importFont: async (file: File) => {
    const base = await sidecarBase();
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(base + '/api/fonts', { method: 'POST', body: form });
    const json = await res.json().catch(() => null) as ApiEnvelope<{ font: CustomFont; fonts: CustomFont[] }> | null;
    if (!res.ok || !json?.ok) throw new Error(json?.error?.message || `字体导入失败（HTTP ${res.status}）`);
    return json.data;
  },
  deleteFont: (id: string) => req<{ fonts: CustomFont[] }>(`/api/fonts?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
  fontFileUrl: async (id: string) => `${await sidecarBase()}/api/fonts/file?id=${encodeURIComponent(id)}`,
  saveSettings: (patch: Record<string, string>) =>
    req<{ ok: boolean }>('/api/settings', { method: 'POST', body: JSON.stringify(patch) }),
  // 歌词海报 PNG 落盘：原始 PNG 字节 POST 给 sidecar，存下载目录。
  savePosterPng: async (blob: Blob, filename: string) => {
    const base = await sidecarBase();
    const res = await fetch(
      `${base}/api/export-file?filename=${encodeURIComponent(filename)}`,
      { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob },
    );
    const json = await res.json().catch(() => null) as ApiEnvelope<{ path: string }> | null;
    if (!res.ok || !json?.ok) throw new Error(json?.error?.message || `保存海报失败（HTTP ${res.status}）`);
    return json.data;
  },
};

export interface CustomFont { id: string; name: string; file: string }
