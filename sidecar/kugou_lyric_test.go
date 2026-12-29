package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/lyrics"
	"github.com/guohuiyuan/music-lib/model"
)

// TestConvertVerbatimSameStartLines：同开始时间的行逐行原样
// 输出，不互相顶替（captain 秋原依《错季》第一句不见了：
// 推广行、推广名单、第一句同为 34.65 秒，库的
// ConvertVerbatimLRC 把三行全映射成推广行）。
func TestConvertVerbatimSameStartLines(t *testing.T) {
	word := func(start, end int, text string) lyrics.Word {
		return lyrics.Word{
			Start: lyrics.Time{MS: start, OK: true},
			End:   lyrics.Time{MS: end, OK: true},
			Text:  text,
		}
	}
	line := func(start, end int, words ...lyrics.Word) lyrics.Line {
		return lyrics.Line{
			Start: lyrics.Time{MS: start, OK: true},
			End:   lyrics.Time{MS: end, OK: true},
			Words: words,
		}
	}
	data := lyrics.MultiData{
		"orig": {
			line(34650, 34650, word(34650, 34650, "『酷狗音乐人 • 星曜计划』")),
			line(34650, 34650, word(34650, 34650, "推广：璀璨星河")),
			line(34650, 42220, word(34650, 36000, "话题"), word(36000, 42220, "结束在最炎热的天气")),
			line(42220, 47660, word(42220, 47660, "分手两个字就像一句咒语")),
		},
	}
	out := convertVerbatimLRC(map[string]string{"ti": "错季", "ar": "秋原依"}, data)
	for _, want := range []string{"星曜计划", "推广：璀璨星河", "话题", "结束在最炎热的天气", "分手两个字"} {
		if !strings.Contains(out, want) {
			t.Fatalf("同起点行丢失 %q:\n%s", want, out)
		}
	}
	if strings.Count(out, "星曜计划") != 1 {
		t.Fatalf("推广行不应重复输出:\n%s", out)
	}
	// 顺序：推广行、推广名单、第一句、第二句。
	idxPromo := strings.Index(out, "星曜计划")
	idxCredit := strings.Index(out, "推广：")
	idxFirst := strings.Index(out, "话题")
	idxSecond := strings.Index(out, "分手")
	if !(idxPromo < idxCredit && idxCredit < idxFirst && idxFirst < idxSecond) {
		t.Fatalf("同起点行顺序不对:\n%s", out)
	}
}

// TestConvertVerbatimSameStartLanguage：同起点原文的罗马音/
// 翻译按顺序依次分配，不全挤到第一行。
func TestConvertVerbatimSameStartLanguage(t *testing.T) {
	mk := func(start, end int, text string) lyrics.Line {
		return lyrics.Line{
			Start: lyrics.Time{MS: start, OK: true},
			End:   lyrics.Time{MS: end, OK: true},
			Words: []lyrics.Word{{
				Start: lyrics.Time{MS: start, OK: true},
				End:   lyrics.Time{MS: end, OK: true},
				Text:  text,
			}},
		}
	}
	data := lyrics.MultiData{
		"orig": {mk(1000, 2000, "甲"), mk(1000, 2000, "乙"), mk(3000, 4000, "丙")},
		"roma": {mk(1000, 2000, "jia"), mk(1000, 2000, "yi"), mk(3000, 4000, "bing")},
		"ts":   {mk(1000, 2000, "A"), mk(1000, 2000, "B"), mk(3000, 4000, "C")},
	}
	out := convertVerbatimLRC(nil, data)
	lines := strings.Split(strings.TrimSpace(out), "\n")
	want := []string{"甲", "jia", "A", "乙", "yi", "B", "丙", "bing", "C"}
	if len(lines) != len(want) {
		t.Fatalf("期望 %d 行，得到 %d 行:\n%s", len(want), len(lines), out)
	}
	for i, w := range want {
		if !strings.Contains(lines[i], w) {
			t.Fatalf("第 %d 行应含 %q，实际 %q:\n%s", i, w, lines[i], out)
		}
	}
}

// TestKugouGetLyricsSameStart：自写取词全链（查候选→下载
// LRC 内容）同起点行不丢。LRC 形态与 KRC 同走
// convertVerbatimLRC，离线可测。
func TestKugouGetLyricsSameStart(t *testing.T) {
	lrc := "[00:34.65]『酷狗音乐人 • 星曜计划』\n" +
		"[00:34.65]推广：璀璨星河\n" +
		"[00:34.65]话题结束在最炎热的天气\n" +
		"[00:42.22]分手两个字就像一句咒语\n"
	mux := http.NewServeMux()
	mux.HandleFunc("/search", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("hash") != "ABC" {
			t.Errorf("search hash = %q", r.URL.Query().Get("hash"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":     200,
			"candidates": []map[string]any{{"id": 123, "accesskey": "key", "song": "错季"}},
		})
	})
	mux.HandleFunc("/download", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":      200,
			"content":     base64.StdEncoding.EncodeToString([]byte(lrc)),
			"fmt":         "lrc",
			"contenttype": 2,
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	oldSearch, oldDownload := kugouLyricSearchBaseURL, kugouLyricDownloadBaseURL
	kugouLyricSearchBaseURL = srv.URL + "/search"
	kugouLyricDownloadBaseURL = srv.URL + "/download"
	defer func() {
		kugouLyricSearchBaseURL = oldSearch
		kugouLyricDownloadBaseURL = oldDownload
	}()

	kg := newKugouClient("")
	text, err := kg.GetLyrics(&model.Song{
		ID: "ABC", Name: "错季", Artist: "秋原依", Duration: 275, Source: "kugou",
	})
	if err != nil {
		t.Fatalf("GetLyrics 失败: %v", err)
	}
	if !strings.Contains(text, "话题结束在最炎热的天气") {
		t.Fatalf("第一句丢失:\n%s", text)
	}
	if strings.Count(text, "星曜计划") != 1 {
		t.Fatalf("推广行不应重复:\n%s", text)
	}
}

// TestLyricCacheBroken：旧转换丢行留下的坏缓存（连续相同
// 行连时间戳）能识别，正常歌词不误判。
func TestLyricCacheBroken(t *testing.T) {
	broken := "[ti:错季]\n\n[00:34.65]『酷狗音乐人 • 星曜计划』[00:34.65]\n" +
		"[00:34.65]『酷狗音乐人 • 星曜计划』[00:34.65]\n" +
		"[00:34.65]『酷狗音乐人 • 星曜计划』[00:34.65]\n" +
		"[00:42.22]分手两个字就像一句咒语[00:47.66]\n"
	if !lyricCacheBroken(broken) {
		t.Fatal("坏缓存应识别")
	}
	normal := "[00:34.65]话题结束在最炎热的天气[00:42.22]\n" +
		"[00:42.22]分手两个字就像一句咒语[00:47.66]\n" +
		"[03:00.00]话题结束在最炎热的天气[03:07.00]\n"
	if lyricCacheBroken(normal) {
		t.Fatal("正常歌词（含重复句不同时间）不应误判")
	}
	if lyricCacheBroken("") {
		t.Fatal("空文本不应判坏")
	}
}
