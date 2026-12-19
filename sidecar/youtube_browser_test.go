package main

import (
	"bufio"
	"bytes"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// mock CDP websocket：回 Network.getCookies，含应过滤的他站 Cookie。
func mockCDPServer(t *testing.T) (port string, closeFn func()) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				br := bufio.NewReader(conn)
				var key string
				for {
					line, err := br.ReadString('\n')
					if err != nil || line == "\r\n" {
						break
					}
					if strings.HasPrefix(strings.ToLower(line), "sec-websocket-key:") {
						key = strings.TrimSpace(line[len("sec-websocket-key:"):])
					}
				}
				sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
				accept := base64.StdEncoding.EncodeToString(sum[:])
				fmt.Fprintf(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", accept)
				if _, err := wsReadFrame(br); err != nil {
					return
				}
				result := map[string]any{"id": 1, "result": map[string]any{"cookies": []any{
					map[string]any{"name": "SAPISID", "value": "sapi-1", "domain": ".youtube.com"},
					map[string]any{"name": "__Secure-3PSID", "value": "psid-1", "domain": ".google.com"},
					map[string]any{"name": "LOGIN_INFO", "value": "li-1", "domain": ".youtube.com"},
					map[string]any{"name": "SAPISID", "value": "evil", "domain": ".example.com"},
					map[string]any{"name": "other_site_token", "value": "x", "domain": ".youtube.com"},
				}}}
				raw, _ := json.Marshal(result)
				// 服务端帧不掩码
				header := []byte{0x81}
				if len(raw) < 126 {
					header = append(header, byte(len(raw)))
				} else {
					header = append(header, 126, byte(len(raw)>>8), byte(len(raw)))
				}
				_, _ = conn.Write(append(header, raw...))
			}(conn)
		}
	}()
	return fmt.Sprint(ln.Addr().(*net.TCPAddr).Port), func() { _ = ln.Close() }
}

