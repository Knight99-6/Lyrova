package main

// YT Music 浏览器登录（captain 定：浏览器登录+设备码两个都要）。
// 路径选择证据：
//   - 应用内 WebView2 登 Google 会被 disallowed_useragent 拦截；
//   - 直接读日常 Chrome/Edge 的 Cookie 库要解密（新版 Chrome
//     应用绑定加密），且会碰 captain 全部站点 Cookie，不做；
//   - 选：用专用用户数据目录启动系统 Chrome/Edge 打开
//     music.youtube.com，登 Google 后经 DevTools 协议（CDP）
//     只取 youtube/google 域必需 Cookie，加密存本机，导入后
//     关浏览器并删专用目录，不留第二份凭据。
// Cookie 几周会过期，失效时提示重新浏览器登录；设备码保留备用。
// 凭据只读资料库/歌单，不参与补播。

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var youtubeInnerTubeBase = "https://music.youtube.com/youtubei/v1"

// 只取这些 Cookie 名（ytmusicapi 浏览器认证同款必需项），
// 其余站点/字段一律不导入。
var youtubeCookieAllow = map[string]bool{
	"SAPISID": true, "__Secure-1PAPISID": true, "__Secure-3PAPISID": true,
	"SID": true, "HSID": true, "SSID": true, "APISID": true,
	"__Secure-1PSID": true, "__Secure-3PSID": true,
	"LOGIN_INFO": true, "PREF": true, "VISITOR_INFO1_LIVE": true, "YSC": true,
	"__Secure-1PSIDTS": true, "__Secure-3PSIDTS": true,
	"__Secure-1PSIDCC": true, "__Secure-3PSIDCC": true, "SIDCC": true,
}

type youtubeBrowserCred struct {
	Cookie  string `json:"cookie"`
	Name    string `json:"name,omitempty"`
	Avatar  string `json:"avatar,omitempty"`
	SavedAt int64  `json:"saved_at"`
}

type youtubeBrowserSession struct {
	profileDir string
	cmd        *exec.Cmd
	expiresAt  time.Time
}

var (
	youtubeBrowserMu       sync.Mutex
	youtubeBrowserSessions = map[string]*youtubeBrowserSession{}
	// 测试注入：找浏览器与启动浏览器可替换。
	youtubeFindBrowser   = findSystemBrowser
	youtubeLaunchBrowser = launchBrowserProfile
)

func findSystemBrowser() (string, error) {
	if v := strings.TrimSpace(os.Getenv("LYROVA_BROWSER")); v != "" {
		if _, err := os.Stat(v); err == nil {
			return v, nil
		}
	}
	var candidates []string
	if runtime.GOOS == "windows" {
		for _, root := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")} {
			if root == "" {
				continue
			}
			candidates = append(candidates,
				filepath.Join(root, "Google", "Chrome", "Application", "chrome.exe"),
				filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
				filepath.Join(root, "Chromium", "Application", "chrome.exe"),
				filepath.Join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
			)
		}
	} else {
		candidates = []string{"google-chrome", "chromium", "microsoft-edge", "brave-browser"}
	}
	for _, c := range candidates {
		if filepath.IsAbs(c) {
			if _, err := os.Stat(c); err == nil {
				return c, nil
			}
		} else if p, err := exec.LookPath(c); err == nil {
			return p, nil
		}
	}
	return "", fmt.Errorf("没找到 Chrome/Edge，请装一个或改用设备码登录")
}

func launchBrowserProfile(exe, profileDir, targetURL string) (*exec.Cmd, error) {
	if err := os.MkdirAll(profileDir, 0o700); err != nil {
		return nil, err
	}
	cmd := exec.Command(exe,
		"--user-data-dir="+profileDir,
		"--remote-debugging-port=0",
		"--no-first-run",
		"--no-default-browser-check",
		"--new-window",
		targetURL,
	)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return cmd, nil
}

func (s *server) handleYouTubeBrowserStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	exe, err := youtubeFindBrowser()
	if err != nil {
		writeErr(w, http.StatusBadGateway, "browser_not_found", err.Error())
		return
	}
	profileDir := filepath.Join(s.dataDir, "youtube-browser-profile")
	cmd, err := youtubeLaunchBrowser(exe, profileDir, "https://music.youtube.com/")
	if err != nil {
		writeErr(w, http.StatusBadGateway, "browser_launch_failed", "打开浏览器失败："+err.Error())
		return
	}
	key := randomToken(16)
	youtubeBrowserMu.Lock()
	youtubeBrowserSessions[key] = &youtubeBrowserSession{
		profileDir: profileDir, cmd: cmd,
		expiresAt: time.Now().Add(10 * time.Minute),
	}
	youtubeBrowserMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"key": key, "interval": 3,
		"message": "已打开浏览器，在里面登录 Google 账号，登录后自动导入",
	})
}

