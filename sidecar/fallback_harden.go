package main

// 补播预防性加固（captain 2026-12-13：新艺名别名、平台改
// 接口、风控、权益变化都可能再出问题，想办法治但别搞坏现有
// 功能）。四件套，全部只在原严格防线之外加，不放松任何
// 现有匹配规则：
//
//  1. 别名自动学习：候选与源歌同名、同专辑（归一精确相等）、
//     时长差 ≤1s、版本标记一致、无硬异版标记、歌手段数相等
//     且除一段外全部对上（多歌手时有锚点段对上；单歌手时
//     歌名归一也要精确相等）时，唯一对不上的那段认定为同一人
//     的不同署名，学下来落盘。池里有同名同专辑同时长的兄弟版
//     （伴奏版嫌疑）或出现第二组不同别名时不学，宁可不补。
//  2. 接口熔断：平台连续瞬时失败（5xx/超时/空响应，风控
//     429/412 双倍计）累计到阈值后熔断 45 秒，期间新补播
//     直接跳过该平台（其他平台竞速不受影响），到期放一个
//     探针试探，成功关闭、失败再熔断。只拦新尝试，不中断
//     在途请求；登录失效/无版权不计数。
//  3. 风控退避：搜索/取链瞬时失败重试一次，风控类
//     （429/412）退避更久，不顶着风控连打。
//  4. 权益降级记忆：同一首歌在某平台某档权益失败/探活死链
//     后，30 分钟内重播直接从已知能播的档位起取、跳过已知
//     死链组合，省掉逐档撞墙的时间。只记同一首歌+同一平台，
//     不影响其他歌的档位。

import (
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/guohuiyuan/music-lib/model"
)

// fallbackSleep 退避等待注入点（测试置零免慢）。
var fallbackSleep = time.Sleep

// ---------- 1. 别名自动学习 ----------

type learnedAliasStore struct {
	mu   sync.Mutex
	path string
	// pairs 归一歌手段 -> 对方归一歌手段（双向各存一份）。
	pairs map[string]string
}

var learnedAliases = &learnedAliasStore{pairs: map[string]string{}}

const learnedAliasCap = 500

// initLearnedAliases 启动时从数据目录载入已学别名；文件不
// 存在/损坏不报错（学不到就回到静态别名表，不影响播放）。
func initLearnedAliases(dataDir string) {
	learnedAliases.mu.Lock()
	defer learnedAliases.mu.Unlock()
	learnedAliases.path = filepath.Join(dataDir, "artist-alias-learned.json")
	learnedAliases.pairs = map[string]string{}
	raw, err := os.ReadFile(learnedAliases.path)
	if err != nil {
		return
	}
	var pairs map[string]string
	if json.Unmarshal(raw, &pairs) != nil {
		return
	}
	for k, v := range pairs {
		if validLearnedPart(k) && validLearnedPart(v) && k != v &&
			len(learnedAliases.pairs) < learnedAliasCap*2 {
			learnedAliases.pairs[k] = v
		}
	}
	if len(learnedAliases.pairs) > 0 {
		log.Printf("[sidecar] 已载入自动学习歌手别名 %d 条", len(learnedAliases.pairs)/2)
	}
}

func validLearnedPart(p string) bool {
	n := utf8.RuneCountInString(p)
	if n < 2 || n > 40 {
		return false
	}
	switch p {
	case "群星", "未知", "未知歌手", "variousartists", "unknown", "佚名":
		return false
	}
	return true
}

// learnedAliasMatch 两段归一后是已学别名对。
func learnedAliasMatch(na, nb string) bool {
	if na == "" || nb == "" || na == nb {
		return false
	}
	learnedAliases.mu.Lock()
	defer learnedAliases.mu.Unlock()
	return learnedAliases.pairs[na] == nb || learnedAliases.pairs[nb] == na
}

// learnArtistAlias 记录一对别名并落盘（原子写）。已学/超限
// 返回 false。
func learnArtistAlias(a, b string) bool {
	na := normalizeArtistPart(a)
	nb := normalizeArtistPart(b)
	if na == "" || nb == "" || na == nb ||
		!validLearnedPart(na) || !validLearnedPart(nb) {
		return false
	}
	learnedAliases.mu.Lock()
	defer learnedAliases.mu.Unlock()
	if learnedAliases.pairs[na] == nb {
		return false
	}
	if len(learnedAliases.pairs) >= learnedAliasCap*2 {
		return false
	}
	learnedAliases.pairs[na] = nb
	learnedAliases.pairs[nb] = na
	if learnedAliases.path != "" {
		if raw, err := json.Marshal(learnedAliases.pairs); err == nil {
			tmp := learnedAliases.path + ".tmp"
			if os.WriteFile(tmp, raw, 0o600) == nil {
				_ = os.Rename(tmp, learnedAliases.path)
			}
		}
	}
	log.Printf("[sidecar] 自动学习歌手别名 %q = %q（同专辑同时长安全条件）", a, b)
	return true
}

