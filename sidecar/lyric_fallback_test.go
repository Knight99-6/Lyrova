package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-13 实测：网易云歌单《风铃》全屏「这首歌
// 没有歌词」、本地歌单从其他平台导入的歌也没歌词。根因是
// /api/lyric 无条件走酷狗，非酷狗 id 查不到。修后按来源
// 平台直取、失败跨平台严格匹配回退。

func TestLyricCacheKeyIsolatesPlatforms(t *testing.T) {
	if got := lyricCacheKey(&model.Song{ID: "123", Source: "netease"}); got != "netease:123" {
		t.Fatalf("网易云缓存键应带平台前缀，得到 %q", got)
	}
	if got := lyricCacheKey(&model.Song{ID: "123", Source: "kuwo"}); got != "kuwo:123" {
		t.Fatalf("酷我缓存键应带平台前缀，得到 %q", got)
	}
	if got := lyricCacheKey(&model.Song{ID: "abc", Source: "kugou"}); got != "abc" {
		t.Fatalf("酷狗缓存键应保持裸 hash 兼容旧缓存，得到 %q", got)
	}
	if got := lyricCacheKey(&model.Song{ID: "abc"}); got != "abc" {
		t.Fatalf("无来源按酷狗处理，得到 %q", got)
	}
}

// 网易云歌曲直取网易云歌词，不再拿网易云 id 查酷狗。
func TestLyricOwnPlatformFirst(t *testing.T) {
	srv := newTestServer(t, "")
	var ownPlatform string
	lyricOwnForTest = func(platform string, song *model.Song) (string, error) {
		ownPlatform = platform
		return "[00:01.00]风铃响", nil
	}
	defer func() { lyricOwnForTest = nil }()
	lyricSearchForTest = func(platform, keyword string) ([]model.Song, error) {
		t.Fatalf("直取成功不应跨平台搜索（%s）", platform)
		return nil, nil
	}
	defer func() { lyricSearchForTest = nil }()

	song := &model.Song{ID: "123456", Name: "风铃", Artist: "孟凡明", Duration: 193, Source: "netease"}
	text, err := srv.lyricForSong(song)
	if err != nil || text == "" {
		t.Fatalf("网易云直取应成功: text=%q err=%v", text, err)
	}
	if ownPlatform != "netease" {
		t.Fatalf("应按来源平台 netease 取词，实际 %q", ownPlatform)
	}
}

// 来源平台取不到（接口风控/无歌词）时跨平台搜同版取词，
// 严格匹配防串：异歌手候选不认。
func TestLyricCrossPlatformFallback(t *testing.T) {
	srv := newTestServer(t, "")
	lyricOwnForTest = func(platform string, song *model.Song) (string, error) {
		if platform == "kugou" {
			return "[00:01.00]酷狗同版歌词", nil
		}
		return "", fmt.Errorf("%s 接口无响应", platform)
	}
	defer func() { lyricOwnForTest = nil }()
	lyricSearchForTest = func(platform, keyword string) ([]model.Song, error) {
		if platform != "kugou" {
			return nil, fmt.Errorf("no")
		}
		return []model.Song{
			{ID: "other", Name: "风铃", Artist: "别人", Duration: 193, Source: "kugou"},
			{ID: "hash1", Name: "风铃", Artist: "孟凡明", Duration: 193, Source: "kugou"},
		}, nil
	}
	defer func() { lyricSearchForTest = nil }()

	song := &model.Song{ID: "123456", Name: "风铃", Artist: "孟凡明", Duration: 193, Source: "netease"}
	text, err := srv.lyricForSong(song)
	if err != nil || text != "[00:01.00]酷狗同版歌词" {
		t.Fatalf("跨平台回退应拿到酷狗同版歌词: text=%q err=%v", text, err)
	}
}

