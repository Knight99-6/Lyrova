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

func localPlaylistCall(t *testing.T, srv *server, method, target string, body any) (int, map[string]any) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		reader = bytes.NewReader(b)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, target, reader)
	rec := httptest.NewRecorder()
	if len(target) >= len("/api/local-playlists/items") && target[:len("/api/local-playlists/items")] == "/api/local-playlists/items" {
		srv.handleLocalPlaylistItems(rec, req)
	} else {
		srv.handleLocalPlaylists(rec, req)
	}
	var envelope map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("%s %s 响应不是 JSON: %v (%s)", method, target, err, rec.Body.String())
	}
	return rec.Code, envelope
}

func TestLocalPlaylistCRUD(t *testing.T) {
	srv := newTestServer(t, "")

	// 建歌单。
	code, env := localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists",
		map[string]any{"name": "  我的收藏  "})
	if code != http.StatusOK {
		t.Fatalf("建歌单应 200，得到 %d: %v", code, env)
	}
	data := env["data"].(map[string]any)
	id := int64(data["id"].(float64))
	if id <= 0 || data["name"] != "我的收藏" {
		t.Fatalf("建歌单返回不对: %v", data)
	}

	// 空名拒绝。
	if code, _ := localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists",
		map[string]any{"name": "   "}); code != http.StatusBadRequest {
		t.Fatalf("空名应 400，得到 %d", code)
	}

	song1 := model.Song{
		ID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", Name: "晴天", Artist: "周杰伦",
		Album: "叶惠美", AlbumID: "12345", Cover: "http://x/240.jpg", Duration: 269,
		Source: "kugou",
		Extra: map[string]string{
			"hash":           "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
			"hq_hash":        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			"sq_hash":        "cccccccccccccccccccccccccccccccc",
			"album_audio_id": "987654",
			"artist_id":      "3520",
		},
	}
	song2 := model.Song{
		ID: "dddddddddddddddddddddddddddddddd", Name: "我不难过", Artist: "李荣浩",
		Duration: 298, Source: "kugou",
		Extra: map[string]string{"hash": "dddddddddddddddddddddddddddddddd"},
	}
	for _, song := range []model.Song{song1, song2, song1} { // song1 重复加，应忽略
		// 前端真实请求体带 hash 字段，严格解析曾整单拒收
		// unknown field "hash"（captain 实报）。
		code, env = localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists/items",
			map[string]any{"playlist_id": id, "hash": song.ID, "song": song})
		if code != http.StatusOK {
			t.Fatalf("加歌应 200，得到 %d: %v", code, env)
		}
	}

	// 列表带 count。
	code, env = localPlaylistCall(t, srv, http.MethodGet, "/api/local-playlists", nil)
	items := env["data"].(map[string]any)["items"].([]any)
	if code != http.StatusOK || len(items) != 1 {
		t.Fatalf("歌单列表不对: %d %v", code, env)
	}
	pl := items[0].(map[string]any)
	if pl["name"] != "我的收藏" || pl["count"].(float64) != 2 {
		t.Fatalf("歌单 count 应为 2（重复忽略）: %v", pl)
	}
	if pl["created_at"].(float64) <= 0 || pl["updated_at"].(float64) <= 0 {
		t.Fatalf("时间戳应有值: %v", pl)
	}

	// items 顺序 + Extra 分档 hash 保住 + AlbumID 还原。
	// 前端真实请求传 playlist_id（captain 实报点开歌单报缺少 id）。
	code, env = localPlaylistCall(t, srv, http.MethodGet,
		fmt.Sprintf("/api/local-playlists/items?playlist_id=%d", id), nil)
	songs := env["data"].(map[string]any)["items"].([]any)
	if code != http.StatusOK || len(songs) != 2 {
		t.Fatalf("items 应 2 首: %d %v", code, env)
	}
	first := songs[0].(map[string]any)
	if first["name"] != "晴天" || first["album_id"] != "12345" {
		t.Fatalf("第一首不对: %v", first)
	}
	extra := first["extra"].(map[string]any)
	if extra["hq_hash"] != "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" ||
		extra["sq_hash"] != "cccccccccccccccccccccccccccccccc" ||
		extra["album_audio_id"] != "987654" || extra["artist_id"] != "3520" {
		t.Fatalf("Extra 分档 hash 没保住: %v", extra)
	}
	if songs[1].(map[string]any)["name"] != "我不难过" {
		t.Fatalf("顺序不对: %v", songs)
	}

	// 改名。前端真实请求体带字符串 id，严格解析曾整单拒收。
	code, _ = localPlaylistCall(t, srv, http.MethodPut,
		fmt.Sprintf("/api/local-playlists?id=%d", id),
		map[string]any{"id": fmt.Sprintf("%d", id), "name": "改名后"})
	if code != http.StatusOK {
		t.Fatalf("改名应 200，得到 %d", code)
	}
	// 改不存在的歌单 404。
	if code, _ := localPlaylistCall(t, srv, http.MethodPut,
		"/api/local-playlists?id=99999", map[string]any{"name": "x"}); code != http.StatusNotFound {
		t.Fatalf("改不存在歌单应 404，得到 %d", code)
	}
	// 查不存在歌单的 items 404（和空歌单区分）。
	if code, _ := localPlaylistCall(t, srv, http.MethodGet,
		"/api/local-playlists/items?id=99999", nil); code != http.StatusNotFound {
		t.Fatalf("不存在歌单 items 应 404，得到 %d", code)
	}
	// 往不存在歌单加歌 404。
	if code, _ := localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists/items",
		map[string]any{"playlist_id": 99999, "song": song1}); code != http.StatusNotFound {
		t.Fatalf("往不存在歌单加歌应 404，得到 %d", code)
	}

	// 删一首。
	code, _ = localPlaylistCall(t, srv, http.MethodDelete,
		fmt.Sprintf("/api/local-playlists/items?playlist_id=%d&hash=%s", id, song2.ID), nil)
	if code != http.StatusOK {
		t.Fatalf("删歌应 200，得到 %d", code)
	}
	_, env = localPlaylistCall(t, srv, http.MethodGet,
		fmt.Sprintf("/api/local-playlists/items?id=%d", id), nil)
	if got := len(env["data"].(map[string]any)["items"].([]any)); got != 1 {
		t.Fatalf("删后应剩 1 首，得到 %d", got)
	}

	// 删歌单级联删 items：同名重建后 items 为空。
	code, _ = localPlaylistCall(t, srv, http.MethodDelete,
		fmt.Sprintf("/api/local-playlists?id=%d", id), nil)
	if code != http.StatusOK {
		t.Fatalf("删歌单应 200，得到 %d", code)
	}
	if code, _ := localPlaylistCall(t, srv, http.MethodGet,
		fmt.Sprintf("/api/local-playlists/items?id=%d", id), nil); code != http.StatusNotFound {
		t.Fatalf("删后 items 应 404，得到 %d", code)
	}
	var orphans int
	_ = srv.store.db.QueryRow(
		`SELECT COUNT(*) FROM local_playlist_items WHERE playlist_id=?`, id).Scan(&orphans)
	if orphans != 0 {
		t.Fatalf("级联删除后不应有孤儿 items，剩 %d", orphans)
	}
}

