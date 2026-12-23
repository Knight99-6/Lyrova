package main

import (
	"net/http"
	"testing"
)

func TestNeedsSystemProxy(t *testing.T) {
	for _, h := range []string{
		"yt3.ggpht.com", "lh3.googleusercontent.com", "i.ytimg.com",
		"music.youtube.com", "www.googleapis.com", "i.scdn.co",
		"api.music.apple.com", "is1-ssl.mzstatic.com", "github.com",
	} {
		if !needsSystemProxy(h) {
			t.Fatalf("%s 应走系统代理", h)
		}
	}
	for _, h := range []string{
		"imge.kugou.com", "p2.music.126.net", "thirdwx.qlogo.cn",
		"api.bilibili.com", "ggpht.com.evil.com", "notgoogle.com",
	} {
		if needsSystemProxy(h) {
			t.Fatalf("%s 不应走系统代理", h)
		}
	}
}

func TestParseWinInetProxyServer(t *testing.T) {
	cases := map[string]string{
		"127.0.0.1:7890": "http://127.0.0.1:7890",
		"http=127.0.0.1:7890;https=127.0.0.1:7891": "http://127.0.0.1:7891",
		"http=127.0.0.1:7890":                      "http://127.0.0.1:7890",
		"socks=127.0.0.1:7890":                     "",
		"":                                         "",
	}
	for in, want := range cases {
		got := parseWinInetProxyServer(in)
		gotStr := ""
		if got != nil {
			gotStr = got.String()
		}
		if gotStr != want {
			t.Fatalf("parseWinInetProxyServer(%q)=%q want %q", in, gotStr, want)
		}
	}
}

func TestProxyForRequestEnvFirst(t *testing.T) {
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:9999")
	t.Setenv("NO_PROXY", "")
	t.Setenv("no_proxy", "")
	req, _ := http.NewRequest("GET", "https://yt3.ggpht.com/x", nil)
	u, err := proxyForRequest(req)
	if err != nil || u == nil || u.Port() != "9999" {
		t.Fatalf("环境变量代理应优先: u=%v err=%v", u, err)
	}
}
