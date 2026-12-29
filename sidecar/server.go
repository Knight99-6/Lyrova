package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

type server struct {
	store   *store
	creds   *credentials
	dataDir string
	kg      *kugouClient
	// kgLite 酷狗概念版独立客户端（captain 2026-12-18 定
	// 酷狗与概念版分开）：凭据存 cookie-kugou-lite.enc，
	// 与正式版互不覆盖；取链正式版优先、失败概念版补。
	kgLite *kugouClient
	cache  *audioCache

	// resolved 是已解析出的播放链接缓存：/api/song/url 刚解析完，
	// 紧接着的 /api/stream 就不用再走一遍慢的取链（之前每次播放
	// 都解析两次，热点下等于双倍耗时，且两次结果可能不一致）。
	resolvedMu sync.Mutex
	resolved   map[string]resolvedEntry

	// resolveFn 测试注入点：nil 时走 kg.ResolveURLInfo。
	resolveFn func(song *model.Song, quality string) (url, resolvedQuality, ext string, err error)
	// resolveLiteFn 概念版取链测试注入点，nil 时走 kgLite。
	resolveLiteFn func(song *model.Song, quality string) (url, resolvedQuality, ext string, err error)

	// fallbackClientFn / platformCookieFn 测试注入点：离线验证
	// 全平台竞速排序（有版权权益优先、音质次之）。
	fallbackClientFn func(platform, cookie string) (fallbackClient, bool)
	platformCookieFn func(platform string) string

	// downloads 是下载到本地的异步任务表（内存态，重启清空）。
	downloadMu sync.Mutex
	downloads  map[string]*downloadJob

	// homeCache 首页三段缓存：榜单一路超时曾拖住整页 20 秒。
	// 分段拉+缓存，刷新 force 绕过；失败有旧缓存先给旧的。
	homeMu    sync.Mutex
	homeCache map[string]homeCacheEntry
	// homePlaylistUsed 推荐歌单随机页池（captain 实报推荐来
	// 推荐去都是那一批）：页码 1-20 随机抽不重复，抽过的
	// 落盘 settings（home_playlist_used，逗号分隔，末位是
	// 上一批页码），抽完一轮洗牌重抽且首抽避开上一批，
	// 换一换必换页。缓存命中不抽页。
	homePlaylistUsed       []int
	homePlaylistUsedLoaded bool
	// homeFetchFn 测试注入点：nil 时走酷狗。page 仅 playlists 用。
	homeFetchFn func(part string, page int) (any, error)

	// lastFallback 最近一次播放取链竞速的逐平台报告
	// （补播失败原因面板，fallback_report.go）。
	fallbackReportMu sync.Mutex
	lastFallback     *fallbackReport
}

type homeCacheEntry struct {
	data      any
	fetchedAt time.Time
}

// resolve 取播放链接（带 30 秒上限），测试可注入假实现离线验证。
func (s *server) resolve(song *model.Song, quality string) (resolvedURL, error) {
	return s.resolveWith(s.kg, false, song, quality)
}

// resolveWith 用指定酷狗客户端（正式/概念版）取链，测试注入
// 按边分开，互不串。
func (s *server) resolveWith(client *kugouClient, lite bool, song *model.Song, quality string) (resolvedURL, error) {
	return withTimeout(30*time.Second, func() (resolvedURL, error) {
		fn := s.resolveFn
		if lite {
			fn = s.resolveLiteFn
		}
		if fn != nil {
			uu, qq, ee, err := fn(song, quality)
			return resolvedURL{url: uu, quality: qq, ext: ee}, err
		}
		uu, qq, ee, err := client.ResolveURLInfo(song, quality)
		return resolvedURL{url: uu, quality: qq, ext: ee}, err
	})
}

// resolveKugouDirect 酷狗源歌直取（captain 2026-12-18 定
// 正式/概念版分开）：两边都登录时正式版优先，正式版无版权
// 或取链失败再用概念版补；只登录一边用那一边；都没登录
// 走正式版原路报错（文案标明扫码）。返回实际来源平台
// kugou / kugou-lite，界面标注分清。
func (s *server) resolveKugouDirect(song *model.Song, quality string) (resolvedURL, string, error) {
	formalIn := s.kg.LoggedIn()
	liteIn := s.kgLite != nil && s.kgLite.LoggedIn()
	if formalIn || !liteIn {
		res, err := s.resolve(song, quality)
		if err == nil {
			return res, "kugou", nil
		}
		if !liteIn {
			return res, "kugou", err
		}
		// 正式版失败、概念版已登录：概念版补，失败原因合并
		// 两边，不只报一边让人猜。
		lres, lerr := s.resolveWith(s.kgLite, true, song, quality)
		if lerr == nil {
			return lres, kugouLitePlatform, nil
		}
		return lres, kugouLitePlatform, fmt.Errorf("%s；概念版也失败：%s", kugouFailText(err), lerr.Error())
	}
	res, err := s.resolveWith(s.kgLite, true, song, quality)
	return res, kugouLitePlatform, err
}

type resolvedEntry struct {
	url     string
	quality string
	ext     string
	expires time.Time
}

// resolvedTTL：酷狗播放链接通常几小时内有效，保守只信 10 分钟。
const resolvedTTL = 10 * time.Minute

func (s *server) rememberResolved(source, hash, quality, url, ext string) {
	if hash == "" || url == "" {
		return
	}
	s.resolvedMu.Lock()
	defer s.resolvedMu.Unlock()
	if s.resolved == nil {
		s.resolved = map[string]resolvedEntry{}
	}
	s.resolved[source+"\x00"+hash+"\x00"+quality] = resolvedEntry{
		url: url, quality: quality, ext: ext,
		expires: time.Now().Add(resolvedTTL),
	}
}

func (s *server) lookupResolved(source, hash, quality string) (resolvedEntry, bool) {
	s.resolvedMu.Lock()
	defer s.resolvedMu.Unlock()
	e, ok := s.resolved[source+"\x00"+hash+"\x00"+quality]
	if !ok || time.Now().After(e.expires) {
		return resolvedEntry{}, false
	}
	return e, true
}

func newServer(store *store, creds *credentials, dataDir, cookie string) *server {
	s := &server{store: store, creds: creds, dataDir: dataDir}
	initLearnedAliases(dataDir)
	s.kg = newKugouClient(cookie)
	// 自动续期落盘（kugou_renew.go）：续期结果与已存串取并集
	// 再存，续期字段优先、磁盘独有的网页字段不丢。
	s.kg.onRenewedCookie = func(renewed string) error {
		return s.creds.Save(unionCookieFields(s.storedKugouCookie(), renewed))
	}
	// 概念版独立凭据：cookie-kugou-lite.enc，续期只写自己那份。
	liteCookie, _ := creds.LoadPlatform(kugouLitePlatform)
	s.kgLite = newKugouClient(liteCookie)
	s.kgLite.onRenewedCookie = func(renewed string) error {
		return s.creds.SavePlatform(kugouLitePlatform, unionCookieFields(s.storedKugouCookieFor("lite"), renewed))
	}
	s.cache = newAudioCache(store, dataDir+"/cache", func() string {
		if ck := s.kg.Cookie(); ck != "" {
			return ck
		}
		return s.kgLite.Cookie()
	})
	return s
}

// ---------- 通用 ----------

