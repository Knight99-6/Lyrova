package main

// 搜索通道健康检查 + 自动换备用通道（captain 2026-12-13 问：
// 要不要加个定时检查，通道死了自动换通道）。背景：网易搜索
// 端点被 403 拒、QQ 旧搜索端点全 500 已死、B站缺 buvid 被
// 412，都是通道死了才被 captain 播歌时发现。做法：
//
//  1. 每平台至少两条搜索通道（captain 定都备两条以上）：
//     酷狗 songsearch/mobilecdn、QQ musicu/szu 域名/旧端点、
//     网易 cloudsearch/search-get/库版转发、B站拼 buvid/
//     all-v2/裸 Cookie、酷我自写 https/r.s/库版、汽水
//     pcweb/android/库版、波点 bd-api/酷我端点（id 同号）。
//     各备用通道实探记录见 search_channels.go 文件头。
//  2. 实际补播搜索走健康包装：当前通道瞬时失败（5xx/403/
//     412/超时/空响应）立刻换备用通道搜，备用成功就记住
//     当前通道已切换，后续搜索直接走备用，不再每首先撞死
//     通道。非瞬时错误（登录/权益）不换通道、原样返回，
//     不掩盖真问题。
//  3. 后台定时探活（默认 10 分钟一轮，只探已登录平台、
//     错峰串行、已知热词）：主通道死了提前切备用并记熔断，
//     主通道恢复了切回来。探活成功清熔断，探活不打扰播放
//     （低频、单平台串行、8 秒超时）。
//
// 熔断（fallback_harden.go）不变：健康检查只决定走哪条
// 通道，熔断决定这个平台还试不试。

import (
	"errors"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// searchChannel 一条搜索通道。
type searchChannel struct {
	name   string
	search func(keyword string) ([]model.Song, error)
}

// channelHealthState 单平台通道健康状态（进程内，重启回主通道）。
type channelHealthState struct {
	active    int // 当前通道下标
	fails     int // 当前通道连续失败数
	lastProbe time.Time
}

var (
	channelMu     sync.Mutex
	channelStates = map[string]*channelHealthState{}
)

// channelDeadErr 通道死了的错误：瞬时错误 + 403 接口拒绝
// （网易旧端点 403 实证是通道被拒不是登录失效）。汽水实证
// 登录码 1000006 不算通道死（单通道平台也不换）。
func channelDeadErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	if strings.Contains(msg, "1000006") || strings.Contains(msg, "err_request_forbidden") {
		return false
	}
	return transientSearchErr(err) ||
		strings.Contains(msg, "403") || strings.Contains(msg, "forbidden")
}

func channelState(platform string) *channelHealthState {
	st := channelStates[platform]
	if st == nil {
		st = &channelHealthState{}
		channelStates[platform] = st
	}
	return st
}

// activeChannel 当前通道下标（越界回 0）。
func activeChannel(platform string, n int) int {
	channelMu.Lock()
	defer channelMu.Unlock()
	st := channelState(platform)
	if st.active < 0 || st.active >= n {
		return 0
	}
	return st.active
}

// markChannelResult 记录一次通道调用结果：成功清失败计数并
// 记为当前通道；失败累计，切换时打日志留痕。
func markChannelResult(platform string, idx int, chName string, err error) {
	channelMu.Lock()
	defer channelMu.Unlock()
	st := channelState(platform)
	if err == nil {
		if st.active != idx {
			log.Printf("[sidecar] %s 搜索通道切换到 %s", platform, chName)
		}
		st.active = idx
		st.fails = 0
		return
	}
	if idx == st.active {
		st.fails++
	}
}

// channelsFor 按平台登记搜索通道（每平台至少两条，顺序
// 即优先序：实探活着的在前、已知已死的旧端点垫底）。
func channelsFor(platform string, client fallbackClient) []searchChannel {
	switch c := client.(type) {
	case *kugouFallbackClient:
		return []searchChannel{
			{"songsearch", c.Search},
			{"mobilecdn", c.kgClient().searchMobile},
		}
	case *qqFallbackClient:
		return []searchChannel{
			{"musicu", c.searchMusicu},
			{"musicu-szu", c.searchMusicuSzu},
			{"legacy", c.searchLegacy},
		}
	case *neteaseFallbackClient:
		return []searchChannel{
			{"cloudsearch", c.Search},
			{"search-get", c.searchLegacyGet},
			{"library", c.inner.Search},
		}
	case *bilibiliFallbackClient:
		return []searchChannel{
			{"buvid", c.Search},
			{"all-v2", c.searchAllV2},
			{"plain", func(kw string) ([]model.Song, error) {
				return c.innerSearch(c.cookie, kw)
			}},
		}
	case *kuwoFallbackClient:
		return []searchChannel{
			{"https", c.Search},
			{"r-s", c.searchRS},
			{"library", c.inner.Search},
		}
	case *sodaFallbackClient:
		return []searchChannel{
			{"pcweb", c.searchPCWeb},
			{"android", c.searchAndroid},
			{"library", c.inner.Search},
		}
	case *bodianClient:
		return []searchChannel{
			{"bd-api", c.Search},
			{"kuwo", c.searchViaKuwo},
		}
	default:
		return []searchChannel{{"main", client.Search}}
	}
}