// 平台歌加本地歌单：来源保住，读出不强行变酷狗（平台 id
// 不是酷狗 hash，变酷狗取链必失败）。
func TestLocalPlaylistPlatformSongSource(t *testing.T) {
	srv := newTestServer(t, "")
	code, env := localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists",
		map[string]any{"name": "平台歌"})
	if code != http.StatusOK {
		t.Fatalf("建歌单应 200: %d %v", code, env)
	}
	id := int64(env["data"].(map[string]any)["id"].(float64))
	song := model.Song{ID: "123456", Name: "平台歌", Artist: "歌手", Source: "netease"}
	code, env = localPlaylistCall(t, srv, http.MethodPost, "/api/local-playlists/items",
		map[string]any{"playlist_id": id, "hash": song.ID, "song": song})
	if code != http.StatusOK {
		t.Fatalf("平台歌加歌单应 200: %d %v", code, env)
	}
	_, env = localPlaylistCall(t, srv, http.MethodGet,
		fmt.Sprintf("/api/local-playlists/items?id=%d", id), nil)
	items := env["data"].(map[string]any)["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["source"] != "netease" {
		t.Fatalf("平台来源没保住: %v", items)
	}
}

func TestLocalPlaylistImport(t *testing.T) {
	srv := newTestServer(t, "")
	importSongsForTest = func(platform, playlistID string) ([]model.Song, error) {
		return []model.Song{
			{ID: "qq1", Name: "晴天", Artist: "周杰伦", Duration: 269, Source: "qq"},
			{ID: "", Name: "无标识", Artist: "x"},
			{ID: "qq2", Name: "江南", Artist: "林俊杰", Duration: 268},
			{ID: "qq1", Name: "晴天", Artist: "周杰伦", Duration: 269, Source: "qq"},
		}, nil
	}
	defer func() { importSongsForTest = nil }()
	req := httptest.NewRequest(http.MethodPost, "/api/local-playlists/import",
		bytes.NewReader([]byte(`{"platform":"qq","playlist_id":"123","name":"QQ导入"}`)))
	rec := httptest.NewRecorder()
	srv.handleLocalPlaylistImport(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("导入应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	var env map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	data := env["data"].(map[string]any)
	if data["added"].(float64) != 2 || data["skipped"].(float64) != 1 || data["duplicates"].(float64) != 1 {
		t.Fatalf("added/skipped 不对: %v", data)
	}
	items, err := srv.store.listLocalPlaylistItems(int64(data["id"].(float64)))
	if err != nil || len(items) != 2 || items[0].Source != "qq" || items[1].Source != "qq" {
		t.Fatalf("导入歌曲来源未保存: %v %v", items, err)
	}
	// 不合法平台拒绝（清注入走真实分支）。
	importSongsForTest = nil
	req = httptest.NewRequest(http.MethodPost, "/api/local-playlists/import",
		bytes.NewReader([]byte(`{"platform":"spotify","playlist_id":"1","name":"x"}`)))
	rec = httptest.NewRecorder()
	srv.handleLocalPlaylistImport(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("不合法平台应 400，得到 %d", rec.Code)
	}
}

// 导入合并进已有本地歌单（第 2 项）：target_id 指向已有
// 歌单时不新建、同标识去重计数、歌单名不改；全重复也
// 算成功；目标不存在 404 且不新建顶替。
func TestLocalPlaylistImportMerge(t *testing.T) {
	srv := newTestServer(t, "")
	targetID, err := srv.store.createLocalPlaylist("我的合集")
	if err != nil {
		t.Fatalf("建目标歌单失败: %v", err)
	}
	if _, err := srv.store.addLocalPlaylistItem(targetID, model.Song{
		ID: "qq1", Name: "晴天", Artist: "周杰伦", Duration: 269, Source: "qq",
	}); err != nil {
		t.Fatalf("预置歌曲失败: %v", err)
	}
	importSongsForTest = func(platform, playlistID string) ([]model.Song, error) {
		return []model.Song{
			{ID: "qq1", Name: "晴天", Artist: "周杰伦", Duration: 269, Source: "qq"},
			{ID: "qq2", Name: "江南", Artist: "林俊杰", Duration: 268, Source: "qq"},
			{ID: "", Name: "无标识", Artist: "x"},
			{ID: "qq2", Name: "江南", Artist: "林俊杰", Duration: 268, Source: "qq"},
		}, nil
	}
	defer func() { importSongsForTest = nil }()

	call := func(body string) (int, map[string]any) {
		req := httptest.NewRequest(http.MethodPost, "/api/local-playlists/import",
			bytes.NewReader([]byte(body)))
		rec := httptest.NewRecorder()
		srv.handleLocalPlaylistImport(rec, req)
		var env map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec.Code, env
	}

	code, env := call(fmt.Sprintf(
		`{"platform":"qq","playlist_id":"123","name":"不该改名","target_id":%d}`, targetID))
	if code != http.StatusOK {
		t.Fatalf("合并导入应 200，得到 %d: %v", code, env)
	}
	data := env["data"].(map[string]any)
	if data["merged"] != true || int64(data["id"].(float64)) != targetID ||
		int64(data["target_id"].(float64)) != targetID || data["name"] != "我的合集" {
		t.Fatalf("合并响应不对: %v", data)
	}
	if data["added"].(float64) != 1 || data["duplicates"].(float64) != 2 ||
		data["skipped"].(float64) != 1 || data["total"].(float64) != 4 {
		t.Fatalf("合并计数不对: %v", data)
	}
	if lists, _ := srv.store.listLocalPlaylists(); len(lists) != 1 {
		t.Fatalf("合并不应新建歌单，现有 %d 个", len(lists))
	}
	if items, _ := srv.store.listLocalPlaylistItems(targetID); len(items) != 2 {
		t.Fatalf("合并后应 2 首，得到 %d", len(items))
	}

	// 再导一遍：全重复（added=0、duplicates=3）仍成功。
	code, env = call(fmt.Sprintf(
		`{"platform":"qq","playlist_id":"123","target_id":"%d"}`, targetID))
	data = env["data"].(map[string]any)
	if code != http.StatusOK || data["added"].(float64) != 0 ||
		data["duplicates"].(float64) != 3 {
		t.Fatalf("全重复合并应 200 且计数对: %d %v", code, env)
	}

	// 目标不存在：404，且不新建歌单顶替。
	code, _ = call(`{"platform":"qq","playlist_id":"123","target_id":99999}`)
	if code != http.StatusNotFound {
		t.Fatalf("目标不存在应 404，得到 %d", code)
	}
	if lists, _ := srv.store.listLocalPlaylists(); len(lists) != 1 {
		t.Fatalf("404 后不应新建歌单，现有 %d 个", len(lists))
	}
}
