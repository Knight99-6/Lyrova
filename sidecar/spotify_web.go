package main

// Spotify 免密钥授权登录（captain 2026-12-23 批准非官方路，
// 自备密钥官方路并存不删）：借官方桌面客户端身份走 PKCE
// 授权，用户不用建开发者应用。公开 Web API 对这种登录一律
// 429，资料/歌单/搜索走 Spotify 自家应用的私有查询服务
// （pathfinder persisted query，只发操作名+哈希）。哈希会被
// 平台轮换，失效时如实报「接口已更新」并引导自备密钥路，
// 不拿假数据冒充。播放需 Premium（原生播放阶段二，见
// spotify_play.go）；不参与酷狗缺版权补播的音频直取——
// Spotify 歌单里的歌点播时先走本平台原生播放，失败再由
// 全平台竞速搜同版（界面标实际来源）。

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// spotifyWebClientID 官方桌面客户端身份（开源播放器共用）。
// 授权页显示的应用名是 Spotify 自己的。回跳地址只认
// 127.0.0.1:5588/login（实测口径），别自选端口。
const spotifyWebClientID = "65b708073fc0480ea92a077233ca87bd"
const spotifyWebRedirectURI = "http://127.0.0.1:5588/login"

const spotifyWebScopes = "app-remote-control playlist-modify playlist-modify-private " +
	"playlist-modify-public playlist-read playlist-read-collaborative playlist-read-private " +
	"streaming ugc-image-upload user-follow-modify user-follow-read user-library-modify " +
	"user-library-read user-modify user-modify-playback-state user-modify-private " +
	"user-personalized user-read-birthdate user-read-currently-playing user-read-email " +
	"user-read-play-history user-read-playback-position user-read-playback-state " +
	"user-read-private user-read-recently-played user-top-read"

// pathfinder persisted query 哈希（2026-10-08 口径，平台轮换
// 后失效：响应 errors 带 PersistedQueryNotFound）。
var spotifyPersistedHashes = map[string]string{
	"profileAttributes":  "53bcb064f6cd18c23f752bc324a791194d20df612d8e1239c735144ab0399ced",
	"libraryV3":          "390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455",
	"fetchLibraryTracks": "087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240",
	"fetchPlaylist":      "cd2275433b29f7316176e7b5b5e098ae7744724e1a52d63549c76636b3257749",
	"searchTracks":       "bc1ca2fcd0ba1013a0fc88e6cc4f190af501851e3dafd3e1ef85840297694428",
}

var (
	spotifyWebMu        sync.Mutex
	spotifyWebVerifier  string
	spotifyWebState     string
	spotifyWebListener  net.Listener
	spotifyWebRefreshMu sync.Mutex
)

func spotifyWebAuthURL(verifier, state string) string {
	q := url.Values{
		"client_id":             {spotifyWebClientID},
		"response_type":         {"code"},
		"redirect_uri":          {spotifyWebRedirectURI},
		"scope":                 {spotifyWebScopes},
		"code_challenge_method": {"S256"},
		"code_challenge":        {pkceChallenge(verifier)},
		"state":                 {state},
	}
	return "https://accounts.spotify.com/authorize?" + q.Encode()
}

// handleSpotifyWebStart 免密钥授权：不用填 Client ID，
// 打开官方授权页点同意，回跳本机 5588 自动存令牌。
func (s *server) handleSpotifyWebStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	spotifyWebMu.Lock()
	spotifyWebVerifier = randomToken(64)
	spotifyWebState = randomToken(16)
	verifier, state := spotifyWebVerifier, spotifyWebState
	spotifyWebMu.Unlock()
	if err := s.ensureSpotifyWebCallback(); err != nil {
		writeErr(w, http.StatusInternalServerError, "listen_error",
			"本机回调端口 5588 被占用，请关掉占用它的程序再试（Spotify 桌面客户端可能占着）")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_url": spotifyWebAuthURL(verifier, state),
		"message":  "在浏览器登录 Spotify 并同意授权，完成后自动存本机。播放需 Premium。",
	})
}

