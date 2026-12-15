package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// 补播失败原因分类（第 6 项）：无版权/权益不足分不开时
// 合并一类，版本不符/未登录/接口无响应各自归类。
func TestCategorizeFallbackFail(t *testing.T) {
	cases := []struct{ fail, want string }{
		{"QQ音乐没找到同版歌曲", "version_mismatch"},
		{"网易云登录可能已失效，请在登录页重登录网易云", "not_logged_in"},
		{"汽水未登录，请在登录页登录汽水", "not_logged_in"},
		{"波点无版权或账号权益不足", "no_copyright_or_rights"},
		{"酷狗无版权或取链失败", "no_copyright_or_rights"},
		{"酷我接口无响应", "interface"},
		{"B站不支持直取", "unsupported"},
		{"QQ音乐取链失败", "failed"},
	}
	for _, c := range cases {
		if got, label := categorizeFallbackFail(c.fail); got != c.want || label == "" {
			t.Fatalf("categorize(%q) = %q/%q，应 %q", c.fail, got, label, c.want)
		}
	}
}

// 全失败竞速报告：逐平台尝试带类别，未登录平台明说未
// 参与，/api/fallback/last 能拉到，取链错误带结构化原因。
func TestFallbackReportRecordedAndExposed(t *testing.T) {
	setupPriorityRace(t)
	srv := newTestServer(t, "")
	song := &model.Song{ID: "HASHREP1", Name: "报告歌", Artist: "歌手丁", Duration: 200, Source: "kugou"}
	srv.resolveFn = func(s *model.Song, quality string) (string, string, string, error) {
		return "", "", "", fmt.Errorf("errcode=20018 无版权")
	}
	srv.platformCookieFn = func(platform string) string {
		if platform == "qq" {
			return "uin=1"
		}
		return ""
	}
	srv.fallbackClientFn = func(platform, cookie string) (fallbackClient, bool) {
		return &priorityFakeClient{
			candidate: model.Song{ID: "live1", Name: song.Name + " (Live)", Artist: song.Artist, Duration: 260, Source: platform},
			urls:      map[string]string{},
		}, true
	}
	res, summary, rep := srv.resolveAcrossPlatformsReport(song, "high", true)
	if res.ok || rep == nil || rep.OK || rep.SongID != song.ID {
		t.Fatalf("全失败报告不对: ok=%v rep=%+v", res.ok, rep)
	}
	byPlatformKind := map[string]fallbackAttemptReport{}
	for _, a := range rep.Attempts {
		byPlatformKind[a.Platform+"/"+a.Kind] = a
	}
	if a := byPlatformKind["kugou/direct"]; a.Category != "no_copyright_or_rights" {
		t.Fatalf("酷狗直取类别不对: %+v (summary=%s)", a, summary)
	}
	if a := byPlatformKind["qq/search"]; a.Category != "version_mismatch" {
		t.Fatalf("QQ 搜同版类别不对: %+v", a)
	}
	if a := byPlatformKind["netease/not_logged_in"]; a.Category != "not_logged_in" ||
		!strings.Contains(a.Reason, "未登录") {
		t.Fatalf("未登录平台应明说: %+v", a)
	}

	// /api/fallback/last 拉到同一份。
	rec := httptest.NewRecorder()
	srv.handleLastFallbackReport(rec, httptest.NewRequest(http.MethodGet, "/api/fallback/last", nil))
	var env map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("报告端点响应不是 JSON: %v", err)
	}
	data := env["data"].(map[string]any)
	if data["found"] != true {
		t.Fatalf("报告端点应 found: %v", env)
	}
	report := data["report"].(map[string]any)
	if report["song_id"] != song.ID || len(report["attempts"].([]any)) != len(rep.Attempts) {
		t.Fatalf("报告端点内容不对: %v", report)
	}

	// 取链错误响应：message 保持汇总，error 带结构化原因。
	rec = httptest.NewRecorder()
	writeFallbackErr(rec, summary, rep)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("取链错误应 502，得到 %d", rec.Code)
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	errBody := env["error"].(map[string]any)
	if !strings.Contains(errBody["message"].(string), summary) {
		t.Fatalf("错误 message 应含汇总: %v", errBody)
	}
	if len(errBody["fallback_attempts"].([]any)) != len(rep.Attempts) {
		t.Fatalf("错误应带 fallback_attempts: %v", errBody)
	}
}