// unmatchedArtistParts 源/候选歌手段逐段对上后，返回各自
// 对不上的段。段数不等直接返回 ok=false。
func unmatchedArtistParts(want, cand string) (wantOnly, candOnly []string, ok bool) {
	wp, cp := artistParts(want), artistParts(cand)
	if len(wp) == 0 || len(wp) != len(cp) {
		return nil, nil, false
	}
	used := make([]bool, len(cp))
	for _, w := range wp {
		matched := false
		for i, c := range cp {
			if !used[i] && artistPartMatch(w, c) {
				used[i] = true
				matched = true
				break
			}
		}
		if !matched {
			wantOnly = append(wantOnly, w)
		}
	}
	for i, c := range cp {
		if !used[i] {
			candOnly = append(candOnly, c)
		}
	}
	return wantOnly, candOnly, true
}

// learnAliasFromPool 严格匹配全军覆没时，在候选池里找满足
// 安全条件的唯一别名对并学习。条件（缺一不学）：
//   - 源专辑非空且与候选专辑归一精确相等，双方专辑无版本标记
//   - 时长都已知且差 ≤1s；歌名匹配且版本标记一致、无硬异版标记
//   - 歌手段数相等、恰一段对不上（其余段是锚点）；单歌手时
//     歌名归一必须精确相等
//   - 池里没有同名同专辑同时长（差 ≤2s）的兄弟版（伴奏嫌疑）
//   - 全部合格候选只指向同一组别名对
func learnAliasFromPool(pool []model.Song, song *model.Song) bool {
	album := normalizeAlbum(song.Album)
	if album == "" || song.Duration <= 0 || albumVersionTag(song.Album) != "" ||
		hardVersionTag(song.Name) {
		return false
	}
	type pair struct{ a, b string }
	var found *pair
	for i := range pool {
		c := &pool[i]
		if c.Duration <= 0 || normalizeAlbum(c.Album) != album ||
			albumVersionTag(c.Album) != "" || hardVersionTag(c.Name) ||
			!titlesMatch(c.Name, song.Name) ||
			versionTag(c.Name) != versionTag(song.Name) {
			continue
		}
		if d := c.Duration - song.Duration; d < -1 || d > 1 {
			continue
		}
		wantOnly, candOnly, ok := unmatchedArtistParts(song.Artist, c.Artist)
		if !ok || len(wantOnly) != 1 || len(candOnly) != 1 {
			continue
		}
		if len(artistParts(song.Artist)) == 1 &&
			normalizeSongTitle(c.Name) != normalizeSongTitle(song.Name) {
			continue
		}
		// 兄弟版歧义：同名同专辑同时长还有另一版（标题或
		// 歌手段数不同），分不清人声/伴奏，不学。
		ambiguous := false
		for j := range pool {
			o := &pool[j]
			if o.ID == c.ID || o.Duration <= 0 ||
				normalizeAlbum(o.Album) != album ||
				normalizeSongTitle(o.Name) != normalizeSongTitle(c.Name) {
				continue
			}
			if d := o.Duration - c.Duration; d < -2 || d > 2 {
				continue
			}
			if o.Name != c.Name ||
				len(artistParts(o.Artist)) != len(artistParts(c.Artist)) {
				ambiguous = true
				break
			}
		}
		if ambiguous {
			continue
		}
		p := pair{wantOnly[0], candOnly[0]}
		if found != nil &&
			normalizeArtistPart(found.a)+"\x00"+normalizeArtistPart(found.b) !=
				normalizeArtistPart(p.a)+"\x00"+normalizeArtistPart(p.b) {
			return false // 两组不同别名，拿不准不学
		}
		found = &p
	}
	if found == nil {
		return false
	}
	return learnArtistAlias(found.a, found.b)
}

// ---------- 2/3. 熔断 + 风控退避 ----------

type platformBreakerState struct {
	score     int // 连续瞬时失败累计（风控双倍）
	openUntil time.Time
	probing   bool // 半开探针在途
}

var (
	breakerMu     sync.Mutex
	breakerStates = map[string]*platformBreakerState{}
)

const (
	breakerThreshold = 6
	breakerOpenFor   = 45 * time.Second
)

// riskControlErr 风控类错误（429 限流/412 风控拦截）。
func riskControlErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "429") || strings.Contains(msg, "412") ||
		strings.Contains(msg, "rate_limited") || strings.Contains(msg, "风控")
}

// transientErr 值得重试/计入熔断的瞬时错误（搜索与取链共用）。
func transientErr(err error) bool {
	return transientSearchErr(err)
}

