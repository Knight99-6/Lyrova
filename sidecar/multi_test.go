package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

func TestPickFallbackSong(t *testing.T) {
	song := &model.Song{Name: "晴天", Artist: "周杰伦"}
	cands := []model.Song{
		{ID: "1", Name: "晴天娃娃", Artist: "别人"},
		{ID: "2", Name: "晴天 (Live)", Artist: "翻唱歌手"},
		{ID: "3", Name: "晴天", Artist: "周杰伦"},
	}
	hit := pickFallbackSong(cands, song)
	if hit == nil || hit.ID != "3" {
		t.Fatalf("应优先同名同歌手: %+v", hit)
	}
	if pickFallbackSong(cands[:1], song) != nil {
		t.Fatal("没有同名不乱补")
	}
	// captain 实测串版：《你瞒我瞒》原版 237s，DJ版 478s 不能补。
	orig := &model.Song{Name: "你瞒我瞒", Artist: "陈柏宇", Duration: 237}
	dj := []model.Song{
		{ID: "dj", Name: "你瞒我瞒 (DJ版)", Artist: "陈柏宇", Duration: 478},
		{ID: "live", Name: "你瞒我瞒 (Live)", Artist: "陈柏宇", Duration: 242},
		{ID: "long", Name: "你瞒我瞒", Artist: "陈柏宇", Duration: 436},
		{ID: "noartist", Name: "你瞒我瞒", Artist: "", Duration: 237},
	}
	if pickFallbackSong(dj, orig) != nil {
		t.Fatal("DJ/Live/时长差大/空歌手都不能补，宁可不补不要串版")
	}
	dj = append(dj, model.Song{ID: "ok", Name: "你瞒我瞒", Artist: "陈柏宇", Duration: 239})
	if hit := pickFallbackSong(dj, orig); hit == nil || hit.ID != "ok" {
		t.Fatalf("应选时长最接近的原版: %+v", hit)
	}
	// captain 回归：《坏女孩》酷狗歌手「徐良、小凌」，各平台
	// 分隔符不一（&/;），整串对不上曾把真候选全拒。
	bad := &model.Song{Name: "坏女孩", Artist: "徐良、小凌", Duration: 242}
	for _, cand := range []model.Song{
		{ID: "kuwo", Name: "坏女孩", Artist: "徐良&小凌", Duration: 246},
		{ID: "qq", Name: "坏女孩", Artist: "徐良;小凌", Duration: 242},
	} {
		if hit := pickFallbackSong([]model.Song{cand}, bad); hit == nil {
			t.Fatalf("分隔符差异不应拒真候选: %+v", cand)
		}
	}
	// 同名翻唱时长再接近也不能补（《时光你等等我》QQ 烟嗓版）。
	if pickFallbackSong([]model.Song{{ID: "v", Name: "坏女孩 (小乖 独特的回忆)", Artist: "徐良;小凌", Duration: 239}}, bad) != nil {
		t.Fatal("带括号后缀的变体版不能补原版")
	}
	cover := []model.Song{{ID: "c", Name: "时光你等等我 (烟嗓版)", Artist: "蓝莓松饼", Duration: 259}}
	if pickFallbackSong(cover, &model.Song{Name: "时光你等等我", Artist: "郭芊彤", Duration: 259}) != nil {
		t.Fatal("同名翻唱不能补")
	}
	// captain 实测《越来越不懂》蔡健雅货不对板：原版专辑
	// Goodbye & Hello 249s，Demo 专辑版 229s 歌名歌手无标记，
	// 专辑名带 Demo 必须淘汰；时长未知候选不当满分抢真候选。
	yue := &model.Song{Name: "越来越不懂", Artist: "蔡健雅", Album: "Goodbye & Hello", Duration: 249}
	yueCands := []model.Song{
		{ID: "demo", Name: "越来越不懂", Artist: "蔡健雅", Album: "Close To 蔡健雅 Original X Tanya Demo", Duration: 229},
		{ID: "nodur", Name: "越来越不懂", Artist: "蔡健雅", Duration: 0},
		{ID: "orig", Name: "越来越不懂", Artist: "蔡健雅", Album: "Goodbye & Hello", Duration: 250},
		{ID: "dj", Name: "越来越不懂 (DJ咚鼓版)", Artist: "蔡健雅", Duration: 278},
		{ID: "cover", Name: "越来越不懂", Artist: "DLSS", Duration: 248},
	}
	if hit := pickFallbackSong(yueCands, yue); hit == nil || hit.ID != "orig" {
		t.Fatalf("应选原版专辑候选: %+v", hit)
	}
	if pickFallbackSong(yueCands[:1], yue) != nil {
		t.Fatal("只有 Demo 专辑版时宁可不补")
	}
	// 源时长未知（歌单/FM 来源可能没时长）：多版本分堆，
	// 选候选最多的一堆，不拿搜索第一条赌。
	yueNoDur := &model.Song{Name: "越来越不懂", Artist: "蔡健雅"}
	cluster := []model.Song{
		{ID: "demo229", Name: "越来越不懂", Artist: "蔡健雅", Duration: 229},
		{ID: "orig249", Name: "越来越不懂", Artist: "蔡健雅", Duration: 249},
		{ID: "orig250", Name: "越来越不懂", Artist: "蔡健雅", Duration: 250},
	}
	if hit := pickFallbackSong(cluster, yueNoDur); hit == nil || hit.ID != "orig249" {
		t.Fatalf("源时长未知应选候选最多的原版堆: %+v", hit)
	}
	// 全面防串歌审计（captain 定所有歌防串）：歌手双向全对上。
	// 独唱版/翻唱合唱版多一人少一人都不能补；署名前缀不误杀。
	if pickFallbackSong([]model.Song{{ID: "solo", Name: "坏女孩", Artist: "徐良", Duration: 242}}, bad) != nil {
		t.Fatal("双人原版不能补独唱版")
	}
	paomo := &model.Song{Name: "泡沫", Artist: "邓紫棋", Duration: 258}
	if pickFallbackSong([]model.Song{{ID: "duet", Name: "泡沫", Artist: "张新航&邓紫棋", Duration: 259}}, paomo) != nil {
		t.Fatal("翻唱合唱版多一个歌手不能补")
	}
	if hit := pickFallbackSong([]model.Song{{ID: "gem", Name: "泡沫", Artist: "G.E.M.邓紫棋", Duration: 258}}, paomo); hit == nil {
		t.Fatal("G.E.M.署名前缀不应误杀真候选")
	}
	// 第二括号组与横线后缀也是版本区分。
	featLive := &model.Song{Name: "歌 (feat. 甲)", Artist: "歌手", Duration: 200}
	if pickFallbackSong([]model.Song{{ID: "fl", Name: "歌 (feat. 甲) (Live)", Artist: "歌手", Duration: 202}}, featLive) != nil {
		t.Fatal("feat 掩护的 Live 版不能补录音室版")
	}
	part1 := &model.Song{Name: "组曲 - Part 1", Artist: "歌手", Duration: 200}
	if pickFallbackSong([]model.Song{{ID: "p2", Name: "组曲 - Part 2", Artist: "歌手", Duration: 201}}, part1) != nil {
		t.Fatal("横线后缀 Part2 不能补 Part1")
	}
	if pickFallbackSong([]model.Song{{ID: "p0", Name: "组曲", Artist: "歌手", Duration: 200}}, part1) != nil {
		t.Fatal("无后缀版不能补带横线后缀的源歌")
	}
	// captain 实测《Call your name (Gv)》取链失败：源歌手
	// RIN、QQ 真候选 R!N（感叹号代替 i 的风格写法），同名
	// 同专辑 259s 曾被严格匹配拒；酷我只剩主唱仍拒（防独唱版）。
	gv := &model.Song{Name: "Call your name (Gv)", Artist: "澤野弘之、RIN/Gemie", Duration: 259}
	gvCands := []model.Song{
		{ID: "kuwo", Name: "Call your name (Gv)", Artist: "澤野弘之", Duration: 259},
		{ID: "qq", Name: "Call your name (Gv)", Artist: "澤野弘之、R!N/Gemie", Duration: 259},
		{ID: "cover", Name: "Call your name (Gv)", Artist: "油盐不进四季豆、Luscus", Duration: 258},
	}
	if hit := pickFallbackSong(gvCands, gv); hit == nil || hit.ID != "qq" {
		t.Fatalf("R!N 风格写法不应拒真候选: %+v", hit)
	}
	if pickFallbackSong(gvCands[:1], gv) != nil {
		t.Fatal("只剩主唱的候选仍不能补，防独唱版串歌")
	}
	// 酷我/波点真候选只署澤野弘之，但专辑同为 Season3 OST、
	// 时长同 259s、歌名版本标记一致：同一录音署名不全，
	// 专辑+时长精确时子集署名可补；专辑不同仍拒。
	gvAlbum := &model.Song{Name: "Call your name (Gv)", Artist: "澤野弘之、RIN/Gemie",
		Album: "「進撃の巨人」Season3 オリジナル・サウンドトラック", Duration: 259}
	kuwoSame := []model.Song{{ID: "kuwo", Name: "Call your name (Gv)", Artist: "澤野弘之",
		Album: "「進撃の巨人」Season3 オリジナル・サウンドトラック", Duration: 259}}
	if hit := pickFallbackSong(kuwoSame, gvAlbum); hit == nil || hit.ID != "kuwo" {
		t.Fatalf("同专辑同时长子集署名应命中: %+v", hit)
	}
	kuwoDiffAlbum := []model.Song{{ID: "x", Name: "Call your name (Gv)", Artist: "澤野弘之",
		Album: "别的专辑", Duration: 259}}
	if pickFallbackSong(kuwoDiffAlbum, gvAlbum) != nil {
		t.Fatal("专辑不同子集署名仍不能补")
	}
	kuwoDiffDur := []model.Song{{ID: "y", Name: "Call your name (Gv)", Artist: "澤野弘之",
		Album: gvAlbum.Album, Duration: 250}}
	if pickFallbackSong(kuwoDiffDur, gvAlbum) != nil {
		t.Fatal("时长差大子集署名仍不能补")
	}
	// captain 2026-12-13 整张澤野弘之 OST 失败：源专辑为空
	// （歌单/队列常态）子集例外从没触发；中文译名括号
	// 《βios (生命)》《Bauklotze (积木)()》被当版本标记；
	// 源《βίος》希腊字母与候选《βios》对不上。
	gvNoAlbum := &model.Song{Name: "Call your name (Gv)", Artist: "澤野弘之、RIN/Gemie", Duration: 259}
	if hit := pickFallbackSong(kuwoSame, gvNoAlbum); hit == nil {
		t.Fatal("源专辑空+时长精确+候选专辑非空子集署名应命中")
	}
	bios := &model.Song{Name: "βios (生命)", Artist: "澤野弘之、小林未郁", Duration: 275}
	biosCands := []model.Song{
		{ID: "qq", Name: "βios", Artist: "澤野弘之、小林未郁", Album: "ギルティクラウン オリジナルサウンドトラック", Duration: 275},
		{ID: "live", Name: "βios (Live)", Artist: "澤野弘之、小林未郁", Duration: 275},
	}
	if hit := pickFallbackSong(biosCands, bios); hit == nil || hit.ID != "qq" {
		t.Fatalf("βios 中文译名括号不应拒真候选: %+v", hit)
	}
	biosGreek := &model.Song{Name: "βίος", Artist: "澤野弘之、小林未郁", Duration: 275}
	if hit := pickFallbackSong(biosCands, biosGreek); hit == nil || hit.ID != "qq" {
		t.Fatalf("βίος 希腊字母应与 βios 对上: %+v", hit)
	}
	bauk := &model.Song{Name: "Bauklotze (积木)()", Artist: "澤野弘之、小林未郁", Duration: 236}
	baukCands := []model.Song{
		{ID: "qq", Name: "Bauklotze", Artist: "澤野弘之,小林未郁", Duration: 236},
		{ID: "bodian", Name: "Bauklotze <vocal:>", Artist: "澤野弘之&小林未郁", Duration: 236},
		{ID: "mix", Name: "Bauklotze (混音版)", Artist: "澤野弘之、小林未郁", Duration: 236},
	}
	if hit := pickFallbackSong(baukCands, bauk); hit == nil {
		t.Fatal("Bauklotze 中文译名括号不应拒真候选")
	}
	if pickFallbackSong(baukCands[2:], bauk) != nil {
		t.Fatal("混音版仍不能补原版")
	}
	vocal := &model.Song{Name: "Call your name (Vocal: mpi & CASG(Caramel Apple Sound Gadget))",
		Artist: "澤野弘之、mpi、CASG", Duration: 268}
	vocalCands := []model.Song{
		{ID: "kuwo", Name: "Call your name <vocal:>", Artist: "澤野弘之&mpi&CASG", Duration: 268},
	}
	if hit := pickFallbackSong(vocalCands, vocal); hit == nil {
		t.Fatal("vocal 署名括号不应拒真候选")
	}
	// captain 2026-12-13 实测 Call your name 播成伴奏：源歌名
	// 无 (Gv)、歌手澤野弘之+RIN/Gemie，波点候选池人声版
	// 「(Gv)」只署澤野弘之、伴奏版同 id 在酷我叫
	// 「<gv> (Instrumental)」到波点被剥成「<gv>」，同专辑
	// 同 259s。旧 versionTag 不解析尖括号，伴奏版标记为空
	// 子集例外命中、人声版反被拒。尖括号标记与圆括号不互认，
	// 两版都不许子集补（等 QQ 全歌手补）。
	plainCall := &model.Song{Name: "Call your name", Artist: "澤野弘之、RIN/Gemie", Duration: 259}
	season3 := "「進撃の巨人」Season3 オリジナルサウンドトラック"
	bodianPool := []model.Song{
		{ID: "75547423", Name: "Call your name (Gv)", Artist: "澤野弘之", Album: season3, Duration: 259},
		{ID: "75547412", Name: "Call your name <gv>", Artist: "澤野弘之", Album: season3, Duration: 259},
	}
	// captain 17:50 实测无 (Gv) 版仍没同版：源歌手含主唱，
	// 圆括号 (Gv) 与尖括号伴奏版同池反而证明圆括号是人声版，
	// 应命中人声版 75547423；只有伴奏版时仍拒（下条）。
	if hit := pickFallbackSong(bodianPool, plainCall); hit == nil || hit.ID != "75547423" {
		t.Fatalf("无标记源应命中 (Gv) 人声版: %+v", hit)
	}
	if hit := pickFallbackSong(bodianPool[:1], plainCall); hit != nil {
		t.Fatalf("无伴奏兄弟版证明时 (Gv) 子集不放行: %+v", hit)
	}
	if hit := pickFallbackSong(bodianPool[1:], plainCall); hit != nil {
		t.Fatalf("只有伴奏版 <gv> 时也不能补: %+v", hit)
	}
	// 源带 (Gv) 时伴奏版 <gv> 标记不互认，仍拒；人声版
	// 标记与源精确一致，伴奏兄弟版同池反而证明人声版就是
	// 源歌那一版，必须命中——captain 2026-12-13 回归：旧
	// 歧义防线把人声版一并误杀，候选池合并后兄弟版必在
	// 池、QQ 接口 500 无全歌手兜底，整首播不了。
	if hit := pickFallbackSong(bodianPool[1:], gvNoAlbum); hit != nil {
		t.Fatalf("<gv> 伴奏不能冒充 (Gv) 人声: %+v", hit)
	}
	if hit := pickFallbackSong(bodianPool[:1], gvNoAlbum); hit == nil {
		t.Fatal("人声版 (Gv) 单独在池子集应命中")
	}
	if hit := pickFallbackSong(bodianPool, gvNoAlbum); hit == nil || hit.ID != "75547423" {
		t.Fatalf("人声版 (Gv) 与伴奏兄弟版同池应命中人声版: %+v", hit)
	}
	// 同标记兄弟版（同名同专辑同时长同 (Gv) 标记、标题写法
	// 不同）才真分不清，子集歧义仍不补。
	sameTagPool := []model.Song{
		{ID: "vocal", Name: "Call your name (Gv)", Artist: "澤野弘之", Album: season3, Duration: 259},
		{ID: "twin", Name: "Call your name（Gv）", Artist: "澤野弘之", Album: season3, Duration: 259},
	}
	if hit := pickFallbackSong(sameTagPool, gvNoAlbum); hit != nil {
		t.Fatalf("同标记兄弟版同池子集歧义不补: %+v", hit)
	}
	// 全歌手候选在池时优先于子集候选（歌手齐全证明人声）。
	fullVsSubset := []model.Song{
		{ID: "subset", Name: "Call your name", Artist: "澤野弘之", Album: season3, Duration: 259},
		{ID: "full", Name: "Call your name (Gv)", Artist: "澤野弘之、R!N/Gemie", Album: season3, Duration: 259},
	}
	if hit := pickFallbackSong(fullVsSubset, plainCall); hit == nil || hit.ID != "full" {
		t.Fatalf("全歌手候选应优先子集候选: %+v", hit)
	}
	// captain 实测《Angel》尹美莱也失败：QQ 真候选歌手齐全
	// （尹美莱、Tiger JK、Bizzy 255s）匹配能过，失败在取链层，
	// 错误提示必须标明哪个平台（见 TestClassifyPlatformFail）。
	angel := &model.Song{Name: "Angel", Artist: "尹美莱、Tiger JK、Bizzy", Duration: 255}
	angelCands := []model.Song{
		{ID: "qq", Name: "ANGEL", Artist: "尹美莱、Tiger JK、Bizzy", Album: "Angel", Duration: 255},
		{ID: "kuwo", Name: "ANGEL", Artist: "윤미래&Tiger JK&비지", Album: "Angel", Duration: 255},
	}
	if hit := pickFallbackSong(angelCands, angel); hit == nil || hit.ID != "qq" {
		t.Fatalf("Angel QQ 真候选应命中: %+v", hit)
	}
	// knight 日志 2026-12-13 15:03 Angel 失败真因：14:12 能播
	// 靠酷我韩文名旧任一对上，14:43 双向严格部署后韩文段
	// （윤미래/비지）对不上中文段被拒，QQ 登录态搜全串只回
	// 3 候选无真候选。韩文别名归一后酷我真候选应命中；
	// 搜索关键词逐级放宽扩大召回，严格匹配不变。
	if hit := pickFallbackSong(angelCands[1:], angel); hit == nil || hit.ID != "kuwo" {
		t.Fatalf("Angel 酷我韩文名真候选应命中: %+v", hit)
	}
	// 2026-12-13 审计抽样 50 首多语种热门（酷狗署名为源，
	// QQ/酷我/波点匿名探）：韩文原名/日文译名/繁简异体/
	// 变音符号真候选同名同时长被严格匹配拒，同类误拒。
	aliasCases := []struct {
		name, src, cand string
		dur             int
	}{
		{"Through the Night", "IU", "아이유", 253},
		{"Palette", "IU、G-DRAGON", "아이유&G-DRAGON", 217},
		{"Stay With Me", "CHANYEOL、PUNCH", "CHANYEOL&펀치", 192},
		{"Everytime", "CHEN、PUNCH", "첸&펀치", 189},
		{"Some", "脸红的思春期", "볼빨간사춘기", 183},
		{"instagram", "DEAN", "딘", 255},
		{"M", "浜崎あゆみ", "滨崎步", 268},
		{"First Love", "宇多田ヒカル", "宇多田光", 257},
		{"マリーゴールド", "あいみょん", "爱缪", 308},
		{"死ぬのがいいわ", "藤井風", "藤井风", 185},
		{"Lemon", "米津玄師", "米津玄师", 255},
		{"Planetarium", "大塚愛", "大塚爱", 312},
		{"TiK ToK", "ke$ha", "Kê$hĀ", 219},
		{"TiK ToK", "ke$ha", "Kesha", 219},
		{"Empire State of Mind", "JAŸ-Z、Alicia Keys", "JAY-Z;Alicia Keys", 276},
		{"On The Ground", "ROSÉ", "ROSE", 168},
		{"Halo", "Beyoncé", "Beyonce", 261},
		{"High Hopes", "Panic! At the Disco", "Panic At The Disco", 192},
		{"Praise The Lord", "A$AP Rocky、Skepta", "ASAP Rocky&Skepta", 205},
		{"Good Day", "李知恩", "아이유", 236},
		{"Stay With Me", "灿烈、Punch", "CHANYEOL&펀치", 192},
		{"Eyes, Nose, Lips", "太阳", "TAEYANG", 232},
		{"Crooked", "权志龙", "G-DRAGON", 223},
		{"Gangnam Style", "鸟叔", "PSY", 219},
		{"Dynamite", "防弹少年团", "BTS", 199},
		{"Blue Bird", "生物股长", "いきものがかり", 214},
	}
	for _, c := range aliasCases {
		src := &model.Song{Name: c.name, Artist: c.src, Duration: c.dur}
		cand := []model.Song{{ID: "x", Name: c.name, Artist: c.cand, Duration: c.dur}}
		if pickFallbackSong(cand, src) == nil {
			t.Fatalf("别名误拒未修 %s: 源 %q 候选 %q", c.name, c.src, c.cand)
		}
	}
	// 别名归一不放翻唱：同名不同人仍拒。
	if artistMatch("IU", "아이유翻唱团") && artistMatch("邓紫棋", "张新航") {
		t.Fatal("无关歌手不应匹配")
	}
	if pickFallbackSong([]model.Song{{ID: "c", Name: "Through the Night", Artist: "Jay Breeze", Duration: 253}},
		&model.Song{Name: "Through the Night", Artist: "IU", Duration: 253}) != nil {
		t.Fatal("翻唱候选仍不能补")
	}
	kws := fallbackKeywords(angel)
	if len(kws) != 3 || kws[0] != "Angel 尹美莱、Tiger JK、Bizzy" || kws[1] != "Angel 尹美莱" || kws[2] != "Angel" {
		t.Fatalf("补播关键词应逐级放宽: %v", kws)
	}
}

