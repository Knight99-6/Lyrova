package main

import "testing"

// TestParseKuwoSearchKeepsBitSwitch0：库版过滤 bitSwitch==0
// 把真候选全掐掉（200 首审计酷我命中 102/198、miss 候选
// 平均 2 首），自写解析必须保留。
func TestParseKuwoSearchKeepsBitSwitch0(t *testing.T) {
	body := []byte(`{"abslist":[
		{"MUSICRID":"MUSIC_3212976","SONGNAME":"董小姐","ARTIST":"宋冬野","ALBUM":"安和桥北","DURATION":"313","bitSwitch":0},
		{"MUSICRID":"MUSIC_123","SONGNAME":"海阔天空","ARTIST":"BEYOND","ALBUM":"乐与怒","DURATION":"326","bitSwitch":83968},
		{"MUSICRID":"","SONGNAME":"无ID","ARTIST":"x","ALBUM":"","DURATION":"1","bitSwitch":1}
	]}`)
	songs, err := parseKuwoSearch(body)
	if err != nil {
		t.Fatal(err)
	}
	if len(songs) != 2 || songs[0].ID != "3212976" || songs[0].Duration != 313 {
		t.Fatalf("bitSwitch=0 真候选被过滤或解析错: %+v", songs)
	}
}
