package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

func TestDownloadFilenameSanitize(t *testing.T) {
	cases := []struct{ artist, name, ext, want string }{
		{"周杰伦", "晴天", "flac", "周杰伦 - 晴天.flac"},
		{`AC/DC`, `Back: In "Black"?`, "mp3", "AC DC - Back In Black.mp3"},
		{"歌手<|>*", "歌\\名/测试", ".MP3", "歌手 - 歌 名 测试.mp3"},
		{"", "只有歌名", "mp3", "只有歌名.mp3"},
		{"歌手", "", "mp3", "歌手 - 未知歌曲.mp3"},
		{"", "", "", "未知歌曲.mp3"},
		{"", "CON", "mp3", "CON_.mp3"},
		{"歌手", "歌名...", "mp3", "歌手 - 歌名.mp3"},
		{"  歌手  ", "  歌  名  ", "ogg", "歌手 - 歌 名.ogg"},
		{"歌手", "歌\x00名\x1f", "mp3", "歌手 - 歌 名.mp3"},
	}
	for _, c := range cases {
		if got := downloadFilename(c.artist, c.name, c.ext); got != c.want {
			t.Errorf("downloadFilename(%q,%q,%q) = %q，想要 %q", c.artist, c.name, c.ext, got, c.want)
		}
	}
	long := downloadFilename(strings.Repeat("歌", 300), strings.Repeat("名", 300), "flac")
	if n := len([]rune(strings.TrimSuffix(long, ".flac"))); n > 180 {
		t.Errorf("超长文件名应截到 180 字，得到 %d", n)
	}
}

