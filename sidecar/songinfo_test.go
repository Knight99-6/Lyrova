package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// TestExtFromContentType 验证音频直链 Content-Type 到扩展名的映射：
// application/octet-stream 说明不了类型，返回 ""。
func TestExtFromContentType(t *testing.T) {
	cases := []struct{ ct, want string }{
		{"audio/mpeg", "mp3"},
		{"audio/mp3", "mp3"},
		{"audio/x-mp3", "mp3"},
		{"audio/mpeg; charset=utf-8", "mp3"},
		{"audio/flac", "flac"},
		{"audio/x-flac", "flac"},
		{"audio/ogg", "ogg"},
		{"application/ogg", "ogg"},
		{"application/octet-stream", ""},
		{"text/html", ""},
		{"", ""},
	}
	for _, c := range cases {
		if got := extFromContentType(c.ct); got != c.want {
			t.Errorf("extFromContentType(%q) = %q，想要 %q", c.ct, got, c.want)
		}
	}
}

// TestParseContentRangeTotal 验证 Range 总体积解析：
// 只认 "bytes a-b/total" 里斜杠后的数字；206 响应的
// Content-Length（1024）绝不能当总体积用。
func TestParseContentRangeTotal(t *testing.T) {
	cases := []struct {
		cr   string
		want int64
	}{
		{"bytes 0-1023/31633244", 31633244},
		{"bytes 0-1023/3456000", 3456000},
		{"bytes */12345", 12345},
		{"", 0},
		{"bytes 0-1023/*", 0},
		{"bytes 0-1023/abc", 0},
		{"1024", 0},
	}
	for _, c := range cases {
		if got := parseContentRangeTotal(c.cr); got != c.want {
			t.Errorf("parseContentRangeTotal(%q) = %d，想要 %d", c.cr, got, c.want)
		}
	}
}

// TestMatchExplicitQuality 验证显式档位的接受规则：严格一致，
// 只有 low 接受 standard（真实 64k 文件基本不存在）。
func TestMatchExplicitQuality(t *testing.T) {
	cases := []struct {
		requested, got string
		want           bool
	}{
		{"standard", "standard", true},
		{"high", "high", true},
		{"hires", "hires", true},
		{"lossless", "lossless", true},
		{"low", "low", true},
		{"low", "standard", true},
		{"standard", "low", false},
		{"standard", "lossless", false},
		{"high", "standard", false},
		{"lossless", "hires", false},
	}
	for _, c := range cases {
		if got := matchExplicitQuality(c.requested, c.got); got != c.want {
			t.Errorf("matchExplicitQuality(%q, %q) = %v，想要 %v", c.requested, c.got, got, c.want)
		}
	}
}

// TestAcceptSonginfoV2Result 验证 v2 探链结果的判定：
// 有体积时按体积/时长推码率再对照档位线；没体积时只有无损
// 扩展名本身能定档，lossy 档一律不接受（320k 会被算成 low，
// 宁可放弃也不错标）。
func TestAcceptSonginfoV2Result(t *testing.T) {
	cases := []struct {
		requested, ext string
		size           int64
		duration       int
		wantGot        string
		wantOK         bool
	}{
		{"standard", "mp3", 3456000, 216, "standard", true}, // 3.456MB/216秒≈128k
		{"high", "mp3", 8640000, 216, "high", true},         // 8.64MB/216秒≈320k
		{"low", "mp3", 3456000, 216, "standard", true},      // low 接受 standard
		{"standard", "mp3", 0, 216, "low", false},           // 没体积：码率推不出，不接受
		{"high", "mp3", 0, 216, "low", false},               // 没体积：不接受
		{"standard", "flac", 0, 269, "lossless", false},     // 无损扩展名定档，但与所要不符
		{"lossless", "flac", 0, 269, "lossless", true},      // 无损扩展名定档，无体积也接受
		{"standard", "", 31633244, 269, "lossless", false},  // 没后缀、31.6MB/269秒≈940k 判无损，不符
		{"standard", "", 3456000, 216, "standard", true},    // 没后缀、有体积也能判
		{"standard", "", 0, 269, "low", false},              // 既没后缀又没体积，不接受
	}
	for _, c := range cases {
		got, ok := acceptSonginfoV2Result(c.requested, c.ext, c.size, c.duration)
		if got != c.wantGot || ok != c.wantOK {
			t.Errorf("acceptSonginfoV2Result(%q, %q, %d, %d) = (%q, %v)，想要 (%q, %v)",
				c.requested, c.ext, c.size, c.duration, got, ok, c.wantGot, c.wantOK)
		}
	}
}

