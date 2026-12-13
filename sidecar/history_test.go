package main

import (
	"path/filepath"
	"testing"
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
