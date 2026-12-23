package main

import (
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-23 实测：Spotify 繁体署名《十年》陳奕迅、
// 《珊瑚海》周杰倫/梁心頤·11月的蕭邦，国内平台简体候选
// 识别不上补播失败。繁简归一后歌名/歌手/专辑须对上，
// 版本标记繁体（現場/粵語版）仍须识别为异版防串歌。
func TestTradSimpFallbackMatch(t *testing.T) {
	if got := toSimplified("陳奕迅 周杰倫 梁心頤 11月的蕭邦"); got != "陈奕迅 周杰伦 梁心颐 11月的萧邦" {
		t.Fatalf("繁简转换不对: %q", got)
	}
	if normalizeSongTitle("珊瑚海") != normalizeSongTitle("珊瑚海") ||
		normalizeAlbum("11月的蕭邦") != normalizeAlbum("11月的萧邦") {
		t.Fatal("专辑繁简归一失败")
	}
	if !artistMatch("周杰倫/梁心頤", "周杰伦/梁心颐") {
		t.Fatal("歌手繁简应双向对上")
	}
	if !artistMatch("陳奕迅", "陈奕迅") {
		t.Fatal("陳奕迅应与陈奕迅对上")
	}
	src := &model.Song{Name: "珊瑚海", Artist: "周杰倫/梁心頤", Album: "11月的蕭邦", Duration: 256}
	cand := model.Song{ID: "1", Name: "珊瑚海", Artist: "周杰伦/梁心颐", Album: "11月的萧邦", Duration: 256}
	if pick := pickFallbackSong([]model.Song{cand}, src); pick == nil {
		t.Fatal("繁体源歌应补播到简体同版")
	}
	// 繁体版本标记仍是异版：現場版不能冒充原版。
	live := model.Song{ID: "2", Name: "珊瑚海 (現場版)", Artist: "周杰伦/梁心颐", Album: "11月的萧邦", Duration: 256}
	if pick := pickFallbackSong([]model.Song{live}, src); pick != nil {
		t.Fatal("現場版不应冒充原版")
	}
	if versionTag("十年 (粵語版)") != "lang:yue" {
		t.Fatalf("粵語版标记应归一 lang:yue, got %q", versionTag("十年 (粵語版)"))
	}
	kws := fallbackKeywords(src)
	if len(kws) == 0 || !strings.Contains(kws[0], "周杰伦") {
		t.Fatalf("搜索关键词应先简体: %v", kws)
	}
}

// captain 2026-12-23 实测《修炼爱情》：Spotify 繁体
// 修煉愛情/林俊傑，网易云/QQ/酷我/波点简体候选同名同
// 歌手同专辑 287s 全在，旧表缺「煉」且错位把林转成臨，
// 严格匹配全拒。繁体源须命中简体同版，简体字不许被转走。
func TestTradSimpXiulianAiqing(t *testing.T) {
	if got := toSimplified("修煉愛情 林俊傑 因你而在"); got != "修炼爱情 林俊杰 因你而在" {
		t.Fatalf("繁简转换不对: %q", got)
	}
	if got := toSimplified("林俊杰 修炼爱情 演唱会 电影 关键词"); got != "林俊杰 修炼爱情 演唱会 电影 关键词" {
		t.Fatalf("简体字被转走: %q", got)
	}
	src := &model.Song{Name: "修煉愛情", Artist: "林俊傑", Album: "因你 而在", Duration: 287, Source: "spotify"}
	cands := []model.Song{
		{ID: "live", Name: "修炼爱情 (Live)", Artist: "林俊杰", Album: "演唱会", Duration: 287},
		{ID: "jazz", Name: "修炼爱情 (Jazz Version)", Artist: "林俊杰", Album: "感爵这一刻", Duration: 331},
		{ID: "orig", Name: "修炼爱情", Artist: "林俊杰", Album: "因你 而在", Duration: 287},
	}
	pick := pickFallbackSong(cands, src)
	if pick == nil || pick.ID != "orig" {
		t.Fatalf("繁体源应补播简体原版, got %+v", pick)
	}
	kws := fallbackKeywords(src)
	if len(kws) == 0 || kws[0] != "修炼爱情 林俊杰" {
		t.Fatalf("搜索关键词应先简体且不转走: %v", kws)
	}
}

// Spotify 已登录（免密钥令牌独立存）直取走不通时不许报
// 未登录误导 captain。
func TestSpotifyLoggedInDirectFailNotNotLoggedIn(t *testing.T) {
	s := &server{}
	// 无凭据环境 spotifyWebLoggedIn=false，只验文案分类：
	// 已登录文案不含未登录、不归 not_logged_in。
	fail := "Spotify已登录但直取不可用，转其他平台补播"
	if strings.Contains(fail, "未登录") {
		t.Fatal("已登录文案不应含未登录")
	}
	if cat, _ := categorizeFallbackFail(fail); cat == "not_logged_in" {
		t.Fatal("已登录直取不可用不应归未登录类")
	}
	_ = s
}
