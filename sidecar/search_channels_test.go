package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 网易 search/get 旧格式解析：artists/album/duration(ms)，
// fee 付费候选不滤。
func TestParseNeteaseLegacyGet(t *testing.T) {
	body := []byte(`{"code":200,"result":{"songs":[
{"id":2668397359,"name":"晴天","duration":269000,"fee":8,
"artists":[{"name":"周杰伦"}],
"album":{"name":"叶惠美"}}]}}`)
	songs, err := parseNeteaseLegacyGet(body)
	if err != nil || len(songs) != 1 {
		t.Fatalf("parse: songs=%v err=%v", songs, err)
	}
	s := songs[0]
	if s.ID != "2668397359" || s.Name != "晴天" || s.Artist != "周杰伦" ||
		s.Album != "叶惠美" || s.Duration != 269 || s.Source != "netease" {
		t.Fatalf("字段不对: %+v", s)
	}
}

// B站 all/v2 只取 video 段、去 em 标签、时长 mm:ss。
func TestParseBilibiliAllV2(t *testing.T) {
	body := []byte(`{"code":0,"data":{"result":[
{"result_type":"bili_user","data":[{"bvid":"BVx"}]},
{"result_type":"video","data":[
{"bvid":"BV1EiGwzSEH4","title":"《<em class=\"keyword\">罗生门</em>》",
"author":"UP主","pic":"//i0.hdslb.com/a.jpg","duration":"4:04"}]}]}}`)
	songs, err := parseBilibiliAllV2(body)
	if err != nil || len(songs) != 1 {
		t.Fatalf("parse: songs=%v err=%v", songs, err)
	}
	s := songs[0]
	if s.Extra["bvid"] != "BV1EiGwzSEH4" || s.Duration != 244 ||
		strings.Contains(s.Name, "<em") || s.Cover != "https://i0.hdslb.com/a.jpg" {
		t.Fatalf("字段不对: %+v", s)
	}
	if parseBiliDuration("1:02:03") != 3723 || parseBiliDuration("x") != 0 {
		t.Fatal("时长解析不对")
	}
}

// B站 all/v2 补 cid 拼 bvid|cid，取不到 cid 的丢弃。
func TestBilibiliAllV2FillsCID(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"code":0,"data":{"result":[
{"result_type":"video","data":[
{"bvid":"BVgood","title":"晴天","author":"a","duration":"4:29"},
{"bvid":"BVbad","title":"晴天","author":"a","duration":"4:29"}]}]}}`))
	}))
	defer srv.Close()
	c := newBilibiliFallbackClient("")
	c.allV2URL = srv.URL
	c.cidFn = func(bvid string) (string, error) {
		if bvid == "BVgood" {
			return "12345", nil
		}
		return "", errTestCID
	}
	songs, err := c.searchAllV2("晴天")
	if err != nil || len(songs) != 1 || songs[0].ID != "BVgood|12345" ||
		songs[0].Extra["cid"] != "12345" {
		t.Fatalf("补 cid 不对: songs=%v err=%v", songs, err)
	}
}

var errTestCID = &testError{"no cid"}

type testError struct{ msg string }

func (e *testError) Error() string { return e.msg }

// 酷我 r.s 单引号伪 JSON 解析，字段同主通道。
func TestParseKuwoRS(t *testing.T) {
	body := []byte(`{'TOTAL':'1','abslist':[{'MUSICRID':'MUSIC_228908',` +
		`'SONGNAME':'晴天','ARTIST':'周杰伦','ALBUM':'叶惠美','DURATION':'269'}]}`)
	songs, err := parseKuwoRS(body)
	if err != nil || len(songs) != 1 {
		t.Fatalf("parse: songs=%v err=%v", songs, err)
	}
	if songs[0].ID != "228908" || songs[0].Name != "晴天" || songs[0].Duration != 269 {
		t.Fatalf("字段不对: %+v", songs[0])
	}
}

// 酷狗 mobilecdn 字段（sqhash/320hash 无下划线）解析。
func TestParseKugouMobileSong(t *testing.T) {
	item := map[string]any{
		"songname": "晴天", "singername": "周杰伦", "album_name": "叶惠美",
		"duration": float64(269), "hash": "aaa", "320hash": "bbb",
		"sqhash": "ccc", "filesize": float64(100), "sqfilesize": float64(300),
		"privilege": float64(0), "album_id": "966846",
	}
	song, ok := parseSearchSong(item, true)
	if !ok || song.Name != "晴天" || song.Artist != "周杰伦" || song.Duration != 269 {
		t.Fatalf("mobile 字段解析不对: %+v ok=%v", song, ok)
	}
	if song.Extra["sq_hash"] != "ccc" || song.Extra["hq_hash"] != "bbb" {
		t.Fatalf("sq/hq hash 别名没认: %+v", song.Extra)
	}
}

// 波点备用走酷我端点：候选 id 同号、Source 改 bodian。
func TestBodianSearchViaKuwo(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"abslist":[{"MUSICRID":"MUSIC_228908",` +
			`"SONGNAME":"晴天","ARTIST":"周杰伦","ALBUM":"叶惠美","DURATION":"269"}]}`))
	}))
	defer srv.Close()
	c := newBodianClient("")
	c.kuwoSearchURL = srv.URL
	songs, err := c.searchViaKuwo("晴天")
	if err != nil || len(songs) != 1 {
		t.Fatalf("searchViaKuwo: songs=%v err=%v", songs, err)
	}
	if songs[0].ID != "228908" || songs[0].Source != "bodian" {
		t.Fatalf("字段不对: %+v", songs[0])
	}
}

