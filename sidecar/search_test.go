package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func withSearchBases(t *testing.T, song, playlist, album, gateway string) {
	t.Helper()
	oldSong, oldPlaylist, oldAlbum, oldGateway := songSearchBase, playlistSearchBase, albumSearchBase, gatewayBase
	songSearchBase, playlistSearchBase, albumSearchBase, gatewayBase = song, playlist, album, gateway
	t.Cleanup(func() {
		songSearchBase, playlistSearchBase, albumSearchBase, gatewayBase = oldSong, oldPlaylist, oldAlbum, oldGateway
	})
}

func TestSearchSongsPageParamsAndParse(t *testing.T) {
	var gotPage, gotSize string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPage = r.URL.Query().Get("page")
		gotSize = r.URL.Query().Get("pagesize")
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"data":{"total":45,"lists":[
			{"SongName":"<em>晴天</em>","SingerName":"周杰伦","AlbumName":"叶惠美","AlbumID":"123",
			 "Duration":269,"FileHash":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","SQFileHash":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
			 "HQFileHash":"CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC","FileSize":4317292,"SQFileSize":31633244,
			 "Image":"http://img/{size}.jpg","Privilege":0,"SingerID":3520,"IsOriginal":1,
			 "trans_param":{"ogg_320_hash":"DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD","ogg_128_hash":"EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE"}}
		]}}`)
	}))
	defer srv.Close()
	withSearchBases(t, srv.URL, srv.URL, srv.URL, srv.URL)
	c := newKugouClient("")
	res, err := c.SearchSongsPage(context.Background(), "晴天", 2, 20)
	if err != nil {
		t.Fatal(err)
	}
	if gotPage != "2" || gotSize != "20" {
		t.Fatalf("分页参数没传下去 page=%s pagesize=%s", gotPage, gotSize)
	}
	if res.Total != 45 || !res.HasMore || len(res.Items) != 1 {
		t.Fatalf("total/has_more/条数不对: %+v", res)
	}
	song := res.Items[0]
	if song.Name != "晴天" || song.Artist != "周杰伦" || song.Extra["artist_id"] != "3520" {
		t.Fatalf("歌曲解析不对: %+v extra=%v", song, song.Extra)
	}
	if song.Extra["is_original"] != "1" {
		t.Fatalf("原唱标识没透传 extra=%v", song.Extra)
	}
	if song.Cover != "http://img/240.jpg" {
		t.Fatalf("封面尺寸没替换: %s", song.Cover)
	}
}

func TestSearchPlaylistAlbumPage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(r.URL.Path, "special") {
			fmt.Fprint(w, `{"data":{"total":10,"info":[{"specialid":7,"specialname":"歌单","imgurl":"http://i/{size}.jpg","songcount":30,"nickname":"作者"}]}}`)
			return
		}
		fmt.Fprint(w, `{"status":1,"errcode":0,"data":{"total":10,"info":[{"albumid":9,"albumname":"专辑","singername":"歌手","imgurl":"http://i/{size}.jpg","songcount":12}]}}`)
	}))
	defer srv.Close()
	withSearchBases(t, srv.URL, srv.URL+"/special", srv.URL+"/album", srv.URL)
	c := newKugouClient("")
	pl, err := c.SearchPlaylistsPage(context.Background(), "x", 1, 20)
	if err != nil || len(pl.Items) != 1 || pl.Items[0].ID != "7" || pl.HasMore {
		t.Fatalf("歌单分页不对: %+v err=%v", pl, err)
	}
	al, err := c.SearchAlbumsPage(context.Background(), "x", 1, 20)
	if err != nil || len(al.Items) != 1 || al.Items[0].Creator != "歌手" || al.Items[0].Extra["type"] != "album" {
		t.Fatalf("专辑分页不对: %+v err=%v", al, err)
	}
}

func TestSearchArtistsSigned(t *testing.T) {
	var gotPath, gotRouter, gotSig, gotAppID, gotPlatform string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotRouter = r.Header.Get("x-router")
		gotSig = r.URL.Query().Get("signature")
		gotAppID = r.URL.Query().Get("appid")
		gotPlatform = r.URL.Query().Get("platform")
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"status":1,"data":{"total":2,"lists":[
			{"author_id":3520,"author_name":"周杰伦","imgurl":"http://i/{size}.jpg","songcount":100,"albumcount":15},
			{"author_id":0,"author_name":"无效"}
		]}}`)
	}))
	defer srv.Close()
	withSearchBases(t, srv.URL, srv.URL, srv.URL, srv.URL)
	c := newKugouClient("token=T; userid=123; KUGOU_API_MID=MID123; dfid=DFID123")
	res, err := c.SearchArtistsPage(context.Background(), "周杰伦", 1, 20)
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/v1/search/author" || gotRouter != "complexsearch.kugou.com" ||
		gotSig == "" || gotAppID != kugouLiteAppID || gotPlatform != "AndroidFilter" {
		t.Fatalf("歌手搜索请求不对 path=%s router=%s sig=%q appid=%s platform=%s",
			gotPath, gotRouter, gotSig, gotAppID, gotPlatform)
	}
	if len(res.Items) != 1 || res.Items[0].ID != "3520" || res.Items[0].SongCount != 100 {
		t.Fatalf("歌手解析不对: %+v", res.Items)
	}
}

func TestNormalizePageAndHasMore(t *testing.T) {
	if p, s := normalizePage(0, 0); p != 1 || s != 20 {
		t.Fatalf("默认分页不对 %d %d", p, s)
	}
	if p, s := normalizePage(3, 999); p != 3 || s != 50 {
		t.Fatalf("pagesize 上限不对 %d %d", p, s)
	}
	if hasMore(2, 20, 40, 20) {
		t.Fatal("total 刚好到尾不应 has_more")
	}
	if !hasMore(1, 20, 0, 20) || hasMore(1, 20, 0, 3) {
		t.Fatal("无 total 时按满页判断不对")
	}
}

func TestParseArtistPascalCase(t *testing.T) {
	// 实测 /v1/search/author 字段：AuthorId/AuthorName/Avatar/
	// AudioCount/AlbumCount/FansNum（搜薛之谦 total=16 却空表）。
	a, ok := parseArtist(map[string]any{
		"AuthorId": float64(3060), "AuthorName": "薛之谦",
		"Avatar": "http://img/240.jpg", "AudioCount": float64(973),
		"AlbumCount": float64(47), "FansNum": float64(20214500),
	})
	if !ok || a.ID != "3060" || a.Name != "薛之谦" || a.SongCount != 973 || a.AlbumCount != 47 || a.FansCount != 20214500 {
		t.Fatalf("歌手 PascalCase 解析不对: %+v ok=%v", a, ok)
	}
}
