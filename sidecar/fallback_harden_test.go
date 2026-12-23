package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

func resetHardenState(t *testing.T) {
	t.Helper()
	oldSleep := fallbackSleep
	fallbackSleep = func(time.Duration) {}
	t.Cleanup(func() { fallbackSleep = oldSleep })
	breakerMu.Lock()
	breakerStates = map[string]*platformBreakerState{}
	breakerMu.Unlock()
	qualityCapMu.Lock()
	qualityCaps = map[string]qualityCapEntry{}
	deadLinks = map[string]time.Time{}
	qualityCapMu.Unlock()
	learnedAliases.mu.Lock()
	learnedAliases.pairs = map[string]string{}
	learnedAliases.path = ""
	learnedAliases.mu.Unlock()
}

// 别名自动学习：同专辑同时长、锚点段对上、恰一段对不上才学；
// 学完严格匹配命中。专辑不同/时长差大/兄弟版歧义/两组别名不学。
func TestLearnAliasFromPool(t *testing.T) {
	resetHardenState(t)
	src := &model.Song{Name: "Avid", Artist: "SawanoHiroyuki[nZk]、新歌手甲", Duration: 250, Album: "Avid"}
	pool := []model.Song{
		{ID: "ok", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 250, Album: "Avid"},
	}
	if pickFallbackSong(pool, src) != nil {
		t.Fatal("学别名前不应命中")
	}
	if !learnAliasFromPool(pool, src) {
		t.Fatal("安全条件满足应学到别名")
	}
	if hit := pickFallbackSong(pool, src); hit == nil || hit.ID != "ok" {
		t.Fatalf("学别名后应严格命中: %+v", hit)
	}

	// 专辑不同不学（翻唱专辑防线）。
	resetHardenState(t)
	cover := []model.Song{{ID: "c", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 250, Album: "翻唱集"}}
	if learnAliasFromPool(cover, src) {
		t.Fatal("专辑不同不应学别名")
	}
	// 时长差 >1s 不学。
	resetHardenState(t)
	long := []model.Song{{ID: "l", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 258, Album: "Avid"}}
	if learnAliasFromPool(long, src) {
		t.Fatal("时长差大不应学别名")
	}
	// 兄弟版歧义（同名同专辑同时长伴奏版只署作曲家）不学。
	resetHardenState(t)
	amb := []model.Song{
		{ID: "ok", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 250, Album: "Avid"},
		{ID: "inst", Name: "Avid <inst>", Artist: "SawanoHiroyuki[nZk]", Duration: 250, Album: "Avid"},
	}
	if learnAliasFromPool(amb, src) {
		t.Fatal("有兄弟版歧义不应学别名")
	}
	// 两组不同别名拿不准不学。
	resetHardenState(t)
	two := []model.Song{
		{ID: "a", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 250, Album: "Avid"},
		{ID: "b", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&othername", Duration: 250, Album: "Avid"},
	}
	if learnAliasFromPool(two, src) {
		t.Fatal("两组别名不应学")
	}
	// 源专辑为空不学（歌单常态下证据不足）。
	resetHardenState(t)
	noAlbum := &model.Song{Name: "Avid", Artist: src.Artist, Duration: 250}
	if learnAliasFromPool(pool, noAlbum) {
		t.Fatal("源专辑为空不应学别名")
	}
	// 硬异版标记不学。
	resetHardenState(t)
	live := []model.Song{{ID: "lv", Name: "Avid (Live)", Artist: "SawanoHiroyuki[nZk]&newsinger", Duration: 250, Album: "Avid"}}
	if learnAliasFromPool(live, src) {
		t.Fatal("Live 版不应学别名")
	}
}

// 已学别名落盘重启载入。
func TestLearnedAliasPersist(t *testing.T) {
	resetHardenState(t)
	dir := t.TempDir()
	initLearnedAliases(dir)
	if !learnArtistAlias("新歌手甲", "newsinger") {
		t.Fatal("应学到别名")
	}
	if _, err := os.Stat(filepath.Join(dir, "artist-alias-learned.json")); err != nil {
		t.Fatalf("别名应落盘: %v", err)
	}
	learnedAliases.mu.Lock()
	learnedAliases.pairs = map[string]string{}
	learnedAliases.mu.Unlock()
	initLearnedAliases(dir)
	if !artistPartMatch("新歌手甲", "newsinger") {
		t.Fatal("重启载入后别名应生效")
	}
	learnedAliases.mu.Lock()
	learnedAliases.path = ""
	learnedAliases.pairs = map[string]string{}
	learnedAliases.mu.Unlock()
}

// 熔断：连续瞬时失败到阈值拦新尝试，风控双倍，成功清零，
// 登录/权益错误不计数。
func TestPlatformBreaker(t *testing.T) {
	resetHardenState(t)
	for i := 0; i < breakerThreshold-1; i++ {
		breakerRecord("qq", errors.New("status 500"))
	}
	if !breakerAllow("qq") {
		t.Fatal("未到阈值不应熔断")
	}
	breakerRecord("qq", errors.New("status 500"))
	if breakerAllow("qq") {
		t.Fatal("到阈值应熔断")
	}
	if !breakerAllow("kuwo") {
		t.Fatal("熔断只拦该平台")
	}
	// 风控双倍：3 次 412 即熔断。
	for i := 0; i < 3; i++ {
		breakerRecord("bilibili", errors.New("status 412"))
	}
	if breakerAllow("bilibili") {
		t.Fatal("风控双倍计应熔断")
	}
	// 登录/权益不计数。
	for i := 0; i < 10; i++ {
		breakerRecord("netease", errors.New("403 forbidden"))
		breakerRecord("netease", errors.New("无版权 vip"))
	}
	if !breakerAllow("netease") {
		t.Fatal("登录/权益错误不应熔断")
	}
	// 成功清零。
	breakerRecord("qq", nil)
	if !breakerAllow("qq") {
		t.Fatal("成功后应关闭熔断")
	}
	if retryBackoff(errors.New("429")) <= retryBackoff(errors.New("500")) {
		t.Fatal("风控退避应更久")
	}
}

type hardenFakeClient struct {
	searchSongs []model.Song
	searchFn    func(keyword string) ([]model.Song, error)
	resolveFn   func(song *model.Song, quality string) (string, error)
	searchCalls int
	resolveLog  []string
}

func (f *hardenFakeClient) Search(keyword string) ([]model.Song, error) {
	f.searchCalls++
	if f.searchFn != nil {
		return f.searchFn(keyword)
	}
	return f.searchSongs, nil
}

func (f *hardenFakeClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	f.resolveLog = append(f.resolveLog, song.ID+"@"+quality)
	return f.resolveFn(song, quality)
}

// 权益降级记忆：hires 权益失败降到 high 成功后，同歌重播
// 直接从 high 起取，不再撞 hires。
func TestQualityCapMemory(t *testing.T) {
	resetHardenState(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/10000000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(make([]byte, 1024))
	}))
	defer srv.Close()
	src := &model.Song{Name: "泡沫", Artist: "邓紫棋", Duration: 259}
	fake := &hardenFakeClient{
		searchSongs: []model.Song{{ID: "x", Name: "泡沫", Artist: "邓紫棋", Duration: 259}},
		resolveFn: func(song *model.Song, quality string) (string, error) {
			if quality == "hires" || quality == "lossless" {
				return "", errors.New("vip 未解锁")
			}
			return srv.URL + "/a.mp3", nil
		},
	}
	r := tryFallbackPlatform("kuwo", fake, src, "", "hires")
	if !r.ok || r.quality != "high" {
		t.Fatalf("应降级 high 成功: %+v log=%v", r, fake.resolveLog)
	}
	fake.resolveLog = nil
	r = tryFallbackPlatform("kuwo", fake, src, "", "hires")
	if !r.ok {
		t.Fatalf("重播应成功: %+v", r)
	}
	if strings.Contains(strings.Join(fake.resolveLog, ","), "hires") {
		t.Fatalf("重播不应再撞 hires: %v", fake.resolveLog)
	}
	// 其他歌不受影响。
	other := &model.Song{Name: "光年之外", Artist: "邓紫棋", Duration: 235}
	if got := cappedFallbackQualities("kuwo", other, "hires"); len(got) == 0 || got[0] != "hires" {
		t.Fatalf("其他歌档位不应被锁: %v", got)
	}
}

