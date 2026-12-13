package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// TestRandomChinaIP 验证随机 IP 头的格式：合法 IPv4，前两段
// 在库的前缀表里（与 music-lib utils.RandomChinaIP 相同）。
func TestRandomChinaIP(t *testing.T) {
	prefixes := map[string]bool{
		"116.255": true, "116.228": true, "218.192": true, "124.0": true,
		"14.132": true, "183.14": true, "58.14": true, "113.116": true, "120.230": true,
	}
	for i := 0; i < 50; i++ {
		ip := randomChinaIP()
		if net.ParseIP(ip) == nil {
			t.Fatalf("randomChinaIP() = %q，不是合法 IP", ip)
		}
		parts := strings.Split(ip, ".")
		if !prefixes[parts[0]+"."+parts[1]] {
			t.Fatalf("randomChinaIP() = %q，前缀不在库的前缀表里", ip)
		}
	}
}

// songInfoTestServer 搭一个假的 getSongInfo.php：
// 收到请求后记下请求头与参数，按预设的响应返回。
type songInfoTestServer struct {
	srv      *httptest.Server
	seenUA   string
	seenRef  string
	seenIP   string
	seenRI   string
	seenCk   string
	seenCmd  string
	seenHash string
	// 响应：errcode 非 0 或 url 空时返回失败。
	respErrcode int
	respURL     string
	respBitRate int
	respExtName string
	respSize    int64
	respTimeLen int
	respBadJSON bool
}

func newSongInfoTestServer() *songInfoTestServer {
	s := &songInfoTestServer{
		respURL: "https://webfs.kugou.com/test/ogg320.ogg", respBitRate: 320,
		respExtName: "ogg", respSize: 8640000, respTimeLen: 216,
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/getSongInfo.php", func(w http.ResponseWriter, r *http.Request) {
		s.seenUA = r.Header.Get("User-Agent")
		s.seenRef = r.Header.Get("Referer")
		s.seenIP = r.Header.Get("X-Forwarded-For")
		s.seenRI = r.Header.Get("X-Real-IP")
		s.seenCk = r.Header.Get("Cookie")
		s.seenCmd = r.URL.Query().Get("cmd")
		s.seenHash = r.URL.Query().Get("hash")
		if s.respBadJSON {
			fmt.Fprint(w, "{not json")
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"url": s.respURL, "bitRate": s.respBitRate, "extName": s.respExtName,
			"fileSize": s.respSize, "timeLength": s.respTimeLen, "errcode": s.respErrcode,
		})
	})
	s.srv = httptest.NewServer(mux)
	return s
}

func (s *songInfoTestServer) close() { s.srv.Close() }

// withSongInfoBaseURL 把 getSongInfo.php 地址指向测试服务器，
// 用完恢复（生产值是库用的 m.kugou.com 地址）。
func withSongInfoBaseURL(t *testing.T, s *songInfoTestServer) {
	t.Helper()
	old := songInfoBaseURL
	songInfoBaseURL = s.srv.URL + "/getSongInfo.php"
	t.Cleanup(func() { songInfoBaseURL = old })
}

// TestFetchSongInfoDirect 验证直接调 getSongInfo.php：
// 请求参数与请求头与库的 fetchSongInfo 完全一致
// （cmd=playInfo、Mobile UA/Referer、整串 Cookie、随机 IP 头），
// 响应字段解析正确；errcode 非 0、url 空、JSON 损坏都算失败。
func TestFetchSongInfoDirect(t *testing.T) {
	s := newSongInfoTestServer()
	defer s.close()
	withSongInfoBaseURL(t, s)

	// 用完整 App 串：半套串会被 normalizeAppCookie 补 MID，
	// 整串原样传的断言要拿完整串验。
	kg := newKugouClient("token=abc; userid=123; KUGOU_API_MID=midABC")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	f, err := kg.fetchSongInfoDirect(ctx, "5C24D51AEFEC4500070559FEB5CA6E7B")
	if err != nil {
		t.Fatalf("fetchSongInfoDirect 失败：%v", err)
	}
	if f.URL != "https://webfs.kugou.com/test/ogg320.ogg" || f.Ext != "ogg" ||
		f.Bitrate != 320 || f.Size != 8640000 || f.Duration != 216 {
		t.Errorf("解析结果不对：%+v", f)
	}
	if s.seenCmd != "playInfo" {
		t.Errorf("cmd = %q，想要 playInfo", s.seenCmd)
	}
	if s.seenHash != "5c24d51aefec4500070559feb5ca6e7b" {
		t.Errorf("hash = %q，想要小写 hash", s.seenHash)
	}
	if s.seenUA != mobileUA {
		t.Errorf("User-Agent = %q，想要 Mobile UA", s.seenUA)
	}
	if s.seenRef != mobileReferer {
		t.Errorf("Referer = %q，想要 %q", s.seenRef, mobileReferer)
	}
	if s.seenCk != "token=abc; userid=123; KUGOU_API_MID=midABC" {
		t.Errorf("Cookie = %q，想要整串 Cookie 原样传", s.seenCk)
	}
	// 带登录 Cookie 时不发随机 IP 头：每请求换 IP 招风控顶
	// token（2026-12-13 酷狗几分钟过期实证，kugou_auth.go）。
	if s.seenIP != "" || s.seenRI != "" {
		t.Errorf("带 Cookie 请求不应带随机 IP 头，X-Forwarded-For = %q，X-Real-IP = %q", s.seenIP, s.seenRI)
	}
}

