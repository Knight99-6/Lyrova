package main

// Apple Music / Spotify 官方接入（captain 定：直接嵌进去，想接的用户
// 自己弄）。不内置任何密钥：
//   - Spotify：用户填自己在 developer.spotify.com 建应用的 Client ID，
//     走官方 OAuth PKCE（无 Client Secret），回调固定本机
//     http://127.0.0.1:8765/callback（用户要在应用设置里填这个
//     Redirect URI）。令牌加密存本机。搜索走官方 Web API；播放走
//     Spotify Connect 控制用户已打开的 Spotify 设备（需 Premium），
//     应用内嵌 Web Playback SDK 依赖 Widevine DRM，WebView2 未验证，
//     不假装能播。
//   - Apple Music：用户填自己 Apple Developer 的 Team ID / Key ID /
//     .p8 私钥（或现成 Developer Token），本机签 ES256 令牌，
//     前端 MusicKit JS 官方授权拿 Music User Token，加密存本机。
//     搜索走官方目录 API；应用内播放依赖 MusicKit DRM（FairPlay），
//     WebView2 未验证，不假装能播。
// 两家都不参与酷狗缺版权补播（官方接口不给音频直链）。

import (
	"context"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const spotifyRedirectURI = "http://127.0.0.1:8765/callback"
const spotifyScopes = "streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative user-library-read"

type spotifyConfig struct {
	ClientID string `json:"client_id"`
}
type spotifyTokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresAt    int64  `json:"expires_at"`
}
type appleConfig struct {
	TeamID         string `json:"team_id,omitempty"`
	KeyID          string `json:"key_id,omitempty"`
	PrivateKeyP8   string `json:"private_key_p8,omitempty"`
	DeveloperToken string `json:"developer_token,omitempty"`
}

var (
	spotifyMu       sync.Mutex
	spotifyVerifier string
	spotifyState    string
	spotifyListener net.Listener
)

func b64url(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func pkceChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return b64url(sum[:])
}

func randomToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b64url(b)
}

func (s *server) loadJSONPlatform(name string, out any) bool {
	raw, err := s.creds.LoadPlatform(name)
	if err != nil || raw == "" {
		return false
	}
	return json.Unmarshal([]byte(raw), out) == nil
}

func (s *server) saveJSONPlatform(name string, v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.creds.SavePlatform(name, string(raw))
}

// ---- Spotify ----

func spotifyAuthURL(clientID, verifier, state string) string {
	q := url.Values{
		"client_id":             {clientID},
		"response_type":         {"code"},
		"redirect_uri":          {spotifyRedirectURI},
		"scope":                 {spotifyScopes},
		"code_challenge_method": {"S256"},
		"code_challenge":        {pkceChallenge(verifier)},
		"state":                 {state},
	}
	return "https://accounts.spotify.com/authorize?" + q.Encode()
}

func (s *server) handleSpotifyStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body spotifyConfig
	if err := decodeBody(r, &body); err != nil || len(strings.TrimSpace(body.ClientID)) < 10 {
		writeErr(w, http.StatusBadRequest, "bad_request", "请填你自己的 Spotify Client ID（developer.spotify.com 建应用获取）")
		return
	}
	body.ClientID = strings.TrimSpace(body.ClientID)
	if err := s.saveJSONPlatform("spotify-config", body); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存配置失败")
		return
	}
	spotifyMu.Lock()
	spotifyVerifier = randomToken(48)
	spotifyState = randomToken(16)
	verifier, state := spotifyVerifier, spotifyState
	spotifyMu.Unlock()
	if err := s.ensureSpotifyCallback(); err != nil {
		writeErr(w, http.StatusInternalServerError, "listen_error", "本机回调端口 8765 被占用，请关掉占用它的程序再试")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_url": spotifyAuthURL(body.ClientID, verifier, state),
		"redirect_uri": spotifyRedirectURI,
		"message": "在浏览器登录 Spotify 并授权，完成后自动存本机",
	})
}

