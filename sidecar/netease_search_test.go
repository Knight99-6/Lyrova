package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 网易补播搜索走 cloudsearch/pc 明文端点（库版 linux/forward
// 被 403/502 拒、误报登录失效，captain 重扫仍失败）：带登录
// Cookie、不滤 privilege.fl==0 付费候选。
func TestNeteaseSearchCloudsearchPC(t *testing.T) {
	var gotCookie, gotForm string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotCookie = r.Header.Get("Cookie")
		_ = r.ParseForm()
		gotForm = r.Form.Encode()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":200,"result":{"songs":[
			{"id":1456890009,"name":"罗生门（Follow）","ar":[{"name":"梨冻紧"},{"name":"Wiz_H张子豪"}],
			 "al":{"name":"罗生门（Follow）","picUrl":"http://p1.music.126.net/x.jpg"},"dt":240000,
			 "privilege":{"fl":0,"fee":1}},
			{"id":0,"name":"","ar":[],"al":{},"dt":0}
		]}}`))
	}))
	defer srv.Close()
	c := newNeteaseFallbackClient("MUSIC_U=test")
	c.searchURL = srv.URL
	songs, err := c.Search("罗生门 梨冻紧")
	if err != nil {
		t.Fatal(err)
	}
	if len(songs) != 1 || songs[0].ID != "1456890009" ||
		songs[0].Artist != "梨冻紧、Wiz_H张子豪" || songs[0].Duration != 240 ||
		songs[0].Source != "netease" || songs[0].Extra["song_id"] != "1456890009" {
		t.Fatalf("真候选应进池（含 fl=0 付费版）: %+v", songs)
	}
	if gotCookie != "MUSIC_U=test" {
		t.Fatalf("应带登录 Cookie，实际 %q", gotCookie)
	}
	if !strings.Contains(gotForm, "limit=30") || !strings.Contains(gotForm, "type=1") {
		t.Fatalf("搜索参数不对: %s", gotForm)
	}
}

func TestNeteaseSearchHTTPError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	}))
	defer srv.Close()
	c := newNeteaseFallbackClient("")
	c.searchURL = srv.URL
	if _, err := c.Search("x"); err == nil ||
		!strings.Contains(err.Error(), "403") {
		t.Fatalf("403 应如实报错: %v", err)
	}
	// 裸 403 是接口拒绝/风控，没证据断言登录失效（captain
	// 被误导重扫）：文案应是接口无响应，不是重登录。
	if got := classifyPlatformFail("netease", errString("netease search status 403")); got != "网易云接口无响应" {
		t.Fatalf("裸 403 不应误报登录失效: %s", got)
	}
}
