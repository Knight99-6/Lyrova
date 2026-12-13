package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// TestClassifyKugouQuality 验证档位分类线与 music-lib 的
// kugouSongQuality 一致：flac+高码率=hires，无损=lossless，
// 320=high，192=higher，128=standard，其余=low；
// 码率缺失时按体积/时长推算。
func TestClassifyKugouQuality(t *testing.T) {
	cases := []struct {
		ext, want string
		bitrate   int
		size      int64
		duration  int
	}{
		{"flac", "hires", 1411000, 0, 0}, // 码率字段>1000 时按 bps 计：1411000bps=1411kbps
		{"flac", "lossless", 999000, 0, 0},  // 999000bps=999kbps，未到 hires 线
		{"flac", "lossless", 800, 0, 0},     // flac 本身就是无损
		{"mp3", "high", 320, 0, 0},
		{"ogg", "higher", 192, 0, 0},
		{"mp3", "standard", 128, 0, 0},
		{"mp3", "low", 64, 0, 0},
		{"mp3", "standard", 0, 3456000, 216}, // 码率缺失：3.456MB/216秒≈128k
		{"mp3", "low", 0, 0, 0},              // 什么都没有，只能算 low
		{"mp3", "lossless", 0, 25 * 1024 * 1024, 200}, // 体积>=20MB 判无损
	}
	for _, c := range cases {
		if got := classifyKugouQuality(c.ext, c.bitrate, c.size, c.duration); got != c.want {
			t.Errorf("classify(%s, bitrate=%d, size=%d, dur=%d) = %s，想要 %s",
				c.ext, c.bitrate, c.size, c.duration, got, c.want)
		}
	}
}

// TestTrackerURLs 验证 tracker 取链地址的 key 公式：
// key=MD5(小写hash+"kgcloudv2")。对照值是 2026-12-11
// 直接 curl trackercdn 实测过的（《晴天》ogg_128_hash）：
// hash d6e0229d1bcd4453981743f6b53f9d75 对应 key
// 58b9ecf6d9bd2f1ac64f765406016471（匿名返回 errcode 20028，
// 说明地址和签名格式被服务端认出来了，只是匿名没权限）。
func TestTrackerURLs(t *testing.T) {
	urls := trackerURLs("D6E0229D1BCD4453981743F6B53F9D75")
	if len(urls) != 3 {
		t.Fatalf("期望 3 个 tracker 地址，得到 %d", len(urls))
	}
	want := "https://trackercdn.kugou.com/i/v2/?cdnBackup=1&behavior=download&pid=1&cmd=21&appid=1001&hash=d6e0229d1bcd4453981743f6b53f9d75&key=58b9ecf6d9bd2f1ac64f765406016471"
	if urls[0] != want {
		t.Fatalf("tracker 地址错误:\n得到 %s\n想要 %s", urls[0], want)
	}
	if md5Hex("d6e0229d1bcd4453981743f6b53f9d75kgcloudv2") != "58b9ecf6d9bd2f1ac64f765406016471" {
		t.Fatalf("MD5 公式与实测 key 对不上")
	}
}

// TestHashesForQuality 验证分档 hash 键表：standard 用
// ogg_128_hash/file_hash/hash，且 file_hash 与主 hash 相同
// 时去重（《晴天》实测：file_hash 就是主 hash）。
func TestHashesForQuality(t *testing.T) {
	song := &model.Song{
		ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7",
		Extra: map[string]string{
			"ogg_128_hash": "D6E0229D1BCD4453981743F6B53F9D75",
			"file_hash":    "B3A52A7A958BF0AED0EBFBA2E9A818B7",
			"hash":         "B3A52A7A958BF0AED0EBFBA2E9A818B7",
			"hq_hash":      "1B56126A8A03924F1DD066259C095CBC",
		},
	}
	got := hashesForQuality(song, "standard")
	want := []string{"d6e0229d1bcd4453981743f6b53f9d75", "b3a52a7a958bf0aed0ebfba2e9a818b7"}
	if len(got) != len(want) {
		t.Fatalf("standard 分档 hash 错误: %v，想要 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("standard 分档 hash 第 %d 位错误: %v，想要 %v", i, got, want)
		}
	}
	// 没有 Extra 的歌（收藏/历史里重建出来的）只能用主 hash。
	bare := &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7"}
	if got := hashesForQuality(bare, "standard"); len(got) != 1 || got[0] != "b3a52a7a958bf0aed0ebfba2e9a818b7" {
		t.Fatalf("无 Extra 的歌分档 hash 错误: %v", got)
	}
	// 未知档位返回空。
	if got := hashesForQuality(song, "nonsense"); len(got) != 0 {
		t.Fatalf("未知档位应返回空，得到 %v", got)
	}
}

