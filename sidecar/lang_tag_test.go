package main

import (
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-13 实测《越难越爱 (粤语版)》吴若希 241s
// 全平台没同版：酷我真候选无标记 241s 同专辑，普通话版
// 显式标记同专辑同时长在池；波点把普通话版标记剥掉，
// 两版同名同时长同专辑分不清。
func TestPickFallbackLangUntagged(t *testing.T) {
	src := &model.Song{Name: "越难越爱 (粤语版)", Artist: "吴若希", Duration: 241}
	album := "越难越爱 Love Collection 精选"
	untagged := model.Song{ID: "5335418", Name: "越难越爱", Artist: "吴若希", Duration: 241, Album: album}
	mandarin := model.Song{ID: "6150590", Name: "越难越爱 (普通话版)", Artist: "吴若希", Duration: 241, Album: album}

	// 酷我池：异语种兄弟版证明无标记版是粤语原版，命中且
	// 普通话版不进名单。
	hits := pickFallbackSongs([]model.Song{untagged, mandarin}, src)
	if len(hits) != 1 || hits[0].ID != "5335418" {
		t.Fatalf("酷我池应只命中无标记粤语版: %v", hits)
	}
	// 无兄弟版证明：不放行（防无标记普通话版冒充）。
	if pickFallbackSong([]model.Song{untagged}, src) != nil {
		t.Fatal("无异语种兄弟版时无标记候选不应放行")
	}
	// 波点池：标记被剥，两版同名同时长同专辑，分不清不补。
	stripped := mandarin
	stripped.Name = "越难越爱"
	if pickFallbackSong([]model.Song{untagged, stripped}, src) != nil {
		t.Fatal("波点剥标记池分不清语种，不应放行")
	}
	// 池里已有显式同语种版：只认显式版，无标记版不抢。
	explicit := model.Song{ID: "yue", Name: "越难越爱 (粤语版)", Artist: "吴若希", Duration: 241, Album: album}
	hits = pickFallbackSongs([]model.Song{untagged, mandarin, explicit}, src)
	if len(hits) != 1 || hits[0].ID != "yue" {
		t.Fatalf("显式粤语版在池时应只命中它: %v", hits)
	}
	// 反向：源普通话版，池里无标记粤语原版+普通话版显式
	// 标记，无标记版不得冒充普通话版。
	srcZh := &model.Song{Name: "越难越爱 (普通话版)", Artist: "吴若希", Duration: 241}
	hits = pickFallbackSongs([]model.Song{untagged, mandarin}, srcZh)
	if len(hits) != 1 || hits[0].ID != "6150590" {
		t.Fatalf("普通话源应只命中普通话版: %v", hits)
	}
	// 时长不精确/专辑不同/歌手不对：兄弟版证明不成立。
	offDur := untagged
	offDur.Duration = 238
	if pickFallbackSong([]model.Song{offDur, mandarin}, src) != nil {
		t.Fatal("时长不精确不应放行")
	}
	otherAlbum := mandarin
	otherAlbum.Album = "别的专辑"
	if pickFallbackSong([]model.Song{untagged, otherAlbum}, src) != nil {
		t.Fatal("兄弟版专辑不同不应放行")
	}
}