// 全平台只有异版候选时宁可没歌词，不串别人的词。
func TestLyricCrossPlatformRejectsWrongVersion(t *testing.T) {
	srv := newTestServer(t, "")
	lyricOwnForTest = func(platform string, song *model.Song) (string, error) {
		return "", fmt.Errorf("无歌词")
	}
	defer func() { lyricOwnForTest = nil }()
	lyricSearchForTest = func(platform, keyword string) ([]model.Song, error) {
		return []model.Song{
			{ID: "x", Name: "风铃 (Live)", Artist: "孟凡明", Duration: 240, Source: platform},
			{ID: "y", Name: "风铃", Artist: "别人", Duration: 193, Source: platform},
		}, nil
	}
	defer func() { lyricSearchForTest = nil }()

	song := &model.Song{ID: "123456", Name: "风铃", Artist: "孟凡明", Duration: 193, Source: "netease"}
	if text, err := srv.lyricForSong(song); err == nil || text != "" {
		t.Fatalf("异版候选不应串词: text=%q err=%v", text, err)
	}
}

// 本地歌单导入的网易云歌：Source/Extra 保存往返不丢，
// 播放取词按 netease 直取，缓存键带平台前缀不撞酷狗。
func TestImportedSongLyricBySource(t *testing.T) {
	srv := newTestServer(t, "")
	importSongsForTest = func(platform, playlistID string) ([]model.Song, error) {
		return []model.Song{{
			ID: "123456", Name: "风铃", Artist: "孟凡明", Album: "风铃",
			Duration: 193, Source: "netease",
			Extra: map[string]string{"song_id": "123456"},
		}}, nil
	}
	defer func() { importSongsForTest = nil }()
	req := httptest.NewRequest(http.MethodPost, "/api/local-playlists/import",
		bytes.NewReader([]byte(`{"platform":"netease","playlist_id":"9","name":"网易导入"}`)))
	rec := httptest.NewRecorder()
	srv.handleLocalPlaylistImport(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("导入应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	var env map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	id := int64(env["data"].(map[string]any)["id"].(float64))
	items, err := srv.store.listLocalPlaylistItems(id)
	if err != nil || len(items) != 1 {
		t.Fatalf("导入歌曲读出失败: %v %v", items, err)
	}
	if items[0].Source != "netease" || items[0].Extra["song_id"] != "123456" {
		t.Fatalf("导入应保住来源与歌词标识: %+v", items[0])
	}

	var ownPlatform string
	lyricOwnForTest = func(platform string, song *model.Song) (string, error) {
		ownPlatform = platform
		return "[00:01.00]风铃响", nil
	}
	defer func() { lyricOwnForTest = nil }()
	body, _ := json.Marshal(map[string]any{"song": items[0]})
	req = httptest.NewRequest(http.MethodPost, "/api/lyric", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleLyric(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("取词应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if ownPlatform != "netease" {
		t.Fatalf("导入歌应按 netease 取词，实际 %q", ownPlatform)
	}
	if _, ok := srv.store.getLyric("netease:123456"); !ok {
		t.Fatal("歌词应按平台隔离键缓存")
	}
	if _, ok := srv.store.getLyric("123456"); ok {
		t.Fatal("歌词不应写裸 id 缓存键（会与酷狗撞键）")
	}
}

// 旧逻辑缓存的空歌词不当命中：重取而不是永远没歌词。
func TestLyricEmptyCacheNotHit(t *testing.T) {
	srv := newTestServer(t, "")
	_ = srv.store.putLyric("netease:123456", "")
	lyricOwnForTest = func(platform string, song *model.Song) (string, error) {
		return "[00:01.00]风铃响", nil
	}
	defer func() { lyricOwnForTest = nil }()
	body, _ := json.Marshal(map[string]any{"song": model.Song{
		ID: "123456", Name: "风铃", Artist: "孟凡明", Duration: 193, Source: "netease",
	}})
	req := httptest.NewRequest(http.MethodPost, "/api/lyric", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleLyric(rec, req)
	if rec.Code != http.StatusOK || !bytes.Contains(rec.Body.Bytes(), []byte("风铃响")) {
		t.Fatalf("空缓存应重取到歌词: %d %s", rec.Code, rec.Body.String())
	}
}