func TestFetchSongInfoDirectErrors(t *testing.T) {
	cases := []struct {
		name        string
		errcode     int
		url         string
		badJSON     bool
		wantContain string
	}{
		{"errcode 非 0", 1002, "https://x/y.mp3", false, "errcode=1002"},
		{"url 空", 0, "", false, "errcode=0"},
		{"JSON 损坏", 0, "https://x/y.mp3", true, "解析失败"},
	}
	for _, c := range cases {
		s := newSongInfoTestServer()
		s.respErrcode = c.errcode
		s.respURL = c.url
		s.respBadJSON = c.badJSON
		withSongInfoBaseURL(t, s)
		kg := newKugouClient("token=abc")
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, err := kg.fetchSongInfoDirect(ctx, "5C24D51AEFEC4500070559FEB5CA6E7B")
		cancel()
		s.close()
		if err == nil || !strings.Contains(err.Error(), c.wantContain) {
			t.Errorf("%s：应返回包含 %q 的错误，得到 %v", c.name, c.wantContain, err)
		}
	}
}

// TestFetchSongInfoDirectExtFallback：extName 缺了时用 URL 后缀推扩展名。
func TestFetchSongInfoDirectExtFallback(t *testing.T) {
	s := newSongInfoTestServer()
	s.respExtName = ""
	s.respURL = "https://webfs.kugou.com/test/a.mp3"
	defer s.close()
	withSongInfoBaseURL(t, s)
	kg := newKugouClient("token=abc")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	f, err := kg.fetchSongInfoDirect(ctx, "5C24D51AEFEC4500070559FEB5CA6E7B")
	if err != nil {
		t.Fatalf("fetchSongInfoDirect 失败：%v", err)
	}
	if f.Ext != "mp3" {
		t.Errorf("ext = %q，想要 mp3（URL 后缀推断）", f.Ext)
	}
}

// TestAcceptSongInfoFile 验证 getSongInfo.php 结果的判定：
// 优先用接口返回的元数据（bitRate/fileSize/extName）分类，
// 与 v2 路同一条档位线、同一条接受规则；不符合就拒绝，绝不错标。
func TestAcceptSongInfoFile(t *testing.T) {
	cases := []struct {
		name      string
		requested string
		file      *songInfoFile
		duration  int
		wantGot   string
		wantOK    bool
	}{
		{"high 码率 320", "high", &songInfoFile{URL: "https://x/a.ogg", Ext: "ogg", Bitrate: 320, Size: 8640000, Duration: 216}, 216, "high", true},
		{"high 码率 bps 320000", "high", &songInfoFile{URL: "https://x/a.ogg", Ext: "ogg", Bitrate: 320000, Size: 8640000, Duration: 216}, 216, "high", true},
		{"high 无码率、有体积", "high", &songInfoFile{URL: "https://x/a.ogg", Ext: "ogg", Bitrate: 0, Size: 8640000, Duration: 216}, 216, "high", true},
		{"standard 码率 128", "standard", &songInfoFile{URL: "https://x/a.mp3", Ext: "mp3", Bitrate: 128, Size: 3456000, Duration: 216}, 216, "standard", true},
		{"low 接受 standard", "low", &songInfoFile{URL: "https://x/a.mp3", Ext: "mp3", Bitrate: 128, Size: 3456000, Duration: 216}, 216, "standard", true},
		{"high 只给 128k", "high", &songInfoFile{URL: "https://x/a.mp3", Ext: "mp3", Bitrate: 128, Size: 3456000, Duration: 216}, 216, "standard", false},
		{"standard 给了 FLAC", "standard", &songInfoFile{URL: "https://x/a.flac", Ext: "flac", Bitrate: 0, Size: 31633244, Duration: 269}, 269, "lossless", false},
		{"lossless 无损扩展名定档", "lossless", &songInfoFile{URL: "https://x/a.flac", Ext: "flac", Bitrate: 0, Size: 0, Duration: 269}, 269, "lossless", true},
		{"standard 无损扩展名定档但不符", "standard", &songInfoFile{URL: "https://x/a.flac", Ext: "flac", Bitrate: 0, Size: 0, Duration: 269}, 269, "lossless", false},
	}
	for _, c := range cases {
		got, ok := acceptSongInfoFile(context.Background(), c.requested, c.file, c.duration)
		if got != c.wantGot || ok != c.wantOK {
			t.Errorf("%s：acceptSongInfoFile = (%q, %v)，想要 (%q, %v)",
				c.name, got, ok, c.wantGot, c.wantOK)
		}
	}
}

