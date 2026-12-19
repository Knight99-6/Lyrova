package main

import (
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

func TestNormalizeKugouQRVariant(t *testing.T) {
	for in, want := range map[string]string{"": "app", "app": "app", "lite": "lite", " LITE ": "lite"} {
		got, err := normalizeKugouQRVariant(in)
		if err != nil || got != want {
			t.Fatalf("normalize(%q)=%q,%v want %q", in, got, err, want)
		}
	}
	if _, err := normalizeKugouQRVariant("bogus"); err == nil {
		t.Fatal("未知变体应报错")
	}
}

func TestDecorateKugouLiteQRSession(t *testing.T) {
	sess := &model.QRLoginSession{Source: "kugou", Key: "abc123",
		URL: "https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=abc123"}
	out := decorateKugouLiteQRSession(sess)
	if !strings.Contains(out.URL, "appid=3116") || !strings.Contains(out.URL, "qrcode=abc123") {
		t.Fatalf("概念版二维码 URL 应带 appid=3116: %s", out.URL)
	}
	if out.Key != "lite|abc123" {
		t.Fatalf("key 应加 lite| 前缀: %s", out.Key)
	}
	// 原会话不被改动，重复装饰不叠加。
	if sess.Key != "abc123" || strings.Contains(sess.URL, "appid=") {
		t.Fatal("不应改动原会话")
	}
	again := decorateKugouLiteQRSession(out)
	if strings.Count(again.URL, "appid=") != 1 || again.Key != "lite|abc123" {
		t.Fatalf("重复装饰不应叠加: %+v", again)
	}
	raw, isLite := stripKugouLiteQRKey(out.Key)
	if raw != "abc123" || !isLite {
		t.Fatalf("剥前缀应还原底层 key: %q %v", raw, isLite)
	}
	if raw, isLite := stripKugouLiteQRKey("abc123"); raw != "abc123" || isLite {
		t.Fatalf("普通 key 应原样: %q %v", raw, isLite)
	}
}