func TestYouTubeBrowserLoginFlow(t *testing.T) {
	// InnerTube mock：账号 + 歌单，校验 SAPISIDHASH 与 Cookie。
	mux := http.NewServeMux()
	mux.HandleFunc("/account/account_menu", func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "SAPISIDHASH ") ||
			!strings.Contains(r.Header.Get("Cookie"), "SAPISID=sapi-1") {
			t.Errorf("innertube auth wrong: %q %q", r.Header.Get("Authorization"), r.Header.Get("Cookie"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"actions": []any{
			map[string]any{"openPopupAction": map[string]any{"popup": map[string]any{
				"multiPageMenuRenderer": map[string]any{"header": map[string]any{
					"activeAccountHeaderRenderer": map[string]any{
						"accountName":  map[string]any{"runs": []any{map[string]any{"text": "captain 账号"}}},
						"accountPhoto": map[string]any{"thumbnails": []any{map[string]any{"url": "https://example.com/p.jpg"}}},
					}}}}}},
		}})
	})
	mux.HandleFunc("/browse", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"contents": map[string]any{
			"item": map[string]any{
				"title":              map[string]any{"runs": []any{map[string]any{"text": "我喜欢的音乐"}}},
				"navigationEndpoint": map[string]any{"browseEndpoint": map[string]any{"browseId": "VLLM"}},
			},
		}})
	})
	up := httptest.NewServer(mux)
	defer up.Close()
	oldBase := youtubeInnerTubeBase
	youtubeInnerTubeBase = up.URL
	defer func() { youtubeInnerTubeBase = oldBase }()

	cdpPort, closeCDP := mockCDPServer(t)
	defer closeCDP()
	// /json/list mock
	listSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]any{map[string]any{
			"type": "page", "webSocketDebuggerUrl": "ws://127.0.0.1:" + cdpPort + "/devtools/page/1",
		}})
	}))
	defer listSrv.Close()
	listPort := strings.TrimPrefix(listSrv.URL, "http://127.0.0.1:")

	oldFind, oldLaunch := youtubeFindBrowser, youtubeLaunchBrowser
	youtubeFindBrowser = func() (string, error) { return "fake-browser", nil }
	youtubeLaunchBrowser = func(exe, profileDir, targetURL string) (*exec.Cmd, error) {
		if err := os.MkdirAll(profileDir, 0o700); err != nil {
			return nil, err
		}
		if err := os.WriteFile(filepath.Join(profileDir, "DevToolsActivePort"),
			[]byte(listPort+"\n/devtools/browser/x\n"), 0o600); err != nil {
			return nil, err
		}
		return exec.Command("true"), nil
	}
	defer func() { youtubeFindBrowser, youtubeLaunchBrowser = oldFind, oldLaunch }()

	srv := newTestServer(t, "")
	// start
	rec := httptest.NewRecorder()
	srv.handleYouTubeBrowserStart(rec, httptest.NewRequest(http.MethodPost, "/api/official/youtube/browser/start", strings.NewReader("{}")))
	if rec.Code != http.StatusOK {
		t.Fatalf("start code=%d body=%s", rec.Code, rec.Body.String())
	}
	var startEnv struct {
		Data struct {
			Key string `json:"key"`
		} `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &startEnv)
	if startEnv.Data.Key == "" {
		t.Fatal("start 没回 key")
	}
	// check：导入 Cookie（只必需项、他站过滤）
	body, _ := json.Marshal(map[string]string{"key": startEnv.Data.Key})
	rec = httptest.NewRecorder()
	srv.handleYouTubeBrowserCheck(rec, httptest.NewRequest(http.MethodPost, "/api/official/youtube/browser/check", bytes.NewReader(body)))
	if !strings.Contains(rec.Body.String(), `"success"`) || !strings.Contains(rec.Body.String(), "captain 账号") {
		t.Fatalf("check 应成功带账号名: %s", rec.Body.String())
	}
	var cred youtubeBrowserCred
	if !srv.loadJSONPlatform("youtube-browser", &cred) {
		t.Fatal("浏览器凭据没存")
	}
	if !strings.Contains(cred.Cookie, "SAPISID=sapi-1") ||
		strings.Contains(cred.Cookie, "evil") || strings.Contains(cred.Cookie, "other_site_token") {
		t.Fatalf("Cookie 过滤不对: %s", cred.Cookie)
	}
	// 状态与歌单走浏览器凭据
	rec = httptest.NewRecorder()
	srv.handlePlatforms(rec, httptest.NewRequest(http.MethodGet, "/api/platforms", nil))
	if !strings.Contains(rec.Body.String(), `"youtube":{"avatar":"https://example.com/p.jpg","id":"","logged_in":true`) {
		t.Fatalf("platforms youtube 应已登录: %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	srv.handleYouTubeLibrary(rec, httptest.NewRequest(http.MethodGet, "/api/official/youtube/library", nil))
	if !strings.Contains(rec.Body.String(), "我喜欢的音乐") {
		t.Fatalf("library 应回歌单: %s", rec.Body.String())
	}
	// 退出清浏览器凭据
	body, _ = json.Marshal(map[string]string{"platform": "youtube"})
	rec = httptest.NewRecorder()
	srv.handlePlatformLogout(rec, httptest.NewRequest(http.MethodPost, "/api/platforms/logout", bytes.NewReader(body)))
	var after youtubeBrowserCred
	if srv.loadJSONPlatform("youtube-browser", &after) && after.Cookie != "" {
		t.Fatal("退出后浏览器凭据应清除")
	}
}

func TestNormalizeYouTubeAvatar(t *testing.T) {
	cases := map[string]string{
		"//yt3.ggpht.com/abc=s88-c-k":        "https://yt3.ggpht.com/abc=s256-c-k",
		"https://yt3.ggpht.com/abc=s32":      "https://yt3.ggpht.com/abc=s256",
		"":                                    "",
		"https://example.com/p.jpg":          "https://example.com/p.jpg",
	}
	for in, want := range cases {
		if got := normalizeYouTubeAvatar(in); got != want {
			t.Fatalf("normalizeYouTubeAvatar(%q)=%q want %q", in, got, want)
		}
	}
	for _, h := range []string{"yt3.ggpht.com", "lh3.googleusercontent.com", "i.ytimg.com"} {
		if !allowedCoverHost(h) {
			t.Fatalf("cover host %s 应放行", h)
		}
	}
}
