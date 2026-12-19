package main

// YouTube Music 官方接入（captain 定：加 YT Music 登录）。
// YT Music 没有 App 扫码登录，走 Google 设备码 OAuth（TV/受限
// 输入设备流程）：Lyrova 显示验证页二维码+短码，手机扫开输码
// 授权，sidecar 轮询换 OAuth token，加密存本机，可自动续期。
// 共享 OAuth 客户端 2024-11 起已被 YouTube 停用，用户须自备
// Google Cloud 客户端 ID/密钥（TV 类型、开 YouTube Data API、
// 加测试用户），与 Spotify/Apple 自备密钥同级。凭据只给资料
// 库/歌单读取，不参与补播（播放流非官方解析，未实测）。

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

var (
	youtubeDeviceCodeURL = "https://oauth2.googleapis.com/device/code"
	youtubeTokenURL      = "https://oauth2.googleapis.com/token"
	youtubeAPIBase       = "https://www.googleapis.com/youtube/v3"
)

const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly"

type youtubeConfig struct {
	ClientID     string `json:"client_id"`
	ClientSecret string `json:"client_secret"`
}

type youtubeTokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token,omitempty"`
	ExpiresAt    int64  `json:"expires_at"`
	ChannelID    string `json:"channel_id,omitempty"`
	ChannelTitle string `json:"channel_title,omitempty"`
	Avatar       string `json:"avatar,omitempty"`
}

// 待确认的设备码会话只放内存：device_code 不下发前端，
// 前端只拿随机 key 轮询，关弹窗/重启即失效。
var (
	youtubeMu      sync.Mutex
	youtubePending = map[string]youtubePendingSession{}
)

type youtubePendingSession struct {
	deviceCode string
	expiresAt  time.Time
}

func youtubePostForm(ctx context.Context, endpoint string, form url.Values) (int, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp.StatusCode, raw, err
}

func (s *server) handleYouTubeStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body youtubeConfig
	if err := decodeBody(r, &body); err != nil ||
		len(strings.TrimSpace(body.ClientID)) < 10 || len(strings.TrimSpace(body.ClientSecret)) < 10 {
		writeErr(w, http.StatusBadRequest, "bad_request",
			"请填你自己的 Google 客户端 ID 和密钥（Google Cloud 建 TV 类型 OAuth 客户端、开 YouTube Data API、把自己加为测试用户）")
		return
	}
	body.ClientID = strings.TrimSpace(body.ClientID)
	body.ClientSecret = strings.TrimSpace(body.ClientSecret)
	if err := s.saveJSONPlatform("youtube-config", body); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存配置失败")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	code, raw, err := youtubePostForm(ctx, youtubeDeviceCodeURL, url.Values{
		"client_id": {body.ClientID},
		"scope":     {youtubeScope},
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "youtube_unreachable", "连不上 Google 设备码接口，检查网络后重试")
		return
	}
	var dev struct {
		DeviceCode      string `json:"device_code"`
		UserCode        string `json:"user_code"`
		VerificationURL string `json:"verification_url"`
		ExpiresIn       int    `json:"expires_in"`
		Interval        int    `json:"interval"`
		Error           string `json:"error"`
	}
	if json.Unmarshal(raw, &dev) != nil || dev.DeviceCode == "" {
		msg := dev.Error
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", code)
		}
		writeErr(w, http.StatusBadGateway, "youtube_device_failed",
			"Google 没发设备码（"+msg+"）：确认客户端是 TV 类型、YouTube Data API 已开、账号已加测试用户")
		return
	}
	if dev.Interval <= 0 {
		dev.Interval = 5
	}
	if dev.ExpiresIn <= 0 {
		dev.ExpiresIn = 1800
	}
	key := randomToken(16)
	youtubeMu.Lock()
	youtubePending[key] = youtubePendingSession{
		deviceCode: dev.DeviceCode,
		expiresAt:  time.Now().Add(time.Duration(dev.ExpiresIn) * time.Second),
	}
	youtubeMu.Unlock()
	verification := dev.VerificationURL
	if verification == "" {
		verification = "https://www.google.com/device"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"key":              key,
		"user_code":        dev.UserCode,
		"verification_url": verification,
		"interval":         dev.Interval,
		"expires_in":       dev.ExpiresIn,
		"message":          "手机扫二维码打开验证页，输入短码授权",
	})
}

