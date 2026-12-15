package main

import (
	"path/filepath"
	"testing"
	"time"
)

// captain 要播放历史+搜索历史：两样原本就有（侧栏入口+搜索页 chips，
// 存 SQLite），缺清空/单条删除。这里锁住删除与清空行为。
func TestHistoryClearAndSearchHistoryRemove(t *testing.T) {
	st, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()

	if err := st.addHistory(songMeta{Hash: "h1", Name: "歌一", Artist: "歌手"}); err != nil {
		t.Fatal(err)
	}
	items, err := st.listHistory(50)
	if err != nil || len(items) != 1 {
		t.Fatalf("播放历史应有 1 条，得到 %d err=%v", len(items), err)
	}
	if err := st.clearHistory(); err != nil {
		t.Fatal(err)
	}
	items, _ = st.listHistory(50)
	if len(items) != 0 {
		t.Fatalf("清空后播放历史应为 0，得到 %d", len(items))
	}

	for _, q := range []string{"周杰伦", "泽野弘之", "IU"} {
		if err := st.addSearchHistory(q); err != nil {
			t.Fatal(err)
		}
	}
	qs, err := st.listSearchHistory(20)
	if err != nil || len(qs) != 3 {
		t.Fatalf("搜索历史应有 3 条，得到 %v err=%v", qs, err)
	}
	if err := st.removeSearchHistory("泽野弘之"); err != nil {
		t.Fatal(err)
	}
	qs, _ = st.listSearchHistory(20)
	if len(qs) != 2 {
		t.Fatalf("删单条后应剩 2 条，得到 %v", qs)
	}
	for _, q := range qs {
		if q == "泽野弘之" {
			t.Fatal("被删的搜索记录还在")
		}
	}
	if err := st.clearSearchHistory(); err != nil {
		t.Fatal(err)
	}
	qs, _ = st.listSearchHistory(20)
	if len(qs) != 0 {
		t.Fatalf("清空后搜索历史应为 0，得到 %v", qs)
	}
}

// captain 实报：同一首歌网易云歌单能播、播放历史播不了。
// 根因历史/收藏只存 hash 不存 Source/Extra，读出硬编码 kugou，
// 网易云数字 id 被当酷狗 hash 取链必然失败、补播又没找到同版。
// 锁住：非酷狗歌历史/收藏往返保 source+extra；旧表迁移补列。
func TestHistoryFavoritesKeepSourceExtra(t *testing.T) {
	st, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	m := songMeta{Hash: "123456", Name: "再见莫妮卡", Artist: "彭席彦、Franky弗兰奇",
		Duration: 180, Source: "netease", Extra: map[string]string{"song_id": "123456"}}
	if err := st.addHistory(m); err != nil {
		t.Fatal(err)
	}
	if err := st.addFavorite(m); err != nil {
		t.Fatal(err)
	}
	hist, err := st.listHistory(50)
	if err != nil || len(hist) != 1 {
		t.Fatalf("历史应 1 条: %v %v", hist, err)
	}
	if hist[0]["source"] != "netease" {
		t.Fatalf("历史 source 丢了: %v", hist[0])
	}
	if extra, _ := hist[0]["extra"].(map[string]string); extra["song_id"] != "123456" {
		t.Fatalf("历史 extra 丢了: %v", hist[0])
	}
	favs, err := st.listFavorites()
	if err != nil || len(favs) != 1 || favs[0]["source"] != "netease" {
		t.Fatalf("收藏 source 丢了: %v %v", favs, err)
	}
	// 酷狗旧记录无 extra 仍回退 kugou。
	if err := st.addHistory(songMeta{Hash: "ABC", Name: "晴天"}); err != nil {
		t.Fatal(err)
	}
	hist, _ = st.listHistory(50)
	for _, it := range hist {
		if it["hash"] == "ABC" && it["source"] != "kugou" {
			t.Fatalf("旧记录应回退 kugou: %v", it)
		}
	}
}

func TestStoreMigratesOldHistoryTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	st, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	// 模拟旧版表结构：删 extra 列后重开应自动补回且不丢数据。
	if _, err := st.db.Exec(`INSERT INTO history(hash,name,played_at) VALUES('h1','旧歌',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`ALTER TABLE history DROP COLUMN extra`); err != nil {
		t.Skipf("sqlite 不支持 DROP COLUMN: %v", err)
	}
	st.db.Close()
	st2, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st2.db.Close()
	items, err := st2.listHistory(50)
	if err != nil || len(items) != 1 || items[0]["source"] != "kugou" {
		t.Fatalf("迁移后旧历史应保留: %v %v", items, err)
	}
}

// 听歌周报（队列第 1 批）：history 每次播放一行，周报按
// 窗口聚合真实次数；窗口外不算，估算时长按歌曲全长累计。
func TestWeeklyStats(t *testing.T) {
	st, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()

	now := time.Now().Unix()
	since := now - 7*86400
	insert := func(hash, name, artist string, duration int, playedAt int64) {
		t.Helper()
		if _, err := st.db.Exec(
			`INSERT INTO history(hash,name,artist,album,cover,duration,extra,played_at)
			 VALUES(?,?,?,?,?,?,?,?)`,
			hash, name, artist, "专辑", "cover-"+hash, duration, "", playedAt,
		); err != nil {
			t.Fatal(err)
		}
	}
	// 窗口内：歌一 3 次、歌二 1 次（同歌手）、歌三 2 次（另一歌手）。
	insert("h1", "歌一", "歌手甲", 200, now-3600)
	insert("h1", "歌一", "歌手甲", 200, now-7200)
	insert("h1", "歌一", "歌手甲", 200, now-86400)
	insert("h2", "歌二", "歌手甲", 180, now-3600)
	insert("h3", "歌三", "歌手乙", 240, now-3600)
	insert("h3", "歌三", "歌手乙", 240, now-2*86400)
	// 窗口外：不算。
	insert("h1", "歌一", "歌手甲", 200, since-3600)
	insert("h9", "旧歌", "歌手丙", 300, since-86400)

	stats, err := st.weeklyStats(since, 7)
	if err != nil {
		t.Fatal(err)
	}
	if stats["total_plays"] != int64(6) {
		t.Fatalf("总次数应 6，得到 %v", stats["total_plays"])
	}
	if stats["distinct_songs"] != int64(3) || stats["distinct_artists"] != int64(2) {
		t.Fatalf("歌曲/歌手数不对: %v %v", stats["distinct_songs"], stats["distinct_artists"])
	}
	// 估算时长 = 200*3 + 180 + 240*2 = 1260。
	if stats["estimated_seconds"] != int64(1260) {
		t.Fatalf("估算时长应 1260，得到 %v", stats["estimated_seconds"])
	}
	topSongs := stats["top_songs"].([]map[string]any)
	if len(topSongs) != 3 || topSongs[0]["hash"] != "h1" || topSongs[0]["plays"] != int64(3) {
		t.Fatalf("常听歌曲排序不对: %v", topSongs)
	}
	if topSongs[1]["hash"] != "h3" || topSongs[2]["hash"] != "h2" {
		t.Fatalf("常听歌曲次序不对: %v", topSongs)
	}
	topArtists := stats["top_artists"].([]map[string]any)
	if len(topArtists) != 2 || topArtists[0]["artist"] != "歌手甲" ||
		topArtists[0]["plays"] != int64(4) || topArtists[0]["songs"] != int64(2) {
		t.Fatalf("常听歌手不对: %v", topArtists)
	}
	daily := stats["daily"].([]map[string]any)
	dailyTotal := int64(0)
	for _, d := range daily {
		dailyTotal += d["plays"].(int64)
	}
	if dailyTotal != 6 {
		t.Fatalf("每日次数合计应 6，得到 %d (%v)", dailyTotal, daily)
	}

	// 空窗口：全零、空列表不报错。
	empty, err := st.weeklyStats(now+86400, 7)
	if err != nil {
		t.Fatal(err)
	}
	if empty["total_plays"] != int64(0) || len(empty["top_songs"].([]map[string]any)) != 0 {
		t.Fatalf("空窗口应全零: %v", empty)
	}
}
