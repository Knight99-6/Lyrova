package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// TestNeteaseGetLyricsSameStart：自写取词全链（weapi 加密
// 表单→yrc 逐字）同起点行不丢，翻译轨百分秒与原文毫秒
// 差 40ms 也能对齐（captain 定网易云照酷狗做法修同起点
// 丢行，库 ConvertVerbatimLRC 会把三行映射成第一行）。
func TestNeteaseGetLyricsSameStart(t *testing.T) {
	yrc := "[34650,0](34650,0,0)推广行\n" +
		"[34650,0](34650,0,0)名单行\n" +
		"[34650,7570](34650,1000,0)第一句(35650,6570,0)歌词\n" +
		"[42220,5440](42220,5440,0)第二句歌词\n"
	tlyric := "[00:34.65]译一\n[00:34.65]译二\n[00:34.69]译三\n[00:42.22]译四\n"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "MUSIC_U=test" {
			t.Errorf("cookie = %q", r.Header.Get("Cookie"))
		}
		if r.Header.Get("X-Forwarded-For") != "" {
			t.Errorf("带登录不应发随机 IP 头: %q", r.Header.Get("X-Forwarded-For"))
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		if r.Form.Get("params") == "" || r.Form.Get("encSecKey") == "" {
			t.Errorf("weapi 表单缺 params/encSecKey: %v", r.Form)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"code":   200,
			"yrc":    map[string]any{"lyric": yrc},
			"tlyric": map[string]any{"lyric": tlyric},
		})
	}))
	defer srv.Close()
	oldURL := neteaseLyricURL
	neteaseLyricURL = srv.URL
	defer func() { neteaseLyricURL = oldURL }()

	text, err := neteaseGetLyrics("MUSIC_U=test", &model.Song{
		ID: "123", Name: "错季", Artist: "秋原依", Source: "netease",
		Extra: map[string]string{"song_id": "123"},
	})
	if err != nil {
		t.Fatalf("neteaseGetLyrics 失败: %v", err)
	}
	for _, want := range []string{"推广行", "名单行", "第一句", "第二句歌词", "译一", "译二", "译三", "译四"} {
		if !strings.Contains(text, want) {
			t.Fatalf("歌词丢失 %q:\n%s", want, text)
		}
	}
	if strings.Count(text, "推广行") != 1 {
		t.Fatalf("推广行不应重复:\n%s", text)
	}
	idxPromo := strings.Index(text, "推广行")
	idxCredit := strings.Index(text, "名单行")
	idxFirst := strings.Index(text, "第一句")
	if !(idxPromo < idxCredit && idxCredit < idxFirst) {
		t.Fatalf("同起点行顺序不对:\n%s", text)
	}
}

// TestQQGetLyricsSameStart：自写取词接线（songmid 查数字
// id→musicu GetPlayLyricInfo 带登录不发随机 IP）加明文 QRC
// 三轨同起点行不丢、翻译轨依次分配（captain 定 QQ 照酷狗
// 做法修；QRC 解密走库不变，离线造不出库的变体 DES 密文，
// 解密后口径由 qqQrcTracksToText 直接测）。
func TestQQGetLyricsSameStart(t *testing.T) {
	qrc := "[34650,0]推广行(34650,0)\n" +
		"[34650,0]名单行(34650,0)\n" +
		"[34650,7570]第一句(34650,1000)歌词(35650,6570)\n" +
		"[42220,5440]第二句歌词(42220,5440)\n"
	trans := "[34650,0]译一(34650,0)\n" +
		"[34650,0]译二(34650,0)\n" +
		"[34650,7570]译三(34650,7570)\n" +
		"[42220,5440]译四(42220,5440)\n"
	mux := http.NewServeMux()
	mux.HandleFunc("/detail", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("songmid") != "MID123" {
			t.Errorf("detail songmid = %q", r.URL.Query().Get("songmid"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"data": []map[string]any{{
				"id": 456, "name": "错季", "mid": "MID123",
				"album":    map[string]any{"name": "专辑"},
				"singer":   []map[string]any{{"name": "秋原依"}},
				"interval": 275,
			}},
		})
	})
	mux.HandleFunc("/lyric", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "uin=o123" {
			t.Errorf("cookie = %q", r.Header.Get("Cookie"))
		}
		if r.Header.Get("X-Forwarded-For") != "" {
			t.Errorf("带登录不应发随机 IP 头: %q", r.Header.Get("X-Forwarded-For"))
		}
		raw, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(raw), `"songID":456`) {
			t.Errorf("歌词请求应带数字 songID 456: %s", raw)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"code": 0,
			"request": map[string]any{
				"code": 0,
				"data": map[string]any{
					"lyric": "00",
					"trans": "",
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	oldLyric, oldDetail := qqLyricURL, qqLyricDetailURL
	qqLyricURL = srv.URL + "/lyric"
	qqLyricDetailURL = srv.URL + "/detail"
	defer func() { qqLyricURL, qqLyricDetailURL = oldLyric, oldDetail }()

	// 密文不是真 QRC 时如实报解密失败（接线已由上面的
	// detail/lyric 处理器断言覆盖）。
	if _, err := qqGetLyrics("uin=o123", &model.Song{
		ID: "MID123", Name: "错季", Artist: "秋原依", Duration: 275, Source: "qq",
	}); err == nil || !strings.Contains(err.Error(), "qrc decrypt failed") {
		t.Fatalf("假密文应报 qrc decrypt failed，实际 %v", err)
	}
	text, err := qqQrcTracksToText(map[string]string{"ti": "错季", "ar": "秋原依"}, qrc, trans, "")
	if err != nil {
		t.Fatalf("qqQrcTracksToText 失败: %v", err)
	}
	for _, want := range []string{"推广行", "名单行", "第一句", "第二句歌词", "译一", "译二", "译三", "译四"} {
		if !strings.Contains(text, want) {
			t.Fatalf("歌词丢失 %q:\n%s", want, text)
		}
	}
	if strings.Count(text, "推广行") != 1 {
		t.Fatalf("推广行不应重复:\n%s", text)
	}
	idxPromo := strings.Index(text, "推广行")
	idxCredit := strings.Index(text, "名单行")
	idxFirst := strings.Index(text, "第一句")
	if !(idxPromo < idxCredit && idxCredit < idxFirst) {
		t.Fatalf("同起点行顺序不对:\n%s", text)
	}
}
