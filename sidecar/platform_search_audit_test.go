package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// QQ 旧 soso 端点已死全 500（2026-12-13 本地匿名实探），
// musicu 桌面搜索解析必须保留 pay_play 付费候选与时长。
func TestParseQQMusicuSearch(t *testing.T) {
	body := []byte(`{"code":0,"req_1":{"code":0,"data":{"body":{"song":{"list":[
		{"id":104246809,"mid":"mid1","name":"罗生门 (Follow)","interval":240,
		 "singer":[{"name":"梨冻紧"},{"name":"Wiz_H张子豪"}],
		 "album":{"name":"罗生门 (Follow)","mid":"alb1"},
		 "file":{"size_128mp3":100,"size_320mp3":200,"size_flac":0},
		 "pay":{"pay_play":1}}
	]}}}}}`)
	songs, err := parseQQMusicuSearch(body)
	if err != nil {
		t.Fatal(err)
	}
	if len(songs) != 1 || songs[0].ID != "mid1" || songs[0].Duration != 240 ||
		!strings.Contains(songs[0].Artist, "梨冻紧") {
		t.Fatalf("musicu 真候选解析: %+v", songs)
	}
	// musicu 空列表（匿名常态）回退旧端点，旧端点 500 如实
	// 报接口错误，不误报登录失效。
	musicu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") == "" {
			t.Error("musicu 搜索应带登录 Cookie")
		}
		w.Write([]byte(`{"code":0,"req_1":{"code":0,"data":{"body":{"song":{"list":[]}}}}}`))
	}))
	defer musicu.Close()
	legacy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer legacy.Close()
	c := newQQFallbackClient("uin=o123; qqmusic_key=x")
	c.musicuURL, c.legacyURL = musicu.URL, legacy.URL
	if _, err := c.Search("罗生门"); err == nil ||
		!strings.Contains(classifyPlatformFail("qq", err), "接口无响应") {
		t.Fatalf("QQ 双路失败应报接口无响应: %v", err)
	}
}

// B站 412 风控：缺 buvid3 时先取 buvid 拼 Cookie，仍 412
// 换一组 buvid 重试；分类接口无响应不误报登录失效。
func TestBilibiliSearchBuvidRetry(t *testing.T) {
	spi := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"code":0,"data":{"b_3":"B3X","b_4":"B4X"}}`))
	}))
	defer spi.Close()
	calls := 0
	c := newBilibiliFallbackClient("SESSDATA=x")
	c.spiURL = spi.URL
	c.searchFn = func(cookie, keyword string) ([]model.Song, error) {
		calls++
		if !strings.Contains(cookie, "buvid3=B3X") || !strings.Contains(cookie, "SESSDATA=x") {
			t.Fatalf("搜索 Cookie 应含登录态+buvid: %s", cookie)
		}
		if calls == 1 {
			return nil, errors.New("http get failed: status 412")
		}
		return []model.Song{{ID: "BV1|1", Name: "罗生门"}}, nil
	}
	songs, err := c.Search("罗生门")
	if err != nil || len(songs) != 1 || calls != 2 {
		t.Fatalf("412 应换 buvid 重试成功: songs=%+v err=%v calls=%d", songs, err, calls)
	}
	if got := classifyPlatformFail("bilibili", errors.New("status 412")); !strings.Contains(got, "接口无响应") {
		t.Fatalf("412 应分类接口无响应: %s", got)
	}
	// 汽水空响应同理不误报登录失效；实证登录码保留。
	if got := classifyPlatformFail("soda", errors.New("soda track search failed: web: empty response")); !strings.Contains(got, "接口无响应") {
		t.Fatalf("汽水空响应应分类接口无响应: %s", got)
	}
	if got := classifyPlatformFail("soda", errors.New("status_code=1000006 ERR_REQUEST_FORBIDDEN")); !strings.Contains(got, "重登录") {
		t.Fatalf("汽水实证登录码应报重登录: %s", got)
	}
}