func TestClassifyPlatformFail(t *testing.T) {
	// captain 定：取链失败提示说明重登录哪个平台，不笼统重登录。
	cases := []struct {
		platform string
		err      error
		want     string
	}{
		{"qq", errString("status 403"), "QQ音乐接口无响应"},
		{"soda", errString("soda me api error: status_code=1000006 ERR_REQUEST_FORBIDDEN"), "汽水登录可能已失效，请在登录页重登录汽水"},
		{"bodian", errString("code=20018 没有解锁付费歌曲"), "波点无版权或账号权益不足"},
		{"netease", errString("http post failed: status 502"), "网易云接口无响应"},
		{"kuwo", errString("something else"), "酷我取链失败"},
	}
	for _, c := range cases {
		if got := classifyPlatformFail(c.platform, c.err); got != c.want {
			t.Fatalf("%s: got %q want %q", c.platform, got, c.want)
		}
	}
	if got := kugouFailText(errString("音质 hires 取链失败，逐档降级与回退 auto 仍失败")); got != "酷狗无版权或取链失败" {
		t.Fatalf("酷狗无证据不断言登录失效: %q", got)
	}
	if got := kugouFailText(errString("尚未登录酷狗，请先扫码登录")); !strings.Contains(got, "扫码") {
		t.Fatalf("酷狗未登录应标明扫码酷狗: %q", got)
	}
}