func (s *server) ensureSpotifyWebCallback() error {
	spotifyWebMu.Lock()
	defer spotifyWebMu.Unlock()
	if spotifyWebListener != nil {
		return nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:5588")
	if err != nil {
		return err
	}
	spotifyWebListener = ln
	mux := http.NewServeMux()
	mux.HandleFunc("/login", s.handleSpotifyWebCallback)
	go func() { _ = http.Serve(ln, mux) }()
	return nil
}

func (s *server) handleSpotifyWebCallback(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	state := r.URL.Query().Get("state")
	spotifyWebMu.Lock()
	verifier, wantState := spotifyWebVerifier, spotifyWebState
	spotifyWebMu.Unlock()
	if code == "" || state == "" || state != wantState {
		http.Error(w, "授权失败，请回 Lyrova 重试", http.StatusBadRequest)
		return
	}
	tok, err := spotifyTokenRequest(url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {spotifyWebRedirectURI},
		"client_id":     {spotifyWebClientID},
		"code_verifier": {verifier},
	})
	if err != nil {
		http.Error(w, "换令牌失败："+err.Error(), http.StatusBadGateway)
		return
	}
	if err := s.saveJSONPlatform("spotify-web", tok); err != nil {
		http.Error(w, "保存令牌失败", http.StatusInternalServerError)
		return
	}
	resetProfileThrottle("spotify")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = io.WriteString(w, "<h2>Spotify 登录成功，可以关掉这个页面回 Lyrova 了。</h2>")
}

// spotifyWebAccessToken 免密钥路令牌：临期自动续期，
// refresh_token 约 6 个月失效，invalid_grant 才清登录。
func (s *server) spotifyWebAccessToken() (string, error) {
	var tok spotifyTokens
	if !s.loadJSONPlatform("spotify-web", &tok) || tok.AccessToken == "" {
		return "", fmt.Errorf("还没用免密钥方式登录 Spotify")
	}
	if time.Now().Unix() < tok.ExpiresAt-60 {
		return tok.AccessToken, nil
	}
	spotifyWebRefreshMu.Lock()
	defer spotifyWebRefreshMu.Unlock()
	// single-flight：等锁期间别人可能已续好。
	if s.loadJSONPlatform("spotify-web", &tok) &&
		time.Now().Unix() < tok.ExpiresAt-60 {
		return tok.AccessToken, nil
	}
	if tok.RefreshToken == "" {
		return "", fmt.Errorf("Spotify 登录已过期，请重新授权")
	}
	fresh, err := spotifyTokenRequest(url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {tok.RefreshToken},
		"client_id":     {spotifyWebClientID},
	})
	if err != nil {
		if strings.Contains(err.Error(), "invalid_grant") {
			_ = s.creds.ClearPlatform("spotify-web")
			return "", fmt.Errorf("Spotify 登录已过期（约 6 个月），请重新授权")
		}
		return "", err
	}
	if fresh.RefreshToken == "" {
		fresh.RefreshToken = tok.RefreshToken
	}
	_ = s.saveJSONPlatform("spotify-web", fresh)
	return fresh.AccessToken, nil
}

func (s *server) spotifyWebLoggedIn() bool {
	var tok spotifyTokens
	return s.loadJSONPlatform("spotify-web", &tok) && tok.AccessToken != ""
}

// spotifyFallbackAppVersion 网页播放器版本兜底（动态抓不到时用）。
const spotifyFallbackAppVersion = "1.3.16.1942.g3918cbfbd49a"

var (
	spotifyAppVersionMu     sync.Mutex
	spotifyAppVersionCached string
	spotifyAppVersionAt     time.Time
)

var spotifyAppServerConfigRe = regexp.MustCompile(
	`id="appServerConfig"[^>]*>([^<]+)<`)

// parseSpotifyAppVersion 从 open.spotify.com 首页 appServerConfig
// （base64 JSON）取 clientVersion，spotify-app-version 头用。
func parseSpotifyAppVersion(html string) string {
	m := spotifyAppServerConfigRe.FindStringSubmatch(html)
	if m == nil {
		return ""
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(m[1]))
	if err != nil {
		return ""
	}
	var cfg struct {
		ClientVersion string `json:"clientVersion"`
	}
	if json.Unmarshal(raw, &cfg) != nil {
		return ""
	}
	return strings.TrimSpace(cfg.ClientVersion)
}

