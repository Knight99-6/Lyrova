package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// 分页接口带 page 参数拉下一页，解析成歌单。
func TestFetchSpecialListPage(t *testing.T) {
	var gotPage string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPage = r.URL.Query().Get("page")
		fmt.Fprint(w, `{"status":1,"data":{"info":[{"specialid":42,"specialname":"新歌单","imgurl":"https://img/{size}.jpg","songcount":9,"username":"作者"}]}}`)
	}))
	defer srv.Close()
	old := kugouSpecialListURL
	kugouSpecialListURL = srv.URL
	defer func() { kugouSpecialListURL = old }()

	c := newKugouClient("")
	playlists, err := c.fetchSpecialListPage(3)
	if err != nil {
		t.Fatal(err)
	}
	if gotPage != "3" {
		t.Fatalf("应带 page=3，得到 %q", gotPage)
	}
	if len(playlists) != 1 || playlists[0].ID != "42" || playlists[0].Name != "新歌单" || playlists[0].Cover != "https://img/240.jpg" {
		t.Fatalf("分页歌单解析不对: %+v", playlists)
	}
}

// 同一批轮换：每页错开 12，前端前 12 个换新。
func TestRotatePlaylists(t *testing.T) {
	list := make([]model.Playlist, 30)
	for i := range list {
		list[i] = model.Playlist{ID: fmt.Sprint(i)}
	}
	if got := rotatePlaylists(list, 1); got[0].ID != "0" {
		t.Fatalf("第 1 页不轮换，得到 %s", got[0].ID)
	}
	if got := rotatePlaylists(list, 2); got[0].ID != "12" || got[11].ID != "23" {
		t.Fatalf("第 2 页应从 12 开始，得到 %s..%s", got[0].ID, got[11].ID)
	}
	if got := rotatePlaylists(list, 3); got[0].ID != "24" || got[6].ID != "0" {
		t.Fatalf("第 3 页应从 24 绕回，得到 %s/%s", got[0].ID, got[6].ID)
	}
}

// 三排序混池：去重打乱随机取 12。
func TestMixSpecialPlaylists(t *testing.T) {
	mk := func(prefix string, n int) []model.Playlist {
		out := make([]model.Playlist, n)
		for i := range out {
			out[i] = model.Playlist{ID: fmt.Sprintf("%s%d", prefix, i)}
		}
		return out
	}
	groups := [][]model.Playlist{mk("a", 30), mk("b", 30), mk("a", 30)}
	got := mixSpecialPlaylists(groups, 12)
	if len(got) != 12 {
		t.Fatalf("应取 12 个，得到 %d", len(got))
	}
	seen := map[string]bool{}
	for _, pl := range got {
		if seen[pl.ID] {
			t.Fatalf("混池不应重复: %v", got)
		}
		seen[pl.ID] = true
	}
}
