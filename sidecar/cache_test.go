package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 测试不等缓存下载延迟（生产 25 秒让路播放流）。
func init() { cacheDownloadDelay = 0 }

// seedCacheEntry 在测试服务器的缓存目录里造一个缓存文件 + 索引行。
func seedCacheEntry(t *testing.T, srv *server, hash, ext, quality string, complete bool, lastPlayed int64) string {
	t.Helper()
	if err := os.MkdirAll(srv.cache.dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(srv.cache.dir, hash+"."+ext)
	if err := os.WriteFile(path, []byte("fLaC-fake-audio"), 0o644); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	err := srv.store.putCacheEntry(&cacheEntry{
		Hash: hash, Path: path, Size: 15, Ext: ext, Quality: quality,
		Complete: complete, DownloadedAt: now, LastPlayedAt: lastPlayed,
	})
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestCacheListJoinsHistoryAndFavorites(t *testing.T) {
	srv := newTestServer(t, "")
	// 历史里有的歌：名字从历史补。
	seedCacheEntry(t, srv, "HASH1", "flac", "lossless", true, 200)
	if err := srv.store.addHistory(songMeta{Hash: "HASH1", Name: "晴天", Artist: "周杰伦", Duration: 269}); err != nil {
		t.Fatal(err)
	}
	// 只有收藏的歌：名字从收藏补。
	seedCacheEntry(t, srv, "HASH2", "mp3", "high", true, 100)
	if err := srv.store.addFavorite(songMeta{Hash: "HASH2", Name: "我不难过", Artist: "李荣浩", Duration: 298}); err != nil {
		t.Fatal(err)
	}
	// 历史和收藏都没有：名字留空，但仍列出来。
	seedCacheEntry(t, srv, "HASH3", "mp3", "standard", true, 300)
	// 未下载完的不列。
	seedCacheEntry(t, srv, "HASH4", "mp3", "standard", false, 400)
	// 文件被删掉的不列（列了也播不了）。
	gone := seedCacheEntry(t, srv, "HASH5", "mp3", "standard", true, 500)
	if err := os.Remove(gone); err != nil {
		t.Fatal(err)
	}

	items, err := srv.cache.list()
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 3 {
		t.Fatalf("期望列出 3 首，得到 %d: %+v", len(items), items)
	}
	// 最近播的在前：HASH3(300) > HASH1(200) > HASH2(100)。
	if items[0].Hash != "HASH3" || items[1].Hash != "HASH1" || items[2].Hash != "HASH2" {
		t.Fatalf("排序不对: %s %s %s", items[0].Hash, items[1].Hash, items[2].Hash)
	}
	if items[1].Name != "晴天" || items[1].Artist != "周杰伦" || items[1].Quality != "lossless" {
		t.Fatalf("历史补名失败: %+v", items[1])
	}
	if items[2].Name != "我不难过" || items[2].Quality != "high" {
		t.Fatalf("收藏补名失败: %+v", items[2])
	}
	if items[0].Name != "" {
		t.Fatalf("无元数据的歌名字应留空，得到 %q", items[0].Name)
	}
}

func TestCacheRemoveSingle(t *testing.T) {
	srv := newTestServer(t, "")
	path := seedCacheEntry(t, srv, "HASH1", "flac", "lossless", true, 100)
	seedCacheEntry(t, srv, "HASH2", "mp3", "high", true, 100)

	req := httptest.NewRequest(http.MethodDelete, "/api/cache/item?hash=HASH1", nil)
	rec := httptest.NewRecorder()
	srv.handleCacheItem(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("删除应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("缓存文件应被删掉，stat err=%v", err)
	}
	items, err := srv.cache.list()
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Hash != "HASH2" {
		t.Fatalf("删一首不应影响其他缓存，剩余 %+v", items)
	}
	// 重复删除不存在的也成功，前端连点不报错。
	req = httptest.NewRequest(http.MethodDelete, "/api/cache/item?hash=HASH1", nil)
	rec = httptest.NewRecorder()
	srv.handleCacheItem(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("重复删除应返回 200，得到 %d", rec.Code)
	}
}

// TestSongURLCacheFirst 验证切换优先的回退：显式选了与缓存
// 不同的档位，但测试服务器没登录、没网络，重新取链必然失败，
// 应回退播缓存返回 200 并如实报缓存档位（断网切档不没声）。
func TestSongURLCacheFirst(t *testing.T) {
	srv := newTestServer(t, "")
	seedCacheEntry(t, srv, "HASH1", "flac", "lossless", true, 100)

	body, _ := json.Marshal(map[string]any{
		"song":    map[string]any{"id": "HASH1", "name": "晴天", "source": "kugou"},
		"quality": "standard", // 选了别的档位，也应如实报缓存的档位
	})
	req := httptest.NewRequest(http.MethodPost, "/api/song/url", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSongURL(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("缓存命中应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	var envelope struct {
		OK   bool           `json:"ok"`
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["cached"] != true || envelope.Data["quality"] != "lossless" ||
		envelope.Data["requested_quality"] != "standard" || envelope.Data["ext"] != "flac" {
		t.Fatalf("缓存短路返回字段不对: %v", envelope.Data)
	}
	if envelope.Data["stream_url"] != "/api/stream?hash=HASH1&quality=lossless" {
		t.Fatalf("stream_url 不对: %v", envelope.Data["stream_url"])
	}
}

// postSongURL 调 handleSongURL 并返回 data 字段。
func postSongURL(t *testing.T, srv *server, hash, quality string) (int, map[string]any) {
	t.Helper()
	body, _ := json.Marshal(map[string]any{
		"song":    map[string]any{"id": hash, "name": "江南", "source": "kugou"},
		"quality": quality,
	})
	req := httptest.NewRequest(http.MethodPost, "/api/song/url", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSongURL(rec, req)
	var envelope struct {
		OK   bool           `json:"ok"`
		Data map[string]any `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &envelope)
	return rec.Code, envelope.Data
}

// audioUpstream 假酷狗音频节点：返回带 ID3 头的字节。
func audioUpstream(t *testing.T, payload string) *httptest.Server {
	t.Helper()
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, payload)
	}))
	t.Cleanup(up.Close)
	return up
}

// waitCacheQuality 等后台覆盖下载完成、索引档位变成 want。
func waitCacheQuality(t *testing.T, srv *server, hash, want string) *cacheEntry {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if e, err := srv.store.getCacheEntry(hash); err == nil && e.Quality == want {
			return e
		}
		time.Sleep(20 * time.Millisecond)
	}
	e, _ := srv.store.getCacheEntry(hash)
	t.Fatalf("等缓存覆盖成 %s 超时，当前 %+v", want, e)
	return nil
}

// TestSongURLSwitchQualityReResolvesAndOverwrites 切换优先主路径：
// 《江南》缓存 standard 后切 high，重新取链返回 high 并覆盖缓存
// （实测事故：之前八次切档都播缓存，标签一直 standard）。
func TestSongURLSwitchQualityReResolvesAndOverwrites(t *testing.T) {
	srv := newTestServer(t, "")
	seedCacheEntry(t, srv, "HASH1", "mp3", "standard", true, 100)
	up := audioUpstream(t, "ID3-high-320k-audio")
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		if quality != "high" {
			t.Errorf("重取档位应为 high，得到 %s", quality)
		}
		return up.URL + "/song.mp3", "high", "mp3", nil
	}

	code, data := postSongURL(t, srv, "HASH1", "high")
	if code != http.StatusOK || data["quality"] != "high" || data["cached"] != false {
		t.Fatalf("切 high 应重取返回 high，得到 %d %v", code, data)
	}
	if data["stream_url"] != "/api/stream?hash=HASH1&quality=high" {
		t.Fatalf("stream_url 应带新档位: %v", data["stream_url"])
	}
	e := waitCacheQuality(t, srv, "HASH1", "high")
	content, err := os.ReadFile(e.Path)
	if err != nil || string(content) != "ID3-high-320k-audio" {
		t.Fatalf("缓存文件应被新档位覆盖: %q err=%v", content, err)
	}
}

// TestSongURLDowngradeOverwritesCache 降档也直接覆盖
// （captain 原话“低品质直接覆盖就行了”），旧 flac 文件要删。
func TestSongURLDowngradeOverwritesCache(t *testing.T) {
	srv := newTestServer(t, "")
	oldPath := seedCacheEntry(t, srv, "HASH1", "flac", "lossless", true, 100)
	up := audioUpstream(t, "ID3-standard-audio")
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		return up.URL + "/song.mp3", "standard", "mp3", nil
	}

	code, data := postSongURL(t, srv, "HASH1", "standard")
	if code != http.StatusOK || data["quality"] != "standard" || data["cached"] != false {
		t.Fatalf("降档应重取返回 standard，得到 %d %v", code, data)
	}
	e := waitCacheQuality(t, srv, "HASH1", "standard")
	if e.Ext != "mp3" {
		t.Fatalf("覆盖后 ext 应为 mp3，得到 %s", e.Ext)
	}
	if _, err := os.Stat(oldPath); !os.IsNotExist(err) {
		t.Fatalf("旧 flac 缓存文件应被删，stat err=%v", err)
	}
}

// TestSongURLSwitchResolveFailFallsBackToCache 切档重取失败
// （断网/服务端拒绝）回退播缓存，如实报缓存档位，不报错。
func TestSongURLSwitchResolveFailFallsBackToCache(t *testing.T) {
	srv := newTestServer(t, "")
	seedCacheEntry(t, srv, "HASH1", "mp3", "standard", true, 100)
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		return "", "", "", errors.New("network down")
	}

	code, data := postSongURL(t, srv, "HASH1", "high")
	if code != http.StatusOK || data["quality"] != "standard" || data["cached"] != true ||
		data["requested_quality"] != "high" {
		t.Fatalf("重取失败应回退缓存 standard，得到 %d %v", code, data)
	}
	if data["stream_url"] != "/api/stream?hash=HASH1&quality=standard" {
		t.Fatalf("回退 stream_url 应带缓存档位: %v", data["stream_url"])
	}
}

// TestSongURLSameQualityAndAutoHitCache 同档与 auto 照旧缓存
// 命中，不联网取链（断网点播前提）。
func TestSongURLSameQualityAndAutoHitCache(t *testing.T) {
	srv := newTestServer(t, "")
	seedCacheEntry(t, srv, "HASH1", "mp3", "standard", true, 100)
	calls := 0
	srv.resolveFn = func(song *model.Song, quality string) (string, string, string, error) {
		calls++
		return "", "", "", errors.New("should not resolve")
	}

	for _, q := range []string{"standard", "auto", "low"} {
		code, data := postSongURL(t, srv, "HASH1", q)
		if code != http.StatusOK || data["quality"] != "standard" || data["cached"] != true {
			t.Fatalf("quality=%s 应缓存命中 standard，得到 %d %v", q, code, data)
		}
	}
	if calls != 0 {
		t.Fatalf("同档/auto/low 不应取链，实际取链 %d 次", calls)
	}
}

// TestStreamQualityMismatchDoesNotServeOldCache 切档重取后
// /api/stream 带新档位时不能 serve 旧缓存文件，要代理新链接；
// 带缓存档位时照旧 serve 本地文件。
func TestStreamQualityMismatchDoesNotServeOldCache(t *testing.T) {
	srv := newTestServer(t, "")
	seedCacheEntry(t, srv, "HASH1", "mp3", "standard", true, 100)
	up := audioUpstream(t, "ID3-high-stream")
	srv.rememberResolved("kugou", "HASH1", "high", up.URL+"/song.mp3", "mp3")

	req := httptest.NewRequest(http.MethodGet, "/api/stream?hash=HASH1&quality=high", nil)
	rec := httptest.NewRecorder()
	srv.handleStream(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "ID3-high-stream" {
		t.Fatalf("档位不一致应代理新链接，得到 %d %q", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodGet, "/api/stream?hash=HASH1&quality=standard", nil)
	rec = httptest.NewRecorder()
	srv.handleStream(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "fLaC-fake-audio" {
		t.Fatalf("档位一致应 serve 缓存，得到 %d %q", rec.Code, rec.Body.String())
	}
}

// 缓存延迟期内切档：新档位任务取代旧任务，旧档位不落盘
// 覆盖（自查：旧 busy 挡掉新任务，延迟后旧档位反而落盘，
// 切换优先破功）。
func TestCacheDownloadSupersededByNewerQuality(t *testing.T) {
	srv := newTestServer(t, "")
	hits := map[string]int{}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits[r.URL.Path]++
		_, _ = w.Write([]byte("ID3-fake-audio"))
	}))
	defer ts.Close()
	old := cacheDownloadDelay
	cacheDownloadDelay = 50 * time.Millisecond
	defer func() { cacheDownloadDelay = old }()
	srv.cache.ensureDownload("HASHX", ts.URL+"/hires", "mp3", "hires", true)
	srv.cache.ensureDownload("HASHX", ts.URL+"/standard", "mp3", "standard", true)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if e, ok := srv.cache.get("HASHX"); ok && e.Quality == "standard" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	e, ok := srv.cache.get("HASHX")
	if !ok || e.Quality != "standard" {
		t.Fatalf("缓存应是新档位 standard，得到 %+v ok=%v", e, ok)
	}
	// 给旧任务留出误下窗口，再确认它没下过。
	time.Sleep(150 * time.Millisecond)
	if hits["/hires"] != 0 || hits["/standard"] != 1 {
		t.Fatalf("只应下新档位一次，hits=%v", hits)
	}
}
