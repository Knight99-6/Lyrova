package main

import "testing"

func TestPlatformPlaylistsSupported(t *testing.T) {
	for _, p := range []string{"netease", "qq", "soda"} {
		if !platformPlaylistsSupported(p) {
			t.Fatalf("%s 应支持我的歌单", p)
		}
		if _, ok := newPlatformPlaylistClient(p, "x=1"); !ok {
			t.Fatalf("%s 应有歌单客户端", p)
		}
	}
	// Spotify/Apple 2026-12-23 起支持我的歌单（两种登录）。
	for _, p := range []string{"spotify", "apple"} {
		if !platformPlaylistsSupported(p) {
			t.Fatalf("%s 应支持我的歌单", p)
		}
	}
	for _, p := range []string{"bilibili", "kuwo", "bodian", ""} {
		if platformPlaylistsSupported(p) {
			t.Fatalf("%s 没有用户歌单接口，不应冒充支持", p)
		}
	}
}