// spotifyAppVersion 当前网页播放器版本：动态抓首页、缓存 6 小时，
// 抓不到用兜底常量。版本太旧私有查询会被平台拒（403）。
func spotifyAppVersion() string {
	spotifyAppVersionMu.Lock()
	if spotifyAppVersionCached != "" &&
		time.Since(spotifyAppVersionAt) < 6*time.Hour {
		v := spotifyAppVersionCached
		spotifyAppVersionMu.Unlock()
		return v
	}
	spotifyAppVersionMu.Unlock()
	version := ""
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		"https://open.spotify.com/", nil)
	if err == nil {
		req.Header.Set("User-Agent", spotifyBrowserUA)
		if resp, err := foreignHTTPClient.Do(req); err == nil {
			raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
			resp.Body.Close()
			version = parseSpotifyAppVersion(string(raw))
		}
	}
	if version == "" {
		version = spotifyFallbackAppVersion
	}
	spotifyAppVersionMu.Lock()
	spotifyAppVersionCached = version
	spotifyAppVersionAt = time.Now()
	spotifyAppVersionMu.Unlock()
	return version
}

const spotifyBrowserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
	"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// setSpotifyWebHeaders 私有接口请求头（knight 真机实证：只带
// Authorization 时 pathfinder 全回 HTTP 403，资料/歌单/搜索
// 都拉不到；网页播放器同款请求带 app-platform、
// spotify-app-version、Origin/Referer 才放行）。
func setSpotifyWebHeaders(req *http.Request, token string) {
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Accept-Language", "zh-CN")
	req.Header.Set("app-platform", "WebPlayer")
	req.Header.Set("spotify-app-version", spotifyAppVersion())
	req.Header.Set("Origin", "https://open.spotify.com")
	req.Header.Set("Referer", "https://open.spotify.com/")
	req.Header.Set("User-Agent", spotifyBrowserUA)
}

// spotifyPathfinder 私有查询：只发操作名+持久化哈希。
func (s *server) spotifyPathfinder(ctx context.Context, operation string, variables map[string]any) (map[string]any, error) {
	hash, ok := spotifyPersistedHashes[operation]
	if !ok {
		return nil, fmt.Errorf("未知 Spotify 查询 %s", operation)
	}
	token, err := s.spotifyWebAccessToken()
	if err != nil {
		return nil, err
	}
	body, _ := json.Marshal(map[string]any{
		"variables":     variables,
		"operationName": operation,
		"extensions": map[string]any{
			"persistedQuery": map[string]any{"version": 1, "sha256Hash": hash},
		},
	})
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		"https://api-partner.spotify.com/pathfinder/v2/query", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	setSpotifyWebHeaders(req, token)
	req.Header.Set("Content-Type", "application/json;charset=UTF-8")
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("Spotify 查询响应不合法（HTTP %d）", resp.StatusCode)
	}
	if errs, ok := out["errors"].([]any); ok && len(errs) > 0 {
		msg := fmt.Sprint(errs[0])
		if strings.Contains(msg, "PersistedQueryNotFound") {
			return nil, fmt.Errorf("Spotify 接口已更新（查询哈希失效），请先用自备密钥路或等 Lyrova 更新")
		}
		return nil, fmt.Errorf("Spotify 查询失败：%s", truncateStr(msg, 160))
	}
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Spotify 查询失败（HTTP %d）：%s",
			resp.StatusCode, truncateStr(strings.TrimSpace(string(raw)), 160))
	}
	data, _ := out["data"].(map[string]any)
	if data == nil {
		return nil, fmt.Errorf("Spotify 查询没返回数据")
	}
	return data, nil
}

