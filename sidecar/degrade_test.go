package main

import (
	"reflect"
	"testing"
)

// 显式档位拿不到要逐档降级：hires 失败后依次试 lossless/high/standard，
// 不能只试 exact + auto 就报错（歌曲最高 320k 时 auto 按 FLAC 取也失败）。
func TestDegradeTiers(t *testing.T) {
	cases := map[string][]string{
		"hires":    {"lossless", "high", "standard"},
		"lossless": {"high", "standard"},
		"high":     {"standard"},
		"standard": nil,
		"auto":     nil,
		"":         nil,
		"higher":   {"standard"}, // 旧假档位先归一到 high
	}
	for in, want := range cases {
		if got := degradeTiers(in); !reflect.DeepEqual(got, want) {
			t.Fatalf("degradeTiers(%q)=%v，期望 %v", in, got, want)
		}
	}
}

// 补播档位：先所要档位再逐档降级；auto 从 high 起降，能播优先。
func TestFallbackQualities(t *testing.T) {
	cases := map[string][]string{
		"hires":    {"hires", "lossless", "high", "standard"},
		"high":     {"high", "standard"},
		"standard": {"standard"},
		"auto":     {"high", "standard"},
	}
	for in, want := range cases {
		if got := fallbackQualities(in); !reflect.DeepEqual(got, want) {
			t.Fatalf("fallbackQualities(%q)=%v，期望 %v", in, got, want)
		}
	}
}

// 仅网页登录时取链全失败的报错要写明缺 App 字段、请扫码，
// 不能只给“登录失效或版权限制”让用户瞎猜。
func TestResolveFailedErrorWebOnly(t *testing.T) {
	c := newKugouClient(testWebCookie)
	err := c.resolveFailedError("hires")
	if err == nil || !containsAll(err.Error(), "仅网页登录", "扫码") {
		t.Fatalf("网页态报错应写明扫码补 App 字段，得到 %v", err)
	}
	c2 := newKugouClient(testAppCookie)
	if err := c2.resolveFailedError("hires"); err == nil || containsAll(err.Error(), "仅网页登录") {
		t.Fatalf("App 态报错不应误报网页态，得到 %v", err)
	}
}

func containsAll(s string, subs ...string) bool {
	for _, sub := range subs {
		found := false
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}
