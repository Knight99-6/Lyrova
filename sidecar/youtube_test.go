package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestYouTubeDeviceFlow(t *testing.T) {
	polls := 0
	mux := http.NewServeMux()
	mux.HandleFunc("/device/code", func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("client_id") != "client-id-123456" ||
			!strings.Contains(r.FormValue("scope"), "youtube.readonly") {
			t.Errorf("device code form wrong: %v", r.Form)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"device_code": "dev-secret", "user_code": "ABCD-EFGH",
			"verification_url": "https://www.google.com/device",
			"expires_in":       1800, "interval": 5,
		})
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("grant_type") != "urn:ietf:params:oauth:grant-type:device_code" ||
			r.FormValue("device_code") != "dev-secret" ||
			r.FormValue("client_secret") != "client-secret-123456" {
			t.Errorf("token form wrong: %v", r.Form)
		}
		polls++
		if polls == 1 {
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]any{"error": "authorization_pending"})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": "at-1", "refresh_token": "rt-1", "expires_in": 3600,
		})
	})
	mux.HandleFunc("/youtube/v3/channels", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer at-1" {
			t.Errorf("channel auth missing")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{
			map[string]any{"id": "UC123", "snippet": map[string]any{
				"title":      "captain 频道",
				"thumbnails": map[string]any{"default": map[string]any{"url": "https://example.com/a.jpg"}},
			}},
		}})
	})
	mux.HandleFunc("/youtube/v3/playlists", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{
			map[string]any{"id": "PL1", "snippet": map[string]any{"title": "我的歌单"},
				"contentDetails": map[string]any{"itemCount": 12}},
		}})
	})
	up := httptest.NewServer(mux)
	defer up.Close()
	oldDev, oldTok, oldAPI := youtubeDeviceCodeURL, youtubeTokenURL, youtubeAPIBase
	youtubeDeviceCodeURL = up.URL + "/device/code"
	youtubeTokenURL = up.URL + "/token"
	youtubeAPIBase = up.URL + "/youtube/v3"
	defer func() {
		youtubeDeviceCodeURL, youtubeTokenURL, youtubeAPIBase = oldDev, oldTok, oldAPI
	}()

	srv := newTestServer(t, "")
	call := func(handler http.HandlerFunc, body string) map[string]any {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		var out struct {
			OK   bool           `json:"ok"`
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || !out.OK {
			t.Fatalf("call failed: %s", rec.Body.String())
		}
		return out.Data
	}

	// 缺密钥直接拒，不发设备码。
	rec := httptest.NewRecorder()
	srv.handleYouTubeStart(rec, httptest.NewRequest(http.MethodPost, "/",
		strings.NewReader(`{"client_id":"x","client_secret":""}`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("缺密钥应 400: %d %s", rec.Code, rec.Body.String())
	}

	start := call(srv.handleYouTubeStart,
		`{"client_id":"client-id-123456","client_secret":"client-secret-123456"}`)
	if start["user_code"] != "ABCD-EFGH" || start["key"] == "" || start["key"] == "dev-secret" {
		t.Fatalf("start wrong (device_code 不应下发): %v", start)
	}
	key, _ := start["key"].(string)
	waiting := call(srv.handleYouTubeCheck, `{"key":"`+key+`"}`)
	if waiting["status"] != "waiting" || waiting["logged_in"] != false {
		t.Fatalf("pending 应 waiting: %v", waiting)
	}
	done := call(srv.handleYouTubeCheck, `{"key":"`+key+`"}`)
	if done["status"] != "success" || done["logged_in"] != true || done["name"] != "captain 频道" {
		t.Fatalf("success wrong: %v", done)
	}
	// 令牌已加密存平台区，platforms 能读出账号。
	var tokens youtubeTokens
	if !srv.loadJSONPlatform("youtube", &tokens) || tokens.AccessToken != "at-1" || tokens.ChannelID != "UC123" {
		t.Fatalf("tokens not saved: %+v", tokens)
	}
	lib := call(srv.handleYouTubeLibrary, "")
	playlists, _ := lib["playlists"].([]any)
	if len(playlists) != 1 {
		t.Fatalf("library wrong: %v", lib)
	}
	// 退出登录清令牌（走通用 platform logout）。
	if !isSupportedPlatform("youtube") {
		t.Fatal("youtube 应为支持平台")
	}
	_ = srv.creds.ClearPlatform("youtube")
	if srv.loadJSONPlatform("youtube", &tokens) && tokens.AccessToken != "" {
		// ClearPlatform 后读不到或为空都可接受，读到旧令牌才算没清。
		if raw, _ := srv.creds.LoadPlatform("youtube"); raw != "" {
			t.Fatalf("退出后令牌未清: %s", raw)
		}
	}
}