func truncateStr(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

// ---- 通用字段提取（私有接口形态逐来源不同，容错取） ----

func digMap(m map[string]any, keys ...string) map[string]any {
	cur := m
	for _, k := range keys {
		next, _ := cur[k].(map[string]any)
		if next == nil {
			return nil
		}
		cur = next
	}
	return cur
}

func digStr(m map[string]any, keys ...string) string {
	if len(keys) == 0 {
		return ""
	}
	parent := digMap(m, keys[:len(keys)-1]...)
	if parent == nil {
		return ""
	}
	v, _ := parent[keys[len(keys)-1]].(string)
	return v
}

func digList(m map[string]any, keys ...string) []any {
	if len(keys) == 0 {
		return nil
	}
	parent := digMap(m, keys[:len(keys)-1]...)
	if parent == nil {
		return nil
	}
	v, _ := parent[keys[len(keys)-1]].([]any)
	return v
}

func digNum(m map[string]any, keys ...string) float64 {
	if len(keys) == 0 {
		return 0
	}
	parent := digMap(m, keys[:len(keys)-1]...)
	if parent == nil {
		return 0
	}
	v, _ := parent[keys[len(keys)-1]].(float64)
	return v
}

// spotifyCoverURL 从 images/coverArt 的 sources 取最大图。
func spotifyCoverURL(data map[string]any) string {
	for _, path := range [][]string{
		{"images", "items"}, {"coverArt", "sources"}, {"images", "sources"},
		{"albumOfTrack", "coverArt", "sources"},
	} {
		items := digList(data, path...)
		best, bestW := "", -1.0
		var walk func(v any)
		walk = func(v any) {
			switch t := v.(type) {
			case map[string]any:
				if u, _ := t["url"].(string); u != "" {
					w, _ := t["width"].(float64)
					if w > bestW {
						best, bestW = u, w
					}
				}
				for _, sub := range t {
					walk(sub)
				}
			case []any:
				for _, sub := range t {
					walk(sub)
				}
			}
		}
		for _, it := range items {
			walk(it)
		}
		if best != "" {
			return best
		}
	}
	return ""
}

func spotifyArtists(data map[string]any) string {
	var names []string
	for _, it := range digList(data, "artists", "items") {
		m, _ := it.(map[string]any)
		if m == nil {
			continue
		}
		if n := digStr(m, "profile", "name"); n != "" {
			names = append(names, n)
		} else if n, _ := m["name"].(string); n != "" {
			names = append(names, n)
		}
	}
	if len(names) == 0 {
		if n := digStr(data, "firstArtist", "items"); n != "" {
			names = append(names, n)
		}
		for _, it := range digList(data, "firstArtist", "items") {
			m, _ := it.(map[string]any)
			if n := digStr(m, "profile", "name"); n != "" {
				names = append(names, n)
			}
		}
	}
	return strings.Join(names, " / ")
}

// spotifyTrackToSong 私有接口 track data → 通用 Song。
// 非歌行（播客单集等 uri 不是 spotify:track:）返回 false。
func spotifyTrackToSong(data map[string]any) (model.Song, bool) {
	uri := digStr(data, "uri")
	if !strings.HasPrefix(uri, "spotify:track:") {
		// 点赞列表 uri 在 track 旁边的 _uri，调用方补进 data。
		uri = digStr(data, "_uri")
	}
	if !strings.HasPrefix(uri, "spotify:track:") {
		return model.Song{}, false
	}
	id := strings.TrimPrefix(uri, "spotify:track:")
	name := digStr(data, "name")
	if name == "" {
		return model.Song{}, false
	}
	durMs := digNum(data, "duration", "totalMilliseconds")
	if durMs == 0 {
		durMs = digNum(data, "trackDuration", "totalMilliseconds")
	}
	return model.Song{
		ID: id, Name: name, Artist: spotifyArtists(data),
		Album:    digStr(data, "albumOfTrack", "name"),
		Duration: int(durMs / 1000),
		Source:   "spotify",
		Cover:    spotifyCoverURL(data),
		Link:     "https://open.spotify.com/track/" + id,
		Extra:    map[string]string{"uri": uri},
	}, true
}

// ---- 资料 / Premium ----

func (s *server) fetchSpotifyProfile() (string, string, error) {
	if s.spotifyWebLoggedIn() {
		data, err := s.spotifyPathfinder(context.Background(), "profileAttributes", map[string]any{})
		if err == nil {
			profile := digMap(data, "me", "profile")
			name := digStr(profile, "name")
			avatar := spotifyCoverURL(map[string]any{"images": map[string]any{
				"sources": digList(profile, "avatar", "sources")}})
			if name == "" {
				name = digStr(profile, "username")
			}
			if name != "" || avatar != "" {
				return name, avatar, nil
			}
			err = fmt.Errorf("Spotify 私有查询没返回资料")
		}
		// 第二通道：官方 /v1/me 用同一令牌兜底（私有查询被
		// 平台拒时头像昵称至少能出来；官方路限流则如实报
		// 私有查询的错，不拿空资料冒充）。
		if token, terr := s.spotifyWebAccessToken(); terr == nil {
			if name, avatar, oerr := spotifyOfficialProfile(token); oerr == nil &&
				(name != "" || avatar != "") {
				return name, avatar, nil
			}
		}
		return "", "", err
	}
	// 自备密钥路：官方 /v1/me。
	token, err := s.spotifyAccessToken()
	if err != nil {
		return "", "", err
	}
	return spotifyOfficialProfile(token)
}

// spotifyOfficialProfile 官方 Web API /v1/me 昵称头像。
func spotifyOfficialProfile(token string) (string, string, error) {
	var me struct {
		DisplayName string `json:"display_name"`
		Images      []struct {
			URL string `json:"url"`
		} `json:"images"`
	}
	if err := spotifyOfficialGET(token, "https://api.spotify.com/v1/me", &me); err != nil {
		return "", "", err
	}
	avatar := ""
	if len(me.Images) > 0 {
		avatar = me.Images[0].URL
	}
	return me.DisplayName, avatar, nil
}

// spotifyPremium 套餐判定：读不到不预判（返回 unknown），
// 由播放成败决定；明确免费才拦。
func (s *server) spotifyPremium() (premium bool, known bool) {
	token, err := s.spotifyWebAccessToken()
	if err != nil {
		return false, false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		"https://spclient.wg.spotify.com/melody/v1/product_state?market=from_token", nil)
	if err != nil {
		return false, false
	}
	setSpotifyWebHeaders(req, token)
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		return false, false
	}
	defer resp.Body.Close()
	var out map[string]any
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out) != nil {
		return false, false
	}
	cat, _ := out["catalogue"].(string)
	prod, _ := out["product"].(string)
	typ, _ := out["type"].(string)
	// 真机教训（2026-12-23）：免费账号时原生播放被跳过、
	// helper 又被 librespot exit(1) 静默杀掉，captain 只看到
	// 「直取失败」。判定结果必须留日志实证（不含令牌），
	// 下次一眼分清免费/Premium/读不到。
	log.Printf("spotify premium check status=%d catalogue=%q product=%q type=%q",
		resp.StatusCode, cat, prod, typ)
	if cat == "" && prod == "" && typ == "" {
		return false, false
	}
	return cat == "premium" || prod == "premium" || typ == "premium", true
}

