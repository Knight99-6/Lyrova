package main

import (
	"errors"
	"strings"
	"testing"
)

// 酷狗几分钟过期（2026-12-13）：20018 先探云歌单确认是被顶
// 还是付费专辑真无版权；探针缓存、成功清标记、换 token 清标记。

func withAuthProbe(t *testing.T, fn func(c *kugouClient) error) *int {
	t.Helper()
	old := kugouAuthProbeFn
	calls := 0
	kugouAuthProbeFn = func(c *kugouClient) error {
		calls++
		return fn(c)
	}
	t.Cleanup(func() { kugouAuthProbeFn = old })
	return &calls
}

func TestKugouAuthExpiredConfirmedByProbe(t *testing.T) {
	calls := withAuthProbe(t, func(c *kugouClient) error {
		return errors.New("酷狗我的歌单接口拒绝（status=0 errcode=0 ）")
	})
	kg := newKugouClient(testAppCookie)
	kg.noteKugouV5Result(20018, false)
	if expired, _ := kg.authExpired(); !expired {
		t.Fatal("20018+云歌单 status=0 应确认 token 被顶")
	}
	// 已确认后逐档 20018 不再重复探。
	kg.noteKugouV5Result(20018, false)
	kg.noteKugouV5Result(20017, false)
	if *calls != 1 {
		t.Errorf("探针调用 %d 次，想要 1 次", *calls)
	}
	// 取链报错明说被顶+重扫顶手机，不再笼统无版权。
	err := kg.resolveFailedError("hires")
	if err == nil || !strings.Contains(err.Error(), "已被顶掉") || !strings.Contains(err.Error(), "顶掉手机") {
		t.Errorf("resolveFailedError = %v，应明说被顶与重扫顶手机", err)
	}
	if got := kugouFailText(err); !strings.Contains(got, "已被顶掉") {
		t.Errorf("kugouFailText = %q，应保留被顶原因", got)
	}
	// v5 成功清标记（手机没再顶、token 又活了）。
	kg.noteKugouV5Result(0, true)
	if expired, _ := kg.authExpired(); expired {
		t.Error("v5 取链成功后应清被顶标记")
	}
}

func TestKugou20018PaidAlbumNotExpired(t *testing.T) {
	calls := withAuthProbe(t, func(c *kugouClient) error { return nil })
	kg := newKugouClient(testAppCookie)
	// 付费专辑无权益也回 20018，但云歌单探通=token 活着。
	kg.noteKugouV5Result(20018, false)
	if expired, _ := kg.authExpired(); expired {
		t.Fatal("云歌单探通时 20018 是真无版权，不能判被顶")
	}
	// 5 分钟内逐档 20018 不重复探。
	kg.noteKugouV5Result(20018, false)
	if *calls != 1 {
		t.Errorf("探针调用 %d 次，想要 1 次（缓存）", *calls)
	}
}

func TestKugouAuthExpiredClearedOnNewTokenOnly(t *testing.T) {
	withAuthProbe(t, func(c *kugouClient) error {
		return errors.New("status=0")
	})
	kg := newKugouClient(testAppCookie)
	kg.noteKugouV5Result(20018, false)
	if expired, _ := kg.authExpired(); !expired {
		t.Fatal("前置：应已确认被顶")
	}
	// 同 token 合并网页字段保存：不清标记。
	kg.setCookie(testAppCookie + "; t=WEBTOKEN; KugooID=1000000001")
	if expired, _ := kg.authExpired(); !expired {
		t.Error("同 token 保存不应清被顶标记")
	}
	// 重扫新 token：清标记。
	kg.setCookie("token=NEWTOKEN; userid=1000000001; KUGOU_API_MID=mid-app")
	if expired, _ := kg.authExpired(); expired {
		t.Error("换新 token 后应清被顶标记")
	}
}

func TestStableKugouDFID(t *testing.T) {
	fields := map[string]string{"userid": "1000000001", "KUGOU_API_GUID": "guid-1"}
	a, b := stableKugouDFID(fields), stableKugouDFID(fields)
	if a == "" || a != b || len(a) != 24 {
		t.Errorf("stableKugouDFID 两次 = %q/%q，应恒定 24 位", a, b)
	}
	if got := stableKugouDFID(map[string]string{"dfid": "REALDFID", "userid": "1"}); got != "REALDFID" {
		t.Errorf("有真 dfid 应原样用，得到 %q", got)
	}
	other := stableKugouDFID(map[string]string{"userid": "1000000002", "KUGOU_API_GUID": "guid-2"})
	if other == a {
		t.Error("不同账号 dfid 不应相同")
	}
	// buildV5URLParams 缺 dfid 时两次调用同一设备号。
	_, dfid1, _ := buildV5URLParams(map[string]string{
		"token": "tok", "userid": "1000000001", "KUGOU_API_MID": "midABC",
	}, nil, "5c24d51aefec4500070559feb5ca6e7b", "flac")
	_, dfid2, _ := buildV5URLParams(map[string]string{
		"token": "tok", "userid": "1000000001", "KUGOU_API_MID": "midABC",
	}, nil, "5c24d51aefec4500070559feb5ca6e7b", "flac")
	if dfid1 == "" || dfid1 != dfid2 {
		t.Errorf("v5 dfid 两次 = %q/%q，应恒定", dfid1, dfid2)
	}
}
