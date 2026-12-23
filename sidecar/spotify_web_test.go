package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestSpotifyWebAuthURL(t *testing.T) {
	u := spotifyWebAuthURL("verifier-abc", "state-xyz")
	for _, want := range []string{
		"client_id=" + spotifyWebClientID,
		"redirect_uri=http%3A%2F%2F127.0.0.1%3A5588%2Flogin",
		"code_challenge_method=S256",
		"state=state-xyz",
		"playlist-read-private",
	} {
		if !strings.Contains(u, want) {
			t.Fatalf("auth url missing %q: %s", want, u)
		}
	}
	if strings.Contains(u, "verifier-abc") {
		t.Fatal("verifier must not leak into auth url")
	}
	// 参数齐全逐项核（captain 真机报 response_type must be code，
	// 是打开时 & 截断、不是 URL 本身缺参；这里钉死 URL 本身）。
	parsed, err := url.Parse(u)
	if err != nil {
		t.Fatal(err)
	}
	q := parsed.Query()
	for key, want := range map[string]string{
		"client_id":             spotifyWebClientID,
		"response_type":         "code",
		"redirect_uri":          spotifyWebRedirectURI,
		"code_challenge_method": "S256",
		"state":                 "state-xyz",
	} {
		if q.Get(key) != want {
			t.Fatalf("auth url %s=%q want %q: %s", key, q.Get(key), want, u)
		}
	}
	if q.Get("code_challenge") == "" || q.Get("scope") == "" {
		t.Fatalf("auth url missing challenge/scope: %s", u)
	}
}

func TestSpotifyTrackToSong(t *testing.T) {
	raw := `{
		"uri": "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
		"name": "Never Gonna Give You Up",
		"duration": {"totalMilliseconds": 213000},
		"artists": {"items": [{"profile": {"name": "Rick Astley"}}]},
		"albumOfTrack": {"name": "Whenever You Need Somebody",
			"coverArt": {"sources": [
				{"url": "https://i.scdn.co/image/small", "width": 64},
				{"url": "https://i.scdn.co/image/big", "width": 640}]}}}`
	var data map[string]any
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		t.Fatal(err)
	}
	song, ok := spotifyTrackToSong(data)
	if !ok {
		t.Fatal("track not parsed")
	}
	if song.ID != "4uLU6hMCjMI75M1A2tKUQC" || song.Artist != "Rick Astley" ||
		song.Duration != 213 || song.Cover != "https://i.scdn.co/image/big" ||
		song.Source != "spotify" || song.Extra["uri"] != "spotify:track:4uLU6hMCjMI75M1A2tKUQC" {
		t.Fatalf("bad song: %+v", song)
	}
	// 播客单集等非歌行过滤。
	ep := map[string]any{"uri": "spotify:episode:abc", "name": "ep"}
	if _, ok := spotifyTrackToSong(ep); ok {
		t.Fatal("episode must be filtered")
	}
	// 点赞列表 _uri 形态。
	liked := map[string]any{"_uri": "spotify:track:xyz", "name": "Liked"}
	song, ok = spotifyTrackToSong(liked)
	if !ok || song.ID != "xyz" {
		t.Fatalf("liked track: %+v ok=%v", song, ok)
	}
}

func TestSpotifyPersistedHashesPresent(t *testing.T) {
	for _, op := range []string{"profileAttributes", "libraryV3", "fetchPlaylist", "searchTracks", "fetchLibraryTracks"} {
		if len(spotifyPersistedHashes[op]) != 64 {
			t.Fatalf("hash for %s missing/short", op)
		}
	}
}

func TestSpotifyWebHeaders(t *testing.T) {
	// knight 真机实证：只带 Authorization 时 pathfinder 全
	// 回 HTTP 403（资料/歌单/搜索都拉不到）。网页播放器同款
	// 请求头必须齐全。
	spotifyAppVersionMu.Lock()
	spotifyAppVersionCached = "1.3.16.1942.g3918cbfbd49a"
	spotifyAppVersionAt = time.Now()
	spotifyAppVersionMu.Unlock()
	req, _ := http.NewRequest(http.MethodPost,
		"https://api-partner.spotify.com/pathfinder/v2/query", nil)
	setSpotifyWebHeaders(req, "tok")
	for k, want := range map[string]string{
		"Authorization":       "Bearer tok",
		"app-platform":        "WebPlayer",
		"spotify-app-version": "1.3.16.1942.g3918cbfbd49a",
		"Origin":              "https://open.spotify.com",
		"Referer":             "https://open.spotify.com/",
	} {
		if got := req.Header.Get(k); got != want {
			t.Errorf("header %s=%q want %q", k, got, want)
		}
	}
	if req.Header.Get("User-Agent") == "" {
		t.Error("User-Agent 不能空")
	}
}

func TestParseSpotifyAppVersion(t *testing.T) {
	cfg := base64.StdEncoding.EncodeToString(
		[]byte(`{"clientVersion":"1.3.16.1942.g3918cbfbd49a","market":"US"}`))
	html := `<script id="appServerConfig" type="text/plain">` + cfg + `</script>`
	if got := parseSpotifyAppVersion(html); got != "1.3.16.1942.g3918cbfbd49a" {
		t.Errorf("parseSpotifyAppVersion=%q", got)
	}
	if got := parseSpotifyAppVersion("<html></html>"); got != "" {
		t.Errorf("无配置应回空走兜底，got %q", got)
	}
}