func (s *server) ensureSpotifyCallback() error {
	spotifyMu.Lock()
	defer spotifyMu.Unlock()
	if spotifyListener != nil {
		return nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:8765")
	if err != nil {
		return err
	}
	spotifyListener = ln
	mux := http.NewServeMux()
	mux.HandleFunc("/callback", s.handleSpotifyCallback)
	go func() { _ = http.Serve(ln, mux) }()
	return nil
}

func (s *server) handleSpotifyCallback(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	state := r.URL.Query().Get("state")
	spotifyMu.Lock()
	verifier, wantState := spotifyVerifier, spotifyState
	spotifyMu.Unlock()
	if code == "" || state == "" || state != wantState {
		http.Error(w, "授权失败，请回 Lyrova 重试", http.StatusBadRequest)
		return
	}
	var cfg spotifyConfig
	if !s.loadJSONPlatform("spotify-config", &cfg) {
		http.Error(w, "配置丢失，请回 Lyrova 重填 Client ID", http.StatusBadRequest)
		return
	}
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {spotifyRedirectURI},
		"client_id":     {cfg.ClientID},
		"code_verifier": {verifier},
	}
	tok, err := spotifyTokenRequest(form)
	if err != nil {
		http.Error(w, "换令牌失败："+err.Error(), http.StatusBadGateway)
		return
	}
	if err := s.saveJSONPlatform("spotify", tok); err != nil {
		http.Error(w, "保存令牌失败", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = io.WriteString(w, "<h2>Spotify 登录成功，可以关掉这个页面回 Lyrova 了。</h2>")
}

func spotifyTokenRequest(form url.Values) (*spotifyTokens, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		"https://accounts.spotify.com/api/token", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var out struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int64  `json:"expires_in"`
		Error        string `json:"error_description"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return nil, err
	}
	if out.AccessToken == "" {
		if out.Error != "" {
			return nil, fmt.Errorf("%s", out.Error)
		}
		return nil, fmt.Errorf("Spotify 没返回令牌（HTTP %d）", resp.StatusCode)
	}
	return &spotifyTokens{AccessToken: out.AccessToken, RefreshToken: out.RefreshToken,
		ExpiresAt: time.Now().Unix() + out.ExpiresIn}, nil
}

func (s *server) spotifyAccessToken() (string, error) {
	var tok spotifyTokens
	if !s.loadJSONPlatform("spotify", &tok) || tok.AccessToken == "" {
		return "", fmt.Errorf("还没登录 Spotify")
	}
	if time.Now().Unix() < tok.ExpiresAt-60 {
		return tok.AccessToken, nil
	}
	var cfg spotifyConfig
	if !s.loadJSONPlatform("spotify-config", &cfg) || tok.RefreshToken == "" {
		return "", fmt.Errorf("Spotify 登录已过期，请重新授权")
	}
	fresh, err := spotifyTokenRequest(url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {tok.RefreshToken},
		"client_id":     {cfg.ClientID},
	})
	if err != nil {
		return "", err
	}
	if fresh.RefreshToken == "" {
		fresh.RefreshToken = tok.RefreshToken
	}
	_ = s.saveJSONPlatform("spotify", fresh)
	return fresh.AccessToken, nil
}

func (s *server) handleSpotifySearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少搜索词")
		return
	}
	if s.spotifyWebLoggedIn() {
		songs, err := s.spotifyWebSearch(q, 20)
		if err != nil {
			writeErr(w, http.StatusBadGateway, "spotify_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"songs": songs})
		return
	}
	token, err := s.spotifyAccessToken()
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", err.Error())
		return
	}
	u := "https://api.spotify.com/v1/search?type=track&limit=20&q=" + url.QueryEscape(q)
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_error", "Spotify 搜索失败")
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(body)
}

// handleSpotifyPlay 官方 Connect 控制：播到用户已打开的 Spotify 设备。
func (s *server) handleSpotifyPlay(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		URI string `json:"uri"`
	}
	if err := decodeBody(r, &body); err != nil || !strings.HasPrefix(body.URI, "spotify:track:") {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 spotify:track: 链接")
		return
	}
	token, err := s.spotifyAccessToken()
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", err.Error())
		return
	}
	payload, _ := json.Marshal(map[string]any{"uris": []string{body.URI}})
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut,
		"https://api.spotify.com/v1/me/player/play", strings.NewReader(string(payload)))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_error", "Spotify 播放失败")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		writeErr(w, http.StatusNotFound, "no_device", "没有活跃的 Spotify 设备：先在手机/电脑打开 Spotify 播一下，再点这里（需 Premium）")
		return
	}
	if resp.StatusCode >= 300 {
		writeErr(w, http.StatusBadGateway, "spotify_error", fmt.Sprintf("Spotify 返回 HTTP %d（播放控制需 Premium）", resp.StatusCode))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "已让你的 Spotify 设备播放"})
}

// ---- Apple Music ----

// appleDeveloperToken 用用户自己的 .p8 私钥签 ES256 JWT（最长 6 个月）。
func appleDeveloperToken(cfg appleConfig, now time.Time) (string, error) {
	if cfg.DeveloperToken != "" {
		return cfg.DeveloperToken, nil
	}
	if cfg.TeamID == "" || cfg.KeyID == "" || cfg.PrivateKeyP8 == "" {
		return "", fmt.Errorf("请填 Team ID、Key ID 和 .p8 私钥，或直接填 Developer Token")
	}
	block, _ := pem.Decode([]byte(cfg.PrivateKeyP8))
	if block == nil {
		return "", fmt.Errorf(".p8 私钥格式不对（应为 -----BEGIN PRIVATE KEY-----）")
	}
	keyAny, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return "", fmt.Errorf(".p8 私钥解析失败")
	}
	key, ok := keyAny.(*ecdsa.PrivateKey)
	if !ok {
		return "", fmt.Errorf(".p8 不是 EC 私钥")
	}
	header, _ := json.Marshal(map[string]any{"alg": "ES256", "kid": cfg.KeyID})
	claims, _ := json.Marshal(map[string]any{
		"iss": cfg.TeamID, "iat": now.Unix(), "exp": now.Add(150 * 24 * time.Hour).Unix(),
	})
	signing := b64url(header) + "." + b64url(claims)
	sum := sha256.Sum256([]byte(signing))
	rSig, sSig, err := ecdsa.Sign(rand.Reader, key, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	rSig.FillBytes(sig[:32])
	sSig.FillBytes(sig[32:])
	_ = big.NewInt
	return signing + "." + b64url(sig), nil
}

func (s *server) handleAppleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var cfg appleConfig
	if err := decodeBody(r, &cfg); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
		return
	}
	cfg.TeamID = strings.TrimSpace(cfg.TeamID)
	cfg.KeyID = strings.TrimSpace(cfg.KeyID)
	cfg.PrivateKeyP8 = strings.TrimSpace(cfg.PrivateKeyP8)
	cfg.DeveloperToken = strings.TrimSpace(cfg.DeveloperToken)
	// 空字段不覆盖已存配置：只补填 Developer Token 时，
	// 之前存的 Team ID/Key ID/私钥不能被清掉（反之亦然）。
	var oldCfg appleConfig
	if s.loadJSONPlatform("apple-config", &oldCfg) {
		if cfg.TeamID == "" {
			cfg.TeamID = oldCfg.TeamID
		}
		if cfg.KeyID == "" {
			cfg.KeyID = oldCfg.KeyID
		}
		if cfg.PrivateKeyP8 == "" {
			cfg.PrivateKeyP8 = oldCfg.PrivateKeyP8
		}
		if cfg.DeveloperToken == "" {
			cfg.DeveloperToken = oldCfg.DeveloperToken
		}
	}
	if _, err := appleDeveloperToken(cfg, time.Now()); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	if err := s.saveJSONPlatform("apple-config", cfg); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存配置失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Apple 配置已加密存本机，点授权登录你的 Apple Music"})
}

// handleAppleDeveloperToken 把用户自己的 Developer Token 给前端
// MusicKit configure 用（本机回环，不出机器）。
func (s *server) handleAppleDeveloperToken(w http.ResponseWriter, r *http.Request) {
	var cfg appleConfig
	if !s.loadJSONPlatform("apple-config", &cfg) {
		writeErr(w, http.StatusBadRequest, "no_config", "还没填 Apple 开发者配置")
		return
	}
	token, err := appleDeveloperToken(cfg, time.Now())
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_config", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"developer_token": token})
}

func (s *server) handleAppleUserToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		UserToken string `json:"user_token"`
	}
	if err := decodeBody(r, &body); err != nil || len(strings.TrimSpace(body.UserToken)) < 10 {
		writeErr(w, http.StatusBadRequest, "bad_request", "授权令牌不合法")
		return
	}
	if err := s.creds.SavePlatform("apple", strings.TrimSpace(body.UserToken)); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存授权失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logged_in": true, "message": "Apple Music 授权已加密存本机"})
}

func (s *server) handleAppleSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	storefront := strings.TrimSpace(r.URL.Query().Get("storefront"))
	if storefront == "" {
		storefront = "cn"
	}
	if q == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少搜索词")
		return
	}
	var cfg appleConfig
	if !s.loadJSONPlatform("apple-config", &cfg) {
		writeErr(w, http.StatusBadRequest, "no_config", "还没填 Apple 开发者配置")
		return
	}
	devToken, err := appleDeveloperToken(cfg, time.Now())
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_config", err.Error())
		return
	}
	u := fmt.Sprintf("https://api.music.apple.com/v1/catalog/%s/search?types=songs&limit=20&term=%s",
		url.PathEscape(storefront), url.QueryEscape(q))
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Authorization", "Bearer "+devToken)
	if userToken := s.platformCookie("apple"); userToken != "" {
		req.Header.Set("Music-User-Token", userToken)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "apple_error", "Apple Music 搜索失败")
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(body)
}
