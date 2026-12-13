package main

import (
"testing"

"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-13 实测《罗生门》梨冻紧、Wiz_H张子豪 240s：
// 酷狗无版权、网易登录失效、QQ 500、汽水空响应、酷我/波点
// 只有翻唱版，B站原版音频视频标题含歌名歌手 244s 却被拒。
func TestBilibiliTitleCandidates(t *testing.T) {
src:= &model.Song{Name: "罗生门", Artist: "梨冻紧、Wiz_H张子豪", Duration: 240}
cands:= []model.Song{
{ID: "BV1EiGwzSEH4|1", Name: "｜《罗生门（Follow）》- 梨冻紧/Wiz_H张子豪 -‘我们看惯了世间的罗生门’", Artist: "VV音乐局", Album: "BV1EiGwzSEH4", Duration: 244},
{ID: "BV1ubJJ69EiJ|2", Name: "梨冻紧/Wiz_H张子豪《罗生门（Follow）》完整版滚动歌词", Artist: "半夜旋转冰淇淋", Duration: 244},
{ID: "bad1", Name: "『纯伴奏』梨冻紧&Wiz_H张子豪《罗生门》", Artist: "x", Duration: 244},
{ID: "bad2", Name: "『AI流萤』翻唱罗生门(梨冻紧x张子豪版)", Artist: "夜下风尘", Duration: 244},
{ID: "bad3", Name: "梨冻紧 / 张子豪《罗生门（Follow）》吉他弹唱教学", Artist: "大老师乐谱", Duration: 242},
{ID: "bad4", Name: "耳机优享 3D立体四声道 罗生门-梨冻紧,张子豪完整版", Artist: "全息音乐", Duration: 244},
{ID: "bad5", Name: "张子豪Wiz_H/梨冻紧《罗生门》和声背景板（副歌原声）", Artist: "ionC", Duration: 244},
{ID: "bad6", Name: "《罗生门（Follow）》梨冻紧/Wiz_H张子豪", Artist: "x", Duration: 280},
{ID: "bad7", Name: "《罗生门（Follow）》梨冻紧", Artist: "x", Duration: 244},
}
hits:= pickFallbackSongs(bilibiliTitleCandidates(cands, src), src)
if len(hits)!= 2 {
t.Fatalf("hits=%d want 2: %+v", len(hits), hits)
}
for _, h:= range hits {
if h.ID == "bad1" || h.ID == "bad2" || h.ID == "bad3" || h.ID == "bad4" || h.ID == "bad5" || h.ID == "bad6" || h.ID == "bad7" {
t.Fatalf("异版混入: %s", h.ID)
}
}
}