type apiError struct {
	Message string `json:"message"`
	Code    string `json:"code,omitempty"`
	// 取链失败时带逐平台补播原因（补播失败原因面板）；
	// 其他错误为空不输出，老前端不受影响。
	FallbackAttempts []fallbackAttemptReport `json:"fallback_attempts,omitempty"`
	FallbackReport   *fallbackReport         `json:"fallback_report,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": data})
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok": false, "error": apiError{Message: msg, Code: code},
	})
}

func decodeBody[T any](r *http.Request, v *T) error {
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

func songFromRequest(r *http.Request) (*model.Song, string, error) {
	if r.Method == http.MethodPost {
		var body struct {
			Song    *model.Song `json:"song"`
			Hash    string      `json:"hash"`
			Quality string      `json:"quality"`
		}
		if err := decodeBody(r, &body); err != nil {
			return nil, "", fmt.Errorf("请求体解析失败: %w", err)
		}
		if body.Song != nil {
			if body.Song.Source == "" {
				body.Song.Source = "kugou"
			}
			return body.Song, strings.TrimSpace(body.Quality), nil
		}
		if body.Hash != "" {
			return &model.Song{ID: body.Hash, Source: "kugou"}, strings.TrimSpace(body.Quality), nil
		}
		return nil, "", fmt.Errorf("缺少 song 或 hash")
	}
	q := r.URL.Query()
	hash := strings.TrimSpace(q.Get("hash"))
	if hash == "" {
		return nil, "", fmt.Errorf("缺少 hash 参数")
	}
	dur, _ := strconv.Atoi(q.Get("duration"))
	return &model.Song{
		ID: hash, Source: "kugou",
		Name: q.Get("name"), Artist: q.Get("artist"), Album: q.Get("album"),
		Duration: dur,
	}, "", nil
}

// qualityForPlay 解析播放档位：URL 参数优先，其次 POST body 里的 quality，
// 再其次保存的设置，最后 fallback。之前只读 URL 参数，body 里的 quality
// 被 songFromRequest 解析后直接丢掉，前端点的档位实际没生效。
func qualityForPlay(r *http.Request, bodyQuality, fallback string, s *server) string {
	// 旧客户端/旧设置里的 low/higher 在这里映射到真实档位，
	// 不让假档位再进取链。
	if q := strings.TrimSpace(r.URL.Query().Get("quality")); q != "" {
		return normalizeQuality(q)
	}
	if bodyQuality != "" {
		return normalizeQuality(bodyQuality)
	}
	if s != nil {
		return normalizeQuality(s.store.getSetting("quality", fallback))
	}
	return normalizeQuality(fallback)
}

// streamClient 代理音频流专用：只限制首字节响应头超时（30 秒），
// 不限制整首传输时长，慢链路下已开始流动的歌不会被中途掐断。
var streamClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: 30 * time.Second}}

// coverClient 封面代理专用：之前用无超时的 http.DefaultClient，
// 热点下一次封面曾拖 34.9 秒；封面只是装饰，20 秒拿不到就失败。
var coverClient = &http.Client{Timeout: 20 * time.Second, Transport: foreignProxyTransport()}

// audioContentType 按档位给音频流定 Content-Type。酷狗直链常返回
// application/octet-stream，原样透传给浏览器会影响解码判断，
// 缓存路径一直是按档位设置的，代理路径之前没对齐。
func audioContentType(quality, upstream string) string {
	if upstream == "video/mp4" {
		// B站音频段上游标 video/mp4，音频元素按 audio/mp4 喂。
		return "audio/mp4"
	}
	if upstream != "" && upstream != "application/octet-stream" {
		return upstream
	}
	switch quality {
	case "hires", "lossless":
		return "audio/flac"
	case "higher":
		return "audio/ogg"
	default:
		return "audio/mpeg"
	}
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.handleHealth)
	mux.HandleFunc("/api/home", s.handleHome)
	mux.HandleFunc("/api/search", s.handleSearch)
	mux.HandleFunc("/api/playlist/songs", s.handlePlaylistSongs)
	mux.HandleFunc("/api/album/songs", s.handleAlbumSongs)
	mux.HandleFunc("/api/artist", s.handleArtist)
	mux.HandleFunc("/api/toplists", s.handleTopLists)
	mux.HandleFunc("/api/toplist/songs", s.handleTopListSongs)
	mux.HandleFunc("/api/user/playlists", s.handleUserPlaylists)
	mux.HandleFunc("/api/qualities", s.handleQualities)
	mux.HandleFunc("/api/song/url", s.handleSongURL)
	mux.HandleFunc("/api/fallback/last", s.handleLastFallbackReport)
	mux.HandleFunc("/api/song/probe", s.handleSongProbe)
	mux.HandleFunc("/api/lyric", s.handleLyric)
	mux.HandleFunc("/api/stream", s.handleStream)
	mux.HandleFunc("/api/cover", s.handleCover)
	mux.HandleFunc("/api/auth/qr", s.handleAuthQR)
	mux.HandleFunc("/api/auth/qr/check", s.handleAuthQRCheck)
	mux.HandleFunc("/api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("/api/auth/cookie", s.handleAuthCookie)
	mux.HandleFunc("/api/auth/phone", s.handleAuthPhone)
	mux.HandleFunc("/api/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("/api/history", s.handleHistory)
	mux.HandleFunc("/api/history/weekly", s.handleHistoryWeekly)
	mux.HandleFunc("/api/favorites", s.handleFavorites)
	mux.HandleFunc("/api/search-history", s.handleSearchHistory)
	mux.HandleFunc("/api/cache/status", s.handleCacheStatus)
	mux.HandleFunc("/api/cache/list", s.handleCacheList)
	mux.HandleFunc("/api/cache/item", s.handleCacheItem)
	mux.HandleFunc("/api/cache/clear", s.handleCacheClear)
	mux.HandleFunc("/api/settings", s.handleSettings)
	mux.HandleFunc("/api/update-check", s.handleUpdateCheck)
	mux.HandleFunc("/api/fonts", s.handleFonts)
	mux.HandleFunc("/api/fonts/file", s.handleFontFile)
	mux.HandleFunc("/api/song-memory", s.handleSongMemory)
	mux.HandleFunc("/api/theme/background", s.handleThemeBackground)
	mux.HandleFunc("/api/fullscreen/background", s.handleFullscreenBackground)
	mux.HandleFunc("/api/local-playlists", s.handleLocalPlaylists)
	mux.HandleFunc("/api/local-playlists/items", s.handleLocalPlaylistItems)
	mux.HandleFunc("/api/local-playlists/import", s.handleLocalPlaylistImport)
	mux.HandleFunc("/api/download", s.handleDownload)
	mux.HandleFunc("/api/download/status", s.handleDownloadStatus)
	// 歌词海报 PNG 落盘通道（下载目录）。
	mux.HandleFunc("/api/export-file", s.handleExportFile)
	mux.HandleFunc("/api/recommend/daily", s.handleDailyRecommend)
	mux.HandleFunc("/api/recommend/similar", s.handleSimilarSongs)
	mux.HandleFunc("/api/fm", s.handlePersonalFM)
	mux.HandleFunc("/api/local-music", s.handleLocalMusic)
	mux.HandleFunc("/api/local-music/import", s.handleLocalMusicImport)
	mux.HandleFunc("/api/local-music/stream", s.handleLocalMusicStream)
	mux.HandleFunc("/api/mods", s.handleMods)
	mux.HandleFunc("/api/mods/file", s.handleModFile)
	mux.HandleFunc("/api/lan", s.handleLan)
	mux.HandleFunc("/api/lan/state", s.handleLanState)
	mux.HandleFunc("/api/lan/commands", s.handleLanCommands)
	mux.HandleFunc("/api/platforms", s.handlePlatforms)
	mux.HandleFunc("/api/platforms/qr", s.handlePlatformQR)
	mux.HandleFunc("/api/platforms/qr/check", s.handlePlatformQRCheck)
	mux.HandleFunc("/api/platforms/cookie", s.handlePlatformCookie)
	mux.HandleFunc("/api/platforms/logout", s.handlePlatformLogout)
	mux.HandleFunc("/api/platforms/playlists", s.handlePlatformPlaylists)
	mux.HandleFunc("/api/platforms/playlist/songs", s.handlePlatformPlaylistSongs)
	mux.HandleFunc("/api/official/spotify/start", s.handleSpotifyStart)
	mux.HandleFunc("/api/official/spotify/web/start", s.handleSpotifyWebStart)
	mux.HandleFunc("/api/spotify/stream", s.handleSpotifyStream)
	mux.HandleFunc("/api/official/spotify/search", s.handleSpotifySearch)
	mux.HandleFunc("/api/official/spotify/play", s.handleSpotifyPlay)
	mux.HandleFunc("/api/official/apple/config", s.handleAppleConfig)
	mux.HandleFunc("/api/official/apple/developer-token", s.handleAppleDeveloperToken)
	mux.HandleFunc("/api/official/apple/user-token", s.handleAppleUserToken)
	mux.HandleFunc("/api/official/apple/search", s.handleAppleSearch)
	mux.HandleFunc("/api/official/apple/web/session", s.handleAppleWebSession)
	mux.HandleFunc("/api/official/youtube/start", s.handleYouTubeStart)
	mux.HandleFunc("/api/official/youtube/check", s.handleYouTubeCheck)
	mux.HandleFunc("/api/official/youtube/library", s.handleYouTubeLibrary)
	mux.HandleFunc("/api/official/youtube/browser/start", s.handleYouTubeBrowserStart)
	mux.HandleFunc("/api/official/youtube/browser/check", s.handleYouTubeBrowserCheck)
	return cors(logging(mux))
}

// sidecar 只监听 127.0.0.1，但任何本地网页都能猜端口调它，
// 所以 CORS 只放行 Tauri 应用和本地开发服务器的源，
// 其他浏览器源一律不给 ACAO 头；无 Origin 的请求（curl、脚本）不受影响。
var allowedOrigins = map[string]bool{
	// 注意：打包后 WebView2 实际发来的 Origin 是 http://tauri.localhost
	//（不是 https）。2026-12-11 实测：白名单里只有 https 时，
	//前端每 3 秒的预检 OPTIONS 全部拿不到 ACAO 头，浏览器直接拦掉
	//真正的 GET，sidecar 日志里一个 GET 都没有，首页报 Failed to fetch。
	"http://tauri.localhost":  true,
	"https://tauri.localhost": true,
	"http://localhost:1420":   true,
	"http://127.0.0.1:1420":   true,
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		// 诊断用：把预检 OPTIONS 也记下来（之前 cors 在 logging 外层，
		// OPTIONS 直接返回 204 不进 logging，前端预检失败时日志里完全看不到）。
		log.Printf("%s %s origin=%q", r.Method, r.URL.Path, origin)
		if allowedOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			// PUT 是本地歌单改名要用的，漏了预检会被浏览器拦。
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			// Range 也要放行：均衡器把 audio 元素设成 crossOrigin 后，
			// 媒体流的 Range 请求走 CORS 预检，不放行会被浏览器拦。
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Range")
			w.Header().Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
	})
}

// ---------- 健康检查 ----------

func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	vip, _ := s.kg.IsVIP()
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok", "app": appName, "version": appVersion,
		"source": "kugou", "logged_in": s.kg.LoggedIn(), "vip": vip,
	})
}

// ---------- 首页 / 搜索 / 歌单 / 榜单 ----------

const homeCacheTTL = 10 * time.Minute

const homePlaylistPageMax = 20

func containsInt(list []int, v int) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func parseHomePlaylistUsed(raw string) []int {
	var out []int
	for _, part := range strings.Split(raw, ",") {
		if p, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && p >= 1 && p <= homePlaylistPageMax && !containsInt(out, p) {
			out = append(out, p)
		}
	}
	return out
}

// drawHomePlaylistPageLocked 从 1-20 里随机抽没用过的页并
// 落盘；抽完一轮清空重抽，首抽避开上一批页码（换一换必
// 换）。调用方须持有 homeMu。
func (s *server) drawHomePlaylistPageLocked() int {
	last := 0
	if len(s.homePlaylistUsed) > 0 {
		last = s.homePlaylistUsed[len(s.homePlaylistUsed)-1]
	}
	if len(s.homePlaylistUsed) >= homePlaylistPageMax {
		s.homePlaylistUsed = nil
	}
	var candidates []int
	for p := 1; p <= homePlaylistPageMax; p++ {
		if !containsInt(s.homePlaylistUsed, p) && p != last {
			candidates = append(candidates, p)
		}
	}
	if len(candidates) == 0 { // 只剩上一批一页时放行（理论上到不了）
		candidates = []int{last}
		if last == 0 {
			candidates = []int{1}
		}
	}
	homeRandMu.Lock()
	page := candidates[homeRand.Intn(len(candidates))]
	homeRandMu.Unlock()
	s.homePlaylistUsed = append(s.homePlaylistUsed, page)
	if s.store != nil {
		parts := make([]string, len(s.homePlaylistUsed))
		for i, p := range s.homePlaylistUsed {
			parts[i] = strconv.Itoa(p)
		}
		_ = s.store.setSetting("home_playlist_used", strings.Join(parts, ","))
	}
	return page
}

// homeDataEmpty 判断拉取结果是否真没数据（typed nil 切片
// 装进 any 后 != nil，必须按类型判，免得失败结果毒化缓存）。
func homeDataEmpty(data any) bool {
	switch v := data.(type) {
	case nil:
		return true
	case []model.Playlist:
		return len(v) == 0
	case []model.TopList:
		return len(v) == 0
	case []model.Song:
		return len(v) == 0
	}
	return false
}

// fetchHomePart 拉首页一段（playlists/toplists/hot）。
// 非 force 且缓存未过期直接回缓存；拉失败有旧缓存回旧缓存+错误说明。
func (s *server) fetchHomePart(part string, force bool) (any, bool, time.Time, error) {
	s.homeMu.Lock()
	if s.homeCache == nil {
		s.homeCache = map[string]homeCacheEntry{}
	}
	cached, hasCached := s.homeCache[part]
	page := 1
	if part == "playlists" {
		if !s.homePlaylistUsedLoaded {
			s.homePlaylistUsedLoaded = true
			if s.store != nil {
				s.homePlaylistUsed = parseHomePlaylistUsed(s.store.getSetting("home_playlist_used", ""))
				// 旧版顺序轮换落盘的单页码并入已用池，升级后
				// 首抽不重显升级前那批。
				if p, err := strconv.Atoi(s.store.getSetting("home_playlist_page", "")); err == nil && p >= 1 && p <= homePlaylistPageMax && !containsInt(s.homePlaylistUsed, p) {
					s.homePlaylistUsed = append(s.homePlaylistUsed, p)
				}
			}
		}
		willFetch := force || !hasCached || time.Since(cached.fetchedAt) >= homeCacheTTL
		if willFetch {
			page = s.drawHomePlaylistPageLocked()
		} else if len(s.homePlaylistUsed) > 0 {
			page = s.homePlaylistUsed[len(s.homePlaylistUsed)-1]
		}
	}
	s.homeMu.Unlock()
	if hasCached && !force && time.Since(cached.fetchedAt) < homeCacheTTL {
		return cached.data, true, cached.fetchedAt, nil
	}
	timeout := 12 * time.Second
	if part == "toplists" {
		timeout = 8 * time.Second
	}
	data, err := withTimeout(timeout, func() (any, error) {
		if s.homeFetchFn != nil {
			return s.homeFetchFn(part, page)
		}
		switch part {
		case "playlists":
			return s.kg.GetRecommendedPlaylistsPage(page)
		case "toplists":
			return s.kg.GetTopLists()
		default:
			return s.kg.GetHotSongs(10)
		}
	})
	if err != nil && homeDataEmpty(data) {
		if hasCached {
			return cached.data, true, cached.fetchedAt, err
		}
		return nil, false, time.Time{}, err
	}
	// data 非空+err 非空：分页失败回退成功，照常缓存新数据，
	// err 带回前端小字提示，不假装全成功。
	now := time.Now()
	s.homeMu.Lock()
	s.homeCache[part] = homeCacheEntry{data: data, fetchedAt: now}
	s.homeMu.Unlock()
	return data, false, now, err
}

func (s *server) handleHome(w http.ResponseWriter, r *http.Request) {
	force := r.URL.Query().Get("refresh") == "1"
	// 分段模式：?part=playlists|toplists|hot，前端各段独立渲染，
	// 一段慢/超时不拖其他段（旧整包等最慢一路 20 秒）。
	if part := r.URL.Query().Get("part"); part != "" {
		if part != "playlists" && part != "toplists" && part != "hot" {
			writeErr(w, http.StatusBadRequest, "bad_part", "part 只能是 playlists/toplists/hot")
			return
		}
		data, cached, fetchedAt, err := s.fetchHomePart(part, force)
		res := map[string]any{"part": part, "cached": cached}
		if !fetchedAt.IsZero() {
			res["fetched_at"] = fetchedAt.Unix()
		}
		if err != nil {
			res["errors"] = []string{err.Error()}
		}
		switch part {
		case "playlists":
			if v, ok := data.([]model.Playlist); ok {
				res["playlists"] = v
			} else {
				res["playlists"] = []model.Playlist{}
			}
		case "toplists":
			if v, ok := data.([]model.TopList); ok {
				res["toplists"] = v
			} else {
				res["toplists"] = []model.TopList{}
			}
		default:
			if v, ok := data.([]model.Song); ok {
				res["hot_songs"] = v
			} else {
				res["hot_songs"] = []model.Song{}
			}
		}
		writeJSON(w, http.StatusOK, res)
		return
	}
	// 整包兼容旧调用：三段并行（走同一缓存）。
	type homeResult struct {
		Playlists []model.Playlist `json:"playlists"`
		TopLists  []model.TopList  `json:"toplists"`
		HotSongs  []model.Song     `json:"hot_songs"`
		Errors    []string         `json:"errors,omitempty"`
	}
	res := homeResult{Playlists: []model.Playlist{}, TopLists: []model.TopList{}, HotSongs: []model.Song{}}
	var wg sync.WaitGroup
	var plData, tlData, hotData any
	var plErr, tlErr, hotErr error
	wg.Add(3)
	go func() { defer wg.Done(); plData, _, _, plErr = s.fetchHomePart("playlists", force) }()
	go func() { defer wg.Done(); tlData, _, _, tlErr = s.fetchHomePart("toplists", force) }()
	go func() { defer wg.Done(); hotData, _, _, hotErr = s.fetchHomePart("hot", force) }()
	wg.Wait()
	if v, ok := plData.([]model.Playlist); ok {
		res.Playlists = v
	}
	if plErr != nil {
		res.Errors = append(res.Errors, "推荐歌单: "+plErr.Error())
	}
	if v, ok := tlData.([]model.TopList); ok {
		res.TopLists = v
	}
	if tlErr != nil {
		res.Errors = append(res.Errors, "榜单: "+tlErr.Error())
	}
	if v, ok := hotData.([]model.Song); ok {
		res.HotSongs = v
	}
	if hotErr != nil {
		res.Errors = append(res.Errors, "热门歌曲: "+hotErr.Error())
	}
	writeJSON(w, http.StatusOK, res)
}

// resolvedURL 是 withTimeout 用的取链结果载体。
type resolvedURL struct {
	url     string
	quality string
	ext     string
}

// withTimeout 给 music-lib 的调用加一个上限：库内默认超时是 2 分钟，
// 对 UI 来说太长；超时后返回 504，前台可以提示重试。
// 注意：超时的 goroutine 会在后台继续跑完（MVP 可接受）。
func withTimeout[T any](timeout time.Duration, fn func() (T, error)) (T, error) {
	type result struct {
		v   T
		err error
	}
	ch := make(chan result, 1)
	go func() {
		v, err := fn()
		ch <- result{v, err}
	}()
	select {
	case r := <-ch:
		return r.v, r.err
	case <-time.After(timeout):
		var zero T
		return zero, fmt.Errorf("请求超时（%s），酷狗接口响应太慢或被限流，请稍后重试", timeout)
	}
}

func (s *server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	typ := strings.TrimSpace(r.URL.Query().Get("type"))
	if q == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 q 参数")
		return
	}
	if typ == "" {
		typ = "song"
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	pageSize, _ := strconv.Atoi(r.URL.Query().Get("pagesize"))
	page, pageSize = normalizePage(page, pageSize)
	if page == 1 {
		_ = s.store.addSearchHistory(q)
	}
	ctx := r.Context()
	switch typ {
	case "song":
		res, err := withTimeout(25*time.Second, func() (searchPage[model.Song], error) {
			return s.kg.SearchSongsPage(ctx, q, page, pageSize)
		})
		if err != nil {
			writeErr(w, http.StatusBadGateway, "kugou_error", "酷狗搜索失败: "+err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type": "song", "songs": res.Items, "page": res.Page,
			"pagesize": res.PageSize, "total": res.Total, "has_more": res.HasMore,
		})
	case "playlist":
		res, err := withTimeout(25*time.Second, func() (searchPage[model.Playlist], error) {
			return s.kg.SearchPlaylistsPage(ctx, q, page, pageSize)
		})
		if err != nil {
			writeErr(w, http.StatusBadGateway, "kugou_error", "酷狗歌单搜索失败: "+err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type": "playlist", "playlists": res.Items, "page": res.Page,
			"pagesize": res.PageSize, "total": res.Total, "has_more": res.HasMore,
		})
	case "album":
		res, err := withTimeout(25*time.Second, func() (searchPage[model.Playlist], error) {
			return s.kg.SearchAlbumsPage(ctx, q, page, pageSize)
		})
		if err != nil {
			writeErr(w, http.StatusBadGateway, "kugou_error", "酷狗专辑搜索失败: "+err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type": "album", "albums": res.Items, "page": res.Page,
			"pagesize": res.PageSize, "total": res.Total, "has_more": res.HasMore,
		})
	case "artist":
		res, err := withTimeout(25*time.Second, func() (searchPage[artistInfo], error) {
			return s.kg.SearchArtistsPage(ctx, q, page, pageSize)
		})
		if err != nil {
			writeErr(w, http.StatusBadGateway, "kugou_error", "酷狗歌手搜索失败: "+err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"type": "artist", "artists": res.Items, "page": res.Page,
			"pagesize": res.PageSize, "total": res.Total, "has_more": res.HasMore,
		})
	default:
		writeErr(w, http.StatusBadRequest, "bad_request", "type 只能是 song/playlist/album/artist")
	}
}

func (s *server) handlePlaylistSongs(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 id 参数")
		return
	}
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return s.kg.GetPlaylistSongs(id)
	})
	cacheKey := "songs:" + id
	if err != nil {
		// 云歌单歌曲同理：App token 被手机顶掉时回退缓存，
		// 歌曲 hash 还在，取链可走网页 songinfo/补播。
		if j, at, ok := s.store.getPlaylistCache(cacheKey); ok {
			var cached []model.Song
			if json.Unmarshal([]byte(j), &cached) == nil && len(cached) > 0 {
				writeJSON(w, http.StatusOK, map[string]any{"id": id, "songs": cached, "stale": true, "cached_at": at})
				return
			}
		}
		writeErr(w, http.StatusBadGateway, "kugou_error", "取歌单歌曲失败: "+err.Error())
		return
	}
	if songs == nil {
		songs = []model.Song{}
	}
	if len(songs) > 0 {
		_ = s.store.putPlaylistCache(cacheKey, toJSON(songs))
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "songs": songs})
}

func (s *server) handleAlbumSongs(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 id 参数")
		return
	}
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return s.kg.GetAlbumSongs(id)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", "取专辑歌曲失败: "+err.Error())
		return
	}
	if songs == nil {
		songs = []model.Song{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "songs": songs})
}

func (s *server) handleArtist(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 id 参数")
		return
	}
	ctx := r.Context()
	page, err := withTimeout(30*time.Second, func() (artistPage, error) {
		return s.kg.ArtistPage(ctx, id, name)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"artist": page.Artist, "songs": page.Songs,
		"albums": page.Albums, "errors": page.Errors,
	})
}

func (s *server) handleTopLists(w http.ResponseWriter, r *http.Request) {
	tl, err := withTimeout(25*time.Second, func() ([]model.TopList, error) {
		return s.kg.GetTopLists()
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", "取榜单失败: "+err.Error())
		return
	}
	if tl == nil {
		tl = []model.TopList{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"toplists": tl})
}

func (s *server) handleTopListSongs(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 id 参数")
		return
	}
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return s.kg.GetTopListSongs(id)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", "取榜单歌曲失败: "+err.Error())
		return
	}
	if songs == nil {
		songs = []model.Song{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "songs": songs})
}

func (s *server) handleUserPlaylists(w http.ResponseWriter, r *http.Request) {
	// 歌单同取链口径：正式版优先，正式版未登录或拉取失败
	// 再用概念版；?variant=lite 可指定只看概念版歌单
	// （导入歌单两边分开列）。缓存键带边与账号，不串。
	variant := strings.TrimSpace(r.URL.Query().Get("variant"))
	type side struct {
		name   string
		client *kugouClient
	}
	var sides []side
	switch variant {
	case "lite":
		sides = []side{{"lite", s.kgLite}}
	case "app":
		sides = []side{{"app", s.kg}}
	default:
		sides = []side{{"app", s.kg}, {"lite", s.kgLite}}
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if page <= 0 {
		page = 1
	}
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	var pl []model.Playlist
	var err error
	used := sides[0]
	anyLogged := false
	for _, sd := range sides {
		if sd.client == nil || !sd.client.LoggedIn() {
			continue
		}
		anyLogged = true
		used = sd
		pl, err = withTimeout(25*time.Second, func() ([]model.Playlist, error) {
			return sd.client.GetUserPlaylists(page, limit)
		})
		if err == nil {
			break
		}
	}
	if !anyLogged {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", "未登录，请先扫码登录酷狗或酷狗概念版")
		return
	}
	// 云歌单只有 App token 一条路（gateway get_all_list），
	// 网页 Cookie（t/KugooID）拿不到；token 与手机互踢被拒时
	// 回退上次成功缓存，歌单不消失、不逼 captain 重扫顶手机。
	cacheKey := fmt.Sprintf("user:%s:%s:%d:%d", used.name, cookieUserID(used.client.Cookie()), page, limit)
	if err != nil {
		if j, at, ok := s.store.getPlaylistCache(cacheKey); ok {
			var cached []model.Playlist
			if json.Unmarshal([]byte(j), &cached) == nil && len(cached) > 0 {
				writeJSON(w, http.StatusOK, map[string]any{
					"playlists": cached, "page": page, "stale": true, "cached_at": at,
					"warning": "酷狗云歌单接口拒绝（App 登录可能已被手机端顶掉，网页登录拿不到云歌单），下面是上次成功拉取的歌单；重新扫码会反过来顶掉手机",
				})
				return
			}
		}
		writeErr(w, http.StatusBadGateway, "kugou_error", "取我的歌单失败: "+err.Error())
		return
	}
	if pl == nil {
		pl = []model.Playlist{}
	}
	fillEmptyPlaylistCovers(pl, used.client.GetPlaylistSongs)
	if len(pl) > 0 {
		_ = s.store.putPlaylistCache(cacheKey, toJSON(pl))
	}
	writeJSON(w, http.StatusOK, map[string]any{"playlists": pl, "page": page})
}

func (s *server) handleQualities(w http.ResponseWriter, r *http.Request) {
	all := s.kg.ListQualityOptions()
	var avail []model.AudioQualityOption
	if !s.kg.LoggedIn() {
		// 匿名不保证高音质：直接返回标准档，不调需要联网探测的
		// AvailableQualityOptions（它内部先搜歌再逐档探测，在不稳的
		// 网络下一次调用能拖好几分钟）。
		avail = []model.AudioQualityOption{{Value: "standard", Label: "标准音质 128k", Format: "mp3", Bitrate: 128}}
	} else {
		var err error
		avail, err = withTimeout(30*time.Second, func() ([]model.AudioQualityOption, error) {
			return s.kg.AvailableQualityOptions()
		})
		if err != nil || len(avail) == 0 {
			avail = []model.AudioQualityOption{{Value: "standard", Label: "标准音质 128k", Format: "mp3", Bitrate: 128}}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"all": all, "available": avail, "logged_in": s.kg.LoggedIn(),
	})
}

// ---------- 播放链接 / 探测 / 流 / 封面 ----------

// writeCachedSongURL 缓存命中/切档回退时返回本地流，
// quality 如实报缓存档位，stream_url 带缓存档位让
// /api/stream 直接 serve 本地文件。
func writeCachedSongURL(w http.ResponseWriter, hash, requested string, e *cacheEntry) {
	cachedQuality := e.Quality
	if cachedQuality == "" {
		cachedQuality = "auto"
	}
	ext := e.Ext
	if ext == "" {
		ext = "mp3"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"url": "", "quality": cachedQuality, "requested_quality": requested,
		"ext": ext, "cached": true,
		"stream_url": fmt.Sprintf("/api/stream?hash=%s&quality=%s", url.QueryEscape(hash), url.QueryEscape(cachedQuality)),
	})
}

func (s *server) handleSongURL(w http.ResponseWriter, r *http.Request) {
	song, bodyQuality, err := songFromRequest(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	quality := qualityForPlay(r, bodyQuality, "auto", s)
	// 本地导入歌曲：直接播本机文件，不走酷狗取链/缓存。
	if isLocalSong(song) {
		writeJSON(w, http.StatusOK, map[string]any{
			"url": "", "quality": "local", "requested_quality": quality,
			"ext": song.Ext, "cached": true,
			"stream_url": "/api/local-music/stream?id=" + url.QueryEscape(song.ID),
		})
		return
	}
	// Spotify 歌单的歌：免密钥登录 + 原生播放组件在 +
	// Premium（或套餐读不到不预判）时本平台原生播放进队列；
	// 免费账号/helper 缺失/取密钥失败时落到下面全平台竞速
	// 搜同版，界面标实际来源，不假装 Spotify 出声。
	if song.Source == "spotify" && s.spotifyWebLoggedIn() && spotifyHelperPath() != "" {
		if premium, known := s.spotifyPremium(); !known || premium {
			qualityLabel := "standard"
			if quality == "high" || quality == "lossless" || quality == "hires" {
				qualityLabel = "high"
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"url": "", "quality": qualityLabel, "requested_quality": quality,
				"ext": "ogg", "cached": false,
				"source_platform": "spotify", "source_kind": "native",
				"stream_url": fmt.Sprintf("/api/spotify/stream?id=%s&quality=%s",
					url.QueryEscape(song.ID), url.QueryEscape(quality)),
			})
			return
		}
	}
	// 全平台竞速（captain 2026-12-13 定）：不搞酷狗优先、也
	// 不搞来源平台优先，哪个已登录平台有 VIP 且有版权、能拿到
	// 完整可播链哪个优先，音质次之。非酷狗源歌不查酷狗缓存
	// ——平台 ID 不是酷狗 hash，查缓存可能撞上同 ID 的酷狗
	// 缓存文件播错歌（防串歌审计）；酷狗以搜同版身份参与。
	if song.Source != "" && song.Source != "kugou" {
		res, failSummary, rep := s.resolveAcrossPlatformsReport(song, quality, true)
		if !res.ok {
			writeFallbackErr(w, failSummary, rep)
			return
		}
		// 酷狗搜同版胜出时 stream 键用 kugou-fallback：hash 是
		// 非酷狗平台 ID，绝不能让 /api/stream 按酷狗 hash 查
		// 缓存撞上同 ID 文件（防串歌）。
		streamSource := res.platform
		if streamSource == "kugou" {
			streamSource = "kugou-fallback"
		}
		if streamSource == kugouLitePlatform {
			streamSource = "kugou-lite-fallback"
		}
		s.rememberResolved(streamSource, song.ID, res.quality, res.url, res.ext)
		writeJSON(w, http.StatusOK, map[string]any{
			"url": res.url, "quality": res.quality, "requested_quality": quality,
			"ext": res.ext, "cached": false, "source_platform": res.platform, "source_kind": res.kind,
			"stream_url": fmt.Sprintf("/api/stream?hash=%s&quality=%s&source=%s", url.QueryEscape(song.ID), url.QueryEscape(res.quality), url.QueryEscape(streamSource)),
		})
		return
	}
	// 切换优先（captain 2026-12-11 定）：显式选了具体档位且与
	// 缓存档位不一致时重新取链，新档位直接覆盖旧缓存（降档也
	// 覆盖）。之前是缓存优先短路——《江南》缓存成 standard 后
	// 切 high 八次都播缓存，标签一直 standard。
	// 例外：auto 不是切到具体档位，照旧缓存优先（断网能播）；
	// 显式档位与缓存一致也直接命中；low 接受 standard（既有
	// 判定规则），缓存是 standard 就不重取。重取失败（断网/
	// 服务端拒绝）回退播缓存并如实报缓存档位，不报错没声。
	var cachedEntry *cacheEntry
	if e, ok := s.cache.get(song.ID); ok {
		cachedEntry = e
		cachedQuality := e.Quality
		if cachedQuality == "" {
			cachedQuality = "auto"
		}
		if quality == "auto" || cachedQuality == quality ||
			(quality == "low" && cachedQuality == "standard") {
			writeCachedSongURL(w, song.ID, quality, e)
			return
		}
	}
	// 酷狗源歌同样全平台竞速：酷狗直取只是精确候选，拿到
	// 低档时其他平台高档胜出；酷狗无版权时其他平台有版权
	// 直接胜出，不再等酷狗逐档失败完才补播。
	res, failSummary, rep := s.resolveAcrossPlatformsReport(song, quality, true)
	if !res.ok {
		if cachedEntry != nil {
			// 切档重取全平台失败：回退缓存，如实报缓存档位。
			log.Printf("[sidecar] 切档重取失败 hash=%s requested=%s，回退缓存: %s",
				song.ID, quality, failSummary)
			writeCachedSongURL(w, song.ID, quality, cachedEntry)
			return
		}
		writeFallbackErr(w, failSummary, rep)
		return
	}
	// 已有更高音质缓存且全平台只拿到更低档（又不是用户显式
	// 选的档位）：播缓存，不拿低档覆盖高档缓存。
	if cachedEntry != nil && normalizeQuality(res.quality) != normalizeQuality(quality) &&
		qualityRank(res.quality) > qualityRank(cachedEntry.Quality) {
		writeCachedSongURL(w, song.ID, quality, cachedEntry)
		return
	}
	if res.platform != "kugou" && res.platform != kugouLitePlatform {
		// 其他平台胜出：不进酷狗缓存（缓存键只有 hash、跨
		// 平台可能撞），界面标实际来源。概念版同属酷狗曲库，
		// 进缓存并标来源概念版。
		s.rememberResolved(res.platform, song.ID, res.quality, res.url, res.ext)
		writeJSON(w, http.StatusOK, map[string]any{
			"url": res.url, "quality": res.quality, "requested_quality": quality,
			"ext": res.ext, "cached": false, "source_platform": res.platform, "source_kind": res.kind,
			"stream_url": fmt.Sprintf("/api/stream?hash=%s&quality=%s&source=%s", url.QueryEscape(song.ID), url.QueryEscape(res.quality), url.QueryEscape(res.platform)),
		})
		return
	}
	u, resolvedQuality := res.url, res.quality
	s.rememberResolved(res.platform, song.ID, resolvedQuality, u, res.ext)
	// 酷狗链接常不带后缀：Hi-Res/无损档实际是 FLAC，不推断会把
	// FLAC 按 mp3 存进缓存，播缓存时 Content-Type 会错。
	ext := extForResolved(u, resolvedQuality, res.ext)
	// 后台下载整首进缓存；切档重取时强制覆盖旧缓存文件
	// （下载到临时文件校验通过才替换，旧文件在覆盖完成前
	// 一直可播）。本次播放走 /api/stream 代理新链接，不等下载。
	s.cache.ensureDownload(song.ID, u, ext, resolvedQuality, cachedEntry != nil)
	out := map[string]any{
		"url": u, "quality": resolvedQuality, "requested_quality": quality,
		"ext": ext, "cached": false,
		"stream_url": fmt.Sprintf("/api/stream?hash=%s&quality=%s", url.QueryEscape(song.ID), url.QueryEscape(resolvedQuality)),
	}
	if res.platform == kugouLitePlatform {
		// 概念版补的链明标来源，正式版直取不标（旧口径）。
		out["source_platform"] = kugouLitePlatform
		out["source_kind"] = res.kind
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) handleSongProbe(w http.ResponseWriter, r *http.Request) {
	song, bodyQuality, err := songFromRequest(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	quality := qualityForPlay(r, bodyQuality, "auto", s)
	resolved, err := withTimeout(30*time.Second, func() (resolvedURL, error) {
		uu, qq, ee, err := s.kg.ResolveURLInfo(song, quality)
		return resolvedURL{url: uu, quality: qq, ext: ee}, err
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "no_playable_quality", "取播放链接失败: "+err.Error())
		return
	}
	u, resolvedQuality := resolved.url, resolved.quality
	s.rememberResolved(song.Source, song.ID, resolvedQuality, u, resolved.ext)
	info, err := probeURL(u, s.kg.Cookie())
	if err != nil {
		writeErr(w, http.StatusBadGateway, "probe_failed", "播放链接探测失败（拿到链接但播不了，可能是网络太慢或链接已失效，稍后重试）: "+err.Error())
		return
	}
	info["quality"] = resolvedQuality
	info["requested_quality"] = quality
	writeJSON(w, http.StatusOK, info)
}

func (s *server) handleStream(w http.ResponseWriter, r *http.Request) {
	hash := strings.TrimSpace(r.URL.Query().Get("hash"))
	if hash == "" {
		http.Error(w, "缺少 hash 参数", http.StatusBadRequest)
		return
	}
	quality := strings.TrimSpace(r.URL.Query().Get("quality"))
	if quality == "" {
		quality = "auto"
	}
	// source 区分同 ID 不同平台（防串歌）：缓存只有酷狗的，
	// 非酷狗来源不查缓存、不走酷狗取链，只认刚解析的链接。
	streamSource := strings.TrimSpace(r.URL.Query().Get("source"))
	if streamSource == "" {
		streamSource = "kugou"
	}
	// 1. 缓存命中且档位对得上：直接 serve 本地文件（支持 Range）。
	// 切换优先下，切档重取后 stream_url 带的是新档位，旧缓存
	// 档位对不上就不能 serve 旧文件（否则标签 high、耳朵
	// standard），要走下面代理新链接；覆盖下载完成后缓存档位
	// 更新，后续请求自然命中。auto 且没有刚解析的新链接时
	// 照旧播缓存（断网）；auto 但有新链接（切 higher 回退
	// auto 等）则代理新链接。
	serveCache := func(e *cacheEntry) bool {
		f, err := os.Open(e.Path)
		if err != nil {
			return false
		}
		defer f.Close()
		st, _ := f.Stat()
		s.cache.store.touchCache(hash)
		ctype := "audio/mpeg"
		if e.Ext == "flac" {
			ctype = "audio/flac"
		} else if e.Ext == "ogg" {
			ctype = "audio/ogg"
		}
		w.Header().Set("Content-Type", ctype)
		http.ServeContent(w, r, hash+"."+e.Ext, st.ModTime(), f)
		return true
	}
	var cachedEntry *cacheEntry
	if e, ok := s.cache.get(hash); ok && streamSource == "kugou" {
		cachedEntry = e
		cachedQuality := e.Quality
		if cachedQuality == "" {
			cachedQuality = "auto"
		}
		_, hasResolved := s.lookupResolved(streamSource, hash, quality)
		if quality == cachedQuality || (quality == "auto" && !hasResolved) {
			if serveCache(e) {
				return
			}
		}
	}
	// 2. 未命中/档位不一致：解析链接后代理酷狗音频流
	//（处理防盗链头，支持 Range）。
	song := &model.Song{ID: hash, Source: "kugou"}
	// 优先用 /api/song/url 刚解析出的链接：每次播放都重新取链
	// 等于双倍耗时（热点下一次取链就几十秒），且两次结果可能不一致
	//（前台显示 standard，流实际播的却是回退的 FLAC）。
	var u, resolved string
	if e, ok := s.lookupResolved(streamSource, hash, quality); ok {
		u, resolved = e.url, e.quality
	} else if streamSource != "kugou" {
		http.Error(w, "取播放链接失败: 链接已过期，请重新点播", http.StatusBadGateway)
		return
	} else {
		resolved2, err := s.resolve(song, quality)
		if err != nil {
			// 取链失败但有缓存：回退播缓存，不报错没声。
			if cachedEntry != nil && serveCache(cachedEntry) {
				return
			}
			http.Error(w, "取播放链接失败: "+err.Error(), http.StatusBadGateway)
			return
		}
		u, resolved = resolved2.url, resolved2.quality
		s.rememberResolved(streamSource, hash, resolved, u, resolved2.ext)
	}
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if rg := r.Header.Get("Range"); rg != "" {
		req.Header.Set("Range", rg)
	}
	req.Header.Set("User-Agent", audioUA)
	setAudioReferer(req, u)
	// 酷狗 Cookie 只发给酷狗域名，多平台补播链接绝不带过去。
	if ck := s.kg.Cookie(); ck != "" && strings.Contains(req.URL.Host, "kugou") {
		req.Header.Set("Cookie", ck)
	}
	resp, err := streamClient.Do(req)
	if err != nil {
		log.Printf("[sidecar] stream 上游失败 source=%s host=%s: %v", streamSource, req.URL.Host, err)
		http.Error(w, "音频流请求失败（"+platformDisplayName(streamSource)+"链接太慢或已失效，稍后重试）: "+err.Error(), http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		// 上游防盗链/失效状态码留痕（只记平台/主机/状态，
		// 不记链接）：旧逻辑原样透传，日志只有 stream 秒断，
		// 分不清哪家平台的链死了。
		log.Printf("[sidecar] stream 上游状态异常 source=%s host=%s status=%d ctype=%s",
			streamSource, req.URL.Host, resp.StatusCode, resp.Header.Get("Content-Type"))
		http.Error(w, "音频流请求失败（"+platformDisplayName(streamSource)+"链接已失效，稍后重试）", http.StatusBadGateway)
		return
	}
	for _, h := range []string{"Content-Length", "Content-Range", "Accept-Ranges"} {
		if v := resp.Header.Get(h); v != "" {
			w.Header().Set(h, v)
		}
	}
	w.Header().Set("Content-Type", audioContentType(resolved, resp.Header.Get("Content-Type")))
	w.Header().Set("X-Audio-Quality", resolved)
	w.WriteHeader(resp.StatusCode)
	// 大缓冲+逐块 flush：数据一到就推给播放器起播，不等
	// Go 默认缓冲攒满（缓冲慢的一部分，2026-12-13）。
	flusher, _ := w.(http.Flusher)
	// 上游空闲超时（2026-12-23 captain 实测一直缓冲）：
	// ResponseHeaderTimeout 只管响应头，上游发了头就断流/
	// 滴水时 Read 永远等，前端 waiting 无限缓冲。15 秒无
	// 新数据断开，前端 error 事件触发自动重取链换源。
	type chunk struct {
		data []byte
		err  error
	}
	chunks := make(chan chunk, 1)
	go func() {
		defer close(chunks)
		for {
			buf := make([]byte, 64<<10)
			n, rerr := resp.Body.Read(buf)
			if n > 0 {
				select {
				case chunks <- chunk{data: buf[:n]}:
				case <-r.Context().Done():
					return
				}
			}
			if rerr != nil {
				select {
				case chunks <- chunk{err: rerr}:
				case <-r.Context().Done():
				}
				return
			}
		}
	}()
	idle := time.NewTimer(streamIdleTimeout)
	defer idle.Stop()
	for {
		select {
		case c, ok := <-chunks:
			if !ok {
				return
			}
			if len(c.data) > 0 {
				if _, werr := w.Write(c.data); werr != nil {
					return
				}
				if flusher != nil {
					flusher.Flush()
				}
				if !idle.Stop() {
					select {
					case <-idle.C:
					default:
					}
				}
				idle.Reset(streamIdleTimeout)
			}
			if c.err != nil {
				return
			}
		case <-idle.C:
			log.Printf("[sidecar] stream 上游空闲超时 source=%s host=%s，断开换源", streamSource, req.URL.Host)
			return
		case <-r.Context().Done():
			return
		}
	}
}

// streamIdleTimeout 音频流上游空闲上限：正常流动的歌每块
// 间隔远小于此，慢链路也不误杀；断流滴水 15 秒断开。
var streamIdleTimeout = 15 * time.Second

// allowedCoverHost 封面代理白名单：各已接平台的图床域名。
// 原先只放酷狗/kgimg，网易云（p1.music.126.net）、QQ
// （y.gtimg.cn/qpic.y.qq.com）等平台歌单封面全被 403 拦成
// 破图（2026-12-13 captain 截图）。只放图床后缀，不放整站，
// 仍防被当开放代理。
var coverHostSuffixes = []string{
	"kugou.com", "kgimg.com", // 酷狗/波点
	"music.126.net",                               // 网易云
	"gtimg.cn", "qpic.cn", "y.qq.com", "qlogo.cn", // QQ音乐封面/头像（music-file*.y.qq.com、thirdwx.qlogo.cn 微信头像，波点头像同域；2026-12-22 captain 实报 QQ/波点头像被 403 拦成首字）
	"douyinpic.com",           // 汽水
	"hdslb.com",               // B站
	"kuwo.cn",                 // 酷我
	"scdn.co", "mzstatic.com", // Spotify/Apple 官方封面
	"ggpht.com", "googleusercontent.com", "ytimg.com", // YT Music 头像/封面
}

func allowedCoverHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	for _, suffix := range coverHostSuffixes {
		if h == suffix || strings.HasSuffix(h, "."+suffix) {
			return true
		}
	}
	return false
}

// coverReferer 部分图床有防盗链，按平台带对应 Referer。
func coverReferer(host string) string {
	h := strings.ToLower(host)
	switch {
	case strings.HasSuffix(h, "hdslb.com"):
		return "https://www.bilibili.com/"
	case strings.HasSuffix(h, "gtimg.cn"), strings.HasSuffix(h, "qpic.cn"), strings.HasSuffix(h, "y.qq.com"), strings.HasSuffix(h, "qlogo.cn"):
		return "https://y.qq.com/"
	case strings.HasSuffix(h, "music.126.net"):
		return "https://music.163.com/"
	}
	return ""
}

// fillEmptyPlaylistCovers 歌单接口没给封面时（如酷狗默认
// 收藏/我喜欢 pic 为空）拿歌单里第一首有封面的歌补上，
// 不让卡片只剩占位音符。只补前 8 个空封面、并行拉歌曲、
// 单个 15 秒超时，失败留空不拖垮歌单列表。
func fillEmptyPlaylistCovers(playlists []model.Playlist, fetch func(id string) ([]model.Song, error)) {
	var wg sync.WaitGroup
	filled := 0
	for i := range playlists {
		if strings.TrimSpace(playlists[i].Cover) != "" || playlists[i].ID == "" {
			continue
		}
		if filled >= 8 {
			break
		}
		filled++
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			songs, err := withTimeout(15*time.Second, func() ([]model.Song, error) {
				return fetch(playlists[idx].ID)
			})
			if err != nil {
				return
			}
			for _, song := range songs {
				if cover := strings.TrimSpace(song.Cover); cover != "" {
					playlists[idx].Cover = cover
					return
				}
			}
		}(i)
	}
	wg.Wait()
}

func (s *server) handleCover(w http.ResponseWriter, r *http.Request) {
	raw := strings.TrimSpace(r.URL.Query().Get("url"))
	if raw == "" {
		http.Error(w, "缺少 url 参数", http.StatusBadRequest)
		return
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		http.Error(w, "url 不合法", http.StatusBadRequest)
		return
	}
	// 只代理各平台图床，防止被当成开放代理。刷新分页接口的
	// 封面在 c1.kgimg.com，不放行 kgimg 刷新后封面全坏；
	// 网易云/QQ 等平台封面同理要放行各自图床。
	if !allowedCoverHost(u.Hostname()) {
		http.Error(w, "只代理各平台图床", http.StatusForbidden)
		return
	}
	// 上游瞬时失败重试一次：封面请求失败一次就破图常驻
	// （2026-12-13 captain 截图，URL 本身 200 正常）。
	var resp *http.Response
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			time.Sleep(300 * time.Millisecond)
		}
		req, rerr := http.NewRequest("GET", raw, nil)
		if rerr != nil {
			http.Error(w, rerr.Error(), http.StatusBadGateway)
			return
		}
		req.Header.Set("User-Agent", audioUA)
		if referer := coverReferer(u.Hostname()); referer != "" {
			req.Header.Set("Referer", referer)
		}
		resp, err = coverClient.Do(req)
		if err == nil && resp.StatusCode < 500 {
			break
		}
		if err == nil {
			status := resp.StatusCode
			_ = resp.Body.Close()
			resp = nil
			err = fmt.Errorf("封面上游 HTTP %d", status)
		}
	}
	if err != nil || resp == nil {
		msg := "封面代理失败"
		if err != nil {
			msg = err.Error()
		}
		http.Error(w, msg, http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

// ---------- 歌词 ----------

func (s *server) handleLyric(w http.ResponseWriter, r *http.Request) {
	song, _, err := songFromRequest(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	if isLocalSong(song) {
		// 本地歌曲暂无歌词来源，返回空歌词不报错。
		writeJSON(w, http.StatusOK, map[string]any{"text": "", "cached": false, "hash": song.ID})
		return
	}
	// 缓存键按平台隔离（网易云/QQ/酷我数字 id 会撞键）；
	// 旧逻辑空歌词也进缓存，缓存到空文本当未命中重取。
	key := lyricCacheKey(song)
	cachedText, cachedOK := s.store.getLyric(key)
	if cachedOK && strings.TrimSpace(cachedText) != "" && !lyricCacheBroken(cachedText) {
		writeJSON(w, http.StatusOK, map[string]any{"text": cachedText, "cached": true, "hash": song.ID})
		return
	}
	// 按来源平台取歌词（网易云歌单/本地歌单导入的歌此前
	// 一律拿非酷狗 id 查酷狗，必然没歌词），失败跨平台
	// 严格匹配搜同版回退，见 lyric.go。坏缓存（旧转换同
	// 起点丢行，见 lyricCacheBroken）走到这里重取覆盖；
	// 重取失败宁可回旧缓存，也不能从有歌词变没歌词。
	text, err := withTimeout(25*time.Second, func() (string, error) {
		return s.lyricForSong(song)
	})
	if err != nil {
		if cachedOK && strings.TrimSpace(cachedText) != "" {
			writeJSON(w, http.StatusOK, map[string]any{"text": cachedText, "cached": true, "hash": song.ID})
			return
		}
		writeErr(w, http.StatusBadGateway, "lyric_error", "取歌词失败: "+err.Error())
		return
	}
	if strings.TrimSpace(text) != "" {
		_ = s.store.putLyric(key, text)
	}
	writeJSON(w, http.StatusOK, map[string]any{"text": text, "cached": false, "hash": song.ID})
}

// ---------- 登录 ----------

func (s *server) handleAuthQR(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	// variant=lite 为酷狗概念版扫码（二维码带概念版 appid），
	// 空/app 为酷狗正式版扫码；两边凭据分开存互不覆盖。
	var body struct {
		Variant string `json:"variant"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	variant, verr := normalizeKugouQRVariant(body.Variant)
	if verr != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", verr.Error())
		return
	}
	sess, err := withTimeout(30*time.Second, func() (*model.QRLoginSession, error) {
		return s.kugouClientFor(variant).CreateQRLoginVariant(variant)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "qr_error", "生成登录二维码失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, sess)
}

func (s *server) handleAuthQRCheck(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 key 参数")
		return
	}
	_, isLite := stripKugouLiteQRKey(key)
	variant := "app"
	if isLite {
		variant = "lite"
	}
	client := s.kugouClientFor(variant)
	res, err := client.CheckQRLoginVariant(key)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "qr_error", "查询扫码状态失败: "+err.Error())
		return
	}
	if res.Status == model.QRLoginStatusSuccess && res.Cookie != "" {
		if _, err := s.saveQRLoginCookieFor(variant, res.Cookie); err != nil {
			writeErr(w, http.StatusInternalServerError, "save_error", "保存登录凭据失败: "+err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status": res.Status, "message": res.Message,
		"logged_in": client.LoggedIn(), "variant": variant,
	})
}

