package main

import (
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 实测《Call your name (Gv)》部署后仍失败：knight
// 网络下 QQ 真候选 payplay=1，库版 qq.Search 对非 VIP 过滤
// 付费歌，三级关键词 8+8+7=23 候选与日志正好对上，真候选
// 没进池。自写解析必须保留 payplay=1 候选。
func TestParseQQSearchKeepsPayPlay(t *testing.T) {
	body := []byte(`{"data":{"song":{"list":[
		{"songid":1,"songmid":"mid1","songname":"Call your name (Gv)",
		 "albumname":"「進撃の巨人」Season3 オリジナル・サウンドトラック",
		 "albummid":"alb1","interval":259,"size128":100,"size320":200,"sizeflac":0,
		 "singer":[{"name":"澤野弘之"},{"name":"R!N/Gemie"}],
		 "pay":{"payplay":1,"paydownload":1}},
		{"songid":2,"songmid":"mid2","songname":"Aurora","albumname":"Aurora",
		 "albummid":"","interval":111,"size128":100,"size320":0,"sizeflac":0,
		 "singer":[{"name":"抖音7v"}],"pay":{"payplay":0}}
	]}}}`)
	songs, err := parseQQSearch(body)
	if err != nil {
		t.Fatal(err)
	}
	if len(songs) != 2 || songs[0].ID != "mid1" {
		t.Fatalf("payplay=1 真候选不能被过滤: %+v", songs)
	}
	src := &model.Song{Name: "Call your name (Gv)", Artist: "澤野弘之、RIN/Gemie", Duration: 259}
	if hit := pickFallbackSong(songs, src); hit == nil || hit.ID != "mid1" {
		t.Fatalf("QQ 真候选应命中: %+v", hit)
	}
	// 补播 QQ 客户端走自写搜索，不是库版过滤搜索。
	client, ok := newFallbackClient("qq", "cookie")
	if !ok {
		t.Fatal("qq 应有补播客户端")
	}
	// 健康包装内层应是自写搜索客户端（channel_health.go）。
	hc, isHealth := client.(*healthClient)
	if !isHealth {
		t.Fatalf("qq 补播应带健康包装: %T", client)
	}
	if _, isQQ := hc.inner.(*qqFallbackClient); !isQQ {
		t.Fatalf("qq 补播应走自写搜索客户端: %T", hc.inner)
	}
}

// 库版 QQ 取链 uin 写死 0，付费歌 purl 恒空全档 unavailable
// （captain 实测 Call your name/Angel/澤野弘之整张）。自写
// 取链必须从 Cookie 取真实 uin。
func TestQQUinFromCookie(t *testing.T) {
	if got := qqUinFromCookie("qm_keyst=x; uin=o12345678; qqmusic_key=y"); got != "12345678" {
		t.Fatalf("uin 解析: %s", got)
	}
	if got := qqUinFromCookie("wxuin=87654321; qm_keyst=x"); got != "87654321" {
		t.Fatalf("wxuin 解析: %s", got)
	}
	if got := qqUinFromCookie("qm_keyst=x"); got != "0" {
		t.Fatalf("无 uin 回退 0: %s", got)
	}
}