func (s *server) handleYouTubeCheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Key string `json:"key"`
	}
	if err := decodeBody(r, &body); err != nil || body.Key == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺 key")
		return
	}
	youtubeMu.Lock()
	sess, ok := youtubePending[body.Key]
	youtubeMu.Unlock()
	if !ok || time.Now().After(sess.expiresAt) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "expired", "logged_in": false,
			"message": "设备码已过期，请重新生成",
		})
		return
	}
	var cfg youtubeConfig
	if !s.loadJSONPlatform("youtube-config", &cfg) {
		writeErr(w, http.StatusBadRequest, "bad_request", "配置丢失，请重填客户端 ID 和密钥")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	_, raw, err := youtubePostForm(ctx, youtubeTokenURL, url.Values{
		"client_id":     {cfg.ClientID},
		"client_secret": {cfg.ClientSecret},
		"device_code":   {sess.deviceCode},
		"grant_type":    {"urn:ietf:params:oauth:grant-type:device_code"},
	})
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "waiting", "logged_in": false, "message": "查询授权状态失败，稍后自动重试",
		})
		return
	}
	var tok struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int    `json:"expires_in"`
		Error        string `json:"error"`
	}
	_ = json.Unmarshal(raw, &tok)
	switch tok.Error {
	case "authorization_pending":
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "waiting", "logged_in": false, "message": "等待在手机上输码授权",
		})
		return
	case "slow_down":
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "waiting", "logged_in": false, "message": "查询太快，稍等自动重试",
		})
		return
	case "expired_token", "access_denied":
		youtubeMu.Lock()
		delete(youtubePending, body.Key)
		youtubeMu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "expired", "logged_in": false,
			"message": "授权已过期或被拒绝，请重新生成",
		})
		return
	case "":
		// 成功往下走
	default:
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "failed", "logged_in": false,
			"message": "Google 授权失败（" + tok.Error + "），确认客户端类型与测试用户后重试",
		})
		return
	}
	if tok.AccessToken == "" {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "failed", "logged_in": false, "message": "Google 没返回令牌，请重新生成",
		})
		return
	}
	tokens := youtubeTokens{
		AccessToken:  tok.AccessToken,
		RefreshToken: tok.RefreshToken,
		ExpiresAt:    time.Now().Unix() + int64(tok.ExpiresIn),
	}
	// 顺手拿频道名/头像给登录页账号区显示，拿不到不挡登录。
	if id, title, avatar, err := youtubeChannel(ctx, tokens.AccessToken); err == nil {
		tokens.ChannelID, tokens.ChannelTitle, tokens.Avatar = id, title, avatar
	}
	if err := s.saveJSONPlatform("youtube", tokens); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存令牌失败")
		return
	}
	youtubeMu.Lock()
	delete(youtubePending, body.Key)
	youtubeMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "success", "logged_in": true,
		"message": "YouTube Music 登录成功",
		"name":    tokens.ChannelTitle, "id": tokens.ChannelID, "avatar": tokens.Avatar,
	})
}

