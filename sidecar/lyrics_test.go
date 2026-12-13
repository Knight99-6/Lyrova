package main

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/kugou"
	"github.com/guohuiyuan/music-lib/lyrics"
	"github.com/guohuiyuan/music-lib/model"
)

// TestParseKRCWords 验证 KRC 解码后的文本能解析出逐字时间戳。
// 输入是 DecodeKRCBase64 之后、ParseKRC 之前的明文形式（与线上
// KRC 解码后的格式一致），不依赖网络。
func TestParseKRCWords(t *testing.T) {
	raw := "[language:0]\n" +
		"[0,5000]<0,500,0>你<500,500,0>好<1000,1000,0>啊\n" +
		"[5000,4000]<0,1000,0>世<1000,1000,0>界\n"
	tags, data := lyrics.ParseKRC(raw)
	if tags["language"] != "0" {
		t.Fatalf("language tag 解析失败: %v", tags)
	}
	lines := data["orig"]
	if len(lines) != 2 {
		t.Fatalf("期望 2 行歌词，得到 %d 行", len(lines))
	}
	if len(lines[0].Words) != 3 {
		t.Fatalf("第 1 行期望 3 个逐字时间戳，得到 %d", len(lines[0].Words))
	}
	w := lines[0].Words[1]
	if w.Text != "好" || w.Start.MS != 500 || w.End.MS != 1000 {
		t.Fatalf("逐字时间戳错误: %+v", w)
	}
	// 再验证转 verbatim LRC 后仍保留逐字时间戳（前端就解析这个格式）。
	out := lyrics.ConvertVerbatimLRC(map[string]string{"ti": "测试"}, data, lyrics.DefaultDisplayOrder())
	if !strings.Contains(out, "[00:00.50]") {
		t.Fatalf("verbatim LRC 丢失逐字时间戳:\n%s", out)
	}
}

// TestDecodeRealKRC 用线上真实拉到的 KRC 内容（testdata/krc_b64.txt，
// 《晴天》- 周杰伦，lyrics.kugou.com fmt=krc）验证整条 KRC 解码链：
// base64 → XOR+解压 → ParseKRC → 逐字时间戳 → verbatim LRC。
// 不依赖网络，离线可跑。
func TestDecodeRealKRC(t *testing.T) {
	raw, err := os.ReadFile("testdata/krc_b64.txt")
	if err != nil {
		t.Fatalf("读 KRC 夹具失败: %v", err)
	}
	decoded, err := lyrics.DecodeKRCBase64(strings.TrimSpace(string(raw)))
	if err != nil {
		t.Fatalf("KRC 解码失败: %v", err)
	}
	if !strings.Contains(decoded, "[") {
		t.Fatalf("解码后内容异常: %.100s", decoded)
	}
	tags, data := lyrics.ParseKRC(decoded)
	lines := data["orig"]
	if len(lines) == 0 {
		t.Fatalf("KRC 解析出 0 行")
	}
	wordLines := 0
	totalWords := 0
	for _, ln := range lines {
		if len(ln.Words) > 1 {
			wordLines++
		}
		totalWords += len(ln.Words)
	}
	t.Logf("KRC tags=%v 行数=%d 逐字行=%d 总词数=%d 首行词=%v",
		tags, len(lines), wordLines, totalWords, lines[0].Words)
	if wordLines == 0 {
		t.Fatalf("真实 KRC 没有逐字时间戳")
	}
	verbatim := lyrics.ConvertVerbatimLRC(tags, data, lyrics.DefaultDisplayOrder())
	if strings.Count(verbatim, "[") < 10 {
		t.Fatalf("verbatim LRC 时间戳过少:\n%s", verbatim[:min(400, len(verbatim))])
	}
	// 把一份真实 verbatim LRC 存下来，供前端解析器测试用。
	if err := os.WriteFile("testdata/verbatim_sample.lrc", []byte(verbatim), 0o644); err != nil {
		t.Fatalf("写 verbatim 样例失败: %v", err)
	}
}

