package main

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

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

// 点刷新没新歌单根因回归：force 必须轮换页码，不能只绕缓存
// 重拉固定第一页。连续刷新页码 2、3 递进。
func TestHomePlaylistRefreshRotatesPage(t *testing.T) {
	var pages []int
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		pages = append(pages, page)
		return []model.Playlist{{ID: "1"}}, nil
	}}
	_, _, _, _ = s.fetchHomePart("playlists", false)
	_, _, _, _ = s.fetchHomePart("playlists", true)
	_, _, _, _ = s.fetchHomePart("playlists", true)
	if len(pages) != 3 || pages[0] != 1 || pages[1] != 2 || pages[2] != 3 {
		t.Fatalf("刷新应轮换页码 1→2→3，得到 %v", pages)
	}
}

// 每次进主页同一批根因回归：页码只存内存，重启回第 1 页，
// 缓存过期非 force 重拉也还是当前页。修后页码落盘，重启
// 首拉/缓存过期真拉取都递进到下一批。
func TestHomePlaylistPagePersistsAcrossRestart(t *testing.T) {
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
	// 首进程：首拉第 1 页，force 换第 2 页并落盘。
	s1 := &server{store: st, homeFetchFn: fetch}
	_, _, _, _ = s1.fetchHomePart("playlists", false)
	_, _, _, _ = s1.fetchHomePart("playlists", true)
	if got := st.getSetting("home_playlist_page", ""); got != "2" {
		t.Fatalf("页码应落盘为 2，得到 %q", got)
	}
	// 重启（新 server、空缓存）：非 force 首拉也应换到第 3 页，
	// 不是回第 1 页或重显第 2 页。
	s2 := &server{store: st, homeFetchFn: fetch}
	_, _, _, _ = s2.fetchHomePart("playlists", false)
	// 缓存命中不递进、不重拉。
	_, cached, _, _ := s2.fetchHomePart("playlists", false)
	if !cached {
		t.Fatalf("10 分钟内应命中缓存")
	}
	// 缓存过期后非 force 真拉取递进到第 4 页。
	s2.homeMu.Lock()
	entry := s2.homeCache["playlists"]
	entry.fetchedAt = time.Now().Add(-homeCacheTTL - time.Minute)
	s2.homeCache["playlists"] = entry
	s2.homeMu.Unlock()
	_, _, _, _ = s2.fetchHomePart("playlists", false)
	want := []int{1, 2, 3, 4}
	if len(pages) != len(want) {
		t.Fatalf("拉取页码应为 %v，得到 %v", want, pages)
	}
	for i := range want {
		if pages[i] != want[i] {
			t.Fatalf("拉取页码应为 %v，得到 %v", want, pages)
		}
	}
	if got := st.getSetting("home_playlist_page", ""); got != "4" {
		t.Fatalf("页码应落盘为 4，得到 %q", got)
	}
}

// 全新首拉 force（进主页自动换批）停在第 1 页，不跳过首批。
func TestHomePlaylistFirstForceStaysPageOne(t *testing.T) {
	var pages []int
	s := &server{homeFetchFn: func(part string, page int) (any, error) {
		pages = append(pages, page)
		return []model.Playlist{{ID: "1"}}, nil
	}}
	_, _, _, _ = s.fetchHomePart("playlists", true)
	_, _, _, _ = s.fetchHomePart("playlists", true)
	if len(pages) != 2 || pages[0] != 1 || pages[1] != 2 {
		t.Fatalf("首拉 force 应为第 1 页、再 force 第 2 页，得到 %v", pages)
	}
}