func spotifyOfficialGET(token, u string, out any) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("Spotify 官方接口 HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(out)
}

// ---- 歌单（我的歌单入口，两种登录都通） ----

type spotifyPlaylistClient struct{ s *server }

func (c *spotifyPlaylistClient) GetUserPlaylists(page, limit int) ([]model.Playlist, error) {
	if c.s.spotifyWebLoggedIn() {
		return c.s.spotifyWebPlaylists(page, limit)
	}
	return c.s.spotifyOfficialPlaylists(page, limit)
}

func (c *spotifyPlaylistClient) GetPlaylistSongs(id string) ([]model.Song, error) {
	if c.s.spotifyWebLoggedIn() {
		return c.s.spotifyWebPlaylistSongs(id)
	}
	return c.s.spotifyOfficialPlaylistSongs(id)
}

func (s *server) spotifyWebPlaylists(page, limit int) ([]model.Playlist, error) {
	if limit <= 0 || limit > 50 {
		limit = 50
	}
	offset := (page - 1) * limit
	data, err := s.spotifyPathfinder(context.Background(), "libraryV3", map[string]any{
		"filters": []string{"Playlists"}, "order": nil, "textFilter": "",
		"features": []string{}, "limit": limit, "offset": offset,
		"flatten": true, "expandedFolders": []string{}, "folderUri": nil,
		"includeFoldersWhenFlattening": true,
	})
	if err != nil {
		return nil, err
	}
	var out []model.Playlist
	for _, it := range digList(data, "me", "libraryV3", "items") {
		m, _ := it.(map[string]any)
		d := digMap(m, "item", "data")
		if d == nil {
			continue
		}
		uri := digStr(d, "uri")
		if !strings.HasPrefix(uri, "spotify:playlist:") {
			continue
		}
		id := strings.TrimPrefix(uri, "spotify:playlist:")
		out = append(out, model.Playlist{
			ID: id, Name: digStr(d, "name"), Cover: spotifyCoverURL(d),
			Creator: digStr(d, "ownerV2", "data", "name"),
			Source:  "spotify",
			Link:    "https://open.spotify.com/playlist/" + id,
		})
	}
	if len(out) == 0 {
		// 私有查询回空分不清账号真没歌单还是解析对不上：
		// 同一令牌走官方 /v1/me/playlists 第二通道验证，
		// 官方有就用官方的，都空才认空。日志留条数。
		if token, terr := s.spotifyWebAccessToken(); terr == nil {
			if pls, oerr := spotifyOfficialPlaylistsWithToken(token, page, limit); oerr == nil && len(pls) > 0 {
				log.Printf("spotify playlists pathfinder empty, official fallback count=%d", len(pls))
				out = pls
			} else {
				log.Printf("spotify playlists empty both channels official_err=%v", oerr)
			}
		}
	}
	// 点赞歌曲虚拟歌单放第一页最前（fetchLibraryTracks）。
	if page == 1 {
		out = append([]model.Playlist{{
			ID: "liked", Name: "点赞的歌曲", Source: "spotify",
		}}, out...)
	}
	return out, nil
}