func TestQualityLadderOrder(t *testing.T) {
	// 只留真实四档 hires/lossless/high/standard（从高到低）：
	// low 问 128 与 standard 同文件、higher 问 320 会被判定拒绝，
	// 都是假档位，已从菜单去掉。内部判定分支保留，阶梯与
	// ListQualityOptions 只剩四档。
	want := []string{"hires", "lossless", "high", "standard"}
	if len(qualityLadder) != len(want) {
		t.Fatalf("降级阶梯长度错误: %v", qualityLadder)
	}
	for i, q := range want {
		if qualityLadder[i] != q {
			t.Fatalf("降级阶梯第 %d 位应为 %s，实际 %s（完整阶梯 %v）", i, q, qualityLadder[i], qualityLadder)
		}
	}
	known := map[string]bool{}
	for _, opt := range kugou.ListQualityOptions() {
		known[string(opt.Value)] = true
	}
	for _, q := range qualityLadder {
		if !known[q] {
			t.Fatalf("阶梯里的档位 %q 不在 music-lib 的档位表里", q)
		}
	}
	// 对外档位表只剩四档，假档位 low/higher 不再出现。
	opts := (&kugouClient{}).ListQualityOptions()
	if len(opts) != len(want) {
		t.Fatalf("ListQualityOptions 应只剩四档，得到 %v", opts)
	}
	for i, opt := range opts {
		if string(opt.Value) != want[i] {
			t.Fatalf("ListQualityOptions 第 %d 位应为 %s，实际 %s", i, want[i], opt.Value)
		}
	}
	if qualityIndex("hires") >= qualityIndex("lossless") {
		t.Fatalf("hires 应排在 lossless 之前（索引更小）")
	}
}

// TestLiveKugou 是联网实测：匿名搜索 + 取歌词（KRC）+ 取播放链接 + 探测。
// 默认跳过，设置 LYROVA_LIVE_TEST=1 时才跑。
func TestLiveKugou(t *testing.T) {
	if os.Getenv("LYROVA_LIVE_TEST") != "1" {
		t.Skip("未设置 LYROVA_LIVE_TEST=1，跳过联网实测")
	}
	kg := newKugouClient("")
	songs, err := kg.Search("周杰伦")
	if err != nil {
		t.Fatalf("搜索失败: %v", err)
	}
	if len(songs) == 0 {
		t.Fatalf("搜索返回 0 首歌")
	}
	song := songs[0]
	t.Logf("搜到: %s - %s hash=%s duration=%d", song.Name, song.Artist, song.ID, song.Duration)

	resolved, err := withTimeout(30*time.Second, func() (resolvedURL, error) {
		uu, qq, err := kg.ResolveURL(&song, "auto")
		return resolvedURL{url: uu, quality: qq}, err
	})
	if err != nil {
		t.Fatalf("取播放链接失败: %v", err)
	}
	u, q := resolved.url, resolved.quality
	if u == "" {
		t.Fatalf("播放链接为空")
	}
	t.Logf("播放链接档位=%s url_host=%s", q, hostOf(u))

	info, err := probeURL(u, "")
	if err != nil {
		t.Fatalf("播放链接探测失败: %v", err)
	}
	status, _ := info["status"].(int)
	if status != 200 && status != 206 {
		t.Fatalf("探测返回 HTTP %d: %v", status, info)
	}
	t.Logf("探测通过: %+v", info)

	// 歌词用 30 秒上限（music-lib 内部默认超时 2 分钟，对实测太长）。
	lyric, err := withTimeout(30*time.Second, func() (string, error) {
		return kg.GetLyrics(&song)
	})
	if err != nil {
		t.Fatalf("取歌词失败: %v", err)
	}
	if len(lyric) == 0 {
		t.Fatalf("歌词为空")
	}
	// KRC 逐字歌词转成的 verbatim LRC 每行应含多个 [mm:ss.xx] 时间戳。
	lines := strings.Split(lyric, "\n")
	wordTimed := 0
	for _, ln := range lines {
		if strings.Count(ln, "[") >= 2 {
			wordTimed++
		}
	}
	t.Logf("歌词 %d 行，其中逐字时间戳行 %d 行", len(lines), wordTimed)
	if wordTimed == 0 {
		t.Fatalf("歌词没有逐字时间戳（KRC 解码可能失败）:\n%s", lyric[:min(500, len(lyric))])
	}
}

func hostOf(u string) string {
	parts := strings.SplitN(u, "://", 2)
	if len(parts) != 2 {
		return u
	}
	host := strings.SplitN(parts[1], "/", 2)[0]
	return host
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

var _ = model.Song{}
var _ = kugou.New