// saveQRLoginCookie 保存扫码登录成功后的 Cookie。
//
// 不能直接整串存：已存串里可能已有网页字段（t/KugooID，之前导入的），
// 新扫码串是纯 App 串，整串覆盖会把网页字段冲掉，songinfo v2 又断了，
// 下次还得重导——这就是“先导 Cookie 再扫码白忙一场”的死结另一半。
// 所以走 mergeImportedCookie（existing=已存串，pasted=新扫码串）：
// 新串带完整 App 三件套时 App 字段正常覆盖成新的，已存的网页字段保留。
// 先导 Cookie 后扫码、先扫码后导 Cookie，两条顺序最终都是 merged。
// storedKugouCookie 保存前取已存串：内存串与磁盘串取并集
// （内存优先）。启动时磁盘凭据若没读进内存、或内存串落后于
// 磁盘，只拿内存串合并再保存会把磁盘上另一半登录（App 或
// 网页字段）整串冲掉——App 与网页必须同时存在（captain 定）。
// 两串账号不同时以内存为准（内存是当前登录态）。
func (s *server) storedKugouCookie() string {
	return s.storedKugouCookieFor("app")
}

// storedKugouCookieFor 按边取已存串：正式版读主凭据文件，
// 概念版读 cookie-kugou-lite.enc，两边互不串。
func (s *server) storedKugouCookieFor(variant string) string {
	client := s.kugouClientFor(variant)
	mem := client.Cookie()
	var disk string
	var err error
	if variant == "lite" {
		disk, err = s.creds.LoadPlatform(kugouLitePlatform)
	} else {
		disk, err = s.creds.Load()
	}
	if err != nil || strings.TrimSpace(disk) == "" {
		return mem
	}
	if memID, diskID := cookieUserID(mem), cookieUserID(disk); memID != "" && diskID != "" && memID != diskID {
		return mem
	}
	return unionCookieFields(disk, mem)
}

