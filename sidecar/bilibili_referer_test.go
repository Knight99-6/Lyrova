package main

// captain 实测《好想爱这个世界啊》华晨宇全平台取链失败：
// 酷狗 status=3 付费专辑无权益、网易/QQ 命中但全档
// unavailable（付费）、酷我/波点只有翻唱片段、B站原版
// 命中却链接探活失败。本地匿名实探：B站 CDN 无 Referer
// 403 判死、带 bilibili Referer 206 回数据，且音频段
// .m4s/video/mp4 旧 ext 表不认，探活 ext 空整链判死。

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestAudioRefererForURL(t *testing.T) {
	cases := map[string]string{
		"https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/1.m4s": "https://www.bilibili.com/",
		"https://upos-hz-mirrorakam.akamaized.net/upgcxcode/1.m4s":  "https://www.bilibili.com/",
		"https://api.bilibili.com/x/player/playurl":                 "https://www.bilibili.com/",
		"https://fsandroid.kugou.com/abc.flac":                      "",
		"https://m701.music.126.net/abc.mp3":                        "",
		"https://other.akamaized.net/abc.m4s":                       "",
		"https://evilbilivideo.com/abc.m4s":                         "",
		"not a url":                                                 "",
	}
	for u, want := range cases {
		if got := audioRefererForURL(u); got != want {
			t.Errorf("audioRefererForURL(%q)=%q want %q", u, got, want)
		}
	}
}

func TestProbeAudioHeadBilibiliM4S(t *testing.T) {
	// 模拟 B站 CDN：无 Referer 403，带 Referer 回 206 m4s。
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Referer") != "https://www.bilibili.com/" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Range", "bytes 0-1023/3330821")
		w.WriteHeader(http.StatusPartialContent)
		buf := make([]byte, 1024)
		copy(buf[4:], "ftyp")
		w.Write(buf)
	}))
	defer srv.Close()
	// httptest 主机是 127.0.0.1，不在 B站域名表里：直接验
	// ext 映射与带 Referer 时探活能过（域名判定上个测试覆盖）。
	ext, size := probeAudioHead(context.Background(), srv.URL+"/audio.m4s")
	if ext != "" || size != 0 {
		t.Fatalf("无 Referer 应判死，got ext=%q size=%d", ext, size)
	}
	if got := extFromURL("https://upos-sz-mirrorcosov.bilivideo.com/x/1.m4s?e=1"); got != "m4a" {
		t.Errorf("extFromURL m4s=%q want m4a", got)
	}
	if got := extFromContentType("video/mp4"); got != "m4a" {
		t.Errorf("extFromContentType video/mp4=%q want m4a", got)
	}
	if got := audioContentType("high", "video/mp4"); got != "audio/mp4" {
		t.Errorf("audioContentType=%q want audio/mp4", got)
	}
}

func TestValidateFallbackURLM4A(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-1023/%d", 3330821))
		w.WriteHeader(http.StatusPartialContent)
		buf := make([]byte, 1024)
		copy(buf[4:], "ftyp")
		w.Write(buf)
	}))
	defer srv.Close()
	ext, quality, ok := validateFallbackURL(srv.URL+"/audio.m4s", "high", 258)
	if !ok || ext != "m4a" {
		t.Fatalf("m4s 探活应过，got ext=%q quality=%q ok=%v", ext, quality, ok)
	}
	// 3.3MB/258s≈103kbps，声称 high 如实降 standard，不冒充。
	if quality != "standard" {
		t.Errorf("quality=%q want standard", quality)
	}
}

func TestValidAudioMagicM4A(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "a.m4a")
	buf := make([]byte, 64)
	copy(buf[4:], "ftypisom")
	if err := os.WriteFile(p, buf, 0o644); err != nil {
		t.Fatal(err)
	}
	if !validAudioMagic("m4a", p) {
		t.Error("ftyp m4a 应通过文件头校验")
	}
	if err := os.WriteFile(p, []byte("<html>error page</html>...."), 0o644); err != nil {
		t.Fatal(err)
	}
	if validAudioMagic("m4a", p) {
		t.Error("错误页不应通过 m4a 校验")
	}
}
