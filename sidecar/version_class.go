package main

import (
	"strings"

	"github.com/guohuiyuan/music-lib/model"
)

// Live/Remix 补播补救（2026-12-23 captain 抽样：Live/Remix
// 补抽 0/4，其余类别基本全通）。拒因不是平台没有，是版本
// 标记全字符串相等太严：
//   - Spotify 写「Fix You - Live」→ dash:live，国内平台写
//     「Fix You (Live)」→ paren:live、「(Live版)」、「现场版」，
//     四种写法互不对上，整首拒。
//   - 候选 Live 版多在 Live 专辑里，专辑标记又二次拦截：
//     源专辑无 live 字样、候选专辑有，标记不一致再拒一次。
//   - 搜索词带完整后缀「Fix You - Live Coldplay」，国内搜索
//     常只回录音室版，候选池里根本没有 Live 版。
//
// 补救只归一「版本类别+限定词」，不放松防串歌底线：
//   - 类别必须同类（live 对 live、remix 对 remix），录音室版
//     （无标记）永远对不上 Live/Remix，反之亦然。
//   - 限定词（Live Aid / Live On MTV 1994 / Stormzy Remix 的
//     Stormzy）双方都有且不同 → 不同录音，拒；一方没写限定词
//     时要求时长差 ≤3 秒才认（同录音各平台时长差通常 ≤2 秒，
//     不同场次 Live 时长撞进 3 秒的概率低但非零，这是代价）。
//   - 歌手双向全对上、歌名同名、时长 ≤10 秒等原防线不动；
//     Remix 限定词里的人名（Stormzy）允许出现在候选歌手里。

var versionClassKeywords = []struct {
	class string
	keys  []string
}{
	{"instrumental", []string{"instrumental", "karaoke", "伴奏", "纯音乐"}},
	{"acoustic", []string{"acoustic", "unplugged"}},
	{"remix", []string{"remix", "混音"}},
	{"live", []string{"live", "现场", "演唱会", "直播"}},
	{"cover", []string{"cover", "翻唱"}},
	{"dj", []string{"dj"}},
	{"demo", []string{"demo"}},
}

// versionClassOfTag 从 versionTag 结果提取版本类别与限定词。
// 非硬版本标记（语种/副标题/Explicit 等）返回空类别，仍走
// 原全字符串相等防线，不在此放宽。
func versionClassOfTag(tag string) (class, qualifier string) {
	for _, part := range strings.Split(tag, "|") {
		raw := part
		for _, p := range []string{"paren:", "dash:", "angle:"} {
			raw = strings.TrimPrefix(raw, p)
		}
		raw = strings.ToLower(toSimplified(strings.TrimSpace(raw)))
		for _, ck := range versionClassKeywords {
			for _, kw := range ck.keys {
				if strings.Contains(raw, kw) {
					return ck.class, versionQualifier(raw)
				}
			}
		}
		// 无括号裸标记（versionTag 兜底返回的 live/remix 等）
		for _, ck := range versionClassKeywords {
			for _, kw := range ck.keys {
				if raw == kw {
					return ck.class, ""
				}
			}
		}
	}
	return "", ""
}

// versionQualifier 限定词归一：去掉类别词与填充词，剩下的是
// 场次/人名/年份（aid、mtv1994、stormzy、clearchannelstripped2008）。
func versionQualifier(raw string) string {
	s := raw
	for _, w := range []string{
		"live", "现场版", "现场", "演唱会", "直播", "remix", "混音版", "混音",
		"acoustic", "unplugged", "instrumental", "karaoke", "伴奏", "纯音乐",
		"cover", "翻唱", "dj版", "dj", "demo", "version", "ver.", "ver", "版",
		"from", "on", "at", "the", "feat.", "feat", "with", "featuring",
	} {
		s = strings.ReplaceAll(s, w, " ")
	}
	return normalizeAlbum(s)
}

// effectiveVersionTag 歌名标记为空时看专辑标记：候选歌名干净
// 但在 Live 专辑里，音频就是现场版（与 albumVersionTag 同理）；
// 源歌同理。歌名已有标记时以歌名为准，专辑标记不再二次拦截
// （Live 版在 Live 专辑里是常态，旧逻辑因此整类误拒）。
func effectiveVersionTag(s *model.Song) string {
	if t := versionTag(s.Name); t != "" {
		return t
	}
	if at := albumVersionTag(s.Album); at != "" {
		return at
	}
	return ""
}