func (s *server) handleYouTubeBrowserCheck(w http.ResponseWriter, r *http.Request) {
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
	youtubeBrowserMu.Lock()
	sess, ok := youtubeBrowserSessions[body.Key]
	youtubeBrowserMu.Unlock()
	if !ok || time.Now().After(sess.expiresAt) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "expired", "logged_in": false,
			"message": "浏览器登录已超时，请重新点浏览器登录",
		})
		return
	}
	cookie, err := youtubeCookiesFromProfile(sess.profileDir)
	if err != nil || !strings.Contains(cookie, "SAPISID=") && !strings.Contains(cookie, "__Secure-3PAPISID=") {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "waiting", "logged_in": false,
			"message": "等待在浏览器里登录 Google",
		})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	name, avatar, err := youtubeInnerTubeAccount(ctx, cookie)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "waiting", "logged_in": false,
			"message": "已检测到登录，正在确认账号…",
		})
		return
	}
	cred := youtubeBrowserCred{Cookie: cookie, Name: name, Avatar: avatar, SavedAt: time.Now().Unix()}
	if err := s.saveJSONPlatform("youtube-browser", cred); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存登录凭据失败")
		return
	}
	youtubeBrowserMu.Lock()
	delete(youtubeBrowserSessions, body.Key)
	youtubeBrowserMu.Unlock()
	// 导入完关浏览器、删专用目录，不留第二份凭据。
	if sess.cmd != nil && sess.cmd.Process != nil {
		_ = sess.cmd.Process.Kill()
	}
	go func(dir string) {
		time.Sleep(2 * time.Second)
		_ = os.RemoveAll(dir)
	}(sess.profileDir)
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "success", "logged_in": true,
		"message": "YouTube Music 浏览器登录成功", "name": name, "avatar": avatar,
	})
}

// youtubeCookiesFromProfile 经 CDP 从专用目录浏览器取 Cookie，
// 只保留 youtube/google 域必需项。
func youtubeCookiesFromProfile(profileDir string) (string, error) {
	raw, err := os.ReadFile(filepath.Join(profileDir, "DevToolsActivePort"))
	if err != nil {
		return "", err
	}
	lines := strings.Fields(string(raw))
	if len(lines) == 0 {
		return "", fmt.Errorf("DevTools 端口未就绪")
	}
	port := lines[0]
	resp, err := http.Get("http://127.0.0.1:" + port + "/json/list") //nolint:noctx
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var targets []struct {
		Type                 string `json:"type"`
		WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&targets); err != nil {
		return "", err
	}
	wsURL := ""
	for _, t := range targets {
		if t.Type == "page" && t.WebSocketDebuggerURL != "" {
			wsURL = t.WebSocketDebuggerURL
			break
		}
	}
	if wsURL == "" {
		return "", fmt.Errorf("浏览器页面未就绪")
	}
	result, err := cdpCall(wsURL, "Network.getCookies", map[string]any{
		"urls": []string{"https://music.youtube.com/", "https://www.youtube.com/", "https://accounts.google.com/"},
	})
	if err != nil {
		return "", err
	}
	var out struct {
		Cookies []struct {
			Name   string `json:"name"`
			Value  string `json:"value"`
			Domain string `json:"domain"`
		} `json:"cookies"`
	}
	if err := json.Unmarshal(result, &out); err != nil {
		return "", err
	}
	parts := map[string]string{}
	for _, c := range out.Cookies {
		d := strings.TrimPrefix(c.Domain, ".")
		if !youtubeCookieAllow[c.Name] || c.Value == "" {
			continue
		}
		if d != "youtube.com" && !strings.HasSuffix(d, ".youtube.com") &&
			d != "google.com" && !strings.HasSuffix(d, ".google.com") {
			continue
		}
		parts[c.Name] = c.Value
	}
	names := make([]string, 0, len(parts))
	for n := range parts {
		names = append(names, n)
	}
	sort.Strings(names)
	pairs := make([]string, 0, len(names))
	for _, n := range names {
		pairs = append(pairs, n+"="+parts[n])
	}
	return strings.Join(pairs, "; "), nil
}

// ---- 最小 WebSocket 客户端（CDP 用，stdlib 实现） ----

