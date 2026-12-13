package main

// 酷狗 App 登录「过一段时间就过期」（2026-12-13 captain 问）。
//
// knight 日志实证（2026-12-13 晚）：22:13:29 扫码成功，
// 22:13:32/22:16:48 同一首歌 v5 高音质取链成功；22:18:53
// 同一首全档 status=2 errcode=20018；22:34 另一首只剩
// 128k；22:51 全档 20018，22:52 重扫后 22:53 高音质立刻
// 恢复。酷狗 token 正常寿命约两个月，几分钟就死不是自然
// 过期，是被顶掉/风控：酷狗同账号多端互踢，手机端 App
// 重新登录（或后台刷新）会顶掉 Lyrova 的 App token，网页
// 登录不受影响。Lyrova 自己也在招风控：带 token 的请求
// 每发一次就换一个随机中国 IP 头（X-Forwarded-For），
// dfid 缺失时每次请求随机生成新设备号——真 App 是固定
// 设备、固定出口，IP/设备每请求跳变看着像异地多设备共号。
//
// 修法三件：
//  1. 带登录凭据的自写请求不再发随机 IP 头（v5 取链、
//     getSongInfo.php、gateway 签名接口、带 Cookie 搜索）；
//     匿名搜索保留随机 IP 防限流。库内请求改不了，如实留痕。
//  2. dfid 缺失时由设备 GUID/userid 确定性派生，同一账号
//     每次请求同一个设备号，不再随机。
//  3. 20017/20018 不再一律当无版权：付费专辑无权益也回
//     20018（《好想爱这个世界啊》实证），所以先探一次云
//     歌单 gateway——status=0 才是 token 被顶，探通了就是
//     真无版权。确认被顶后记状态，auth/status 与取链报错
//     明说「已被顶掉、重扫会顶手机」，不再让 captain 猜。
//     探针 5 分钟缓存，不每档都打。自动刷新 token
//     （login_by_token）当时没做，理由是怕顶手机；
//     后确认续期是正常保活路径，2026-12-13 captain
//     定加自动续期，见 kugou_renew.go（是否顶手机待实测）。

import (
	"log"
	"strings"
	"time"
)

// kugouAuthProbeFn 确认 token 是否还活着：调云歌单 gateway，
// status=0（接口拒绝）返回带 status=0 的错误。变量形式供测试注入。
var kugouAuthProbeFn = func(c *kugouClient) error {
	_, err := c.fetchUserPlaylistsGateway(1, 1)
	return err
}

const kugouAuthProbeTTL = 5 * time.Minute

// noteKugouV5Errcode 记录 v5 取链结果：成功清被顶标记；
// 20017/20018 时探一次云歌单确认是被顶还是真无版权。
func (c *kugouClient) noteKugouV5Result(errcode int, hasURL bool) {
	if hasURL {
		c.mu.Lock()
		c.authExpiredAt = time.Time{}
		c.mu.Unlock()
		return
	}
	if errcode != 20017 && errcode != 20018 {
		return
	}
	if !hasAppCookie(c.Cookie()) {
		return
	}
	c.mu.Lock()
	if !c.authExpiredAt.IsZero() {
		c.mu.Unlock()
		return // 已确认被顶，不重复探
	}
	if time.Since(c.authProbeAt) < kugouAuthProbeTTL && !c.authProbeAt.IsZero() {
		c.mu.Unlock()
		return // 刚探过且活着：这次 20018 是真无版权
	}
	c.authProbeAt = time.Now()
	c.mu.Unlock()

	err := kugouAuthProbeFn(c)
	if err != nil && strings.Contains(err.Error(), "status=0") {
		c.mu.Lock()
		c.authExpiredAt = time.Now()
		c.mu.Unlock()
		log.Printf("kugou app token expired: v5 errcode=%d and user playlists status=0 (kicked by phone login or risk control)", errcode)
		return
	}
	if err == nil {
		log.Printf("kugou v5 errcode=%d but token alive (user playlists ok): no copyright/entitlement for this song", errcode)
	}
}

// authExpired 返回 App token 是否已确认被顶及确认时间。
func (c *kugouClient) authExpired() (bool, time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.authExpiredAt.IsZero(), c.authExpiredAt
}

// stableKugouDFID dfid 缺失时的确定性设备号：由设备 GUID
// （没有就 userid/MID）派生，同一账号恒定。格式与库的
// randomKugouDFID 相同（MD5 大写前 24 位），只是种子固定。
func stableKugouDFID(fields map[string]string) string {
	if dfid := strings.TrimSpace(fields["dfid"]); dfid != "" {
		return dfid
	}
	seed := firstNonEmptyStr(fields["KUGOU_API_GUID"], fields["userid"], fields["KUGOU_API_MID"], "lyrova")
	v := strings.ToUpper(md5Hex("lyrova-dfid:" + seed))
	if len(v) > 24 {
		return v[:24]
	}
	return v
}