// TestProbeAudioHead 用本地 httptest 服务器验证 Range 探测：
// 206 优先用 Content-Range 的总体积；200 用 Content-Length；
// 206 的 Content-Length（1024）绝不能当总体积；
// Content-Type 在 URL 无后缀时才用来推扩展名。
func TestProbeAudioHead(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/a.mp3", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/3456000")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	mux.HandleFunc("/b", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/x-flac")
		w.Header().Set("Content-Length", "25000000")
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	mux.HandleFunc("/c", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Range", "bytes 0-1023/123456")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	mux.HandleFunc("/d", func(w http.ResponseWriter, r *http.Request) {
		// 206 且无 Content-Range：Content-Length 只是本次的 1024，
		// 不能当总体积，size 必须为 0。
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", "1024")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	ctx := context.Background()
	cases := []struct {
		path     string
		wantExt  string
		wantSize int64
	}{
		{"/a.mp3", "mp3", 3456000},
		{"/b", "flac", 25000000},
		{"/c", "", 123456},
		{"/d", "", 0},
	}
	for _, c := range cases {
		ext, size := probeAudioHead(ctx, srv.URL+c.path)
		if ext != c.wantExt || size != c.wantSize {
			t.Errorf("probeAudioHead(%s) = (%q, %d)，想要 (%q, %d)", c.path, ext, size, c.wantExt, c.wantSize)
		}
	}
}

// TestProbeAudioHeadTimeout：服务端一直不回响应头时，
// ctx 超时即放弃，不会卡住，返回 ("", 0)。
func TestProbeAudioHeadTimeout(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(2 * time.Second)
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	ext, size := probeAudioHead(ctx, srv.URL+"/slow.mp3")
	if time.Since(start) > 3*time.Second {
		t.Fatalf("探链超时没生效，耗时 %v", time.Since(start))
	}
	if ext != "" || size != 0 {
		t.Fatalf("超时应返回 (\"\", 0)，得到 (%q, %d)", ext, size)
	}
}

// TestResolveViaSonginfoV2SkipsWithoutWebCookie：没有网页字段
// （匿名、纯扫码登录）时直接跳过，不发任何请求——
// 断言返回“需要网页 Cookie”的错误，且耗时远小于一次真实
// 网络调用（库的 GetDownloadURLBySonginfo 内部 2 分钟超时，
// 真调了不可能这么快回来）。
func TestResolveViaSonginfoV2SkipsWithoutWebCookie(t *testing.T) {
	cases := []struct {
		name   string
		cookie string
	}{
		{"匿名", ""},
		{"纯扫码登录", testAppCookie},
	}
	for _, c := range cases {
		start := time.Now()
		kg := newKugouClient(c.cookie)
		_, _, _, err := kg.resolveViaSonginfoV2(context.Background(), nil, "standard")
		elapsed := time.Since(start)
		if err == nil || !strings.Contains(err.Error(), "网页 Cookie") {
			t.Errorf("%s：应返回“需要网页 Cookie”错误，得到 %v", c.name, err)
		}
		if elapsed > 5*time.Second {
			t.Errorf("%s：跳过应立即返回，耗时 %v（疑似发了真实请求）", c.name, elapsed)
		}
	}
}