func (s *server) saveQRLoginCookie(qrCookie string) (string, error) {
	return s.saveQRLoginCookieFor("app", qrCookie)
}

// saveQRLoginCookieFor 按边保存扫码凭据：换号整串替换只
// 覆盖同项，另一边登录原样保留。
func (s *server) saveQRLoginCookieFor(variant, qrCookie string) (string, error) {
	client := s.kugouClientFor(variant)
	save := func(cookie string) error {
		if variant == "lite" {
			return s.creds.SavePlatform(kugouLitePlatform, cookie)
		}
		return s.creds.Save(cookie)
	}
	existing := s.storedKugouCookieFor(variant)
	oldID, newID := cookieUserID(existing), cookieUserID(qrCookie)
	// 换号扫码：新旧 userid 都有且不同时整串替换，旧号的网页字段
	// （t/KugooID）绝不能和新号 App token 混在一起；同号重扫或
	// 首次扫码照旧合并，保留已导入的网页字段。
	if oldID != "" && newID != "" && oldID != newID {
		log.Printf("auth qr account switch: replace stored cookie (old userid ...%s -> new userid ...%s)", last4(oldID), last4(newID))
		// 账号字段整串替换，设备身份保留（kugou_renew.go）：
		// GUID/MID/MAC/DEV 是这台机器的身份，换号也不该变新设备。
		replaced := preserveKugouDeviceIdentity(existing, qrCookie)
		if err := save(replaced); err != nil {
			return "", err
		}
		client.setCookie(replaced)
		return replaced, nil
	}
	merged, _, _ := mergeImportedCookie(existing, qrCookie)
	// 同号重扫保留旧设备身份，覆盖扫码随机生成的新设备字段，
	// 免得每次重扫都像换一台设备共号招风控。
	merged = preserveKugouDeviceIdentity(existing, merged)
	if err := save(merged); err != nil {
		return "", err
	}
	client.setCookie(merged)
	return merged, nil
}