// 汽水解析：result_groups track、时长毫秒、空 body 报
// empty response、登录码 1000006 原样带码。
func TestParseSodaSearch(t *testing.T) {
	body := []byte(`{"status_code":0,"result_groups":[{"data":[
{"entity":{"track":{"id":"123","name":"晴天","duration":269000,
"artists":[{"name":"周杰伦"}],
"album":{"id":"9","name":"叶惠美",
"url_cover":{"urls":["https://p3-luna.douyinpic.com/img/"],"uri":"a.jpg"}}}}}]}]}`)
	songs, err := parseSodaSearch(body)
	if err != nil || len(songs) != 1 {
		t.Fatalf("parse: songs=%v err=%v", songs, err)
	}
	s := songs[0]
	if s.ID != "123" || s.Duration != 269 || s.Artist != "周杰伦" ||
		s.Cover != "https://p3-luna.douyinpic.com/img/a.jpg" || s.Source != "soda" {
		t.Fatalf("字段不对: %+v", s)
	}
	if _, err := parseSodaSearch([]byte(" ")); err == nil ||
		!strings.Contains(err.Error(), "empty response") {
		t.Fatalf("空 body 应报 empty response: %v", err)
	}
	loginBody := []byte(`{"status_code":1000006,"status_info":{"status_msg":"ERR_REQUEST_FORBIDDEN"}}`)
	if _, err := parseSodaSearch(loginBody); err == nil ||
		!strings.Contains(err.Error(), "1000006") {
		t.Fatalf("登录码应原样带出: %v", err)
	}
}

// QQ musicu szu 域名通道走 szu 端点（musicuURL 覆盖时
// 两路同端点，健康包装仍按名区分）。
func TestQQMusicuSzuEndpoint(t *testing.T) {
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		_, _ = w.Write([]byte(`{"req_1":{"code":0,"data":{"body":{"song":{"list":[
{"id":1,"mid":"abc","name":"晴天","interval":269,
"singer":[{"name":"周杰伦"}],"album":{"name":"叶惠美","mid":"m"}}]}}}}}`))
	}))
	defer srv.Close()
	c := newQQFallbackClient("uin=o12345;")
	c.musicuURL = srv.URL + "/musicu"
	songs, err := c.searchMusicuSzu("晴天")
	if err != nil || len(songs) != 1 || songs[0].ID != "abc" || gotPath != "/musicu" {
		t.Fatalf("szu 通道不对: songs=%v err=%v path=%s", songs, err, gotPath)
	}
}

// 酷狗登记双通道：songsearch 主 + mobilecdn 备用。
func TestKugouChannelsRegistry(t *testing.T) {
	s := &server{kg: newKugouClient("")}
	channels := channelsFor("kugou", &kugouFallbackClient{s: s})
	if len(channels) != 2 || channels[0].name != "songsearch" ||
		channels[1].name != "mobilecdn" {
		t.Fatalf("酷狗通道登记不对: %+v", channels)
	}
	client, ok := s.fallbackClient("kugou", "")
	if !ok {
		t.Fatal("酷狗应有补播客户端")
	}
	if _, ok := client.(*healthClient); !ok {
		t.Fatal("酷狗应带健康包装")
	}
}