// 取链瞬时失败重试一次再降级；熔断中平台不被调用。
func TestResolveRetryAndBreakerGate(t *testing.T) {
	resetHardenState(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/10000000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(make([]byte, 1024))
	}))
	defer srv.Close()
	src := &model.Song{Name: "泡沫", Artist: "邓紫棋", Duration: 259}
	calls := 0
	fake := &hardenFakeClient{
		searchSongs: []model.Song{{ID: "x", Name: "泡沫", Artist: "邓紫棋", Duration: 259}},
		resolveFn: func(song *model.Song, quality string) (string, error) {
			calls++
			if calls == 1 {
				return "", errors.New("status 502")
			}
			return srv.URL + "/a.mp3", nil
		},
	}
	r := tryFallbackPlatform("qq", fake, src, "", "high")
	if !r.ok || calls != 2 {
		t.Fatalf("取链瞬时失败应重试同档成功: %+v calls=%d", r, calls)
	}
	// 熔断后不再调用平台。
	for i := 0; i < breakerThreshold; i++ {
		breakerRecord("soda", errors.New("empty response"))
	}
	fake2 := &hardenFakeClient{searchSongs: fake.searchSongs, resolveFn: fake.resolveFn}
	r = tryFallbackPlatform("soda", fake2, src, "", "high")
	if r.ok || fake2.searchCalls != 0 {
		t.Fatalf("熔断中不应调用平台: %+v calls=%d", r, fake2.searchCalls)
	}
	if !strings.Contains(r.fail, "接口无响应") {
		t.Fatalf("熔断文案应为接口无响应: %s", r.fail)
	}
}

// 单平台总预算：搜索一直慢时预算内早停，不拖满竞速总超时
// （2026-12-23 captain 实测《修炼爱情》等满 30 秒只显缓冲）。
func TestFallbackPlatformBudget(t *testing.T) {
	resetHardenState(t)
	old := fallbackPlatformBudget
	fallbackPlatformBudget = 1200 * time.Millisecond
	t.Cleanup(func() { fallbackPlatformBudget = old })
	src := &model.Song{Name: "修炼爱情", Artist: "林俊杰", Duration: 287}
	fake := &hardenFakeClient{
		searchFn: func(keyword string) ([]model.Song, error) {
			time.Sleep(2 * time.Second)
			return nil, errors.New("timeout")
		},
		resolveFn: func(song *model.Song, quality string) (string, error) {
			return "", errors.New("不应走到取链")
		},
	}
	start := time.Now()
	r := tryFallbackPlatform("bilibili", fake, src, "", "hires")
	elapsed := time.Since(start)
	if r.ok {
		t.Fatalf("慢搜索不应成功: %+v", r)
	}
	if elapsed > 2500*time.Millisecond {
		t.Fatalf("预算内应早停，实际 %v", elapsed)
	}
}