// breakerAllow 新补播尝试前问熔断器：熔断中返回 false；
// 到期后只放一个探针，其余仍拦。
func breakerAllow(platform string) bool {
	breakerMu.Lock()
	defer breakerMu.Unlock()
	st := breakerStates[platform]
	if st == nil || st.score < breakerThreshold {
		return true
	}
	if time.Now().Before(st.openUntil) || st.probing {
		return false
	}
	st.probing = true
	return true
}

// breakerRecord 记录一次平台调用结果：成功清零关闭；瞬时
// 失败累计（风控双倍），到阈值熔断；其他错误（登录/权益）
// 不计数也不清零。
func breakerRecord(platform string, err error) {
	breakerMu.Lock()
	defer breakerMu.Unlock()
	st := breakerStates[platform]
	if st == nil {
		st = &platformBreakerState{}
		breakerStates[platform] = st
	}
	if err == nil {
		st.score = 0
		st.probing = false
		st.openUntil = time.Time{}
		return
	}
	if !transientErr(err) {
		st.probing = false
		return
	}
	st.score++
	if riskControlErr(err) {
		st.score++
	}
	st.probing = false
	if st.score >= breakerThreshold {
		st.openUntil = time.Now().Add(breakerOpenFor)
		log.Printf("[sidecar] 补播 %s 接口连续瞬时失败，熔断 %s 退避", platform, breakerOpenFor)
	}
}

// retryBackoff 瞬时失败重试前退避：风控类等更久。
func retryBackoff(err error) time.Duration {
	if riskControlErr(err) {
		return 1500 * time.Millisecond
	}
	return 400 * time.Millisecond
}

// ---------- 4. 权益降级记忆 ----------

type qualityCapEntry struct {
	quality string // 已知能播的最高档（或权益失败档的下一档）
	expires time.Time
}

var (
	qualityCapMu sync.Mutex
	qualityCaps  = map[string]qualityCapEntry{}
	deadLinks    = map[string]time.Time{} // platform|id|quality -> 过期
)

const qualityCapTTL = 30 * time.Minute

func qualityCapKey(platform string, song *model.Song) string {
	return platform + "\x00" + normalizeSongTitle(song.Name) + "\x00" + normalizeArtist(song.Artist)
}

// cappedFallbackQualities 同一首歌在该平台有已知能播档位时，
// 从那档起取，不再逐档撞权益墙；没有记忆时原样。
func cappedFallbackQualities(platform string, song *model.Song, requested string) []string {
	qs := fallbackQualities(requested)
	qualityCapMu.Lock()
	defer qualityCapMu.Unlock()
	e, ok := qualityCaps[qualityCapKey(platform, song)]
	if !ok || time.Now().After(e.expires) {
		return qs
	}
	capIdx := qualityIndex(e.quality)
	if capIdx < 0 {
		return qs
	}
	var out []string
	for _, q := range qs {
		if qualityIndex(q) >= capIdx {
			out = append(out, q)
		}
	}
	if len(out) == 0 {
		return qs
	}
	return out
}

// rememberQualityCap 记已知能播档位（取链成功或权益失败档
// 的下一档）。只降不升：已有更低记忆时不抬高。
func rememberQualityCap(platform string, song *model.Song, quality string) {
	if qualityIndex(quality) < 0 {
		return
	}
	qualityCapMu.Lock()
	defer qualityCapMu.Unlock()
	key := qualityCapKey(platform, song)
	if e, ok := qualityCaps[key]; ok && time.Now().Before(e.expires) &&
		qualityIndex(e.quality) > qualityIndex(quality) {
		quality = e.quality
	}
	qualityCaps[key] = qualityCapEntry{quality: quality, expires: time.Now().Add(qualityCapTTL)}
}

// rightsErr 权益/版权类错误（换低档可能能播）。
func rightsErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, mark := range []string{"20018", "未解锁", "试听", "无版权", "版权", "付费", "vip", "status=3", "status=7", "unavailable"} {
		if strings.Contains(msg, mark) {
			return true
		}
	}
	return false
}

// nextLowerQuality 下一档；已是最低返回空。
func nextLowerQuality(q string) string {
	idx := qualityIndex(normalizeQuality(q))
	if idx < 0 || idx+1 >= len(qualityLadder) {
		return ""
	}
	return qualityLadder[idx+1]
}

func deadLinkKey(platform, id, quality string) string {
	return platform + "\x00" + id + "\x00" + quality
}

func rememberDeadLink(platform, id, quality string) {
	if id == "" {
		return
	}
	qualityCapMu.Lock()
	defer qualityCapMu.Unlock()
	deadLinks[deadLinkKey(platform, id, quality)] = time.Now().Add(10 * time.Minute)
}

func isDeadLink(platform, id, quality string) bool {
	qualityCapMu.Lock()
	defer qualityCapMu.Unlock()
	exp, ok := deadLinks[deadLinkKey(platform, id, quality)]
	return ok && time.Now().Before(exp)
}