func (s *server) spotifyWebPlaylistSongs(id string) ([]model.Song, error) {
	if id == "liked" {
		return s.spotifyWebLikedSongs()
	}
	var songs []model.Song
	seen := map[string]bool{}
	for offset := 0; offset < 2000; offset += 100 {
		data, err := s.spotifyPathfinder(context.Background(), "fetchPlaylist", map[string]any{
			"uri": "spotify:playlist:" + id, "offset": offset, "limit": 100,
			"enableWatchFeedEntrypoint": false,
		})
		if err != nil {
			return nil, err
		}
		items := digList(data, "playlistV2", "content", "items")
		if len(items) == 0 {
			break
		}
		for _, it := range items {
			m, _ := it.(map[string]any)
			d := digMap(m, "itemV2", "data")
			if d == nil {
				continue
			}
			if song, ok := spotifyTrackToSong(d); ok && !seen[song.ID] {
				seen[song.ID] = true
				songs = append(songs, song)
			}
		}
		total := int(digNum(data, "playlistV2", "content", "totalCount"))
		if total > 0 && offset+len(items) >= total {
			break
		}
		if len(items) < 100 {
			break
		}
	}
	return songs, nil
}

func (s *server) spotifyWebLikedSongs() ([]model.Song, error) {
	var songs []model.Song
	seen := map[string]bool{}
	for offset := 0; offset < 2000; offset += 100 {
		data, err := s.spotifyPathfinder(context.Background(), "fetchLibraryTracks", map[string]any{
			"offset": offset, "limit": 100,
		})
		if err != nil {
			return nil, err
		}
		items := digList(data, "me", "library", "tracks", "items")
		if len(items) == 0 {
			break
		}
		for _, it := range items {
			m, _ := it.(map[string]any)
			track := digMap(m, "track")
			d := digMap(track, "data")
			if d == nil {
				continue
			}
			if uri := digStr(track, "_uri"); uri != "" {
				d["_uri"] = uri
			}
			if song, ok := spotifyTrackToSong(d); ok && !seen[song.ID] {
				seen[song.ID] = true
				songs = append(songs, song)
			}
		}
		if len(items) < 100 {
			break
		}
	}
	if len(songs) == 0 {
		// 同歌单：私有查询回空用官方 /v1/me/tracks 验证
		// 是账号真没点赞还是解析对不上，都空才认空。
		if token, terr := s.spotifyWebAccessToken(); terr == nil {
			if liked, oerr := spotifyOfficialLikedSongs(token); oerr == nil && len(liked) > 0 {
				log.Printf("spotify liked pathfinder empty, official fallback count=%d", len(liked))
				return liked, nil
			} else {
				log.Printf("spotify liked empty both channels official_err=%v", oerr)
			}
		}
	}
	return songs, nil
}