// versionTagsCompatible 版本标记是否认同一录音。
// 返回 ok 与时长差上限（秒）：全字符串相等沿用 10 秒；类别
// 归一命中（写法不同）收紧到 5 秒；一方缺限定词再收紧 3 秒。
// 时长未知时类别归一不放行（无从核对是不是同一场次）。
func versionTagsCompatible(song, cand *model.Song) (bool, int) {
	wantTag, candTag := effectiveVersionTag(song), effectiveVersionTag(cand)
	if wantTag == candTag {
		// 歌名标记相等但专辑类别冲突（如歌名 Live、专辑 Remix）
		// 仍拒；专辑无标记或同类不拦。
		if albumClassConflict(song, cand) {
			return false, 0
		}
		return true, 10
	}
	wantClass, wantQual := versionClassOfTag(wantTag)
	candClass, candQual := versionClassOfTag(candTag)
	if wantClass == "" || wantClass != candClass {
		return false, 0
	}
	if albumClassConflict(song, cand) {
		return false, 0
	}
	if song.Duration <= 0 || cand.Duration <= 0 {
		return false, 0
	}
	diff := song.Duration - cand.Duration
	if diff < 0 {
		diff = -diff
	}
	if wantQual != "" && candQual != "" {
		if wantQual != candQual && !strings.Contains(wantQual, candQual) && !strings.Contains(candQual, wantQual) {
			return false, 0
		}
		if diff > 5 {
			return false, 0
		}
		return true, 5
	}
	if diff > 3 {
		return false, 0
	}
	return true, 3
}

// albumClassConflict 专辑版本类别与对方歌名类别冲突才拦：
// 候选歌名 Live、专辑却是 Remix 专辑，音频对不上。专辑同类
// 或无标记不拦（旧逻辑专辑标记必须全等，Live 版在 Live
// 专辑、源在单曲专辑就整首误拒）。
func albumClassConflict(song, cand *model.Song) bool {
	songClass, _ := versionClassOfTag(effectiveVersionTag(song))
	candClass, _ := versionClassOfTag(effectiveVersionTag(cand))
	for _, pair := range [][2]string{
		{albumVersionTag(song.Album), candClass},
		{albumVersionTag(cand.Album), songClass},
	} {
		if pair[0] == "" || pair[1] == "" {
			continue
		}
		ac, _ := versionClassOfTag(pair[0])
		if ac != "" && ac != pair[1] {
			return true
		}
	}
	return false
}

// remixQualifierArtistOK Remix 限定词人名允许进候选歌手：
// 源「Shape of You - Stormzy Remix」只署 Ed Sheeran，候选
// 署「Ed Sheeran & Stormzy」是同一版不是合唱异版。要求源
// 歌手全在候选里、多出的每段都出现在源歌名里、时长差 ≤3 秒。
func remixQualifierArtistOK(song, cand *model.Song) bool {
	class, qual := versionClassOfTag(effectiveVersionTag(song))
	if class != "remix" || qual == "" {
		return false
	}
	if song.Duration <= 0 || cand.Duration <= 0 {
		return false
	}
	diff := song.Duration - cand.Duration
	if diff < 0 {
		diff = -diff
	}
	if diff > 3 {
		return false
	}
	wp, cp := artistParts(song.Artist), artistParts(cand.Artist)
	if len(wp) == 0 || len(cp) <= len(wp) {
		return false
	}
	title := normalizeAlbum(song.Name)
	for _, w := range wp {
		ok := false
		for _, c := range cp {
			if artistPartMatch(w, c) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	for _, c := range cp {
		matched := false
		for _, w := range wp {
			if artistPartMatch(w, c) {
				matched = true
				break
			}
		}
		if !matched && !strings.Contains(title, normalizeAlbum(c)) {
			return false
		}
	}
	return true
}

// versionSearchKeywords 版本歌的搜索词变体：完整后缀搜不到
// 候选时，补「主标题+Live/现场版/Remix+歌手」与去后缀主标题，
// 让候选池里真有同版。非版本歌返回空，不增加搜索轮次。
func versionSearchKeywords(song *model.Song) []string {
	class, qual := versionClassOfTag(effectiveVersionTag(song))
	if class == "" {
		return nil
	}
	main := song.Name
	if i := strings.IndexAny(main, "(（【[<＜"); i > 0 {
		main = strings.TrimSpace(main[:i])
	}
	if i := strings.Index(main, " - "); i > 0 {
		main = strings.TrimSpace(main[:i])
	}
	artist := strings.TrimSpace(song.Artist)
	var out []string
	switch class {
	case "live":
		out = append(out, main+" Live "+artist, main+" 现场版 "+artist)
	case "remix":
		if qual != "" {
			out = append(out, main+" "+qual+" Remix "+artist)
		}
		out = append(out, main+" Remix "+artist, main+" 混音版 "+artist)
	case "acoustic":
		out = append(out, main+" Acoustic "+artist)
	case "instrumental":
		out = append(out, main+" 伴奏 "+artist)
	default:
		out = append(out, main+" "+class+" "+artist)
	}
	out = append(out, main+" "+artist)
	return out
}
