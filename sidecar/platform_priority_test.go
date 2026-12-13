package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-13 定：不要酷狗优先，哪个平台有 VIP 且
// 有版权哪个优先，音质次之。旧逻辑酷狗源歌先酷狗逐档、
// 失败才补播，补播内部先成功先播不比音质——酷狗只有
// standard、QQ 有 Hi-Res 时也播酷狗 standard。

func TestRaceQualityBeatsSpeed(t *testing.T) {
	fastLow := platformAttempt{platform: "kugou", exact: true, run: func() fallbackResult {
		return fallbackResult{url: "kg", platform: "kugou", quality: "standard", ok: true}
	}}
	slowHigh := platformAttempt{platform: "qq", run: func() fallbackResult {
		time.Sleep(80 * time.Millisecond)
		return fallbackResult{url: "qq", platform: "qq", quality: "hires", ok: true, kind: "fallback"}
	}}
	r := racePlatformAttempts([]platformAttempt{fastLow, slowHigh}, "hires", 5*time.Second, time.Second)
	if !r.ok || r.platform != "qq" || r.quality != "hires" {
		t.Fatalf("高音质应胜过先到的低档（酷狗不优先）: %+v", r)
	}
}

func TestRaceAutoWaitsGraceForHigherQuality(t *testing.T) {
	fastHigh := platformAttempt{platform: "netease", exact: true, run: func() fallbackResult {
		return fallbackResult{url: "ne", platform: "netease", quality: "high", ok: true, kind: "platform"}
	}}
	slowHires := platformAttempt{platform: "kugou", run: func() fallbackResult {
		time.Sleep(80 * time.Millisecond)
		return fallbackResult{url: "kg", platform: "kugou", quality: "hires", ok: true, kind: "fallback"}
	}}
	r := racePlatformAttempts([]platformAttempt{fastHigh, slowHires}, "auto", 5*time.Second, time.Second)
	if !r.ok || r.platform != "kugou" || r.quality != "hires" {
		t.Fatalf("auto 下来源平台不优先，Hi-Res 应胜出: %+v", r)
	}
}

func TestRaceExactWinsSameQuality(t *testing.T) {
	fastSearch := platformAttempt{platform: "qq", run: func() fallbackResult {
		return fallbackResult{url: "qq", platform: "qq", quality: "high", ok: true, kind: "fallback"}
	}}
	slowExact := platformAttempt{platform: "netease", exact: true, run: func() fallbackResult {
		time.Sleep(80 * time.Millisecond)
		return fallbackResult{url: "ne", platform: "netease", quality: "high", ok: true, kind: "platform"}
	}}
	// 请求 hires 时 high 不是目标档，grace 内等同档精确候选。
	r := racePlatformAttempts([]platformAttempt{fastSearch, slowExact}, "hires", 5*time.Second, time.Second)
	if !r.ok || r.platform != "netease" || !r.exact {
		t.Fatalf("同音质 ID 直取应胜搜索候选（防串歌）: %+v", r)
	}
}

func TestRaceGraceBounded(t *testing.T) {
	fastLow := platformAttempt{platform: "kuwo", run: func() fallbackResult {
		return fallbackResult{url: "kw", platform: "kuwo", quality: "standard", ok: true, kind: "fallback"}
	}}
	hang := platformAttempt{platform: "qq", run: func() fallbackResult {
		time.Sleep(3 * time.Second)
		return fallbackResult{url: "qq", platform: "qq", quality: "hires", ok: true, kind: "fallback"}
	}}
	start := time.Now()
	r := racePlatformAttempts([]platformAttempt{fastLow, hang}, "hires", 5*time.Second, 150*time.Millisecond)
	if !r.ok || r.platform != "kuwo" {
		t.Fatalf("grace 到期应播已有可播链: %+v", r)
	}
	if time.Since(start) > time.Second {
		t.Fatal("grace 应有界，不等挂起平台")
	}
}

// priorityFakeClient 假平台客户端：搜索回同版候选，取链只在
// 指定档位成功（模拟该平台 VIP/版权只覆盖到该档）。
type priorityFakeClient struct {
	candidate model.Song
	urls      map[string]string
}

func (f *priorityFakeClient) Search(keyword string) ([]model.Song, error) {
	return []model.Song{f.candidate}, nil
}

func (f *priorityFakeClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	if u, ok := f.urls[quality]; ok {
		return u, nil
	}
	return "", fmt.Errorf("该档位无版权或权益不足")
}

// audioRangeServer 假音频节点：Range 响应带总体积，探活按
// 体积/时长分类档位（flac 大体积=Hi-Res，mp3 小体积=standard）。
func audioRangeServer(t *testing.T, ext string, total int64) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-1023/%d", total))
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write([]byte(strings.Repeat("x", 1024)))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func setupPriorityRace(t *testing.T) {
	t.Helper()
	oldDelay, oldGrace := platformSearchDelay, platformRaceGrace
	platformSearchDelay, platformRaceGrace = 0, 2*time.Second
	t.Cleanup(func() { platformSearchDelay, platformRaceGrace = oldDelay, oldGrace })
}