func postDownload(t *testing.T, srv *server, song model.Song, quality string) string {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"song": song, "quality": quality})
	req := httptest.NewRequest(http.MethodPost, "/api/download", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleDownload(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/download 应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data struct {
			JobID string `json:"job_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || env.Data.JobID == "" {
		t.Fatalf("job_id 解析失败: %v %s", err, rec.Body.String())
	}
	return env.Data.JobID
}

func waitDownload(t *testing.T, srv *server, jobID string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		req := httptest.NewRequest(http.MethodGet, "/api/download/status?id="+jobID, nil)
		rec := httptest.NewRecorder()
		srv.handleDownloadStatus(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status 应 200，得到 %d: %s", rec.Code, rec.Body.String())
		}
		var env struct {
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatal(err)
		}
		if env.Data["status"] != "running" {
			return env.Data
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("下载任务 10 秒没结束")
	return nil
}

// 已缓存同档直接拷贝；重名加序号不覆盖。
func TestDownloadFromCacheAndUniqueName(t *testing.T) {
	srv := newTestServer(t, "")
	hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	seedCacheEntry(t, srv, hash, "flac", "lossless", true, 100)
	song := model.Song{ID: hash, Name: "晴天", Artist: "周杰伦", Source: "kugou"}

	st := waitDownload(t, srv, postDownload(t, srv, song, "lossless"))
	if st["status"] != "done" || st["quality"] != "lossless" || st["ext"] != "flac" {
		t.Fatalf("缓存拷贝结果不对: %v", st)
	}
	path1 := st["path"].(string)
	if filepath.Base(path1) != "周杰伦 - 晴天.flac" {
		t.Fatalf("文件名不对: %s", path1)
	}
	if filepath.Dir(path1) != filepath.Join(srv.dataDir, "downloads") {
		t.Fatalf("默认目录应是数据目录/downloads: %s", path1)
	}
	content, err := os.ReadFile(path1)
	if err != nil || string(content) != "fLaC-fake-audio" {
		t.Fatalf("拷贝内容不对: %q %v", content, err)
	}

	// 再下一次同名：加序号，旧文件不动。
	st = waitDownload(t, srv, postDownload(t, srv, song, "auto"))
	if st["status"] != "done" {
		t.Fatalf("第二次下载应 done: %v", st)
	}
	if filepath.Base(st["path"].(string)) != "周杰伦 - 晴天 (1).flac" {
		t.Fatalf("重名应加序号: %s", st["path"])
	}
	if _, err := os.Stat(path1); err != nil {
		t.Fatalf("旧文件不应被覆盖/删除: %v", err)
	}
}

// 没缓存走取链下载；请求 lossless 实际只拿到 high 时如实报 high。
func TestDownloadViaResolveReportsActualQuality(t *testing.T) {
	srv := newTestServer(t, "")
	audio := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("ID3-fake-mp3-content"))
	}))
	defer audio.Close()
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		return audio.URL + "/song.mp3", "high", "mp3", nil
	}
	// 自定义下载目录。
	dir := filepath.Join(t.TempDir(), "my-downloads")
	if err := srv.store.setSetting("download_dir", dir); err != nil {
		t.Fatal(err)
	}
	song := model.Song{
		ID: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", Name: "歌:名", Artist: "歌/手", Source: "kugou",
	}
	st := waitDownload(t, srv, postDownload(t, srv, song, "lossless"))
	if st["status"] != "done" || st["quality"] != "high" || st["ext"] != "mp3" {
		t.Fatalf("实际档位应如实报 high: %v", st)
	}
	if st["requested_quality"] != "lossless" {
		t.Fatalf("requested_quality 应为 lossless: %v", st)
	}
	if filepath.Dir(st["path"].(string)) != dir ||
		filepath.Base(st["path"].(string)) != "歌 手 - 歌 名.mp3" {
		t.Fatalf("路径/清洗后文件名不对: %s", st["path"])
	}
	content, err := os.ReadFile(st["path"].(string))
	if err != nil || string(content) != "ID3-fake-mp3-content" {
		t.Fatalf("下载内容不对: %q %v", content, err)
	}
}

// 取链失败 job 报 error，不留半截文件；未知 job 404。
func TestDownloadErrorJob(t *testing.T) {
	srv := newTestServer(t, "")
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		return "", "", "", errors.New("服务端拒绝")
	}
	song := model.Song{ID: "cccccccccccccccccccccccccccccccc", Name: "x", Artist: "y"}
	st := waitDownload(t, srv, postDownload(t, srv, song, "high"))
	if st["status"] != "error" || !strings.Contains(st["error"].(string), "酷狗无版权或取链失败") {
		t.Fatalf("应报 error 带原因: %v", st)
	}
	entries, _ := os.ReadDir(filepath.Join(srv.dataDir, "downloads"))
	if len(entries) != 0 {
		t.Fatalf("失败不应留文件，剩 %v", entries)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/download/status?id=nope", nil)
	rec := httptest.NewRecorder()
	srv.handleDownloadStatus(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("未知 job 应 404，得到 %d", rec.Code)
	}
}

// 设置白名单三键：默认值 + 可存。
func TestSettingsDownloadCrossfadeMiniKeys(t *testing.T) {
	srv := newTestServer(t, "")
	req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	var env struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatal(err)
	}
	if env.Data["download_dir_default"] != filepath.Join(srv.dataDir, "downloads") {
		t.Fatalf("download_dir_default 应是实际默认路径，得到 %q", env.Data["download_dir_default"])
	}
	if env.Data["download_dir"] != "" || env.Data["crossfade_seconds"] != "0" ||
		env.Data["mini_player"] != "0" {
		t.Fatalf("三键默认值不对: %v", env.Data)
	}
	body, _ := json.Marshal(map[string]string{
		"download_dir": `D:\Music`, "crossfade_seconds": "3", "mini_player": "1",
	})
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存三键应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if srv.downloadDir() != `D:\Music` {
		t.Fatalf("downloadDir 应读设置，得到 %q", srv.downloadDir())
	}
}

// 导出歌词视频落盘：存下载目录、重名加序号、非视频扩展名拒绝。
func TestExportVideoSave(t *testing.T) {
	srv := newTestServer(t, "")
	post := func(name string, body []byte) (int, map[string]any) {
		req := httptest.NewRequest(http.MethodPost, "/api/export-video?filename="+name, bytes.NewReader(body))
		rec := httptest.NewRecorder()
		srv.handleExportVideo(rec, req)
		var env struct {
			Data map[string]any `json:"data"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec.Code, env.Data
	}
	code, data := post("歌手%20-%20歌名%20歌词视频.webm", []byte("fake-webm-bytes"))
	if code != http.StatusOK {
		t.Fatalf("导出应 200，得到 %d", code)
	}
	path, _ := data["path"].(string)
	if filepath.Base(path) != "歌手 - 歌名 歌词视频.webm" {
		t.Fatalf("文件名不对: %s", path)
	}
	if filepath.Dir(path) != filepath.Join(srv.dataDir, "downloads") {
		t.Fatalf("应存下载目录: %s", path)
	}
	if content, err := os.ReadFile(path); err != nil || string(content) != "fake-webm-bytes" {
		t.Fatalf("内容不对: %q %v", content, err)
	}
	_, data = post("歌手%20-%20歌名%20歌词视频.webm", []byte("again"))
	if filepath.Base(data["path"].(string)) != "歌手 - 歌名 歌词视频 (1).webm" {
		t.Fatalf("重名应加序号: %v", data["path"])
	}
	if code, _ := post("evil.exe", []byte("x")); code != http.StatusBadRequest {
		t.Fatalf("非视频扩展名应 400，得到 %d", code)
	}
	if code, _ := post("empty.webm", nil); code != http.StatusBadRequest {
		t.Fatalf("空数据应 400，得到 %d", code)
	}
	// 歌词海报 PNG 同一落盘通道（队列第 1 批）。
	code, data = post("歌手%20-%20歌名%20歌词海报.png", []byte("fake-png-bytes"))
	if code != http.StatusOK {
		t.Fatalf("海报 PNG 导出应 200，得到 %d", code)
	}
	if filepath.Base(data["path"].(string)) != "歌手 - 歌名 歌词海报.png" {
		t.Fatalf("海报文件名不对: %v", data["path"])
	}
}