func youtubeChannel(ctx context.Context, accessToken string) (id, title, avatar string, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		youtubeAPIBase+"/channels?part=snippet&mine=true", nil)
	if err != nil {
		return "", "", "", err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", "", err
	}
	defer resp.Body.Close()
	var out struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title      string `json:"title"`
				Thumbnails struct {
					Default struct {
						URL string `json:"url"`
					} `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return "", "", "", err
	}
	if len(out.Items) == 0 {
		return "", "", "", fmt.Errorf("no channel")
	}
	it := out.Items[0]
	return it.ID, it.Snippet.Title, normalizeYouTubeAvatar(it.Snippet.Thumbnails.Default.URL), nil
}

// youtubeAccessToken 取可用令牌，过期用 refresh_token 续期并回存。
func (s *server) youtubeAccessToken(ctx context.Context) (string, error) {
	var tokens youtubeTokens
	if !s.loadJSONPlatform("youtube", &tokens) || tokens.AccessToken == "" {
		return "", fmt.Errorf("尚未登录 YouTube Music")
	}
	if time.Now().Unix() < tokens.ExpiresAt-60 {
		return tokens.AccessToken, nil
	}
	if tokens.RefreshToken == "" {
		return "", fmt.Errorf("YouTube Music 登录已过期，请重新设备码登录")
	}
	var cfg youtubeConfig
	if !s.loadJSONPlatform("youtube-config", &cfg) {
		return "", fmt.Errorf("配置丢失，请重填客户端 ID 和密钥后重新登录")
	}
	_, raw, err := youtubePostForm(ctx, youtubeTokenURL, url.Values{
		"client_id":     {cfg.ClientID},
		"client_secret": {cfg.ClientSecret},
		"refresh_token": {tokens.RefreshToken},
		"grant_type":    {"refresh_token"},
	})
	if err != nil {
		return "", fmt.Errorf("续期连不上 Google，检查网络后重试")
	}
	var tok struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		Error       string `json:"error"`
	}
	_ = json.Unmarshal(raw, &tok)
	if tok.AccessToken == "" {
		return "", fmt.Errorf("YouTube Music 登录已失效（%s），请重新设备码登录", tok.Error)
	}
	tokens.AccessToken = tok.AccessToken
	tokens.ExpiresAt = time.Now().Unix() + int64(tok.ExpiresIn)
	_ = s.saveJSONPlatform("youtube", tokens)
	return tokens.AccessToken, nil
}

// handleYouTubeLibrary 我的歌单入口：浏览器 Cookie 优先读
// 资料库歌单，没有再走设备码官方 API。
func (s *server) handleYouTubeLibrary(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	var browserCred youtubeBrowserCred
	if s.loadJSONPlatform("youtube-browser", &browserCred) && browserCred.Cookie != "" {
		playlists, err := youtubeBrowserPlaylists(ctx, browserCred.Cookie)
		if err != nil {
			writeErr(w, http.StatusUnauthorized, "not_logged_in", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"playlists": playlists, "name": browserCred.Name, "avatar": browserCred.Avatar,
		})
		return
	}
	token, err := s.youtubeAccessToken(ctx)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", err.Error())
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		youtubeAPIBase+"/playlists?part=snippet,contentDetails&mine=true&maxResults=50", nil)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", "请求组装失败")
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "youtube_unreachable", "连不上 YouTube，检查网络后重试")
		return
	}
	defer resp.Body.Close()
	var out struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title string `json:"title"`
			} `json:"snippet"`
			ContentDetails struct {
				ItemCount int `json:"itemCount"`
			} `json:"contentDetails"`
		} `json:"items"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		writeErr(w, http.StatusBadGateway, "youtube_bad_response", "YouTube 返回解析失败")
		return
	}
	if out.Error != nil {
		writeErr(w, http.StatusBadGateway, "youtube_api_error", "YouTube 接口报错："+out.Error.Message)
		return
	}
	playlists := make([]map[string]any, 0, len(out.Items))
	for _, it := range out.Items {
		playlists = append(playlists, map[string]any{
			"id": it.ID, "name": it.Snippet.Title, "count": it.ContentDetails.ItemCount,
		})
	}
	var tokens youtubeTokens
	_ = s.loadJSONPlatform("youtube", &tokens)
	writeJSON(w, http.StatusOK, map[string]any{
		"playlists": playlists,
		"name":      tokens.ChannelTitle, "id": tokens.ChannelID, "avatar": tokens.Avatar,
	})
}
