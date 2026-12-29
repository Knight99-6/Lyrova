package main

// 歌词按来源平台取（captain 2026-12-13 实测：网易云歌单的
// 《风铃》全屏显示「这首歌没有歌词」、本地歌单从其他平台
// 导入的歌点开也没歌词）。根因：/api/lyric 此前无条件走酷狗
// GetLyrics，网易云/QQ/汽水歌曲的 id 不是酷狗 hash，必然查
// 不到；导入本身没丢字段（Source 存 extra、Extra 全存，读出
// 还原），是歌词链路没按 Source 分流。
//
// 顺序：先按歌曲来源平台直取（带该平台登录 cookie）；直取
// 失败/为空再跨平台搜同版取词（严格匹配与补播同一套
// pickFallbackSongs，防串歌词），酷狗源歌词缺失时同样去
// 其他平台找。B站库版 GetLyrics 恒空，不参与。

import (
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/bilibili"
	"github.com/guohuiyuan/music-lib/kuwo"
	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/soda"
)

// lyricOwnForTest / lyricSearchForTest 测试注入点，生产为 nil。
var lyricOwnForTest func(platform string, song *model.Song) (string, error)
var lyricSearchForTest func(platform, keyword string) ([]model.Song, error)

// lyricCacheBroken 识别旧转换丢行留下的坏缓存：music-lib
// ConvertVerbatimLRC 同起点行全映射成第一行，缓存文本里
// 会出现连续两行连时间戳一模一样（秋原依《错季》推广行
// 连出三行、第一句丢了）。歌词缓存永不过期，不识别重取，
// 修好转换这首歌也永远显示旧坏歌词。正常歌词不会有连
// 时间戳都相同的连续重复行，前端本来也丢重复行。
func lyricCacheBroken(text string) bool {
	prev := ""
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if line == prev && strings.HasPrefix(line, "[") {
			return true
		}
		prev = line
	}
	return false
}

// lyricCacheKey 歌词缓存键按平台隔离：网易云/QQ/酷我 id 都是
// 纯数字会撞键，酷狗保持裸 hash 兼容已有缓存。
func lyricCacheKey(song *model.Song) string {
	if song.Source == "" || song.Source == "kugou" {
		return song.ID
	}
	return song.Source + ":" + song.ID
}

// ownPlatformLyric 按歌曲来源平台直取歌词。波点歌曲 id 就是
// 酷我 rid（补播实证同 id），波点无歌词接口，走酷我取。
func (s *server) ownPlatformLyric(song *model.Song) (string, error) {
	platform := song.Source
	if platform == "" {
		platform = "kugou"
	}
	if lyricOwnForTest != nil {
		return lyricOwnForTest(platform, song)
	}
	switch platform {
	case "kugou":
		cp := *song
		cp.Source = "kugou"
		return s.kg.GetLyrics(&cp)
	case "netease":
		// 自写取词转换，不走库 ConvertVerbatimLRC 同起点丢行
		// （captain 定 QQ/网易云照酷狗做法，见 qq_netease_lyric.go）。
		return neteaseGetLyrics(s.platformCookie("netease"), song)
	case "qq":
		return qqGetLyrics(s.platformCookie("qq"), song)
	case "soda":
		return soda.New(s.platformCookie("soda")).GetLyrics(song)
	case "kuwo":
		return kuwo.New(s.platformCookie("kuwo")).GetLyrics(song)
	case "bilibili":
		return bilibili.New(s.platformCookie("bilibili")).GetLyrics(song)
	case "bodian":
		cp := *song
		cp.Source = "kuwo"
		return kuwo.New(s.platformCookie("kuwo")).GetLyrics(&cp)
	case "spotify":
		// 逐行歌词（免密钥路 spclient）；自备密钥路无歌词接口，
		// 失败跨平台找同版。
		return s.spotifyLyrics(song.ID)
	case "apple":
		// 官方路 TTML 逐字；网页登录路歌词经伴侣窗前端取，
		// sidecar 无凭据，失败跨平台找同版。
		catalogID := ""
		if song.Extra != nil {
			catalogID = song.Extra["catalog_id"]
		}
		if catalogID == "" {
			catalogID = song.ID
		}
		ttml, err := s.appleSyllableLyrics("", catalogID)
		if err != nil {
			return "", err
		}
		return convertTTMLToVerbatimLRC(ttml)
	}
	return "", fmt.Errorf("平台 %s 没有歌词接口", platform)
}