// TestValidAudioMagic 验证缓存文件头校验：合法的 flac/ogg/mp3
// 通过，错误页（HTML/JSON 开头）拒绝。
func TestValidAudioMagic(t *testing.T) {
	dir := t.TempDir()
	cases := []struct {
		ext  string
		head []byte
		want bool
	}{
		{"flac", []byte("fLaC\x00\x00\x00\x22"), true},
		{"flac", []byte("<htm"), false},
		{"flac", []byte(`{"er`), false},
		{"ogg", []byte("OggS\x00\x02\x00\x00"), true},
		{"ogg", []byte("fLaC\x00\x00\x00\x22"), false},
		{"mp3", []byte("ID3\x04\x00\x00"), true},
		{"mp3", []byte{0xFF, 0xFB, 0x90, 0x00}, true},
		{"mp3", []byte("<htm"), false},
		{"mp3", []byte{0x00}, false},
	}
	for i, c := range cases {
		p := filepath.Join(dir, "t.bin")
		if err := os.WriteFile(p, c.head, 0o644); err != nil {
			t.Fatal(err)
		}
		if got := validAudioMagic(c.ext, p); got != c.want {
			t.Errorf("case %d ext=%s head=%q: 得到 %v，想要 %v", i, c.ext, c.head, got, c.want)
		}
	}
}

// TestIsVIPEmptyCookie：匿名（无 Cookie）时 VIP 一定是 false，
// 且不触发网络；同时覆盖“false 时重建 client 再探一次”的分支。
func TestIsVIPEmptyCookie(t *testing.T) {
	kg := newKugouClient("")
	v, err := kg.IsVIP()
	if err != nil {
		t.Fatalf("匿名 IsVIP 不应报错: %v", err)
	}
	if v {
		t.Fatalf("匿名不应是 VIP")
	}
	// 第二次应走缓存，同样 false，且缓存 TTL 应是短的 2 分钟
	//（false 不可信），不是 10 分钟。
	v2, err := kg.IsVIP()
	if err != nil || v2 {
		t.Fatalf("第二次 IsVIP 错误: v=%v err=%v", v2, err)
	}
	if kg.vipCacheTTL != 2*time.Minute {
		t.Fatalf("false 的 VIP 缓存 TTL 应为 2 分钟，实际 %v", kg.vipCacheTTL)
	}
}

// TestResolvedCache：已解析链接按 hash+档位缓存，档位不同
// 不串味；空 hash/空链接不缓存。
func TestResolvedCache(t *testing.T) {
	s := &server{}
	s.rememberResolved("kugou", "ABC", "standard", "http://x/128.mp3", "mp3")
	s.rememberResolved("kugou", "ABC", "lossless", "http://x/flac.flac", "flac")
	s.rememberResolved("kugou", "", "standard", "http://x/empty", "mp3")
	if e, ok := s.lookupResolved("kugou", "ABC", "standard"); !ok || e.url != "http://x/128.mp3" || e.ext != "mp3" {
		t.Fatalf("standard 缓存命中失败: %+v %v", e, ok)
	}
	if e, ok := s.lookupResolved("kugou", "ABC", "lossless"); !ok || e.url != "http://x/flac.flac" {
		t.Fatalf("lossless 缓存命中失败: %+v %v", e, ok)
	}
	if _, ok := s.lookupResolved("kugou", "ABC", "high"); ok {
		t.Fatalf("没存过的档位不应命中")
	}
	if _, ok := s.lookupResolved("kugou", "XYZ", "standard"); ok {
		t.Fatalf("没存过的 hash 不应命中")
	}
}