// healthClient 健康包装：Search 按当前通道优先、死了换备用；
// 取链原样透传内层（取链通道与搜索通道无关，不动权益逻辑）。
type healthClient struct {
	platform string
	inner    fallbackClient
	channels []searchChannel
}

func wrapHealthClient(platform string, client fallbackClient) fallbackClient {
	if client == nil {
		return client
	}
	if _, ok := client.(*healthClient); ok {
		return client
	}
	return &healthClient{
		platform: platform,
		inner:    client,
		channels: channelsFor(platform, client),
	}
}

func (c *healthClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	return c.inner.GetDownloadURLWithQuality(song, quality)
}

func (c *healthClient) Search(keyword string) ([]model.Song, error) {
	n := len(c.channels)
	start := activeChannel(c.platform, n)
	var lastErr error
	for i := 0; i < n; i++ {
		idx := (start + i) % n
		ch := c.channels[idx]
		songs, err := ch.search(keyword)
		if err == nil {
			// QQ musicu 匿名/无结果回空列表是已知行为，空结果
			// 继续试备用通道（原 qqFallbackClient.Search 同理）；
			// 其他平台空结果是真没搜到，不多打一枪。
			if len(songs) == 0 && c.platform == "qq" && i+1 < n {
				continue
			}
			markChannelResult(c.platform, idx, ch.name, nil)
			return songs, nil
		}
		markChannelResult(c.platform, idx, ch.name, err)
		lastErr = err
		if !channelDeadErr(err) {
			return nil, err // 登录/权益类：换通道没用，原样报
		}
		if i+1 < n {
			log.Printf("[sidecar] %s 搜索通道 %s 失败（%v），换备用通道", c.platform, ch.name, err)
		}
	}
	return nil, lastErr
}

// ---------- 定时探活 ----------

const (
	channelProbeInterval = 10 * time.Minute
	channelProbeKeyword  = "晴天" // 已知热词：健康通道必有结果
	channelProbeTimeout  = 8 * time.Second
)

// probePlatform 探一个平台的搜索通道：从主通道开始试，
// 主通道死（瞬时错误或热词空结果）就试备用，成功的那条
// 记为当前通道。探活结果同步记熔断：成功清零、瞬时失败
// 累计（与真实补播同一套熔断，不另搞一套）。
// 返回当前可用通道名；全死返回空。
func probePlatform(platform string, client fallbackClient) string {
	return probeChannels(platform, channelsFor(platform, client))
}

func probeChannels(platform string, channels []searchChannel) string {
	var lastErr error
	for idx, ch := range channels {
		songs, err := withTimeout(channelProbeTimeout, func() ([]model.Song, error) {
			return ch.search(channelProbeKeyword)
		})
		if err == nil && len(songs) == 0 {
			err = errors.New("empty response: probe keyword no results")
		}
		channelMu.Lock()
		channelState(platform).lastProbe = time.Now()
		channelMu.Unlock()
		if err == nil {
			markChannelResult(platform, idx, ch.name, nil)
			breakerRecord(platform, nil)
			return ch.name
		}
		markChannelResult(platform, idx, ch.name, err)
		lastErr = err
		if !channelDeadErr(err) {
			break // 登录类问题探活解决不了，不连打备用通道
		}
	}
	if lastErr != nil && channelDeadErr(lastErr) {
		breakerRecord(platform, lastErr)
		log.Printf("[sidecar] 通道探活 %s 全通道失败: %v", platform, lastErr)
	}
	return ""
}

// probeAllChannels 探一轮全部已登录平台（串行错峰，不并发
// 打各平台）。未登录平台不探：QQ 未登录搜索回空、探了也
// 分不清通道死还是没登录。
func (s *server) probeAllChannels() {
	// 酷狗也探：登录了才探（未登录搜索空结果分不清死活）。
	if s.kg != nil && s.kg.Cookie() != "" {
		probePlatform("kugou", &kugouFallbackClient{s: s})
	}
	for _, platform := range fallbackOrder {
		cookie := s.platformCookie(platform)
		if cookie == "" {
			continue
		}
		client, ok := newFallbackClient(platform, cookie)
		if !ok {
			continue
		}
		// newFallbackClient 已带健康包装，探活要探原始通道，
		// 解包取内层。
		if hc, ok := client.(*healthClient); ok {
			client = hc.inner
		}
		probePlatform(platform, client)
	}
}

// startChannelHealthLoop 后台定时探活：启动后先等一小会
// （不跟首屏请求抢），之后每轮间隔探一次。进程退出即停，
// 不需要优雅关闭（sidecar 随 Tauri 退出）。
func (s *server) startChannelHealthLoop() {
	go func() {
		time.Sleep(30 * time.Second)
		for {
			s.probeAllChannels()
			time.Sleep(channelProbeInterval)
		}
	}()
}