type errString string

func (e errString) Error() string { return string(e) }

func TestPlatformCredentialsEncrypted(t *testing.T) {
	srv := newTestServer(t, "")
	if err := srv.creds.SavePlatform("netease", "MUSIC_U=secret-value"); err != nil {
		t.Fatal(err)
	}
	got, err := srv.creds.LoadPlatform("netease")
	if err != nil || got != "MUSIC_U=secret-value" {
		t.Fatalf("平台凭据往返失败: %q %v", got, err)
	}
	if srv.platformCookie("qq") != "" {
		t.Fatal("未登录平台应为空")
	}
	_ = srv.creds.ClearPlatform("netease")
	if srv.platformCookie("netease") != "" {
		t.Fatal("退出后应清除")
	}
}

func TestPlatformValidation(t *testing.T) {
	for _, p := range []string{"netease", "qq", "soda", "bilibili", "bodian"} {
		if !isQRPlatform(p) || !isSupportedPlatform(p) {
			t.Fatalf("%s 应支持扫码且已接通", p)
		}
		if _, ok := newQRClient(p); !ok {
			t.Fatalf("%s 应有扫码客户端", p)
		}
	}
	for _, p := range []string{"kuwo"} {
		if isQRPlatform(p) || !isSupportedPlatform(p) {
			t.Fatalf("%s 不应支持扫码", p)
		}
		if _, ok := newQRClient(p); ok {
			t.Fatalf("%s 不应有扫码客户端", p)
		}
	}
	// 波点走私有接口扫码+补播（captain 定），有补播客户端。
	if _, ok := newFallbackClient("bodian", "uid=1; token=t"); !ok {
		t.Fatal("波点应有补播客户端")
	}
	for _, p := range []string{"kugou", "", "../etc"} {
		if isQRPlatform(p) || isSupportedPlatform(p) {
			t.Fatalf("%s 不应算已接通平台", p)
		}
		if _, ok := newFallbackClient(p, "x"); ok {
			t.Fatalf("%s 不应有补播客户端", p)
		}
	}
	// Apple/Spotify 官方接入：登录可存，但无扫码、无补播客户端。
	for _, p := range []string{"spotify", "apple"} {
		if !isSupportedPlatform(p) || isQRPlatform(p) {
			t.Fatalf("%s 应为官方接入平台（可登录、不可扫码）", p)
		}
		if _, ok := newFallbackClient(p, "x"); ok {
			t.Fatalf("%s 不应有补播客户端", p)
		}
	}
	want := []string{"netease", "qq", "soda", "bilibili", "kuwo", "bodian"}
	if strings.Join(fallbackOrder, ",") != strings.Join(want, ",") {
		t.Fatalf("补播顺序应为 %v，得到 %v", want, fallbackOrder)
	}
	for _, p := range fallbackOrder {
		if _, ok := newFallbackClient(p, "cookie"); !ok {
			t.Fatalf("%s 应有补播客户端", p)
		}
	}
}