func cookieUserID(cookie string) string {
	f := parseCookieFields(cookie)
	if id := strings.TrimSpace(f["userid"]); id != "" && id != "0" {
		return id
	}
	// 网页 Cookie 里没有 userid，用户 ID 叫 KugooID。
	return strings.TrimSpace(f["KugooID"])
}

// last4 取 ID 后四位供日志辨认账号，绝不记完整 ID 以外的凭据。
func last4(id string) string {
	if len(id) <= 4 {
		return id
	}
	return id[len(id)-4:]
}

// kugouAuthStatusMap 单边登录状态（正式/概念版同构）。
func kugouAuthStatusMap(client *kugouClient) map[string]any {
	loggedIn := client.LoggedIn()
	vip := false
	var vipErr string
	if loggedIn {
		if v, err := client.IsVIP(); err != nil {
			vipErr = err.Error()
		} else {
			vip = v
		}
	}
	ck := client.Cookie()
	appExpired, appExpiredAt := client.authExpired()
	var appExpiredAtUnix int64
	if appExpired {
		appExpiredAtUnix = appExpiredAt.Unix()
	}
	return map[string]any{
		"logged_in": loggedIn, "vip": vip, "vip_error": vipErr,
		// app_expired：App token 已确认被顶（20018+云歌单
		// status=0 双证，见 kugou_auth.go），不是自然过期；
		// 前端据此提示重扫会顶手机，不再显示假已登录。
		"app_expired":    appExpired,
		"app_expired_at": appExpiredAtUnix,
		"user_id":        cookieUserID(ck),
		// Cookie 构成：前端据此告诉用户当前是扫码登录、网页导入、
		// 还是两者合并（merged 最完整，songinfo v2 可用）。
		"cookie_source": cookieKind(ck),
		"app_cookie":    hasAppCookie(ck),
		"web_cookie":    hasWebCookie(ck),
		"songinfo_v2":   hasWebCookie(ck),
	}
}

