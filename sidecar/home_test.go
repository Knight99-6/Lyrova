package main

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

func TestHomePartCacheAndForce(t *testing.T) {
	calls := 0
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		calls++
		return []model.Playlist{{ID: "1", Name: "a"}}, nil
	}}
	data, cached, _, err := s.fetchHomePart("playlists", false)
	if err != nil || cached || len(data.([]model.Playlist)) != 1 {
		t.Fatalf("first fetch: %v cached=%v", err, cached)
	}
	_, cached, _, _ = s.fetchHomePart("playlists", false)
	if !cached || calls != 1 {
		t.Fatalf("second should hit cache calls=%d cached=%v", calls, cached)
	}
	_, cached, _, _ = s.fetchHomePart("playlists", true)
	if cached || calls != 2 {
		t.Fatalf("force should refetch calls=%d cached=%v", calls, cached)
	}
}

func TestHomePartStaleOnError(t *testing.T) {
	fail := false
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		if fail {
			return nil, errors.New("boom")
		}
		return []model.TopList{{ID: "9"}}, nil
	}}
	_, _, _, _ = s.fetchHomePart("toplists", false)
	fail = true
	data, cached, _, err := s.fetchHomePart("toplists", true)
	if err == nil || !cached || len(data.([]model.TopList)) != 1 {
		t.Fatalf("stale fallback: err=%v cached=%v data=%v", err, cached, data)
	}
}

// 换一换必换：连续 force 抽到的页码互不重复且在 1-20 内。
func TestHomePlaylistRefreshDrawsUniquePages(t *testing.T) {
	var pages []int
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		pages = append(pages, page)
		return []model.Playlist{{ID: "1"}}, nil
	}}
	for i := 0; i < 20; i++ {
		_, _, _, _ = s.fetchHomePart("playlists", true)
	}
	seen := map[int]bool{}
	for _, p := range pages {
		if p < 1 || p > 20 || seen[p] {
			t.Fatalf("页码应为 1-20 不重复，得到 %v", pages)
		}
		seen[p] = true
	}
	// 第 21 抽洗牌重来，但不能与上一批同页。
	_, _, _, _ = s.fetchHomePart("playlists", true)
	if pages[20] == pages[19] {
		t.Fatalf("洗牌首抽不应与上一批同页，得到 %v", pages)
	}
}

// 已用页池落盘：重启后不重抽用过的页；缓存命中不抽页。
func TestHomePlaylistUsedPersistsAcrossRestart(t *testing.T) {
	st, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	var pages []int
	fetch := func(part string, page int) (any, error) {
		pages = append(pages, page)
		return []model.Playlist{{ID: "1"}}, nil
	}
	s1 := &server{store: st, homeFetchFn: fetch}
	_, _, _, _ = s1.fetchHomePart("playlists", false)
	_, _, _, _ = s1.fetchHomePart("playlists", true)
	if got := parseHomePlaylistUsed(st.getSetting("home_playlist_used", "")); len(got) != 2 {
		t.Fatalf("已用页池应落盘 2 页，得到 %v", got)
	}
	s2 := &server{store: st, homeFetchFn: fetch}
	_, _, _, _ = s2.fetchHomePart("playlists", false)
	_, cached, _, _ := s2.fetchHomePart("playlists", false)
	if !cached || len(pages) != 3 {
		t.Fatalf("缓存命中不应抽页重拉，cached=%v pages=%v", cached, pages)
	}
	seen := map[int]bool{}
	for _, p := range pages {
		if seen[p] {
			t.Fatalf("重启后不应重抽用过的页，得到 %v", pages)
		}
		seen[p] = true
	}
}

// 分页失败回退：data 非空+err 非空时缓存新数据并带回 err，
// 前端才能小字提示而不是显示旧缓存假装成功。
func TestHomePartDataWithErrorIsCachedAndReported(t *testing.T) {
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		return []model.Playlist{{ID: "9"}}, errors.New("分页失败，先显示首页推荐")
	}}
	data, cached, _, err := s.fetchHomePart("playlists", true)
	if err == nil || cached || len(data.([]model.Playlist)) != 1 {
		t.Fatalf("回退数据应返回并带 err: err=%v cached=%v data=%v", err, cached, data)
	}
	data, cached, _, err = s.fetchHomePart("playlists", false)
	if err != nil || !cached || data.([]model.Playlist)[0].ID != "9" {
		t.Fatalf("回退数据应进缓存: err=%v cached=%v data=%v", err, cached, data)
	}
}
