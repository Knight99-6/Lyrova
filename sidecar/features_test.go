package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func decodeData(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var env struct {
		OK   bool           `json:"ok"`
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || !env.OK {
		t.Fatalf("响应不合法 code=%d body=%s", rec.Code, rec.Body.String())
	}
	return env.Data
}

func TestLocalMusicImportAndStream(t *testing.T) {
	srv := newTestServer(t, "")
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("files", "歌手甲 - 本地歌.mp3")
	_, _ = fw.Write([]byte("fake-mp3-content"))
	fw2, _ := mw.CreateFormFile("files", "说明.txt")
	_, _ = fw2.Write([]byte("not audio"))
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/local-music/import", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	srv.handleLocalMusicImport(rec, req)
	data := decodeData(t, rec)
	if data["imported"] != float64(1) || data["skipped"] != float64(1) {
		t.Fatalf("导入计数不对: %v", data)
	}
	tracks := srv.loadLocalTracks()
	if len(tracks) != 1 || tracks[0].Name != "本地歌" || tracks[0].Artist != "歌手甲" {
		t.Fatalf("索引不对: %+v", tracks)
	}
	// song/url 本地直达 stream
	body := `{"song":{"id":"` + tracks[0].ID + `","name":"本地歌","source":"local","ext":"mp3"},"quality":"auto"}`
	rec = httptest.NewRecorder()
	srv.handleSongURL(rec, httptest.NewRequest(http.MethodPost, "/api/song/url", strings.NewReader(body)))
	if !strings.Contains(rec.Body.String(), "/api/local-music/stream") {
		t.Fatalf("本地歌应走本地 stream: %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	srv.handleLocalMusicStream(rec, httptest.NewRequest(http.MethodGet, "/api/local-music/stream?id="+tracks[0].ID, nil))
	if rec.Code != 200 || rec.Body.String() != "fake-mp3-content" {
		t.Fatalf("stream 内容不对 code=%d body=%q", rec.Code, rec.Body.String())
	}
}

func TestModsExampleToggle(t *testing.T) {
	srv := newTestServer(t, "")
	mods := srv.listMods()
	if len(mods) != 1 || mods[0].ID != "example-glow" || mods[0].Enabled {
		t.Fatalf("示例模组应默认禁用: %+v", mods)
	}
	rec := httptest.NewRecorder()
	srv.handleModFile(rec, httptest.NewRequest(http.MethodGet, "/api/mods/file?id=example-glow&kind=css", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("未启用模组文件不应发，得到 %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	srv.handleMods(rec, httptest.NewRequest(http.MethodPost, "/api/mods",
		strings.NewReader(`{"id":"example-glow","enabled":true}`)))
	decodeData(t, rec)
	rec = httptest.NewRecorder()
	srv.handleModFile(rec, httptest.NewRequest(http.MethodGet, "/api/mods/file?id=example-glow&kind=css", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "text-shadow") {
		t.Fatalf("启用后应发 CSS code=%d", rec.Code)
	}
}

func TestLanSyncControlFlow(t *testing.T) {
	srv := newTestServer(t, "")
	defer func() { _ = srv.setLanEnabled(false) }()
	rec := httptest.NewRecorder()
	srv.handleLan(rec, httptest.NewRequest(http.MethodPost, "/api/lan", strings.NewReader(`{"enabled":true}`)))
	data := decodeData(t, rec)
	code, _ := data["code"].(string)
	if code == "" || data["enabled"] != true {
		t.Fatalf("局域网开启应给配对码: %v", data)
	}
	// 无配对码拒绝
	rec = httptest.NewRecorder()
	srv.lanHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/state", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("无配对码应 403，得到 %d", rec.Code)
	}
	// 推送状态 + 远程控制命令入队
	rec = httptest.NewRecorder()
	srv.handleLanState(rec, httptest.NewRequest(http.MethodPost, "/api/lan/state",
		strings.NewReader(`{"song":"测试歌","artist":"歌手","playing":true}`)))
	decodeData(t, rec)
	rec = httptest.NewRecorder()
	srv.lanHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/control?code="+code, strings.NewReader("next")))
	if rec.Code != 200 {
		t.Fatalf("远程控制应 200，得到 %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	srv.handleLanCommands(rec, httptest.NewRequest(http.MethodGet, "/api/lan/commands", nil))
	cmds := decodeData(t, rec)["commands"].([]any)
	if len(cmds) != 1 || cmds[0] != "next" {
		t.Fatalf("命令队列不对: %v", cmds)
	}
}

// captain 2026-12-13 实测：knight 网址生成 169.254 链路本地地址
// 手机打不开。喂 knight 真实网卡列表，必须选出 WLAN 地址。
func TestPickLanIPKnight(t *testing.T) {
	cands := []lanCandidate{
		{"VMware Network Adapter VMnet8", net.ParseIP("192.168.139.1")},
		{"VMware Network Adapter VMnet1", net.ParseIP("192.168.235.1")},
		{"本地连接* 2", net.ParseIP("169.254.10.24")},
		{"本地连接* 1", net.ParseIP("169.254.20.100")},
		{"以太网", net.ParseIP("169.254.30.181")},
		{"WLAN", net.ParseIP("192.168.1.37")},
		{"Tailscale", net.ParseIP("100.64.0.1")},
	}
	if got := pickLanIP(cands).String(); got != "192.168.1.37" {
		t.Fatalf("应选 WLAN 192.168.1.37，得到 %s", got)
	}
	// Clash TUN 出口基准段不可用
	if lanIPUsable(net.ParseIP("198.18.0.1")) {
		t.Fatal("198.18 基准段应判不可用")
	}
	if lanIPUsable(net.ParseIP("169.254.30.181")) {
		t.Fatal("169.254 链路本地应判不可用")
	}
	// 只有虚拟网卡时退而求其次，不返回 nil
	only := []lanCandidate{{"VMware Network Adapter VMnet8", net.ParseIP("192.168.139.1")}}
	if got := pickLanIP(only); got == nil || got.String() != "192.168.139.1" {
		t.Fatalf("只有虚拟网卡应退而求其次，得到 %v", got)
	}
}