// spotifyOfficialLikedSongs 官方 /v1/me/tracks 点赞歌曲。
func spotifyOfficialLikedSongs(token string) ([]model.Song, error) {
	var songs []model.Song
	for offset := 0; offset < 2000; offset += 50 {
		u := fmt.Sprintf("https://api.spotify.com/v1/me/tracks?limit=50&offset=%d", offset)
		var out struct {
			Items []struct {
				Track *struct {
					ID         string `json:"id"`
					Name       string `json:"name"`
					DurationMs int    `json:"duration_ms"`
					Artists    []struct {
						Name string `json:"name"`
					} `json:"artists"`
					Album struct {
						Name   string `json:"name"`
						Images []struct {
							URL string `json:"url"`
						} `json:"images"`
					} `json:"album"`
				} `json:"track"`
			} `json:"items"`
			Next string `json:"next"`
		}
		if err := spotifyOfficialGET(token, u, &out); err != nil {
			return nil, err
		}
		for _, it := range out.Items {
			if it.Track == nil || it.Track.ID == "" {
				continue
			}
			var artists []string
			for _, a := range it.Track.Artists {
				artists = append(artists, a.Name)
			}
			cover := ""
			if len(it.Track.Album.Images) > 0 {
				cover = it.Track.Album.Images[0].URL
			}
			songs = append(songs, model.Song{
				ID: it.Track.ID, Name: it.Track.Name,
				Artist: strings.Join(artists, " / "), Album: it.Track.Album.Name,
				Duration: it.Track.DurationMs / 1000, Source: "spotify", Cover: cover,
				Link:  "https://open.spotify.com/track/" + it.Track.ID,
				Extra: map[string]string{"uri": "spotify:track:" + it.Track.ID},
			})
		}
		if out.Next == "" || len(out.Items) == 0 {
			break
		}
	}
	return songs, nil
}

// spotifyWebSearch 免密钥路搜索（私有查询，去重走页）。
func (s *server) spotifyWebSearch(q string, limit int) ([]model.Song, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	data, err := s.spotifyPathfinder(context.Background(), "searchTracks", map[string]any{
		"searchTerm": q, "offset": 0, "limit": limit,
		"includePreReleases": false, "numberOfTopResults": 20,
		"includeAudiobooks": true, "includeAuthors": false,
	})
	if err != nil {
		return nil, err
	}
	var songs []model.Song
	seen := map[string]bool{}
	for _, it := range digList(data, "searchV2", "tracksV2", "items") {
		m, _ := it.(map[string]any)
		d := digMap(m, "item", "data")
		if d == nil {
			continue
		}
		if song, ok := spotifyTrackToSong(d); ok && !seen[song.ID] {
			seen[song.ID] = true
			songs = append(songs, song)
		}
	}
	return songs, nil
}

// ---- 自备密钥路歌单（官方 Web API） ----

func (s *server) spotifyOfficialPlaylists(page, limit int) ([]model.Playlist, error) {
	token, err := s.spotifyAccessToken()
	if err != nil {
		return nil, err
	}
	return spotifyOfficialPlaylistsWithToken(token, page, limit)
}

func spotifyOfficialPlaylistsWithToken(token string, page, limit int) ([]model.Playlist, error) {
	if limit <= 0 || limit > 50 {
		limit = 50
	}
	u := fmt.Sprintf("https://api.spotify.com/v1/me/playlists?limit=%d&offset=%d",
		limit, (page-1)*limit)
	var out struct {
		Items []struct {
			ID     string `json:"id"`
			Name   string `json:"name"`
			Images []struct {
				URL string `json:"url"`
			} `json:"images"`
			Tracks struct {
				Total int `json:"total"`
			} `json:"tracks"`
			Owner struct {
				DisplayName string `json:"display_name"`
			} `json:"owner"`
		} `json:"items"`
	}
	if err := spotifyOfficialGET(token, u, &out); err != nil {
		return nil, err
	}
	var pls []model.Playlist
	for _, it := range out.Items {
		cover := ""
		if len(it.Images) > 0 {
			cover = it.Images[0].URL
		}
		pls = append(pls, model.Playlist{
			ID: it.ID, Name: it.Name, Cover: cover, TrackCount: it.Tracks.Total,
			Creator: it.Owner.DisplayName, Source: "spotify",
			Link: "https://open.spotify.com/playlist/" + it.ID,
		})
	}
	return pls, nil
}