func TestValidateKuwoCookie(t *testing.T) {
	valid := []string{
		"kw_token=abc123; other=x",
		"uid=12345; kw_token=abc",
		"userid=12345",
		"user_id=12345; session=y",
		"KW_TOKEN=abc",
	}
	for _, c := range valid {
		if !validateKuwoCookie(c) {
			t.Fatalf("应合法: %q", c)
		}
	}
	invalid := []string{
		"", "   ", "foo=bar; baz=qux", "kw_token=", "kw_token=; uid=",
		"kw_token", strings.Repeat("a", 16385),
	}
	for _, c := range invalid {
		if validateKuwoCookie(c) {
			t.Fatalf("应不合法: %q", c)
		}
	}
}

// platformReq 调一个平台 handler，返回状态码和原始响应体。
func platformReq(t *testing.T, handler http.HandlerFunc, method, path string, body any) (int, string) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	rec := httptest.NewRecorder()
	handler(rec, req)
	return rec.Code, rec.Body.String()
}

func TestHandlePlatformsAllPlatforms(t *testing.T) {
	srv := newTestServer(t, "")
	code, raw := platformReq(t, srv.handlePlatforms, http.MethodGet, "/api/platforms", nil)
	if code != http.StatusOK {
		t.Fatalf("应 200，得到 %d: %s", code, raw)
	}
	var envelope struct {
		Data map[string]struct {
			LoggedIn  bool `json:"logged_in"`
			Supported bool `json:"supported"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"kugou", "netease", "qq", "soda", "bilibili", "kuwo", "bodian"} {
		st, ok := envelope.Data[p]
		if !ok || !st.Supported {
			t.Fatalf("%s 应在列表里且 supported=true: %+v", p, envelope.Data)
		}
	}
}

func TestBodianScanLoginNotCookie(t *testing.T) {
	srv := newTestServer(t, "")
	// 波点扫码登录：QR 门禁应放行（不实际联网生成）。
	rec := httptest.NewRecorder()
	if !platformGate(rec, "bodian", true) {
		t.Fatalf("波点扫码门禁应放行: %s", rec.Body.String())
	}
	// 波点不走 Cookie 导入，应 400 且不保存。
	code, raw := platformReq(t, srv.handlePlatformCookie, http.MethodPost,
		"/api/platforms/cookie", map[string]string{"platform": "bodian", "cookie": "uid=1; token=secret"})
	if code != http.StatusBadRequest || srv.platformCookie("bodian") != "" {
		t.Fatalf("波点 Cookie 导入应 400 且不保存，得到 %d: %s", code, raw)
	}
	if strings.Contains(raw, "secret") {
		t.Fatalf("响应绝不能回传 cookie: %s", raw)
	}
	// 酷我扫码应被明确引导去网页登录，未知平台应 400。
	code, raw = platformReq(t, srv.handlePlatformQR, http.MethodPost,
		"/api/platforms/qr", map[string]string{"platform": "kuwo"})
	if code != http.StatusBadRequest || !strings.Contains(raw, "网页登录") {
		t.Fatalf("酷我 QR 应 400 并引导网页登录，得到 %d: %s", code, raw)
	}
	code, _ = platformReq(t, srv.handlePlatformQR, http.MethodPost,
		"/api/platforms/qr", map[string]string{"platform": "spotify"})
	if code != http.StatusBadRequest {
		t.Fatalf("未知平台 QR 应 400，得到 %d", code)
	}
}

func TestHandlePlatformCookieKuwo(t *testing.T) {
	srv := newTestServer(t, "")
	// 不合法 Cookie 不存。
	code, _ := platformReq(t, srv.handlePlatformCookie, http.MethodPost,
		"/api/platforms/cookie", map[string]string{"platform": "kuwo", "cookie": "foo=bar"})
	if code != http.StatusBadRequest || srv.platformCookie("kuwo") != "" {
		t.Fatalf("不合法酷我 Cookie 应 400 且不保存，得到 %d", code)
	}
	// 合法 Cookie 加密保存，响应绝不回传 cookie 值。
	code, raw := platformReq(t, srv.handlePlatformCookie, http.MethodPost,
		"/api/platforms/cookie",
		map[string]string{"platform": "kuwo", "cookie": "kw_token=secret-kuwo-value; uid=42"})
	if code != http.StatusOK {
		t.Fatalf("合法酷我 Cookie 应 200，得到 %d: %s", code, raw)
	}
	if strings.Contains(raw, "secret-kuwo-value") {
		t.Fatalf("响应绝不能回传 cookie: %s", raw)
	}
	if srv.platformCookie("kuwo") == "" {
		t.Fatal("酷我凭据应已保存")
	}
	// 网易云/B站网页登录 Cookie：有登录标记字段才收，没有（如拿
	// 酷我字段冒充）拒；汽水/波点官网只有下载页、无网页登录直接拒。
	for _, tc := range []struct {
		platform, cookie string
		want             int
	}{
		{"netease", "MUSIC_U=secret-netease; __csrf=x", http.StatusOK},
		{"netease", "kw_token=x; uid=1", http.StatusBadRequest},
		{"bilibili", "SESSDATA=secret-bili; bili_jct=x", http.StatusOK},
		{"bilibili", "buvid3=anon-only", http.StatusBadRequest},
		{"soda", "sessionid_ss=secret-soda; sid_tt=x", http.StatusOK},
		{"soda", "sid_guard=anon-only", http.StatusBadRequest},
		{"bodian", "sessionid=secret-bodian", http.StatusBadRequest},
	} {
		code, raw = platformReq(t, srv.handlePlatformCookie, http.MethodPost,
			"/api/platforms/cookie", map[string]string{"platform": tc.platform, "cookie": tc.cookie})
		if code != tc.want {
			t.Fatalf("%s 网页 Cookie 应 %d，得到 %d: %s", tc.platform, tc.want, code, raw)
		}
		if strings.Contains(raw, "secret-") {
			t.Fatalf("响应绝不能回传 cookie: %s", raw)
		}
	}
	// 酷我可退出登录。
	code, _ = platformReq(t, srv.handlePlatformLogout, http.MethodPost,
		"/api/platforms/logout", map[string]string{"platform": "kuwo"})
	if code != http.StatusOK || srv.platformCookie("kuwo") != "" {
		t.Fatalf("酷我退出应清除凭据，得到 %d", code)
	}
}

func TestPlatformQRCheckPayloadSodaSMS(t *testing.T) {
	// 汽水 MFA：scanned + need_sms 必须透传界面字段，
	// encrypt_uid/verify_params 不回传前端。
	res := &model.QRLoginResult{
		Status:  model.QRLoginStatusScanned,
		Message: "QR confirmed, SMS verification required",
		Extra: map[string]string{
			"need_sms": "true", "sms_mode": "sms", "mobile": "138****0000",
			"encrypt_uid": "secret-uid", "verify_params": "secret-params",
		},
	}
	out := platformQRCheckPayload(res, false)
	extra, ok := out["extra"].(map[string]string)
	if !ok || extra["need_sms"] != "true" || extra["mobile"] == "" {
		t.Fatalf("短信验证字段应透传: %+v", out)
	}
	if extra["encrypt_uid"] != "" || extra["verify_params"] != "" {
		t.Fatalf("验证参数不应回传前端: %+v", extra)
	}
	if out["logged_in"] != false {
		t.Fatalf("未验证完不能算已登录: %+v", out)
	}
	// success 却没凭据：不能报成功（前端会关弹窗却没打勾）。
	out = platformQRCheckPayload(&model.QRLoginResult{Status: model.QRLoginStatusSuccess}, false)
	if out["status"] != model.QRLoginStatusFailed {
		t.Fatalf("success 没凭据应降为 failed: %+v", out)
	}
	// 限流标记必须透传：汽水每张码查询次数极少，限流后这张码
	// 作废，前端要靠 rate_limited 停轮询让重新生成（knight
	// 日志 2026-12-13：4 秒轮询第 4 次限流，60 秒后仍限流）。
	out = platformQRCheckPayload(&model.QRLoginResult{
		Status: model.QRLoginStatusScanned,
		Extra:  map[string]string{"rate_limited": "true", "throttled": "true", "cached_status": "true"},
	}, false)
	extra, ok = out["extra"].(map[string]string)
	if !ok || extra["rate_limited"] != "true" || extra["throttled"] != "true" || extra["cached_status"] != "true" {
		t.Fatalf("限流标记应透传: %+v", out)
	}
	// 真成功带凭据照常。
	out = platformQRCheckPayload(&model.QRLoginResult{
		Status: model.QRLoginStatusSuccess, Cookie: "sessionid=x",
	}, true)
	if out["status"] != model.QRLoginStatusSuccess || out["logged_in"] != true {
		t.Fatalf("真成功应保留: %+v", out)
	}
	// 自查 2026-12-13：汽水库把匿名 sid_guard 也算 session，
	// 只带 sid_guard 的 success 是假成功，必须降为 scanned
	// 不打勾；带真 session 字段才算成功。
	out = platformQRCheckPayload(&model.QRLoginResult{
		Source: "soda", Status: model.QRLoginStatusSuccess,
		Cookie: "sid_guard=anon; passport_csrf_token=x",
	}, false)
	if out["status"] != model.QRLoginStatusScanned {
		t.Fatalf("汽水只有 sid_guard 不能算成功: %+v", out)
	}
	if sodaRealSessionCookie("sid_guard=anon") || !sodaRealSessionCookie("sessionid_ss=x") ||
		!sodaRealSessionCookie("sid_tt=x; sid_guard=y") || sodaRealSessionCookie("sessionid=") {
		t.Fatal("汽水真 session 判定不对")
	}
	out = platformQRCheckPayload(&model.QRLoginResult{
		Source: "soda", Status: model.QRLoginStatusSuccess,
		Cookie: "sessionid_ss=x; sid_guard=y",
	}, true)
	if out["status"] != model.QRLoginStatusSuccess {
		t.Fatalf("汽水真 session 应保留成功: %+v", out)
	}
	// 已确认等下发要标 confirmed，前端只对已确认自动补查；
	// 已扫码请确认不能标，否则前端连查烧次数。
	out = platformQRCheckPayload(&model.QRLoginResult{
		Source: "soda", Status: model.QRLoginStatusScanned,
		Message: "已扫码确认，等待登录结果",
	}, false)
	extra, _ = out["extra"].(map[string]string)
	if extra["confirmed"] != "true" {
		t.Fatalf("已确认应标 confirmed: %+v", out)
	}
	out = platformQRCheckPayload(&model.QRLoginResult{
		Source: "soda", Status: model.QRLoginStatusScanned,
		Message: "已扫码，请在手机上确认",
	}, false)
	extra, _ = out["extra"].(map[string]string)
	if extra["confirmed"] == "true" {
		t.Fatalf("未确认不能标 confirmed: %+v", out)
	}
}

func TestQQWXKeyAndCookieValidation(t *testing.T) {
	if !isQQWXQRKey("type=wx&uuid=abc123&state=x") {
		t.Fatal("微信扫码 key 应识别")
	}
	for _, k := range []string{"qrsig=abc", "type=wx", "", "type=qq&uuid=abc"} {
		if isQQWXQRKey(k) {
			t.Fatalf("非微信 key 不应识别: %q", k)
		}
	}
	for _, c := range []string{"qm_keyst=abc; uin=123", "qqmusic_key=abc", "musickey=abc"} {
		if !validateQQCookie(c) {
			t.Fatalf("应合法: %q", c)
		}
	}
	for _, c := range []string{"", "uin=123; skey=abc", "qm_keyst=", "foo=bar"} {
		if validateQQCookie(c) {
			t.Fatalf("应不合法: %q", c)
		}
	}
}

func TestInlineRemoteQRImage(t *testing.T) {
	// QQ 微信扫码回远程图，CSP 拦成坏图；必须内联 data URI。
	jpeg := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(jpeg)
	}))
	defer srv.Close()
	sess := &model.QRLoginSession{ImageURL: srv.URL + "/connect/qrcode/abc"}
	if err := inlineRemoteQRImage(sess); err != nil {
		t.Fatalf("远程图应内联成功: %v", err)
	}
	if !strings.HasPrefix(sess.ImageURL, "data:image/jpeg;base64,") {
		t.Fatalf("应转 data URI: %.40s", sess.ImageURL)
	}
	// data URI 原样不动（QQ 手机扫码/汽水）。
	sess = &model.QRLoginSession{ImageURL: "data:image/png;base64,AAAA"}
	if err := inlineRemoteQRImage(sess); err != nil || sess.ImageURL != "data:image/png;base64,AAAA" {
		t.Fatalf("data URI 不应动: %v %s", err, sess.ImageURL)
	}
	// 非图片/失败要报错，不给前端坏图。
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>download</html>"))
	}))
	defer bad.Close()
	if err := inlineRemoteQRImage(&model.QRLoginSession{ImageURL: bad.URL}); err == nil {
		t.Fatal("非图片应报错")
	}
}

func TestSodaDouyinScanCookie(t *testing.T) {
	// 汽水改抖音扫码：抖音 passport 真 session 收，匿名
	// sid_guard 拒（假打勾防线）。
	if valid, _ := validatePlatformWebCookie("soda", "sessionid=abc; sid_guard=x"); !valid {
		t.Fatal("抖音扫码 session 应收")
	}
	if valid, need := validatePlatformWebCookie("soda", "sid_guard=anon-only"); valid || need == "" {
		t.Fatalf("匿名 sid_guard 应拒绝: valid=%v need=%q", valid, need)
	}
}

// 全平台并行竞速（captain 2026-12-13 定：不要酷狗优先，
// 哪个平台有 VIP 且有版权哪个优先，音质次之）：慢平台排
// 前面也不挡快平台；拿到目标档立刻返回不等多余等待；
// 全失败/超时如实未成功。音质排序细节见
// platform_priority_test.go。
func TestRacePlatformAttempts(t *testing.T) {
	slow := platformAttempt{platform: "netease", run: func() fallbackResult {
		time.Sleep(300 * time.Millisecond)
		return fallbackResult{url: "slow", platform: "netease", quality: "standard", ok: true}
	}}
	fast := platformAttempt{platform: "qq", run: func() fallbackResult {
		return fallbackResult{url: "fast", platform: "qq", quality: "standard", ok: true}
	}}
	start := time.Now()
	r := racePlatformAttempts([]platformAttempt{slow, fast}, "standard", 5*time.Second, time.Second)
	if !r.ok || r.platform != "qq" {
		t.Fatalf("目标档应先成功先播 qq，得到 %+v", r)
	}
	if time.Since(start) > 250*time.Millisecond {
		t.Fatal("拿到目标档不应等慢平台跑完")
	}
	fail := platformAttempt{platform: "qq", run: func() fallbackResult { return fallbackResult{platform: "qq", fail: "x"} }}
	if r := racePlatformAttempts([]platformAttempt{fail, fail}, "high", 5*time.Second, time.Second); r.ok {
		t.Fatal("全失败应未成功")
	}
	hang := platformAttempt{platform: "qq", run: func() fallbackResult {
		time.Sleep(2 * time.Second)
		return fallbackResult{platform: "qq", quality: "high", ok: true}
	}}
	start = time.Now()
	if r := racePlatformAttempts([]platformAttempt{hang}, "high", 100*time.Millisecond, time.Second); r.ok {
		t.Fatal("超时应放弃")
	}
	if time.Since(start) > time.Second {
		t.Fatal("超时应及时放弃不等挂起平台")
	}
}

func TestMergePlatformCookieCoexists(t *testing.T) {
	// 扫码后网页、网页后扫码：另一半字段保留，空字段不删。
	qr := "uin=o12345; qm_keyst=qr-key; p_skey=qr-skey"
	web := "uin=12345; qqmusic_key=web-key; qm_keyst="
	merged := mergePlatformCookie("qq", qr, web)
	f := parseCookieFields(merged)
	if f["qm_keyst"] != "qr-key" || f["qqmusic_key"] != "web-key" || f["p_skey"] != "qr-skey" {
		t.Fatalf("QQ 扫码+网页应共存: %v", f)
	}
	merged2 := mergePlatformCookie("qq", web, qr)
	f2 := parseCookieFields(merged2)
	if f2["qm_keyst"] != "qr-key" || f2["qqmusic_key"] != "web-key" {
		t.Fatalf("QQ 网页+扫码应共存: %v", f2)
	}
	// 网易云/B站/酷我/汽水/波点同理合并保留独有字段。
	for platform, pair := range map[string][2]string{
		"netease":  {"MUSIC_U=qr; __csrf=a", "MUSIC_U=web; NMTID=b"},
		"bilibili": {"SESSDATA=qr; DedeUserID=7; bili_jct=a", "SESSDATA=web; DedeUserID=7; buvid3=b"},
		"kuwo":     {"uid=7; kw_token=a", "uid=7; websid=b"},
		"bodian":   {"uid=7; token=a; dev_id=d", "uid=7; token=b"},
	} {
		m := parseCookieFields(mergePlatformCookie(platform, pair[0], pair[1]))
		if len(m) < 3 {
			t.Fatalf("%s 合并后字段应保留两边: %v", platform, m)
		}
	}
	// 汽水例外：新 session 整组替换旧 session 字段，旧的
	// 过期 sessionid/sid_tt 不能留着继续被接口认（重扫仍
	// 报登录失效）；非 session 字段保留。
	sodaMerged := parseCookieFields(mergePlatformCookie("soda",
		"sessionid=old; sid_tt=old; sid_guard=old; uid=7",
		"sessionid_ss=new; uid=7"))
	if sodaMerged["sessionid"] != "" || sodaMerged["sid_tt"] != "" ||
		sodaMerged["sid_guard"] != "" || sodaMerged["sessionid_ss"] != "new" ||
		sodaMerged["uid"] != "7" {
		t.Fatalf("汽水新 session 应清旧 session 字段: %v", sodaMerged)
	}
	// 换号整串替换，不混旧号字段。
	switched := mergePlatformCookie("bilibili", "SESSDATA=old; DedeUserID=7; bili_jct=a", "SESSDATA=new; DedeUserID=9")
	if parseCookieFields(switched)["bili_jct"] != "" || parseCookieFields(switched)["SESSDATA"] != "new" {
		t.Fatalf("换号应整串替换: %q", switched)
	}
}

func TestSavePlatformCookieMergedPersistsBoth(t *testing.T) {
	srv := newTestServer(t, "")
	if err := srv.savePlatformCookieMerged("netease", "MUSIC_U=qr; __csrf=a"); err != nil {
		t.Fatal(err)
	}
	if err := srv.savePlatformCookieMerged("netease", "MUSIC_U=web; NMTID=b"); err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(srv.platformCookie("netease"))
	if f["MUSIC_U"] != "web" || f["__csrf"] != "a" || f["NMTID"] != "b" {
		t.Fatalf("落盘应合并两边字段: %v", f)
	}
}

func TestPickFallbackAudit100(t *testing.T) {
	// 100 首审计（华语/韩/日/欧美/OST 各 20，QQ/酷我/波点匿名）误拒类：
	cases := []struct {
		src, cand model.Song
		hit       bool
	}{
		// 括号别名标题：源韩文名+英文括号，候选只用英文名
		{model.Song{Name: "사랑을 했다 (LOVE SCENARIO)", Artist: "iKON", Duration: 209},
			model.Song{ID: "x", Name: "LOVE SCENARIO", Artist: "iKON", Duration: 209}, true},
		// 候选括号译名不算异版
		{model.Song{Name: "봄날", Artist: "BTS (防弹少年团)", Duration: 274},
			model.Song{ID: "x", Name: "봄날 (Spring Day)", Artist: "BTS", Duration: 274}, true},
		// 语种标记写法归一；国语版仍与韩语版区分
		{model.Song{Name: "TT (Korean Ver.)", Artist: "TWICE", Duration: 212},
			model.Song{ID: "x", Name: "TT (韩语)", Artist: "TWICE", Duration: 212}, true},
		{model.Song{Name: "TT (Korean Ver.)", Artist: "TWICE", Duration: 212},
			model.Song{ID: "x", Name: "TT (国语)", Artist: "TWICE", Duration: 212}, false},
		// OST 描述括号不是异版
		{model.Song{Name: "Let It Go (Soundtrack Version)", Artist: "Idina Menzel", Duration: 223},
			model.Song{ID: "x", Name: "Let It Go", Artist: "Idina Menzel", Duration: 223}, true},
		{model.Song{Name: "Speechless (Full) (Soundtrack Version)", Artist: "Naomi Scott", Duration: 208},
			model.Song{ID: "x", Name: "Speechless (Full) (From \"Aladdin\"|Soundtrack Version)", Artist: "Naomi Scott", Duration: 208}, true},
		{model.Song{Name: "How Far I'll Go (From \"Moana\"|Soundtrack Version)", Artist: "Auli'i Cravalho", Duration: 163},
			model.Song{ID: "x", Name: "How Far I'll Go", Artist: "Auli'i Cravalho", Duration: 163}, true},
		{model.Song{Name: "Remember Me", Artist: "Natalia LaFourcade、Miguel", Duration: 164},
			model.Song{ID: "x", Name: "Remember Me (Dúo)", Artist: "Miguel、Natalia Lafourcade", Duration: 164}, true},
		{model.Song{Name: "インフェルノ", Artist: "Mrs. GREEN APPLE", Duration: 212},
			model.Song{ID: "x", Name: "インフェルノ (Remastered 2020)", Artist: "Mrs. GREEN APPLE", Duration: 213}, true},
		// QQ 译名歌手
		{model.Song{Name: "unravel", Artist: "TK from 凛として時雨", Duration: 243},
			model.Song{ID: "x", Name: "unravel", Artist: "TK from 凛冽时雨", Duration: 238}, true},
		// 防线不放松：Live/DJ/Explicit/3D环绕仍异版
		{model.Song{Name: "消愁 (Live)", Artist: "毛不易", Duration: 179},
			model.Song{ID: "x", Name: "消愁", Artist: "毛不易", Duration: 179}, false},
		{model.Song{Name: "Senorita (DJ版)", Artist: "Shawn Mendes、Camila Cabello", Duration: 197},
			model.Song{ID: "x", Name: "Senorita", Artist: "Shawn Mendes&Camila Cabello", Duration: 197}, false},
		{model.Song{Name: "STAY (Explicit)", Artist: "The Kid LAROI、Justin Bieber", Duration: 141},
			model.Song{ID: "x", Name: "STAY", Artist: "The Kid LAROI&Justin Bieber", Duration: 141}, false},
		{model.Song{Name: "像我这样的人 (3D环绕版)", Artist: "毛不易", Duration: 167},
			model.Song{ID: "x", Name: "像我这样的人", Artist: "毛不易", Duration: 170}, false},
	}
	for _, c := range cases {
		hit := pickFallbackSong([]model.Song{c.cand}, &c.src) != nil
		if hit != c.hit {
			t.Fatalf("审计100误拒/误放 %q -> %q hit=%v want=%v", c.src.Name, c.cand.Name, hit, c.hit)
		}
	}
}

func TestPickFallbackAudit200(t *testing.T) {
	// 200 首审计（华语老歌/粤语/民谣/摇滚/电音/说唱/古风/
	// 二次元/纯音乐/儿歌各 20，QQ/酷我/波点匿名）误拒类：
	cases := []struct {
		src, cand model.Song
		hit       bool
	}{
		// 软标记括号：副标题/出处/编制/Original Mix，歌手全对上
		// +时长精确相等认同一录音
		{model.Song{Name: "一无所有", Artist: "苍野墨叔", Duration: 226},
			model.Song{ID: "x", Name: "一无所有（我曾经问个不休）", Artist: "苍野墨叔", Duration: 226}, true},
		{model.Song{Name: "Moonlight Sonata", Artist: "Charles Segal、Ludwig van Beethoven", Duration: 319},
			model.Song{ID: "x", Name: "Moonlight Sonata (Beethoven)", Artist: "Charles Segal、Ludwig van Beethoven", Duration: 319}, true},
		{model.Song{Name: "Sunflower", Artist: "Post Malone、Swae Lee", Duration: 158},
			model.Song{ID: "x", Name: "Sunflower (Spider-Man: Into the Spider-Verse)", Artist: "Post Malone&Swae Lee", Duration: 158}, true},
		{model.Song{Name: "春江花月夜 (民乐合奏版)", Artist: "华夏民族乐团", Duration: 628},
			model.Song{ID: "x", Name: "春江花月夜 (民乐合奏)", Artist: "华夏民族乐团", Duration: 628}, true},
		{model.Song{Name: "二泉映月 (二胡版)", Artist: "阿炳", Duration: 373},
			model.Song{ID: "x", Name: "二泉映月", Artist: "阿炳", Duration: 373, Album: "二泉映月 (二胡版)"}, true},
		{model.Song{Name: "Hope (Original Mix)", Artist: "Tobu", Duration: 288},
			model.Song{ID: "x", Name: "Hope", Artist: "Tobu", Duration: 288}, true},
		// 软标记但时长不精确仍拒
		{model.Song{Name: "春江花月夜 (民乐合奏版)", Artist: "华夏民族乐团", Duration: 628},
			model.Song{ID: "x", Name: "春江花月夜 (民乐合奏)", Artist: "华夏民族乐团", Duration: 617}, false},
		// 歌手别名：Yiruma=李闰珉=이루마、初音未来=初音ミク
		{model.Song{Name: "River Flows In You", Artist: "Yiruma", Duration: 218},
			model.Song{ID: "x", Name: "River Flows in You", Artist: "李闰珉", Duration: 218}, true},
		{model.Song{Name: "Kiss The Rain", Artist: "Yiruma、申容财、MIIII、Bigtone", Duration: 284},
			model.Song{ID: "x", Name: "Kiss the Rain", Artist: "이루마&신용재&미&Bigtone", Duration: 284}, true},
		{model.Song{Name: "ヒバナ", Artist: "初音ミク、DECO*27", Duration: 204},
			model.Song{ID: "x", Name: "ヒバナ", Artist: "DECO*27、初音未来", Duration: 204}, true},
		// 反向子集：源只署主唱、候选多署 featuring，时长精确+
		// 候选专辑=歌名才放行；合唱异版时长不精确仍拒
		{model.Song{Name: "Mortals", Artist: "Warriyo", Duration: 228},
			model.Song{ID: "x", Name: "Mortals", Artist: "WarriYo;Laura Brehm", Duration: 228, Album: "Mortals"}, true},
		{model.Song{Name: "往后余生", Artist: "马良", Duration: 195},
			model.Song{ID: "x", Name: "往后余生", Artist: "马良&孙茜茹", Duration: 236, Album: "往后余生"}, false},
		// 防线不放松：硬标记时长精确也拒（Live/Explicit/中英文/
		// DJ/直播现场，Explicit 未经 captain 批准放宽）
		{model.Song{Name: "恋爱循环 (Live)", Artist: "花澤香菜", Duration: 254},
			model.Song{ID: "x", Name: "恋爱循环", Artist: "花澤香菜", Duration: 254}, false},
		{model.Song{Name: "Rap God (Explicit)", Artist: "Eminem", Duration: 363},
			model.Song{ID: "x", Name: "Rap God", Artist: "Eminem", Duration: 363}, false},
		{model.Song{Name: "找朋友", Artist: "儿歌多多", Duration: 64},
			model.Song{ID: "x", Name: "找朋友（中英文版）", Artist: "儿歌多多", Duration: 64}, false},
		{model.Song{Name: "拔萝卜", Artist: "小小优酷", Duration: 255},
			model.Song{ID: "x", Name: "拔萝卜 (DJ长音频)", Artist: "小小优酷", Duration: 255}, false},
		{model.Song{Name: "十年人间 (2021盗墓笔记八一七稻米节直播音乐会现场)", Artist: "李常超（Lao乾妈）", Duration: 266},
			model.Song{ID: "x", Name: "十年人间", Artist: "李常超（Lao乾妈）", Duration: 266}, false},
	}
	for _, c := range cases {
		hit := pickFallbackSong([]model.Song{c.cand}, &c.src) != nil
		if hit != c.hit {
			t.Fatalf("审计200误拒/误放 %q -> %q hit=%v want=%v", c.src.Name, c.cand.Name, hit, c.hit)
		}
	}
}

// captain 2026-12-13 实测酷我补播 Hi-Res 播不了、文案却写
// 酷狗链接太慢：死链竞速胜出后 stream 秒断反复重取。补播
// 链接先探活，403/HTML 不算成功；声称 hires 实际 MP3 字节
// 如实降标（波点实测）。
func TestValidateFallbackURL(t *testing.T) {
	dead := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte("<html>forbidden</html>"))
	}))
	defer dead.Close()
	if _, _, ok := validateFallbackURL(dead.URL+"/song.flac", "hires", 259); ok {
		t.Fatal("403 死链不能算补播成功")
	}
	mp3 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-1023/10360000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(bytes.Repeat([]byte("ID3"), 400))
	}))
	defer mp3.Close()
	ext, q, ok := validateFallbackURL(mp3.URL+"/song", "hires", 259)
	if !ok || ext != "mp3" || q != "high" {
		t.Fatalf("MP3 冒充 hires 应降标 high: ext=%s q=%s ok=%v", ext, q, ok)
	}
	flac := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/flac")
		w.Header().Set("Content-Range", "bytes 0-1023/40000000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(bytes.Repeat([]byte("fLaC"), 300))
	}))
	defer flac.Close()
	ext, q, ok = validateFallbackURL(flac.URL+"/song.flac", "hires", 259)
	if !ok || ext != "flac" || q != "hires" {
		t.Fatalf("真 hires 应保留: ext=%s q=%s ok=%v", ext, q, ok)
	}
}