func cdpCall(wsURL, method string, params map[string]any) (json.RawMessage, error) {
	u, err := url.Parse(wsURL)
	if err != nil {
		return nil, err
	}
	conn, err := net.DialTimeout("tcp", u.Host, 5*time.Second)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	keyRaw := make([]byte, 16)
	_, _ = rand.Read(keyRaw)
	handshake := fmt.Sprintf("GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		u.RequestURI(), u.Host, base64.StdEncoding.EncodeToString(keyRaw))
	if _, err := conn.Write([]byte(handshake)); err != nil {
		return nil, err
	}
	br := bufio.NewReader(conn)
	status, err := br.ReadString('\n')
	if err != nil || !strings.Contains(status, "101") {
		return nil, fmt.Errorf("CDP 连接失败: %s", strings.TrimSpace(status))
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil || line == "\r\n" {
			break
		}
	}
	payload, _ := json.Marshal(map[string]any{"id": 1, "method": method, "params": params})
	if err := wsWriteFrame(conn, payload); err != nil {
		return nil, err
	}
	for {
		msg, err := wsReadFrame(br)
		if err != nil {
			return nil, err
		}
		var resp struct {
			ID     int             `json:"id"`
			Result json.RawMessage `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(msg, &resp) != nil || resp.ID != 1 {
			continue // 事件通知，跳过
		}
		if resp.Error != nil {
			return nil, fmt.Errorf("CDP %s 失败: %s", method, resp.Error.Message)
		}
		return resp.Result, nil
	}
}

func wsWriteFrame(conn net.Conn, payload []byte) error {
	mask := make([]byte, 4)
	_, _ = rand.Read(mask)
	var header []byte
	header = append(header, 0x81)
	switch n := len(payload); {
	case n < 126:
		header = append(header, byte(0x80|n))
	case n < 65536:
		header = append(header, 0x80|126, byte(n>>8), byte(n))
	default:
		header = append(header, 0x80|127)
		var b [8]byte
		binary.BigEndian.PutUint64(b[:], uint64(n))
		header = append(header, b[:]...)
	}
	header = append(header, mask...)
	masked := make([]byte, len(payload))
	for i, b := range payload {
		masked[i] = b ^ mask[i%4]
	}
	_, err := conn.Write(append(header, masked...))
	return err
}

func wsReadFrame(br *bufio.Reader) ([]byte, error) {
	var message []byte
	for {
		h, err := br.Peek(2)
		if err != nil {
			return nil, err
		}
		fin := h[0]&0x80 != 0
		opcode := h[0] & 0x0f
		masked := h[1]&0x80 != 0
		length := int64(h[1] & 0x7f)
		_, _ = br.Discard(2)
		switch length {
		case 126:
			b := make([]byte, 2)
			if _, err := io.ReadFull(br, b); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint16(b))
		case 127:
			b := make([]byte, 8)
			if _, err := io.ReadFull(br, b); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint64(b))
		}
		var mask []byte
		if masked {
			mask = make([]byte, 4)
			if _, err := io.ReadFull(br, mask); err != nil {
				return nil, err
			}
		}
		payload := make([]byte, length)
		if _, err := io.ReadFull(br, payload); err != nil {
			return nil, err
		}
		if masked {
			for i := range payload {
				payload[i] ^= mask[i%4]
			}
		}
		switch opcode {
		case 0x8:
			return nil, fmt.Errorf("CDP 连接关闭")
		case 0x9, 0xA: // ping/pong 忽略
			continue
		}
		message = append(message, payload...)
		if fin {
			return message, nil
		}
	}
}

// ---- InnerTube（Cookie 认证读资料库/歌单） ----

func youtubeSAPISID(cookie string) string {
	for _, part := range strings.Split(cookie, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 && (kv[0] == "SAPISID" || kv[0] == "__Secure-3PAPISID") {
			return kv[1]
		}
	}
	return ""
}

func youtubeInnerTubePost(ctx context.Context, cookie, endpoint string, body map[string]any) (map[string]any, error) {
	sapisid := youtubeSAPISID(cookie)
	if sapisid == "" {
		return nil, fmt.Errorf("登录凭据不完整，请重新浏览器登录")
	}
	if body == nil {
		body = map[string]any{}
	}
	body["context"] = map[string]any{"client": map[string]any{
		"clientName": "WEB_REMIX", "clientVersion": "1.20240101.00.00", "hl": "zh-CN",
	}}
	raw, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		youtubeInnerTubeBase+"/"+endpoint+"?prettyPrint=false", strings.NewReader(string(raw)))
	if err != nil {
		return nil, err
	}
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sum := sha1.Sum([]byte(ts + " " + sapisid + " https://music.youtube.com"))
	req.Header.Set("Authorization", "SAPISIDHASH "+ts+"_"+hex.EncodeToString(sum[:]))
	req.Header.Set("Cookie", cookie)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Origin", "https://music.youtube.com")
	req.Header.Set("Origin", "https://music.youtube.com")
	req.Header.Set("Referer", "https://music.youtube.com/")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("连不上 YouTube Music，检查网络后重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("YouTube Music 登录已过期，请重新浏览器登录")
	}
	var out map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&out); err != nil {
		return nil, fmt.Errorf("YouTube Music 返回解析失败")
	}
	return out, nil
}

func youtubeInnerTubeAccount(ctx context.Context, cookie string) (name, avatar string, err error) {
	out, err := youtubeInnerTubePost(ctx, cookie, "account/account_menu", nil)
	if err != nil {
		return "", "", err
	}
	name = findJSONString(out, "accountName")
	if name == "" {
		// 拿不到账号名但接口通，视为已登录（频道名可能为空）。
		if _, ok := out["actions"]; !ok && out["error"] != nil {
			return "", "", fmt.Errorf("账号确认失败")
		}
		name = "YouTube Music 账号"
	}
	return name, normalizeYouTubeAvatar(findJSONString(out, "accountPhoto")), nil
}

// findJSONString 递归找 runs 文本或 url 字段。
func findJSONString(v any, key string) string {
	switch t := v.(type) {
	case map[string]any:
		if raw, ok := t[key]; ok {
			if s := runsText(raw); s != "" {
				return s
			}
			if m, ok := raw.(map[string]any); ok {
				if thumbs, ok := m["thumbnails"].([]any); ok && len(thumbs) > 0 {
					if th, ok := thumbs[0].(map[string]any); ok {
						if u, ok := th["url"].(string); ok {
							return u
						}
					}
				}
			}
		}
		for _, child := range t {
			if s := findJSONString(child, key); s != "" {
				return s
			}
		}
	case []any:
		for _, child := range t {
			if s := findJSONString(child, key); s != "" {
				return s
			}
		}
	}
	return ""
}

func runsText(v any) string {
	m, ok := v.(map[string]any)
	if !ok {
		if s, ok := v.(string); ok {
			return s
		}
		return ""
	}
	runs, ok := m["runs"].([]any)
	if !ok {
		return ""
	}
	var sb strings.Builder
	for _, r := range runs {
		if rm, ok := r.(map[string]any); ok {
			if s, ok := rm["text"].(string); ok {
				sb.WriteString(s)
			}
		}
	}
	return sb.String()
}

// youtubeBrowserPlaylists 浏览器 Cookie 读资料库歌单。
func youtubeBrowserPlaylists(ctx context.Context, cookie string) ([]map[string]any, error) {
	out, err := youtubeInnerTubePost(ctx, cookie, "browse", map[string]any{
		"browseId": "FEmusic_liked_playlists",
	})
	if err != nil {
		return nil, err
	}
	playlists := []map[string]any{}
	seen := map[string]bool{}
	var walk func(v any)
	walk = func(v any) {
		switch t := v.(type) {
		case map[string]any:
			if nav, ok := t["navigationEndpoint"].(map[string]any); ok {
				if be, ok := nav["browseEndpoint"].(map[string]any); ok {
					if id, ok := be["browseId"].(string); ok && strings.HasPrefix(id, "VL") && !seen[id] {
						seen[id] = true
						title := ""
						if titleRaw, ok := t["title"]; ok {
							title = runsText(titleRaw)
						}
						playlists = append(playlists, map[string]any{
							"id": strings.TrimPrefix(id, "VL"), "name": title, "count": 0,
						})
					}
				}
			}
			for _, child := range t {
				walk(child)
			}
		case []any:
			for _, child := range t {
				walk(child)
			}
		}
	}
	walk(out)
	return playlists, nil
}

// normalizeYouTubeAvatar 头像 URL 规范化：InnerTube 常给
// 协议相对地址（//yt3.ggpht.com/...=s88-...），WebView 直连
// 易破图；补 https 并把尺寸提到 256（右边大头像不糊）。
var ytAvatarSizeRe = regexp.MustCompile(`=s\d+`)

func normalizeYouTubeAvatar(u string) string {
	u = strings.TrimSpace(u)
	if strings.HasPrefix(u, "//") {
		u = "https:" + u
	}
	if u == "" {
		return ""
	}
	if ytAvatarSizeRe.MatchString(u) {
		u = ytAvatarSizeRe.ReplaceAllString(u, "=s256")
	}
	return u
}