// lyricSearchPlatform 单平台搜同版候选取词：三级关键词合并
// 候选池、严格匹配、合格候选逐个取词（与补播同一防线）。
func (s *server) lyricSearchPlatform(platform string, song *model.Song) (string, error) {
	if platform != "kugou" && !breakerAllow(platform) {
		return "", fmt.Errorf("%s接口无响应", platformDisplayName(platform))
	}
	search := func(keyword string) ([]model.Song, error) {
		if lyricSearchForTest != nil {
			return lyricSearchForTest(platform, keyword)
		}
		if platform == "kugou" {
			return s.kg.Search(keyword)
		}
		client, ok := newFallbackClient(platform, s.platformCookie(platform))
		if !ok {
			return nil, fmt.Errorf("平台 %s 不支持搜索", platform)
		}
		return client.Search(keyword)
	}
	var pool []model.Song
	seenID := map[string]bool{}
	var lastErr error
	for _, kw := range fallbackKeywords(song) {
		songs, err := withTimeout(8*time.Second, func() ([]model.Song, error) {
			return search(kw)
		})
		if platform != "kugou" {
			breakerRecord(platform, err)
		}
		if err != nil {
			lastErr = err
			continue
		}
		for _, c := range songs {
			if c.ID != "" && seenID[c.ID] {
				continue
			}
			seenID[c.ID] = true
			pool = append(pool, c)
		}
		if hits := pickFallbackSongs(pool, song); len(hits) > 0 &&
			artistMatch(song.Artist, hits[0].Artist) &&
			song.Duration > 0 && hits[0].Duration == song.Duration {
			break
		}
	}
	hits := pickFallbackSongs(pool, song)
	if len(hits) == 0 && learnAliasFromPool(pool, song) {
		hits = pickFallbackSongs(pool, song)
	}
	if len(hits) == 0 {
		if lastErr != nil {
			return "", lastErr
		}
		return "", fmt.Errorf("%s没找到同版歌曲", platformDisplayName(platform))
	}
	if len(hits) > 3 {
		hits = hits[:3]
	}
	for _, hit := range hits {
		text, err := withTimeout(8*time.Second, func() (string, error) {
			return s.ownPlatformLyric(hit)
		})
		if err == nil && strings.TrimSpace(text) != "" {
			log.Printf("[sidecar] 歌词跨平台命中 %s %q 歌手=%q 时长=%ds（源 %s %q）",
				platform, hit.Name, hit.Artist, hit.Duration, song.Source, song.Name)
			return text, nil
		}
		lastErr = err
	}
	if lastErr != nil {
		return "", lastErr
	}
	return "", fmt.Errorf("%s同版歌曲没有歌词", platformDisplayName(platform))
}

// crossPlatformLyric 来源平台取不到时并行去其他平台搜同版
// 取词，先成功先返回；全失败返回汇总错误。
func (s *server) crossPlatformLyric(song *model.Song) (string, error) {
	var platforms []string
	if song.Source != "" && song.Source != "kugou" {
		platforms = append(platforms, "kugou")
	}
	for _, name := range fallbackOrder {
		if name == song.Source || name == "bilibili" {
			continue // B站歌词恒空，搜了也白搜
		}
		platforms = append(platforms, name)
	}
	type result struct {
		platform string
		text     string
		err      error
	}
	results := make(chan result, len(platforms))
	for _, name := range platforms {
		go func(name string) {
			text, err := s.lyricSearchPlatform(name, song)
			results <- result{name, text, err}
		}(name)
	}
	var fails []string
	deadline := time.After(15 * time.Second)
	for range platforms {
		select {
		case r := <-results:
			if r.err == nil && strings.TrimSpace(r.text) != "" {
				return r.text, nil
			}
			if r.err != nil {
				fails = append(fails, platformDisplayName(r.platform)+": "+r.err.Error())
			}
		case <-deadline:
			return "", fmt.Errorf("跨平台找歌词超时（%s）", strings.Join(fails, "；"))
		}
	}
	return "", fmt.Errorf("各平台都没找到歌词（%s）", strings.Join(fails, "；"))
}

// lyricForSong 取歌词总入口：来源平台直取优先，失败/为空
// 跨平台严格匹配回退。空歌词不当成功（旧逻辑空文本也进
// 缓存，一首歌从此永远没歌词）。
func (s *server) lyricForSong(song *model.Song) (string, error) {
	text, err := withTimeout(12*time.Second, func() (string, error) {
		return s.ownPlatformLyric(song)
	})
	if err == nil && strings.TrimSpace(text) != "" {
		return text, nil
	}
	if err != nil {
		log.Printf("[sidecar] 歌词来源平台 %s 直取失败 %q: %v，跨平台找同版", song.Source, song.Name, err)
	}
	if strings.TrimSpace(song.Name) == "" {
		if err != nil {
			return "", err
		}
		return "", fmt.Errorf("这首歌没有歌词")
	}
	return s.crossPlatformLyric(song)
}
