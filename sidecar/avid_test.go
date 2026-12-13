package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 实测《Avid》SawanoHiroyuki[nZk]、瑞葵 250s 取链失败：
// 酷我/波点真候选署名 mizuki（瑞葵同一人）250s，别名缺失被拒；
// QQ 搜索接口全 500。波点还有同名伴奏版专辑 V - instrumental -
// 标题标记被剥，必须靠专辑标记拒掉，不能串伴奏。
func TestPickFallbackAvid(t *testing.T) {
	src := &model.Song{Name: "Avid", Artist: "SawanoHiroyuki[nZk]、瑞葵", Duration: 250}
	cands := []model.Song{
		{ID: "inst", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 249, Album: "V - instrumental -"},
		{ID: "live", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 251, Album: "SawanoHiroyuki [nZk] 10th Anniversary Studio Live"},
		{ID: "cover", Name: "Avid", Artist: "浅情", Duration: 250, Album: "Avid"},
		{ID: "ok", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 250, Album: "Avid"},
		{ID: "ok2", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 249, Album: "V"},
	}
	hits := pickFallbackSongs(cands, src)
	if len(hits) != 2 || hits[0].ID != "ok" || hits[1].ID != "ok2" {
		t.Fatalf("Avid 应命中人声版两候选且伴奏/Live/翻唱拒: %+v", hits)
	}
	if got := classifyPlatformFail("qq", errors.New("qq search status 500")); !strings.Contains(got, "接口无响应") {
		t.Fatalf("QQ 500 应分类接口无响应: %s", got)
	}
	if !transientSearchErr(errors.New("qq search status 500")) {
		t.Fatal("500 应为瞬时搜索失败可重试")
	}
}

type fakeFallbackClient struct {
	searchCalls int
	resolveIDs  []string
	url         string
}

func (f *fakeFallbackClient) Search(keyword string) ([]model.Song, error) {
	f.searchCalls++
	if f.searchCalls == 1 {
		return nil, errors.New("qq search status 500")
	}
	return []model.Song{
		{ID: "dead", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 250, Album: "Avid"},
		{ID: "alive", Name: "Avid", Artist: "SawanoHiroyuki[nZk]&mizuki", Duration: 249, Album: "V"},
	}, nil
}

func (f *fakeFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	f.resolveIDs = append(f.resolveIDs, song.ID)
	if song.ID == "dead" {
		return "", errors.New("unavailable")
	}
	return f.url, nil
}

// 根治：搜索瞬时 500 重试、第一候选取链失败试第二候选。
func TestTryFallbackRetryAndNextCandidate(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/10000000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(make([]byte, 1024))
	}))
	defer srv.Close()
	fake := &fakeFallbackClient{url: srv.URL + "/a.mp3"}
	src := &model.Song{Name: "Avid", Artist: "SawanoHiroyuki[nZk]、瑞葵", Duration: 250}
	r := tryFallbackPlatform("kuwo", fake, src, "", "high")
	if !r.ok {
		t.Fatalf("重试+第二候选应成功: %+v searchCalls=%d resolve=%v", r, fake.searchCalls, fake.resolveIDs)
	}
	if fake.searchCalls < 2 {
		t.Fatalf("搜索 500 应重试: calls=%d", fake.searchCalls)
	}
	joined := strings.Join(fake.resolveIDs, ",")
	if !strings.Contains(joined, "dead") || !strings.Contains(joined, "alive") {
		t.Fatalf("应先试 dead 再试 alive: %v", fake.resolveIDs)
	}
}