func (s *server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	out := kugouAuthStatusMap(s.kg)
	// 概念版独立状态嵌套在 lite 下，顶层仍是正式版（旧前端
	// 兼容）；登录页左列两项各自显示状态/账号/VIP。
	out["lite"] = kugouAuthStatusMap(s.kgLite)
	writeJSON(w, http.StatusOK, out)
}

// handleAuthCookie 手动导入 Cookie（网页登录后复制的 Cookie 串），
// 用于扫码被风控时的兜底，或给扫码登录补上网页字段以解锁 songinfo v2。
// 只存本地 AES 加密文件，不上传；日志与返回值里只出现字段名，
// 不出现任何 Cookie 值。
//
// 导入是合并式的，不是替换：已存的扫码 Cookie 里的 App 身份字段
// （token/userid/KUGOU_API_MID）原样保留，网页字段（t/KugooID/
// mid/dfid 等）叠加进来。纯网页串直接替换会断掉 V5/PrivURLV6/
// 我的歌单（它们硬性要求 App 三件套），见 cookie.go。
// 粘贴的串既无网页字段又无 App 字段时拒绝，并告诉用户缺了什么。
func (s *server) handleAuthCookie(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Cookie string `json:"cookie"`
	}
	if err := decodeBody(r, &body); err != nil || strings.TrimSpace(body.Cookie) == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "cookie 不能为空")
		return
	}
	pasted := strings.TrimSpace(body.Cookie)
	pastedHasApp := hasAppCookie(pasted)
	if !hasAnyWebField(pasted) && !pastedHasApp {
		writeErr(w, http.StatusBadRequest, "bad_request",
			"无法识别登录信息：粘贴的 Cookie 里既没有网页登录字段（t、KugooID），也没有 App 登录字段（token、userid）。请在浏览器登录 www.kugou.com 后复制完整的 Cookie 再粘贴")
		return
	}
	// 异号导入拒绝：导入串的账号（KugooID/userid）与已存账号不同时，
	// 静默合并会把两个账号的字段混在一起。明确报错，让用户先退出再导入。
	if existingID, pastedID := cookieUserID(s.storedKugouCookie()), cookieUserID(pasted); existingID != "" && pastedID != "" && existingID != pastedID {
		writeErr(w, http.StatusBadRequest, "account_mismatch",
			"账号不一致：导入的 Cookie 是另一个酷狗账号，与当前登录账号不同，不能合并。请先退出登录，再导入这个账号的 Cookie")
		return
	}
	// 网页串与已存串合并；App 风格的串（无网页字段）保持旧行为原样存入。
	merged, added, missing := mergeImportedCookie(s.storedKugouCookie(), pasted)
	if err := s.creds.Save(merged); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存凭据失败: "+err.Error())
		return
	}
	s.kg.setCookie(merged)
	// 文案按合并后的实际状态写，不要只按这次粘贴的串写：
	// 之前已导过网页字段、这次只补 App 串时，songinfo v2 仍是可用的。
	var msg string
	switch {
	case hasWebCookie(merged):
		msg = "已导入网页登录：songinfo v2 已可用（t、KugooID 已补上）"
	case hasAnyWebField(pasted):
		msg = "已导入网页登录，但仍缺字段 " + strings.Join(missing, "、") + "，songinfo v2 仍不可用：请确认复制的是登录后 www.kugou.com 的完整 Cookie"
	default:
		msg = "已导入 App 登录信息；未含网页字段 t、KugooID，songinfo v2 仍不可用"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"logged_in":          true,
		"user_id":            cookieUserID(merged),
		"cookie_source":      cookieKind(merged),
		"app_cookie":         hasAppCookie(merged),
		"web_cookie":         hasWebCookie(merged),
		"songinfo_v2":        hasWebCookie(merged),
		"added_web_fields":   added,
		"missing_web_fields": missing,
		"message":            msg,
	})
}

