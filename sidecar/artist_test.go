package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestParseArtistSongNested(t *testing.T) {
	item := map[string]any{
		"audio_info": map[string]any{
			"audio_name":     "晴天",
			"hash":           "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
			"album_name":     "叶惠美",
			"album_id":       float64(123),
			"timelen":        float64(269000),
			"imgurl":         "http://i/{size}.jpg",
			"album_audio_id": float64(456),
			"authors":        []any{map[string]any{"author_name": "周杰伦"}},
		},
	}
	song, ok := parseArtistSong(item, "")
	if !ok {
		t.Fatal("嵌套歌手歌曲没解析出来")
	}
	if song.Name != "晴天" || song.Artist != "周杰伦" || song.Duration != 269 || song.AlbumID != "123" {
		t.Fatalf("歌手歌曲字段不对: %+v", song)
	}
	if _, ok := parseArtistSong(map[string]any{"audio_name": "无 hash"}, "x"); ok {
		t.Fatal("无有效 hash 不应解析成可播放歌曲")
	}
}

func TestArtistPageParallelAndPartial(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/kmr/v3/author"):
			// 真接口字段：照片 sizable_avatar、粉丝 fansnums。
			fmt.Fprint(w, `{"status":1,"data":{"author_id":3520,"author_name":"周杰伦","sizable_avatar":"http://singerimg.kugou.com/uploadpic/softhead/{size}/x.jpg","intro":"歌手简介","fansnums":999,"song_count":10,"album_count":2}}`)
		case strings.Contains(r.URL.Path, "audio_group"):
			fmt.Fprint(w, `{"status":1,"data":{"songs":[
				{"audio_name":"晴天","author_name":"周杰伦","audio_info":{"hash":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","timelength":269000},"album_info":{"album_name":"叶惠美","cover":"http://imge.kugou.com/stdmusic/{size}/y.jpg"}}
			]}}`)
		case strings.HasSuffix(r.URL.Path, "/author/albums"):
			// 专辑一路失败：整页不应挂，errors 里说明。
			fmt.Fprint(w, `{"status":0,"error_code":20010,"error_msg":"pagesize too large"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	withSearchBases(t, srv.URL, srv.URL, srv.URL, srv.URL)
	c := newKugouClient("token=T; userid=123; KUGOU_API_MID=MID123")
	page, err := c.ArtistPage(context.Background(), "3520", "周杰伦")
	if err != nil {
		t.Fatal(err)
	}
	if page.Artist.Cover != "http://singerimg.kugou.com/uploadpic/softhead/240/x.jpg" || page.Artist.FansCount != 999 {
		t.Fatalf("歌手详情照片/粉丝不对: %+v", page.Artist)
	}
	if len(page.Songs) != 1 || page.Songs[0].Artist != "周杰伦" ||
		page.Songs[0].Cover != "http://imge.kugou.com/stdmusic/240/y.jpg" || page.Songs[0].Duration != 269 {
		t.Fatalf("歌手歌曲封面/时长不对: %+v", page.Songs)
	}
	if len(page.Albums) != 0 || len(page.Errors) != 1 {
		t.Fatalf("专辑失败应只记 errors: albums=%v errors=%v", page.Albums, page.Errors)
	}
}

func TestParseArtistAlbum(t *testing.T) {
	// 真接口：cover 裸文件名、sizable_cover 完整地址，后者优先。
	album, ok := parseArtistAlbum(map[string]any{
		"album_id": float64(9), "album_name": "叶惠美",
		"cover": "20250630182908667830.jpg",
		"sizable_cover": "http://imge.kugou.com/stdmusic/{size}/20250630/20250630182908667830.jpg",
		"song_count": float64(11),
	}, "周杰伦")
	if !ok || album.ID != "9" || album.Creator != "周杰伦" || album.TrackCount != 11 ||
		album.Cover != "http://imge.kugou.com/stdmusic/240/20250630/20250630182908667830.jpg" {
		t.Fatalf("歌手专辑解析不对: %+v ok=%v", album, ok)
	}
}

// 详情没给照片时按名字搜歌手兜底（搜索 Avatar），只补照片。
func TestArtistPageCoverFallbackSearch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/kmr/v3/author"):
			fmt.Fprint(w, `{"status":1,"data":{"author_id":4490,"author_name":"G.E.M.邓紫棋","intro":"简介","song_count":1090}}`)
		case strings.Contains(r.URL.Path, "audio_group"):
			fmt.Fprint(w, `{"status":1,"data":{"songs":[]}}`)
		case strings.HasSuffix(r.URL.Path, "/author/albums"):
			fmt.Fprint(w, `{"status":1,"data":[]}`)
		case strings.HasSuffix(r.URL.Path, "/v1/search/author"):
			fmt.Fprint(w, `{"status":1,"data":{"lists":[{"AuthorId":4490,"AuthorName":"G.E.M.邓紫棋","Avatar":"http://singerimg.kugou.com/uploadpic/softhead/240/z.jpg","FansNum":123}]}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	withSearchBases(t, srv.URL, srv.URL, srv.URL, srv.URL)
	c := newKugouClient("")
	page, err := c.ArtistPage(context.Background(), "4490", "G.E.M.邓紫棋")
	if err != nil {
		t.Fatal(err)
	}
	if page.Artist.Cover != "http://singerimg.kugou.com/uploadpic/softhead/240/z.jpg" || page.Artist.FansCount != 123 {
		t.Fatalf("歌手照片搜索兜底不对: %+v", page.Artist)
	}
}