func (s *server) spotifyOfficialPlaylistSongs(id string) ([]model.Song, error) {
	token, err := s.spotifyAccessToken()
	if err != nil {
		return nil, err
	}
	var songs []model.Song
	for offset := 0; offset < 2000; offset += 100 {
		u := fmt.Sprintf("https://api.spotify.com/v1/playlists/%s/tracks?limit=100&offset=%d",
			url.PathEscape(id), offset)
		var out struct {
			Items []struct {
				Track *struct {
					ID         string `json:"id"`
					Name       string `json:"name"`
					DurationMs int    `json:"duration_ms"`
					Artists    []struct {
						Name string `json:"name"`
					} `json:"artists"`
					Album struct {
						Name   string `json:"name"`
						Images []struct {
							URL string `json:"url"`
						} `json:"images"`
					} `json:"album"`
				} `json:"track"`
			} `json:"items"`
			Next string `json:"next"`
		}
		if err := spotifyOfficialGET(token, u, &out); err != nil {
			return nil, err
		}
		for _, it := range out.Items {
			if it.Track == nil || it.Track.ID == "" {
				continue
			}
			var artists []string
			for _, a := range it.Track.Artists {
				artists = append(artists, a.Name)
			}
			cover := ""
			if len(it.Track.Album.Images) > 0 {
				cover = it.Track.Album.Images[0].URL
			}
			songs = append(songs, model.Song{
				ID: it.Track.ID, Name: it.Track.Name,
				Artist: strings.Join(artists, " / "), Album: it.Track.Album.Name,
				Duration: it.Track.DurationMs / 1000, Source: "spotify", Cover: cover,
				Link:  "https://open.spotify.com/track/" + it.Track.ID,
				Extra: map[string]string{"uri": "spotify:track:" + it.Track.ID},
			})
		}
		if out.Next == "" || len(out.Items) == 0 {
			break
		}
	}
	return songs, nil
}

// spotifyLyrics 逐行歌词（spclient color-lyrics，需
// app-platform 头）。无逐字，只有逐行时间。
func (s *server) spotifyLyrics(trackID string) (string, error) {
	token, err := s.spotifyWebAccessToken()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	u := "https://spclient.wg.spotify.com/color-lyrics/v2/track/" +
		url.PathEscape(trackID) + "?format=json&vocalRemoval=false&market=from_token"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	setSpotifyWebHeaders(req, token)
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("Spotify 歌词 HTTP %d", resp.StatusCode)
	}
	var out struct {
		Lyrics struct {
			SyncType string `json:"syncType"`
			Lines    []struct {
				StartTimeMs string `json:"startTimeMs"`
				Words       string `json:"words"`
			} `json:"lines"`
		} `json:"lyrics"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&out); err != nil {
		return "", err
	}
	type line struct {
		ms    int64
		words string
	}
	var lines []line
	for _, l := range out.Lyrics.Lines {
		var ms int64
		fmt.Sscanf(l.StartTimeMs, "%d", &ms)
		if strings.TrimSpace(l.Words) != "" {
			lines = append(lines, line{ms, l.Words})
		}
	}
	sort.Slice(lines, func(i, j int) bool { return lines[i].ms < lines[j].ms })
	var b strings.Builder
	for _, l := range lines {
		fmt.Fprintf(&b, "[%02d:%02d.%02d]%s\n",
			l.ms/60000, (l.ms/1000)%60, (l.ms%1000)/10, l.words)
	}
	if b.Len() == 0 {
		return "", fmt.Errorf("Spotify 没返回歌词")
	}
	return b.String(), nil
}

// officialPlatformStatus Spotify/Apple 登录状态+头像昵称。
// 身份串用当前生效凭据（免密钥优先），换号/换方式缓存失效。
func (s *server) officialPlatformStatus(platform string) map[string]any {
	identity := ""
	logged := false
	switch platform {
	case "spotify":
		if s.spotifyWebLoggedIn() {
			identity = s.platformCookie("spotify-web")
			logged = true
		} else if c := s.platformCookie("spotify"); c != "" {
			identity, logged = c, true
		}
	case "apple":
		if s.appleWebLoggedIn() {
			identity = s.platformCookie("apple-web")
			logged = true
		} else if c := s.platformCookie("apple"); c != "" {
			identity, logged = c, true
		}
	}
	out := map[string]any{"logged_in": logged, "supported": true, "name": "", "avatar": ""}
	if logged {
		profile := s.profileFor(platform, identity)
		out["name"] = profile.Name
		out["avatar"] = profile.Avatar
	}
	return out
}