// 酷狗源歌酷狗只有 standard、QQ 有 Hi-Res 版权：QQ 胜出，
// 不再酷狗优先播 standard。
func TestResolveAcrossPlatformsKugouNotFirst(t *testing.T) {
	setupPriorityRace(t)
	srv := newTestServer(t, "token=x; userid=1")
	song := &model.Song{ID: "HASHPRIO1", Name: "优先测试歌", Artist: "歌手甲", Duration: 240, Source: "kugou"}
	srv.resolveFn = func(s *model.Song, quality string) (string, string, string, error) {
		return "https://example.invalid/kg.mp3", "standard", "mp3", nil
	}
	flac := audioRangeServer(t, "flac", 40_000_000)
	srv.platformCookieFn = func(platform string) string {
		if platform == "qq" {
			return "uin=1"
		}
		return ""
	}
	srv.fallbackClientFn = func(platform, cookie string) (fallbackClient, bool) {
		if platform != "qq" {
			return nil, false
		}
		return &priorityFakeClient{
			candidate: model.Song{ID: "qq1", Name: song.Name, Artist: song.Artist, Duration: 240, Source: "qq"},
			urls:      map[string]string{"hires": flac.URL + "/song.flac"},
		}, true
	}
	res, failSummary := srv.resolveAcrossPlatforms(song, "hires")
	if !res.ok || res.platform != "qq" || res.quality != "hires" || res.kind != "fallback" {
		t.Fatalf("QQ Hi-Res 应胜酷狗 standard: %+v fail=%s", res, failSummary)
	}
}

// 网易云源歌网易只有 standard、酷狗搜同版有 Hi-Res：酷狗
// 胜出，来源平台也不优先；异版候选（Live）不进池防串歌。
func TestResolveAcrossPlatformsSourceNotFirst(t *testing.T) {
	setupPriorityRace(t)
	srv := newTestServer(t, "token=x; userid=1")
	song := &model.Song{ID: "123456", Name: "优先测试歌二", Artist: "歌手乙", Duration: 240, Source: "netease"}
	mp3 := audioRangeServer(t, "mp3", 3_840_000) // 128kbps*240s
	flac := audioRangeServer(t, "flac", 40_000_000)
	srv.platformCookieFn = func(platform string) string {
		if platform == "netease" {
			return "MUSIC_U=x"
		}
		return ""
	}
	srv.fallbackClientFn = func(platform, cookie string) (fallbackClient, bool) {
		switch platform {
		case "netease":
			return &priorityFakeClient{
				candidate: model.Song{ID: "123456", Name: song.Name, Artist: song.Artist, Duration: 240, Source: "netease"},
				urls:      map[string]string{"standard": mp3.URL + "/song.mp3"},
			}, true
		case "kugou":
			return &priorityFakeClient{
				candidate: model.Song{ID: "KGHASH1", Name: song.Name, Artist: song.Artist, Duration: 240, Source: "kugou"},
				urls:      map[string]string{"hires": flac.URL + "/song.flac"},
			}, true
		}
		return nil, false
	}
	res, failSummary := srv.resolveAcrossPlatforms(song, "hires")
	if !res.ok || res.platform != "kugou" || res.quality != "hires" || res.kind != "fallback" {
		t.Fatalf("酷狗 Hi-Res 应胜网易 standard（来源不优先）: %+v fail=%s", res, failSummary)
	}
}

// 全平台无版权：失败汇总标明各平台原因，不笼统报错。
func TestResolveAcrossPlatformsAllFailSummary(t *testing.T) {
	setupPriorityRace(t)
	srv := newTestServer(t, "")
	song := &model.Song{ID: "HASHPRIO2", Name: "无版权歌", Artist: "歌手丙", Duration: 200, Source: "kugou"}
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
	res, failSummary := srv.resolveAcrossPlatforms(song, "high")
	if res.ok {
		t.Fatalf("全无版权不应成功: %+v", res)
	}
	if !strings.Contains(failSummary, "酷狗无版权") || !strings.Contains(failSummary, "QQ音乐没找到同版") {
		t.Fatalf("失败汇总应标明各平台原因: %s", failSummary)
	}
}

// 非酷狗源歌酷狗搜同版胜出：stream_url 用 kugou-fallback 键，
// /api/stream 不按酷狗 hash 查缓存（平台 ID 撞缓存会串歌）。
func TestSongURLKugouFallbackStreamKey(t *testing.T) {
	setupPriorityRace(t)
	srv := newTestServer(t, "token=x; userid=1")
	song := model.Song{ID: "123456", Name: "优先测试歌二", Artist: "歌手乙", Duration: 240, Source: "netease"}
	flac := audioRangeServer(t, "flac", 40_000_000)
	srv.platformCookieFn = func(platform string) string { return "" }
	srv.fallbackClientFn = func(platform, cookie string) (fallbackClient, bool) {
		if platform != "kugou" {
			return nil, false
		}
		return &priorityFakeClient{
			candidate: model.Song{ID: "KGHASH1", Name: song.Name, Artist: song.Artist, Duration: 240, Source: "kugou"},
			urls:      map[string]string{"hires": flac.URL + "/song.flac"},
		}, true
	}
	body, _ := json.Marshal(map[string]any{"song": song, "quality": "hires"})
	req := httptest.NewRequest(http.MethodPost, "/api/song/url", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSongURL(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data map[string]any `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if env.Data["source_platform"] != "kugou" || env.Data["source_kind"] != "fallback" {
		t.Fatalf("应标酷狗补播: %v", env.Data)
	}
	if su, _ := env.Data["stream_url"].(string); !strings.Contains(su, "source=kugou-fallback") {
		t.Fatalf("stream_url 应带 kugou-fallback 键防撞缓存: %s", su)
	}
}