// TestAcceptSongInfoFileProbeFallback：元数据不足以定档时
// （无码率、无体积、lossy 扩展名）探链补体积；补到了就按
// 探到的体积判，补不到就拒绝。
func TestAcceptSongInfoFileProbeFallback(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/rescued.mp3", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/8640000")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	mux.HandleFunc("/lost.mp3", func(w http.ResponseWriter, r *http.Request) {
		// 206 且无 Content-Range：体积补不到，size 仍为 0。
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", "1024")
		w.WriteHeader(http.StatusPartialContent)
		fmt.Fprint(w, strings.Repeat("x", 1024))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	ctx := context.Background()
	rescued := &songInfoFile{URL: srv.URL + "/rescued.mp3", Ext: "mp3", Bitrate: 0, Size: 0, Duration: 216}
	if got, ok := acceptSongInfoFile(ctx, "high", rescued, 216); got != "high" || !ok {
		t.Errorf("探链补到体积应接受 high，得到 (%q, %v)", got, ok)
	}
	lost := &songInfoFile{URL: srv.URL + "/lost.mp3", Ext: "mp3", Bitrate: 0, Size: 0, Duration: 216}
	if got, ok := acceptSongInfoFile(ctx, "high", lost, 216); ok {
		t.Errorf("探链也补不到体积应拒绝，得到 (%q, %v)", got, ok)
	}
}

// TestResolveViaSongInfoNoHash：歌没有分档 hash 时直接返回错误，
// 不发任何请求（耗时远小于一次真实网络调用）。
func TestResolveViaSongInfoNoHash(t *testing.T) {
	start := time.Now()
	kg := newKugouClient("token=abc")
	_, _, _, err := kg.resolveViaSongInfo(context.Background(), &model.Song{}, "high")
	if err == nil {
		t.Fatalf("没有分档 hash 应返回错误")
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("无 hash 应立即返回，耗时 %v（疑似发了真实请求）", time.Since(start))
	}
}

// TestResolveViaSongInfoEndToEnd：假 getSongInfo.php 返回 320k
// ogg 元数据时，resolveViaSongInfo 用 ogg_320_hash 问到就返回
// high；返回 128k 时档位不符，全部 hash 试完返回错误。
func TestResolveViaSongInfoEndToEnd(t *testing.T) {
	song := &model.Song{
		ID:       "1D373F3859931D1FA9CE3A4BBCEC0FC5",
		Duration: 298,
		Extra: map[string]string{
			"ogg_320_hash": "5C24D51AEFEC4500070559FEB5CA6E7B",
			"ogg_128_hash": "648DF90B5D8C65F5422B45B2A95DB7E3",
		},
	}
	kg := newKugouClient("token=abc")

	s := newSongInfoTestServer()
	s.respURL = "https://webfs.kugou.com/test/ogg320.ogg"
	s.respBitRate = 320
	s.respExtName = "ogg"
	s.respSize = 11920000
	s.respTimeLen = 298
	defer s.close()
	withSongInfoBaseURL(t, s)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	u, q, ext, err := kg.resolveViaSongInfo(ctx, song, "high")
	if err != nil {
		t.Fatalf("应拿到 high 链接，得到错误 %v", err)
	}
	if q != "high" || ext != "ogg" || u != "https://webfs.kugou.com/test/ogg320.ogg" {
		t.Errorf("得到 (%q, %q, %q)，想要 high/ogg/ogg320 链接", u, q, ext)
	}

	// 128k 回复：档位不符，全部 hash 试完应返回错误。
	s.respURL = "https://webfs.kugou.com/test/ogg128.mp3"
	s.respBitRate = 128
	s.respExtName = "mp3"
	s.respSize = 4770784
	s.respTimeLen = 298
	_, _, _, err = kg.resolveViaSongInfo(ctx, song, "high")
	if err == nil {
		t.Fatalf("只给 128k 时应返回错误（档位不符）")
	}
}