// handleAuthPhone 手机号验证码登录：music-lib 未提供该接口，
// MVP 暂不实现，返回 501（不要假装能登录）。
func (s *server) handleAuthPhone(w http.ResponseWriter, r *http.Request) {
	writeErr(w, http.StatusNotImplemented, "not_implemented",
		"手机号验证码登录尚未实现（music-lib 未提供酷狗短信登录接口）；请用扫码登录，或用网页登录后导入 Cookie")
}

func (s *server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	// variant=lite 只退概念版，空/app 只退正式版，互不影响。
	var body struct {
		Variant string `json:"variant"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	variant, verr := normalizeKugouQRVariant(body.Variant)
	if verr != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", verr.Error())
		return
	}
	if variant == "lite" {
		_ = s.creds.ClearPlatform(kugouLitePlatform)
		s.clearProfile(kugouLitePlatform)
	} else {
		_ = s.creds.Clear()
		s.clearProfile("kugou")
	}
	s.kugouClientFor(variant).setCookie("")
	writeJSON(w, http.StatusOK, map[string]any{"logged_in": false, "variant": variant})
}

// ---------- 历史 / 收藏 / 搜索历史 / 缓存 / 设置 ----------

func (s *server) handleHistory(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		items, err := s.store.listHistory(limit)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var m songMeta
		if err := decodeBody(r, &m); err != nil || m.Hash == "" {
			writeErr(w, http.StatusBadRequest, "bad_request", "需要 songMeta（含 hash）")
			return
		}
		if err := s.store.addHistory(m); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete:
		if err := s.store.clearHistory(); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

// handleHistoryWeekly 听歌周报：最近 days 天（默认 7，
// 钳 1–30）播放次数聚合。时长为歌曲全长累计估算，
// 口径由前端明说。
func (s *server) handleHistoryWeekly(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET")
		return
	}
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	if days <= 0 || days > 30 {
		days = 7
	}
	// 窗口 = 含今天在内的最近 days 个自然日（本机时区零点起），
	// 与前端每日柱状的日期序列对齐。
	now := time.Now()
	since := time.Date(now.Year(), now.Month(), now.Day()-(days-1),
		0, 0, 0, 0, now.Location()).Unix()
	stats, err := s.store.weeklyStats(since, days)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *server) handleFavorites(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		items, err := s.store.listFavorites()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var m songMeta
		if err := decodeBody(r, &m); err != nil || m.Hash == "" {
			writeErr(w, http.StatusBadRequest, "bad_request", "需要 songMeta（含 hash）")
			return
		}
		if err := s.store.addFavorite(m); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete:
		hash := strings.TrimSpace(r.URL.Query().Get("hash"))
		if hash == "" {
			writeErr(w, http.StatusBadRequest, "bad_request", "缺少 hash 参数")
			return
		}
		if err := s.store.removeFavorite(hash); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

func (s *server) handleSearchHistory(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		items, err := s.store.listSearchHistory(20)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var body struct {
			Q string `json:"q"`
		}
		if err := decodeBody(r, &body); err != nil || strings.TrimSpace(body.Q) == "" {
			writeErr(w, http.StatusBadRequest, "bad_request", "q 不能为空")
			return
		}
		_ = s.store.addSearchHistory(strings.TrimSpace(body.Q))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete:
		// 带 q 删单条，不带 q 清空全部。
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		var err error
		if q != "" {
			err = s.store.removeSearchHistory(q)
		} else {
			err = s.store.clearSearchHistory()
		}
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

func (s *server) handleCacheStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.cache.status())
}

// handleCacheList 列出已缓存歌曲：歌名/歌手/封面从历史或收藏补，
// 带档位、体积、缓存时间。前端「已缓存」页点播走正常播放路径，
// handleSongURL 切换优先：auto/同档命中缓存断网也能播，
// 显式切到不同档位重新取链覆盖（待真机验证）。
func (s *server) handleCacheList(w http.ResponseWriter, r *http.Request) {
	items, err := s.cache.list()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "cache_error", err.Error())
		return
	}
	if items == nil {
		items = []*cachedSong{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

// handleCacheItem 删除单首缓存：DELETE /api/cache/item?hash=...
func (s *server) handleCacheItem(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 DELETE")
		return
	}
	hash := strings.TrimSpace(r.URL.Query().Get("hash"))
	if hash == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 hash 参数")
		return
	}
	if err := s.cache.remove(hash); err != nil {
		writeErr(w, http.StatusInternalServerError, "cache_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *server) handleCacheClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	if err := s.cache.clear(); err != nil {
		writeErr(w, http.StatusInternalServerError, "cache_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *server) handleSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		settings, err := s.store.getSettings()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		// 新手引导标记：键不存在且已有存量使用痕迹（同意过免责
		// 声明/有播放记录）是老用户，直接落盘标完成不再弹；键
		// 存在但为空是设置页「重新看」清的标记，不动。全新用户
		// 补空值，前端首次弹一次，跳过/完成写 1。
		if _, ok := settings["onboarding_done"]; !ok {
			if settings["disclaimer_accepted_version"] != "" || settings["playback_state"] != "" {
				settings["onboarding_done"] = "1"
				_ = s.store.setSetting("onboarding_done", "1")
			} else {
				settings["onboarding_done"] = ""
			}
		}
		// 补默认值。
		if _, ok := settings["cache_max_bytes"]; !ok {
			settings["cache_max_bytes"] = "2147483648"
		}
		if _, ok := settings["cache_max_count"]; !ok {
			settings["cache_max_count"] = "50"
		}
		if _, ok := settings["quality"]; !ok {
			settings["quality"] = "auto"
		} else if migrated := normalizeQuality(settings["quality"]); migrated != settings["quality"] {
			// 旧设置里的假档位 low/higher 迁移到真实档位并落盘，
			// 不丢数据，之后读到的都是四档之一。
			settings["quality"] = migrated
			_ = s.store.setSetting("quality", migrated)
		}
		if _, ok := settings["desktop_lyric"]; !ok {
			settings["desktop_lyric"] = "0"
		}
		if _, ok := settings["restore_playback"]; !ok {
			settings["restore_playback"] = "1"
		}
		if _, ok := settings["eq_preset"]; !ok {
			settings["eq_preset"] = "flat"
		}
		if _, ok := settings["eq_gains"]; !ok {
			settings["eq_gains"] = "[0,0,0,0,0,0,0,0,0,0]"
		}
		if _, ok := settings["lyric_translation"]; !ok {
			settings["lyric_translation"] = "1"
		}
		if _, ok := settings["lyric_roma"]; !ok {
			settings["lyric_roma"] = "0"
		}
		if _, ok := settings["lyric_translation_font_size"]; !ok {
			settings["lyric_translation_font_size"] = "16"
		}
		// 桌面/全屏歌词设置分开（captain 定）：新键缺失时用旧
		// 共享键迁移打底，旧值不丢，之后各自改各自的。
		for _, m := range [][2]string{
			{"desktop_lyric_translation", "lyric_translation"},
			{"desktop_lyric_roma", "lyric_roma"},
			{"fullscreen_lyric_translation", "lyric_translation"},
			{"fullscreen_lyric_roma", "lyric_roma"},
			{"fullscreen_lyric_translation_font_size", "lyric_translation_font_size"},
		} {
			if _, ok := settings[m[0]]; !ok {
				if v, ok := settings[m[1]]; ok {
					settings[m[0]] = v
				}
			}
		}
		// 桌面歌词自定义：默认值 极简细字/等线/34px/字间距0/正文白色/高亮蓝色/全透明。
		if _, ok := settings["desktop_lyric_style"]; !ok {
			settings["desktop_lyric_style"] = "minimal"
		} else if settings["desktop_lyric_style"] == "current" || settings["desktop_lyric_style"] == "flow" {
			// 现版纯色/逐字跳动已删除（captain 定），老值迁移到极简细字并落盘。
			settings["desktop_lyric_style"] = "minimal"
			_ = s.store.setSetting("desktop_lyric_style", "minimal")
		} else if settings["desktop_lyric_style"] == "v-moon-random" {
			// 月亮随机已删除（captain 定），老值迁移到月亮固定并落盘。
			settings["desktop_lyric_style"] = "v-moon"
			_ = s.store.setSetting("desktop_lyric_style", "v-moon")
		}
		if _, ok := settings["desktop_lyric_badge"]; !ok {
			settings["desktop_lyric_badge"] = "follow"
		}
		if _, ok := settings["desktop_lyric_multi_line"]; !ok {
			settings["desktop_lyric_multi_line"] = "0"
		}
		// 桌面歌词颜色加深：默认关，工具条「深」/设置页可开。
		if _, ok := settings["desktop_lyric_color_deepen"]; !ok {
			settings["desktop_lyric_color_deepen"] = "0"
		}
		if _, ok := settings["desktop_lyric_color_deepen_level"]; !ok {
			// 旧存档只有开关：开=100 保持原加深观感，关=0。
			if settings["desktop_lyric_color_deepen"] == "1" {
				settings["desktop_lyric_color_deepen_level"] = "100"
			} else {
				settings["desktop_lyric_color_deepen_level"] = "0"
			}
		}
		if _, ok := settings["desktop_lyric_font"]; !ok {
			settings["desktop_lyric_font"] = "dengxian"
		}
		if _, ok := settings["desktop_lyric_font_size"]; !ok {
			settings["desktop_lyric_font_size"] = "34"
		}
		if _, ok := settings["desktop_lyric_letter_spacing"]; !ok {
			settings["desktop_lyric_letter_spacing"] = "0"
		}
		if _, ok := settings["desktop_lyric_color"]; !ok {
			settings["desktop_lyric_color"] = "#ffffff"
		}
		if _, ok := settings["desktop_lyric_highlight_color"]; !ok {
			settings["desktop_lyric_highlight_color"] = "#4da3ff"
		}
		// 双色显式自定义标记：白色/蓝色本身可选，不能拿默认值
		// 当哨兵。旧存档无标记时按旧规则推断（偏离白/蓝才算
		// 自定义）回填响应，旧观感不变；前端存盘后以标记为准。
		if _, ok := settings["desktop_lyric_color_custom"]; !ok {
			if settings["desktop_lyric_color"] != "#ffffff" {
				settings["desktop_lyric_color_custom"] = "1"
			} else {
				settings["desktop_lyric_color_custom"] = "0"
			}
		}
		if _, ok := settings["desktop_lyric_highlight_custom"]; !ok {
			if settings["desktop_lyric_highlight_color"] != "#4da3ff" {
				settings["desktop_lyric_highlight_custom"] = "1"
			} else {
				settings["desktop_lyric_highlight_custom"] = "0"
			}
		}
		// 全屏双色/字距新键缺失时用桌面旧共享值迁移（此时桌面
		// 默认与自定义标记推断已填好）。
		for _, m := range [][2]string{
			{"fullscreen_lyric_color", "desktop_lyric_color"},
			{"fullscreen_lyric_highlight_color", "desktop_lyric_highlight_color"},
			{"fullscreen_lyric_color_custom", "desktop_lyric_color_custom"},
			{"fullscreen_lyric_highlight_custom", "desktop_lyric_highlight_custom"},
			{"fullscreen_lyric_letter_spacing", "desktop_lyric_letter_spacing"},
		} {
			if _, ok := settings[m[0]]; !ok {
				settings[m[0]] = settings[m[1]]
			}
		}
		for k, v := range map[string]string{
			"fullscreen_lyric_color": "#ffffff", "fullscreen_lyric_highlight_color": "#4da3ff",
			"fullscreen_lyric_color_custom": "0", "fullscreen_lyric_highlight_custom": "0",
			"fullscreen_lyric_letter_spacing": "0", "fullscreen_lyric_translation": "1",
			"fullscreen_lyric_roma": "0", "fullscreen_lyric_translation_font_size": "16",
			"desktop_lyric_translation": "1", "desktop_lyric_roma": "0",
		} {
			if _, ok := settings[k]; !ok {
				settings[k] = v
			}
		}
		if _, ok := settings["desktop_lyric_opacity"]; !ok {
			settings["desktop_lyric_opacity"] = "0"
		}
		if _, ok := settings["desktop_lyric_locked"]; !ok {
			settings["desktop_lyric_locked"] = "0"
		}
		// 桌面歌词鼠标远离自动半透明：默认开，工具条可关。
		if _, ok := settings["desktop_lyric_auto_fade"]; !ok {
			settings["desktop_lyric_auto_fade"] = "1"
		}
		// 全屏歌词版式：默认素心如简（captain 2026-12-15 定，原默认雾里看花）。
		if _, ok := settings["fullscreen_layout"]; !ok {
			settings["fullscreen_layout"] = "minimal"
		}
		// 全屏律动条开关：默认开，七版式通用。
		if _, ok := settings["fullscreen_spectrum"]; !ok {
			settings["fullscreen_spectrum"] = "1"
		}
		// 全屏背景透明度百分比：默认 100 不透明，只透背景层。
		if _, ok := settings["fullscreen_opacity"]; !ok {
			settings["fullscreen_opacity"] = "100"
		}
		if _, ok := settings["fullscreen_autohide"]; !ok {
			settings["fullscreen_autohide"] = "0"
		}
		// 透明装饰：默认纯素无装饰直接看桌面，可多选逗号串叠加。
		if _, ok := settings["fullscreen_decor"]; !ok {
			settings["fullscreen_decor"] = "plain"
		} else if strings.Contains(settings["fullscreen_decor"], "aurora") {
			// 极光幕已删除（captain 定）；装饰多选逗号串里剔除它，
			// 剔空回纯素，其余保留并落盘。
			kept := []string{}
			for _, part := range strings.Split(settings["fullscreen_decor"], ",") {
				if part = strings.TrimSpace(part); part != "" && part != "aurora" && part != "plain" {
					kept = append(kept, part)
				}
			}
			next := "plain"
			if len(kept) > 0 {
				next = strings.Join(kept, ",")
			}
			settings["fullscreen_decor"] = next
			_ = s.store.setSetting("fullscreen_decor", next)
		}
		// 歌词位置偏移 px（居中基准）：默认 0,0。
		if _, ok := settings["fullscreen_lyric_x"]; !ok {
			settings["fullscreen_lyric_x"] = "0"
		}
		if _, ok := settings["fullscreen_lyric_y"]; !ok {
			settings["fullscreen_lyric_y"] = "0"
		}
		// 歌曲记忆开关：默认开，每首歌记自己的配置。
		if _, ok := settings["song_memory"]; !ok {
			settings["song_memory"] = "1"
		}
		// 新歌自动推荐版式默认关（captain 2026-12-15 定默认素心如简+素心，
		// 推荐会覆盖默认；手动开启仍可用）。桌面配色同步默认开。
		if _, ok := settings["fullscreen_auto_recommend"]; !ok {
			settings["fullscreen_auto_recommend"] = "0"
		}
		if _, ok := settings["desktop_lyric_sync_fs_color"]; !ok {
			settings["desktop_lyric_sync_fs_color"] = "1"
		}
		// 主界面主题：默认深蓝紫玻璃，四主题+自定义可切换。
		if _, ok := settings["app_theme"]; !ok {
			settings["app_theme"] = "blue-purple"
		}
		if _, ok := settings["app_theme_bg_type"]; !ok {
			settings["app_theme_bg_type"] = ""
		}
		if _, ok := settings["app_theme_bg_name"]; !ok {
			settings["app_theme_bg_name"] = ""
		}
		if _, ok := settings["app_theme_bg_shade"]; !ok {
			settings["app_theme_bg_shade"] = "40"
		}
		// 全屏歌词自定义背景：默认关，上传后开；与透明度/装饰独立。
		if _, ok := settings["fullscreen_bg_enabled"]; !ok {
			settings["fullscreen_bg_enabled"] = "0"
		}
		if _, ok := settings["fullscreen_bg_type"]; !ok {
			settings["fullscreen_bg_type"] = ""
		}
		if _, ok := settings["fullscreen_bg_name"]; !ok {
			settings["fullscreen_bg_name"] = ""
		}
		// 下载目录：空 = 数据目录/downloads（download.go 兜底）。
		// download_dir_default 是算出来的实际默认路径，只给前端
		// 显示用（写清楚默认在哪），不在保存白名单里、不会落盘。
		if _, ok := settings["download_dir"]; !ok {
			settings["download_dir"] = ""
		}
		settings["download_dir_default"] = filepath.Join(s.dataDir, "downloads")
		// 全屏歌词字号缩放百分比：默认 100 定版，60–160。
		if _, ok := settings["fullscreen_lyric_font_scale"]; !ok {
			settings["fullscreen_lyric_font_scale"] = "100"
		}
		if _, ok := settings["fullscreen_lyric_font"]; !ok {
			// 全屏字体与桌面分开；旧存档没这键时用桌面字体打底。
			settings["fullscreen_lyric_font"] = settings["desktop_lyric_font"]
		}
		// 全局音量（0=静音）+ 静音前音量：重启恢复上次音量，
		// 默认与前端初始音量一致 0.8。歌曲记忆音量另存每首歌。
		if _, ok := settings["volume"]; !ok {
			settings["volume"] = "0.8"
		}
		if _, ok := settings["volume_before_mute"]; !ok {
			settings["volume_before_mute"] = "0.8"
		}
		// 无缝播放交叉淡化秒数 / 迷你播放器开关：前端用，默认关。
		if _, ok := settings["crossfade_seconds"]; !ok {
			settings["crossfade_seconds"] = "0"
		}
		if _, ok := settings["mini_player"]; !ok {
			settings["mini_player"] = "0"
		}
		// 免责声明同意版本：空/旧版表示未同意当前版，前端首次
		// 打开拦截弹窗，点同意后存当前版本号，之后不再弹。
		if _, ok := settings["disclaimer_accepted_version"]; !ok {
			settings["disclaimer_accepted_version"] = ""
		}
		// home_playlist_page 是推荐歌单轮换的内部状态，不外露
		// 给前端设置（保存白名单也没有它，前端改不了）。
		delete(settings, "home_playlist_page")
		writeJSON(w, http.StatusOK, settings)
	case http.MethodPost:
		var body map[string]string
		if err := decodeBody(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败")
			return
		}
		for k, v := range body {
			if k == "quality" {
				v = normalizeQuality(v)
			}
			switch k {
			case "cache_max_bytes", "cache_max_count", "quality", "quality_network_auto", "desktop_lyric", "restore_playback", "playback_state", "eq_preset", "eq_gains", "lyric_translation", "lyric_roma", "lyric_translation_font_size", "desktop_lyric_translation", "desktop_lyric_roma", "fullscreen_lyric_color", "fullscreen_lyric_highlight_color", "fullscreen_lyric_color_custom", "fullscreen_lyric_highlight_custom", "fullscreen_lyric_letter_spacing", "fullscreen_lyric_translation", "fullscreen_lyric_roma", "fullscreen_lyric_translation_font_size", "desktop_lyric_style", "desktop_lyric_font", "desktop_lyric_font_size", "desktop_lyric_letter_spacing", "desktop_lyric_color", "desktop_lyric_highlight_color", "desktop_lyric_color_custom", "desktop_lyric_highlight_custom", "desktop_lyric_opacity", "desktop_lyric_badge", "desktop_lyric_multi_line", "desktop_lyric_color_deepen", "desktop_lyric_color_deepen_level", "desktop_lyric_locked", "desktop_lyric_auto_fade", "fullscreen_layout", "fullscreen_spectrum", "fullscreen_opacity", "fullscreen_autohide", "fullscreen_decor", "fullscreen_lyric_x", "fullscreen_lyric_y", "song_memory", "global_config_mode", "fullscreen_bg_file", "lyric_time_offset_ms", "app_theme", "app_theme_bg_type", "app_theme_bg_name", "app_theme_bg_shade", "fullscreen_bg_enabled", "fullscreen_bg_type", "fullscreen_bg_name", "download_dir", "crossfade_seconds", "mini_player", "volume", "volume_before_mute", "fullscreen_lyric_font_scale", "fullscreen_lyric_font", "fullscreen_topbar_pinned", "fullscreen_sub_move_pinned_v1", "disliked_songs", "disclaimer_accepted_version", "onboarding_done", "fullscreen_presets", "fullscreen_decor_density", "fullscreen_auto_recommend", "desktop_lyric_sync_fs_color", "lyric_anim_style":
				if err := s.store.setSetting(k, v); err != nil {
					writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
					return
				}
			default:
				// 附属行偏移按版式存 fullscreen_sub_offset_<layout>，
				// 键名带版式后缀没法逐个列白名单，按前缀放行。
				if strings.HasPrefix(k, "fullscreen_sub_offset_") {
					if err := s.store.setSetting(k, v); err != nil {
						writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
						return
					}
					continue
				}
				writeErr(w, http.StatusBadRequest, "bad_request", "不支持的设置项: "+k)
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete: // 批量清除全部歌曲记忆
		n, err := s.store.clearSongMemory()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deleted": n})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

// 歌曲记忆：GET ?hash= 读这首歌记的配置（没有 found=false），
// POST {hash, config} 存。config 是前端 JSON 对象，原样存取，
// 字段合法性前端归一化，这里只校验是 JSON 对象防脏数据。
func (s *server) handleSongMemory(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		hash := r.URL.Query().Get("hash")
		if hash == "" { // 列全部（歌曲记忆备份管理）
			entries, err := s.store.listSongMemory()
			if err != nil {
				writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"entries": entries})
			return
		}
		cfg, found := s.store.getSongMemory(hash)
		if !found {
			writeJSON(w, http.StatusOK, map[string]any{"found": false, "config": nil})
			return
		}
		var parsed map[string]any
		if err := json.Unmarshal([]byte(cfg), &parsed); err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"found": false, "config": nil})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"found": true, "config": parsed})
	case http.MethodPost:
		var body struct {
			Hash   string          `json:"hash"`
			Config json.RawMessage `json:"config"`
		}
		if err := decodeBody(r, &body); err != nil || body.Hash == "" || len(body.Config) == 0 {
			writeErr(w, http.StatusBadRequest, "bad_request", "缺 hash/config")
			return
		}
		var parsed map[string]any
		if err := json.Unmarshal(body.Config, &parsed); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "config 不是 JSON 对象")
			return
		}
		if err := s.store.putSongMemory(body.Hash, string(body.Config)); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST")
	}
}
