package main

// 多平台（captain 定）：酷狗之外，网易云/QQ/汽水/B站/波点扫码
// 登录、酷我内嵌官方网页登录自动抓 Cookie，各自凭据加密存本机，
// 接口不回传 cookie。播放不搞酷狗优先、也不搞来源平台优先
// （captain 2026-12-13 定）：所有已登录平台并行取链，哪个平台
// 有 VIP 且有版权、能拿到完整可播链哪个优先，音质次之；
// 未登录不参与。
// 波点没有官方开放接口/网页登录，走桌面端私有接口扫码+补播
// （sidecar/bodian.go），风险已写入免责声明。

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/guohuiyuan/music-lib/bilibili"
	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/netease"
	"github.com/guohuiyuan/music-lib/qq"
	"github.com/guohuiyuan/music-lib/soda"
)

// fallbackClient 能搜歌、取链的平台客户端（补播用）。
type fallbackClient interface {
	Search(keyword string) ([]model.Song, error)
	GetDownloadURLWithQuality(song *model.Song, quality string) (string, error)
}

// qrClient 在补播能力之上还能扫码登录（酷我走内嵌网页登录）。
type qrClient interface {
	fallbackClient
	CreateQRLogin() (*model.QRLoginSession, error)
	CheckQRLogin(key string) (*model.QRLoginResult, error)
}

// fallbackOrder 非酷狗平台的搜索启动/失败汇总顺序：
// 网易→QQ→汽水→B站→酷我→波点。只是启动与报错顺序，
// 不是优先级——胜负按实际拿到的版权权益与音质定。
var fallbackOrder = []string{"netease", "qq", "soda", "bilibili", "kuwo", "bodian"}

// qrPlatforms 支持扫码登录的平台。
var qrPlatforms = map[string]bool{
	"netease": true, "qq": true, "soda": true, "bilibili": true, "bodian": true,
}

// supportedPlatforms 已接通登录的非酷狗平台（酷狗走原登录）。
var supportedPlatforms = map[string]bool{
	"netease": true, "qq": true, "soda": true, "bilibili": true, "kuwo": true, "bodian": true,
	"spotify": true, "apple": true, "youtube": true,
}

func isQRPlatform(platform string) bool        { return qrPlatforms[platform] }
func isSupportedPlatform(platform string) bool { return supportedPlatforms[platform] }

func newFallbackClient(platform, cookie string) (fallbackClient, bool) {
	client, ok := newFallbackClientRaw(platform, cookie)
	if !ok {
		return nil, false
	}
	// 健康包装：搜索通道死了自动换备用（channel_health.go）。
	return wrapHealthClient(platform, client), true
}

func newFallbackClientRaw(platform, cookie string) (fallbackClient, bool) {
	switch platform {
	case "netease":
		// 自写搜索走 cloudsearch/pc（库版 linux/forward 端点
		// 被 403/502 拒、误报登录失效，见 netease_search.go）。
		return newNeteaseFallbackClient(cookie), true
	case "qq":
		// 自写搜索不过滤 payplay（库版过滤付费歌，真候选
		// 进不了候选池，见 qq_search.go）。
		return newQQFallbackClient(cookie), true
	case "soda":
		// 自写 pcweb/android 两路 + 库版第三路（见
		// search_channels.go），取链仍走库版。
		return newSodaFallbackClient(cookie), true
	case "bilibili":
		// 自写搜索拼 buvid 防 412 风控（见 bilibili_search.go）。
		return newBilibiliFallbackClient(cookie), true
	case "kuwo":
		// 自写搜索不过滤 bitSwitch（库版过滤掐死召回，
		// 见 kuwo_search.go）。
		return newKuwoFallbackClient(cookie), true
	case "bodian":
		return newBodianClient(cookie), true
	}
	return nil, false
}

func newQRClient(platform string) (qrClient, bool) {
	switch platform {
	case "netease":
		return netease.New(""), true
	case "qq":
		return qq.New(""), true
	case "soda":
		return soda.New(""), true
	case "bilibili":
		return bilibili.New(""), true
	case "bodian":
		return newBodianClient(""), true
	}
	return nil, false
}

func (s *server) platformCookie(platform string) string {
	if s.platformCookieFn != nil {
		return s.platformCookieFn(platform)
	}
	cookie, err := s.creds.LoadPlatform(platform)
	if err != nil {
		return ""
	}
	return cookie
}

// fallbackClient 取平台搜索/取链客户端，测试可注入假实现。
// 酷狗也作为普通候选平台参与竞速（非酷狗源歌时搜同版），
// 不再有优先权。
func (s *server) fallbackClient(platform, cookie string) (fallbackClient, bool) {
	if s.fallbackClientFn != nil {
		return s.fallbackClientFn(platform, cookie)
	}
	if platform == "kugou" || platform == kugouLitePlatform {
		// 酷狗/概念版也进健康包装：主通道 songsearch + 备用
		// mobilecdn（channel_health.go 登记），两边客户端分开。
		client := s.kg
		if platform == kugouLitePlatform {
			client = s.kgLite
		}
		return wrapHealthClient(platform, &kugouFallbackClient{s: s, client: client, platform: platform}), true
	}
	return newFallbackClient(platform, cookie)
}

// kugouFallbackClient 把酷狗包装成补播客户端：搜同版走酷狗
// 搜索，取链走既有逐档逻辑。实际档位低于所问档位时报错，
// 让上层按下一档再问、如实标档，不把 standard 冒充 high。
type kugouFallbackClient struct {
	s        *server
	client   *kugouClient // nil 时正式版（旧构造点兼容）
	platform string       // kugou / kugou-lite，空按正式版
}

func (c *kugouFallbackClient) kgClient() *kugouClient {
	if c.client != nil {
		return c.client
	}
	return c.s.kg
}

func (c *kugouFallbackClient) Search(keyword string) ([]model.Song, error) {
	return c.kgClient().Search(keyword)
}

func (c *kugouFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	resolved, err := c.s.resolveWith(c.kgClient(), c.platform == kugouLitePlatform, song, quality)
	if err != nil {
		return "", err
	}
	if idx, want := qualityIndex(normalizeQuality(resolved.quality)), qualityIndex(normalizeQuality(quality)); idx > want && want >= 0 {
		return "", fmt.Errorf("酷狗该档位无版权或权益不足（实际 %s）", resolved.quality)
	}
	return resolved.url, nil
}

// platformIdentityKeys 各平台账号标识字段（只比对是否换号，
// 不记值）：扫码与网页登录先后保存时，同号/无标识就合并
// 字段共存，标识不同说明换了账号，整串替换不混账号。
var platformIdentityKeys = map[string][]string{
	"netease":  {},
	"qq":       {"uin", "wxuin", "musicid", "userid"},
	"bilibili": {"DedeUserID"},
	"kuwo":     {"uid", "userid", "user_id", "kw_uid", "kuwo_uid"},
	"soda":     {"uid", "user_id"},
	"bodian":   {"uid"},
}

func platformIdentity(platform, cookie string) string {
	f := parseCookieFields(cookie)
	for _, k := range platformIdentityKeys[platform] {
		v := strings.TrimSpace(f[k])
		if v == "" || v == "0" {
			continue
		}
		if platform == "qq" {
			// QQ uin 常带 o 前缀/前导零，归一后比对。
			v = strings.TrimLeft(strings.TrimPrefix(v, "o"), "0")
		}
		if v != "" {
			return v
		}
	}
	return ""
}

// mergePlatformCookie 新登录凭据合并进已存凭据：新串非空字段
// 覆盖同名、已存独有字段保留、空字段不删——扫码后网页登录、
// 网页后扫码都不会把另一半冲掉（captain 定各平台一起修）。
// 账号标识不同（换号）时整串替换，旧号字段不混进新号。
func mergePlatformCookie(platform, existing, incoming string) string {
	if strings.TrimSpace(existing) == "" {
		return incoming
	}
	if oldID, newID := platformIdentity(platform, existing), platformIdentity(platform, incoming); oldID != "" && newID != "" && oldID != newID {
		log.Printf("platform login account switch platform=%s: replace stored cookie", platform)
		return incoming
	}
	if platform == "soda" && sodaRealSessionCookie(incoming) {
		// 汽水 session 是一组字段：新登录只有 sessionid_ss
		// 时，旧的过期 sessionid/sid_tt 若保留，接口可能先
		// 认旧字段继续报登录失效（重扫仍没歌单）。新凭据
		// 到达即整组换掉旧 session 字段，非 session 字段
		// （uid 等）仍保留合并。
		f := parseCookieFields(existing)
		for _, k := range []string{
			"sessionid", "sessionid_ss", "sid_tt", "sid_guard",
			"uid_tt", "uid_tt_ss", "sid_ucp_v1", "ssid_ucp_v1",
		} {
			delete(f, k)
		}
		existing = joinCookieFields(f)
	}
	return unionCookieFields(existing, incoming)
}

// savePlatformCookieMerged 合并保存平台凭据（扫码/网页共用）。
func (s *server) savePlatformCookieMerged(platform, cookie string) error {
	merged := mergePlatformCookie(platform, s.platformCookie(platform), cookie)
	// 登录时刻记续期时间戳（platform_renew.go 到期判断用）。
	if err := s.creds.SavePlatform(platform, withRenewStamp(merged, time.Now())); err != nil {
		return err
	}
	// 新凭据到达即清资料重试节流，重登后立刻能拉头像昵称，
	// 不被旧凭据失败的 10 分钟节流挡住。
	resetProfileThrottle(platform)
	return nil
}

func (s *server) handlePlatforms(w http.ResponseWriter, r *http.Request) {
	// 账号头像/昵称（captain 定 v3）：回缓存资料、后台刷新，
	// 不再回账号 ID。拉不到 name/avatar 为空，前端显示平台名。
	kgProfile := s.profileFor("kugou", s.kg.Cookie())
	kgLiteProfile := s.profileFor(kugouLitePlatform, s.kgLite.Cookie())
	out := map[string]any{
		"kugou": map[string]any{
			"logged_in": s.kg.LoggedIn(), "supported": true,
			"name": kgProfile.Name, "avatar": kgProfile.Avatar,
		},
		// 概念版独立项：状态/账号/VIP 与正式版分开显示。
		kugouLitePlatform: map[string]any{
			"logged_in": s.kgLite.LoggedIn(), "supported": true,
			"name": kgLiteProfile.Name, "avatar": kgLiteProfile.Avatar,
		},
		// Apple/Spotify 两种登录并存：免密钥授权/网页登录 +
		// 自备密钥官方路（captain 定不删旧入口）。
		"spotify": s.officialPlatformStatus("spotify"),
		"apple":   s.officialPlatformStatus("apple"),
	}
	// YT Music 设备码 OAuth：令牌存 youtube 平台，账号名/头像
	// 登录时顺手存下，登录页左列与账号区直接显示。
	var yt youtubeTokens
	ytLogged := s.loadJSONPlatform("youtube", &yt) && yt.AccessToken != ""
	ytName, ytAvatar := yt.ChannelTitle, yt.Avatar
	var ytBrowser youtubeBrowserCred
	if s.loadJSONPlatform("youtube-browser", &ytBrowser) && ytBrowser.Cookie != "" {
		ytLogged = true
		if ytName == "" {
			ytName, ytAvatar = ytBrowser.Name, ytBrowser.Avatar
		}
	}
	out["youtube"] = map[string]any{
		"logged_in": ytLogged, "supported": true,
		"name": ytName, "avatar": ytAvatar,
	}
	for _, platform := range fallbackOrder {
		cookie := s.platformCookie(platform)
		profile := s.profileFor(platform, cookie)
		out[platform] = map[string]any{
			"logged_in": cookie != "",
			"supported": true,
			"name":      profile.Name, "avatar": profile.Avatar,
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// platformGate 校验平台参数：酷我扫码引导网页登录。
// 返回 false 时已写好错误响应。
func platformGate(w http.ResponseWriter, platform string, qr bool) bool {
	if qr {
		if platform == "kuwo" {
			writeErr(w, http.StatusBadRequest, "bad_request",
				"该平台不支持扫码登录，请用内嵌网页登录")
			return false
		}
		if !isQRPlatform(platform) {
			writeErr(w, http.StatusBadRequest, "bad_request",
				"扫码平台只支持 netease/qq/soda/bilibili/bodian，酷狗走原扫码，酷我走网页登录")
			return false
		}
		return true
	}
	if !isSupportedPlatform(platform) {
		writeErr(w, http.StatusBadRequest, "bad_request", "平台不合法")
		return false
	}
	return true
}

func (s *server) handlePlatformQR(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Platform  string `json:"platform"`
		LoginType string `json:"login_type"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
		return
	}
	if !platformGate(w, body.Platform, true) {
		return
	}
	// QQ 音乐有两种扫码：手机 QQ（ptlogin）与微信（wxconnect）。
	// 只接前者时想用微信登录的人走不通（captain 实报），
	// login_type=wx 走微信扫码，key 里带 type=wx 供轮询分发。
	start := time.Now()
	var sess *model.QRLoginSession
	var err error
	if body.Platform == "qq" && body.LoginType == "wx" {
		sess, err = withTimeout(30*time.Second, func() (*model.QRLoginSession, error) {
			return qq.New("").CreateWXQRLogin()
		})
	} else {
		client, _ := newQRClient(body.Platform)
		sess, err = withTimeout(30*time.Second, func() (*model.QRLoginSession, error) {
			return client.CreateQRLogin()
		})
	}
	if err != nil {
		log.Printf("platform qr create platform=%s type=%s dur=%s err=%v",
			body.Platform, body.LoginType, time.Since(start).Round(time.Millisecond), err)
		writeErr(w, http.StatusBadGateway, "qr_error", "生成登录二维码失败: "+err.Error())
		return
	}
	// 远程二维码图必须内联成 data URI：前端 CSP img-src 只放行
	// data:/本地，QQ 微信扫码回的是 open.weixin.qq.com 远程图，
	// 直接给前端会被拦成坏图（captain 实报）。服务端直取转码。
	if err := inlineRemoteQRImage(sess); err != nil {
		log.Printf("platform qr inline platform=%s dur=%s err=%v",
			body.Platform, time.Since(start).Round(time.Millisecond), err)
		writeErr(w, http.StatusBadGateway, "qr_error", "生成登录二维码失败: 二维码图片拉取失败，请重试")
		return
	}
	log.Printf("platform qr create platform=%s type=%s dur=%s ok",
		body.Platform, body.LoginType, time.Since(start).Round(time.Millisecond))
	writeJSON(w, http.StatusOK, sess)
}

// inlineRemoteQRImage 把 http(s) 远程二维码图拉回转 data URI。
// data: URI（QQ 手机扫码/汽水）原样不动；拉取失败/非图片/过大
// 返回错误，不给前端坏图。
func inlineRemoteQRImage(sess *model.QRLoginSession) error {
	if sess == nil {
		return fmt.Errorf("empty session")
	}
	raw := strings.TrimSpace(sess.ImageURL)
	if raw == "" || strings.HasPrefix(raw, "data:") {
		return nil
	}
	if !strings.HasPrefix(raw, "https://") && !strings.HasPrefix(raw, "http://") {
		return fmt.Errorf("unsupported qr image url")
	}
	req, err := http.NewRequest(http.MethodGet, raw, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("qr image http %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512<<10+1))
	if err != nil {
		return err
	}
	if len(body) == 0 || len(body) > 512<<10 {
		return fmt.Errorf("qr image size %d", len(body))
	}
	ctype := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
	if !strings.HasPrefix(ctype, "image/") {
		ctype = http.DetectContentType(body)
	}
	if !strings.HasPrefix(ctype, "image/") {
		return fmt.Errorf("qr image content-type %q", ctype)
	}
	sess.ImageURL = "data:" + ctype + ";base64," + base64.StdEncoding.EncodeToString(body)
	return nil
}

func (s *server) handlePlatformQRCheck(w http.ResponseWriter, r *http.Request) {
	platform := r.URL.Query().Get("platform")
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 key")
		return
	}
	if !platformGate(w, platform, true) {
		return
	}
	var res *model.QRLoginResult
	var err error
	if platform == "qq" && isQQWXQRKey(key) {
		res, err = withTimeout(30*time.Second, func() (*model.QRLoginResult, error) {
			return qq.New("").CheckWXQRLogin(key)
		})
	} else {
		client, _ := newQRClient(platform)
		res, err = withTimeout(30*time.Second, func() (*model.QRLoginResult, error) {
			return client.CheckQRLogin(key)
		})
	}
	if err != nil {
		writeErr(w, http.StatusBadGateway, "qr_error", "查询扫码状态失败: "+err.Error())
		return
	}
	// 汽水库把匿名 sid_guard 也算 session（sodaCookiesHaveSession），
	// 只带 sid_guard 的「成功」是假成功：存了会打勾却补不了播。
	// 必须有真 session 字段才存、才算登录（自查 2026-12-13）。
	if res.Status == model.QRLoginStatusSuccess && res.Cookie != "" &&
		(platform != "soda" || sodaRealSessionCookie(res.Cookie)) {
		cookie := res.Cookie
		// B站 refresh_token 在 Extra 里不在 cookie 串，
		// 并入 ac_time_value 存下，续期才有凭据。
		if platform == "bilibili" && res.Extra["refresh_token"] != "" {
			cookie = unionCookieFields(cookie, "ac_time_value="+res.Extra["refresh_token"])
		}
		if err := s.savePlatformCookieMerged(platform, cookie); err != nil {
			writeErr(w, http.StatusInternalServerError, "save_error", "保存登录凭据失败")
			return
		}
	}
	// 只记状态/文案/Extra 键名不记 key/cookie/值：汽水扫了
	// 不打勾时能从日志看卡在 waiting/scanned/need_sms/限流
	// 冷却哪一步。之前只记 need_sms，scanned 是「请确认」还是
	// 「已确认等下发」还是限流缓存根本分不清（captain 实报）。
	extraKeys := make([]string, 0, len(res.Extra))
	for k := range res.Extra {
		extraKeys = append(extraKeys, k)
	}
	sort.Strings(extraKeys)
	log.Printf("platform qr check platform=%s status=%s message=%q extra_keys=%s logged_in=%v",
		platform, res.Status, res.Message, strings.Join(extraKeys, ","), s.platformCookie(platform) != "")
	// 绝不回传 cookie 本身。
	writeJSON(w, http.StatusOK, platformQRCheckPayload(res, s.platformCookie(platform) != ""))
}

// platformQRCheckPayload 组扫码状态响应。汽水扫码确认后常还要短信
// 验证（MFA）：music-lib 回 scanned + Extra.need_sms，前端必须拿到
// 这些字段才能走发验证码/上行短信流程，只回 status 会卡在
// 「已扫码」永远不成功、不打勾（captain 实报）。Extra 只放行
// 界面需要的字段，encrypt_uid/verify_params 留在 sidecar 的
// pending 状态里，前端用 token|send_code|| 等 key 续流程即可。
// sodaRealSessionCookie 汽水真登录凭据判定：sessionid/
// sessionid_ss/sid_tt 任一非空。sid_guard 是匿名访客标记，
// 库 sodaCookiesHaveSession 把它也算 session，只带 sid_guard
// 的 success 是假成功，不能存、不能打勾。
func sodaRealSessionCookie(cookie string) bool {
	return cookieHasField(cookie, "sessionid", "sessionid_ss", "sid_tt")
}

func platformQRCheckPayload(res *model.QRLoginResult, loggedIn bool) map[string]any {
	status := res.Status
	message := res.Message
	// success 却没凭据不能算登录成功，否则前端关弹窗却没打勾。
	if status == model.QRLoginStatusSuccess && res.Cookie == "" && !loggedIn {
		status = model.QRLoginStatusFailed
		message = "登录未完成：平台没下发凭据，请重新扫码"
	}
	// 汽水 success 却只有匿名 sid_guard：降为 scanned 让前端
	// 停查等用户确认后再点，不假打勾、不关弹窗。
	if status == model.QRLoginStatusSuccess && res.Source == "soda" &&
		res.Cookie != "" && !sodaRealSessionCookie(res.Cookie) {
		status = model.QRLoginStatusScanned
		message = "还没拿到汽水登录凭据，请在手机上确认后再点「完成登录」"
	}
	out := map[string]any{
		"status": status, "message": message, "logged_in": loggedIn,
	}
	extra := map[string]string{}
	for _, k := range []string{
		"need_sms", "need_sms_code", "need_user_sms", "can_up_sms",
		"sms_mode", "mobile", "up_sms_mobile", "up_sms_content",
		"retry_time", "rate_limited", "throttled", "cached_status",
	} {
		if v := res.Extra[k]; v != "" {
			extra[k] = v
		}
	}
	// 汽水「已确认，等待下发」与「已扫码请确认」库里同为
	// scanned，只靠文案区分。标 confirmed 让前端只对已确认
	// 的自动补查（下发 session 通常下一查就到），没确认的
	// 停查等用户点按钮，不烧这张码极少的查询次数。
	if res.Source == "soda" && status == model.QRLoginStatusScanned &&
		strings.Contains(message, "已扫码确认") {
		extra["confirmed"] = "true"
	}
	if len(extra) > 0 {
		out["extra"] = extra
	}
	return out
}

// isQQWXQRKey 微信扫码 key 是 url.Values 且 type=wx，
// 与手机 QQ 扫码 key（qrsig=...）区分轮询接口。
func isQQWXQRKey(key string) bool {
	values, err := url.ParseQuery(key)
	return err == nil && values.Get("type") == "wx" && values.Get("uuid") != ""
}

// cookieHasField Cookie 里是否有任一指定字段且值非空
// （字段名不分大小写，MUSIC_U/SESSDATA 这类大写名也认）。
func cookieHasField(cookie string, names ...string) bool {
	cookie = strings.TrimSpace(cookie)
	if cookie == "" || len(cookie) > 16384 {
		return false
	}
	for _, part := range strings.Split(cookie, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 || strings.TrimSpace(kv[1]) == "" {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(kv[0]))
		for _, want := range names {
			if name == want {
				return true
			}
		}
	}
	return false
}

// validateQQCookie QQ 网页登录 Cookie 至少要有 qm_keyst/qqmusic_key
// 类音乐凭据字段且值非空，否则存进去也补不了播，直接拒。
func validateQQCookie(cookie string) bool {
	return cookieHasField(cookie, "qm_keyst", "qqmusic_key", "musickey", "music_key")
}

// validatePlatformWebCookie 网页登录 Cookie 按平台校验登录标记
// 字段，返回是否合法与缺什么的说明。补播客户端都只带 Cookie
// 头请求，网页登录抓到的整串与扫码下发的同格式，可直接用。
// 波点没有网页版登录（官网只是下载页），不在此列。
func validatePlatformWebCookie(platform, cookie string) (bool, string) {
	switch platform {
	case "kuwo":
		return validateKuwoCookie(cookie), "kw_token 或 uid 类字段"
	case "qq":
		return validateQQCookie(cookie), "qm_keyst 或 qqmusic_key 类字段"
	case "netease":
		return cookieHasField(cookie, "music_u"), "MUSIC_U 字段"
	case "bilibili":
		return cookieHasField(cookie, "sessdata"), "SESSDATA 字段"
	case "soda":
		// 汽水改抖音扫码（captain 定）：内嵌抖音官网、用抖音
		// App 扫码登录，抓 passport session 存汽水凭据。汽水
		// 自有扫码 check_qrconnect 首次查询就 error_code=7
		// 限流（knight 日志 2026-12-13 实证，手动确认也一样），
		// 抖音 passport 直查同样被安全拦截 4031（缺 a_bogus
		// 签名，本地实测），只有官方页内扫码能走通。必须真
		// session 字段，匿名 sid_guard 不算（假打勾防线不变）。
		return sodaRealSessionCookie(cookie), "sessionid/sessionid_ss/sid_tt 字段（抖音扫码登录后才有）"
	}
	// 波点官网只有 App 下载页、没有网页登录，不收网页
	// Cookie 冒充登录，只扫码。
	return false, ""
}

// validateKuwoCookie 酷我网页 Cookie 至少要有 kw_token 或 uid 类字段
// 且值非空，否则存进去也登不上，直接拒。
func validateKuwoCookie(cookie string) bool {
	return cookieHasField(cookie, "kw_token", "uid", "userid", "user_id", "kw_uid", "kuwo_uid", "websid", "csrf", "token")
}

// handlePlatformCookie 内嵌官方网页登录抓到的 Cookie 存本机：
// 酷我/网易云/QQ/B站走这条，汽水走抖音扫码抓 session。
// 波点没有网页版登录、只扫码。加密存，绝不回传。
func (s *server) handlePlatformCookie(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Platform string `json:"platform"`
		Cookie   string `json:"cookie"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
		return
	}
	cookie := strings.TrimSpace(body.Cookie)
	valid, need := validatePlatformWebCookie(body.Platform, cookie)
	if need == "" {
		writeErr(w, http.StatusBadRequest, "bad_request",
			"该平台没有网页登录，请扫码")
		return
	}
	if !valid {
		writeErr(w, http.StatusBadRequest, "bad_request",
			"Cookie 不合法：需要 "+need+"，请在官方站登录后重试")
		return
	}
	if err := s.savePlatformCookieMerged(body.Platform, cookie); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存登录凭据失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"platform": body.Platform, "logged_in": true,
		"message": "登录凭据已加密存本机",
	})
}

func (s *server) handlePlatformLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Platform string `json:"platform"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "平台不合法")
		return
	}
	if !platformGate(w, body.Platform, false) {
		return
	}
	_ = s.creds.ClearPlatform(body.Platform)
	s.clearProfile(body.Platform)
	if body.Platform == "youtube" {
		_ = s.creds.ClearPlatform("youtube-browser")
	}
	if body.Platform == "spotify" {
		_ = s.creds.ClearPlatform("spotify-web")
	}
	if body.Platform == "apple" {
		_ = s.creds.ClearPlatform("apple-web")
	}
	writeJSON(w, http.StatusOK, map[string]any{"logged_in": false})
}

func normalizeSongTitle(v string) string {
	v = strings.ToLower(strings.TrimSpace(v))
	for _, cut := range []string{"（", "(", "【", "[", "<", "＜", "《", " - "} {
		if i := strings.Index(v, cut); i > 0 {
			v = v[:i]
		}
	}
	// 希腊字母/变音折叠：captain 实测澤野弘之整张 OST 失败，
	// 源《βίος》（希腊 ί/ο）候选《βios》（拉丁 i/o）同名对不上；
	// Bauklötze 的 ö 同理。只折形近字母，歌名本体仍须全等。
	var b strings.Builder
	for _, r := range strings.Join(strings.Fields(v), "") {
		b.WriteRune(foldTitleRune(simpRune(r)))
	}
	return b.String()
}

func foldTitleRune(r rune) rune {
	switch r {
	case 'α', 'ά':
		return 'a'
	case 'β':
		return 'b'
	case 'γ':
		return 'y'
	case 'δ':
		return 'd'
	case 'ε', 'έ':
		return 'e'
	case 'ζ':
		return 'z'
	case 'η', 'ή':
		return 'n'
	case 'ι', 'ί', 'ϊ', 'ΐ':
		return 'i'
	case 'κ':
		return 'k'
	case 'μ':
		return 'u'
	case 'ν':
		return 'v'
	case 'ο', 'ό':
		return 'o'
	case 'π':
		return 'n'
	case 'ρ':
		return 'p'
	case 'σ', 'ς':
		return 's'
	case 'τ':
		return 't'
	case 'υ', 'ύ', 'ϋ':
		return 'u'
	case 'χ':
		return 'x'
	case 'ω', 'ώ':
		return 'w'
	}
	return foldDiacritic(r)
}

// isTranslationTag 纯中文译名括号不是异版：captain 歌单里
// 《βios (生命)》《Bauklotze (积木)()》括号是中文翻译，
// 候选《βios》《Bauklotze》无括号，旧 versionTag 把译名当
// 版本标记整张澤野弘之 OST 全拒。含版本词（版/现场/翻唱等）
// 的中文括号仍算异版，不放松防串歌。
func isTranslationTag(inner string) bool {
	for _, kw := range []string{"韩语", "日语", "英语", "国语", "中文", "粤语", "闽南语", "版", "现场", "翻唱", "伴奏", "纯音乐", "混音", "加速", "变速", "降调", "升调", "女声", "男声", "钢琴", "吉他", "片段", "剪辑", "试听", "合唱", "演唱会", "氛围", "高燃", "节奏", "抖音", "神曲", "插曲", "主题曲", "片头", "片尾"} {
		if strings.Contains(inner, kw) {
			return false
		}
	}
	// 译名是短词（生命/积木）；「小乖 独特的回忆」这类带空格
	// 长后缀是变体版标记，仍算异版。
	if len([]rune(inner)) > 4 {
		return false
	}
	for _, r := range inner {
		if unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hiragana, r) ||
			unicode.Is(unicode.Katakana, r) {
			continue
		}
		return false
	}
	return inner != ""
}

// canonicalVersionTag 括号标记归一（100 首审计实证）：
// 语种标记写法各平台不一（Korean Ver./韩语、JP Version/日语、
// 英语/English Version），不归一真候选被拒；OST 描述括号
// （Soundtrack Version/From "Frozen"/Remastered/Dúo）不是
// 异版录音，歌手+时长仍严格卡。Explicit 未经 captain 批准
// 放宽，仍算标记；Live/DJ/翻唱等版本词优先保留。
func canonicalVersionTag(inner, main string, angle ...bool) (string, bool) {
	low := strings.ToLower(toSimplified(strings.TrimSpace(inner)))
	// 尖括号与圆括号标记不互认：captain 实测 Call your name
	// 播成伴奏——Season3 OST 人声版「(Gv)」与伴奏版
	// 「<gv> (Instrumental)」同专辑同时长，波点搜索把
	// (Instrumental) 后缀剥掉只剩「<gv>」，旧 versionTag
	// 不解析尖括号，伴奏版标记为空与无标记源歌对上、子集
	// 署名例外放行；人声版 (Gv) 反被标记不一致拒掉。
	prefix := "paren:"
	if len(angle) > 0 && angle[0] {
		prefix = "angle:"
	}
	// 语种归一
	switch low {
	case "korean ver.", "korean ver", "korean version", "韩语", "한국어", "韩文版", "韩语版":
		return "lang:ko", true
	case "japanese ver.", "japanese ver", "japanese version", "jp version", "jp ver.", "日语", "日本語", "日文版", "日语版":
		return "lang:ja", true
	case "english ver.", "english version", "英语", "英文版", "英语版":
		return "lang:en", true
	case "mandarin version", "国语", "国语版", "中文版", "普通话版":
		return "lang:zh", true
	case "cantonese version", "粤语", "粤语版":
		return "lang:yue", true
	}
	// 版本词优先：含这些词的括号永远是异版标记
	for _, kw := range []string{"live", "dj", "remix", "cover", "karaoke", "instrumental", "acoustic", "demo", "sped", "slowed", "nightcore", "explicit", "clean", "伴奏", "翻唱", "现场", "演唱会", "钢琴", "吉他", "合唱", "片段", "试听", "男版", "女版", "烟嗓", "变速", "加速", "环绕", "3d", "8d", "混音", "纯音乐", "氛围版", "情绪版", "伤感版", "节奏版"} {
		if strings.Contains(low, kw) {
			return prefix + low, true
		}
	}
	// OST/发行描述，不是异版
	if strings.Contains(low, "soundtrack") || strings.HasPrefix(low, "from ") ||
		strings.HasPrefix(low, "from\"") || strings.Contains(low, "original motion picture") ||
		strings.HasPrefix(low, "remaster") || low == "dúo" || low == "duo" || low == "duet" {
		return "", false
	}
	// 异文字括号是译名/别名标题：사랑을 했다 (LOVE SCENARIO)、
	// 봄날 (Spring Day)、残響散歌 (Zankyosanka)。主标题与括号
	// 文字系统不同且无版本词，不算异版。
	if scriptOf(main) != scriptOf(inner) && scriptOf(inner) != "" {
		return "", false
	}
	return prefix + low, true
}

// scriptOf 粗分文字系统（译名括号判定用）。
func scriptOf(v string) string {
	for _, r := range v {
		switch {
		case unicode.Is(unicode.Hangul, r):
			return "hangul"
		case unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r):
			return "kana"
		case unicode.Is(unicode.Han, r):
			return "han"
		case unicode.Is(unicode.Latin, r):
			return "latin"
		}
	}
	return ""
}

// titleVariants 歌名变体：主标题 + 括号别名标题。
// 사랑을 했다 (LOVE SCENARIO) 在 QQ/酷我/波点只叫
// LOVE SCENARIO，只比主标题整首误拒（100 首审计）。
func titleVariants(name string) []string {
	out := []string{normalizeSongTitle(name)}
	rest := name
	for {
		i := strings.IndexAny(rest, "(（【[")
		if i < 0 {
			break
		}
		open := rest[i:]
		var closeCh string
		switch {
		case strings.HasPrefix(open, "("):
			closeCh = ")"
		case strings.HasPrefix(open, "（"):
			closeCh = "）"
		case strings.HasPrefix(open, "【"):
			closeCh = "】"
		default:
			closeCh = "]"
		}
		j := strings.Index(open, closeCh)
		if j < 0 {
			break
		}
		runes := []rune(open)
		for k, r := range runes {
			if string(r) == closeCh && k > 1 {
				if v := normalizeSongTitle(string(runes[1:k])); v != "" {
					out = append(out, v)
				}
				break
			}
		}
		rest = open[j+len(closeCh):]
	}
	return out
}

func titlesMatch(a, b string) bool {
	for _, va := range titleVariants(a) {
		for _, vb := range titleVariants(b) {
			if va == vb {
				return true
			}
		}
	}
	return false
}

// versionTag 提取标题里的版本标记（Live/DJ/变速/翻唱等）。
// normalizeSongTitle 会把括号内容切掉，DJ版/Live版与原版同名，
// 补播若不区分就会串版：captain 实测《你瞒我瞒》原版 237s，
// 播出 7:16 的长版音频，歌词对、音乐不对。
func versionTag(name string) string {
	// 所有括号组都查（旧只查第一组：「(feat. X) (Live)」第一组
	// feat 掩护了后面的 Live，录音室版能冒充现场版反之亦然）。
	// feat/with 只是署名差异、完整版/原版/单曲是原版标记，不算异版。
	var tags []string
	rest := name
	for {
		i := strings.IndexAny(rest, "(（【[<＜")
		if i < 0 {
			break
		}
		open := rest[i:]
		var closeCh string
		angle := false
		switch {
		case strings.HasPrefix(open, "("):
			closeCh = ")"
		case strings.HasPrefix(open, "（"):
			closeCh = "）"
		case strings.HasPrefix(open, "【"):
			closeCh = "】"
		case strings.HasPrefix(open, "<"):
			closeCh, angle = ">", true
		case strings.HasPrefix(open, "＜"):
			closeCh, angle = "＞", true
		default:
			closeCh = "]"
		}
		j := strings.Index(open, closeCh)
		if j < 0 {
			break
		}
		inner := strings.TrimSpace(open[1:j])
		// 全角括号是 3 字节，上面 open[1:j] 会切坏；按 rune 重切。
		runes := []rune(open)
		endRune := -1
		for k, r := range runes {
			if string(r) == closeCh {
				endRune = k
				break
			}
		}
		if endRune > 0 {
			inner = strings.TrimSpace(string(runes[1:endRune]))
		}
		low := strings.ToLower(toSimplified(inner))
		if inner != "" && inner != "完整版" && inner != "原版" && inner != "单曲" &&
			!isTranslationTag(inner) &&
			!strings.HasPrefix(low, "feat") && !strings.HasPrefix(low, "with ") &&
			!strings.HasPrefix(low, "vocal") &&
			!strings.HasPrefix(low, "ft.") && !strings.HasPrefix(low, "ft ") {
			main := name
			if idx := strings.IndexAny(main, "(（【[<＜"); idx > 0 {
				main = main[:idx]
			}
			if tag, keep := canonicalVersionTag(inner, main, angle); keep {
				tags = append(tags, tag)
			}
		}
		rest = open[j+len(closeCh):]
	}
	// 「歌名 - Part 2 / - Live / - 副标题」：normalizeSongTitle 把
	// 横线后全切掉，不记后缀 Part1/Part2、原版/现场就同名串版。
	if i := strings.Index(name, " - "); i > 0 {
		suffix := strings.TrimSpace(strings.ToLower(toSimplified(name[i+3:])))
		if suffix != "" {
			tags = append(tags, "dash:"+suffix)
		}
	}
	if len(tags) > 0 {
		sort.Strings(tags)
		return strings.Join(tags, "|")
	}
	lower := strings.ToLower(name)
	for _, tag := range []string{"live", "dj", "remix", "instrumental", "karaoke", "变速", "翻唱", "伴奏", "纯音乐", "现场", "演唱会", "sped", "slowed", "nightcore", "钢琴", "吉他", "合唱", "demo", "试听", "男版", "女版", "烟嗓", "片段", "网友自制", "微醺", "氛围版"} {
		if strings.Contains(lower, tag) {
			return tag
		}
	}
	return ""
}

func normalizeArtist(v string) string {
	return toSimplified(strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(v))), ""))
}

// artistParts 把多歌手拆开：各平台分隔符不一（酷狗「徐良、小凌」、
// 酷我/波点「徐良&小凌」、QQ「徐良;小凌」），整串 contains 互相
// 都对不上，严格匹配把真候选全拒（captain 实测《坏女孩》部署后
// 取链失败，部署前宽松匹配能补）。拆开逐个对，任一对上算对上；
// 空段不算（旧 strings.Contains(x,"") 恒真洞不重开）。
func artistParts(v string) []string {
	fields := strings.FieldsFunc(normalizeArtist(v), func(r rune) bool {
		switch r {
		case '、', '，', ',', ';', '；', '&', '/', '／', '·', '・', '+', '×':
			return true
		}
		return false
	})
	out := fields[:0]
	for _, f := range fields {
		if f != "" {
			out = append(out, f)
		}
	}
	return out
}

// normalizeArtistPart 歌手名风格写法归一：感叹号常代替字母 i
// （R!N=RIN、P!nk=Pink），其余标点去掉（G.E.M.=GEM）。
// captain 实测《Call your name (Gv)》源歌手「澤野弘之、
// RIN/Gemie」，QQ 真候选同名同专辑 259s 但歌手写
// 「澤野弘之、R!N/Gemie」，rin 与 r!n 对不上被严格匹配拒，
// 酷我候选只剩主唱也被双向规则拒，整首取链失败。
// artistAlias 跨语言署名别名：酷我/波点韩文原名与酷狗中文名
// 是同一人。captain 实测《Angel》尹美莱、Tiger JK、Bizzy：
// 酷我/波点真候选 255s 歌手写「윤미래&Tiger JK&비지」，
// 双向全对上规则下韩文段对不上中文段被拒；旧任一对上时靠
// Tiger JK 一段能播，严格化后整首失败。只加实证别名，不猜。
// 2026-12-13 审计抽样 50 首多语种热门（酷狗署名为源，
// QQ/酷我/波点匿名探候选）同类误拒实证：아이유=IU、
// 펀치=Punch、첸=CHEN、볼빨간사춘기=脸红的思春期、
// 딘=DEAN（酷我/波点真候选同名同时长被拒）；日文译名
// 滨崎步=浜崎あゆみ、宇多田光=宇多田ヒカル、爱缪=
// あいみょん（QQ 真候选被拒）。에일리/지코 见酷狗署名
// 「에일리 (AILEE)」「ZICO (지코)」括号对照。
var artistAlias = map[string]string{
	"윤미래":        "尹美莱",
	"비지":         "bizzy",
	"아이유":        "iu",
	"펀치":         "punch",
	"첸":          "chen",
	"볼빨간사춘기":     "脸红的思春期",
	"딘":          "dean",
	"에일리":        "ailee",
	"지코":         "zico",
	"滨崎步":        "滨崎あゆみ",
	"宇多田光":       "宇多田ヒカル",
	"爱缪":         "あいみょん",
	"李知恩":        "iu",
	"灿烈":         "chanyeol",
	"太阳":         "taeyang",
	"权志龙":        "g-dragon",
	"鸟叔":         "psy",
	"防弹少年团":      "bts",
	"生物股长":       "いきものがかり",
	"tkfrom凛冽时雨": "tkfrom凛として時雨",
	// 200 首审计实证：Yiruma 中文名李闰珉、韩文名이루마
	// （QQ/波点真候选同时长被拒）；初音ミク QQ 署名初音未来；
	// ゆうゆ 本名篠螺悠那（深海少女 Live 真候选）。
	"李闰珉":  "yiruma",
	"이루마":  "yiruma",
	"신용재":  "申容财",
	"미":    "miiii",
	"初音未来": "初音ミク",
	"篠螺悠那": "ゆうゆp",
	// captain 实测《Avid》酷狗署名瑞葵、酷我/波点真候选
	// 250s 署名 mizuki（同一人，SawanoHiroyuki[nZk] 主唱），
	// 别名缺失整首补播失败。
	"瑞葵": "mizuki",
}

// artistCharVariant 繁简/日式汉字异体归一（只用于歌手名）：
// 酷狗「藤井風/米津玄師/大塚愛/高橋洋子/優里」与 QQ
// 「藤井风/米津玄师/大塚爱/高桥洋子/优里」是同一人，
// 审计实证藤井风真候选被拒。只收歌手名常见字，不做
// 全量繁简转换（歌名匹配不动，防串版）。
var artistCharVariant = map[rune]rune{
	'師': '师', '風': '风', '愛': '爱', '優': '优', '橋': '桥',
	'浜': '滨', '澤': '泽', '龍': '龙', '櫻': '樱', '島': '岛',
	'國': '国', '樂': '乐', '聲': '声', '夢': '梦', '戀': '恋',
	'邊': '边', '遠': '远', '達': '达', '進': '进', '選': '选',
	'還': '还', '這': '这', '們': '们', '個': '个', '來': '来',
	'時': '时', '會': '会', '過': '过', '為': '为', '與': '与',
	'無': '无', '開': '开', '關': '关', '門': '门', '問': '问',
	'間': '间', '聞': '闻', '陽': '阳', '陰': '阴', '陸': '陆',
	'隊': '队', '階': '阶', '際': '际', '隨': '随', '難': '难',
	'靈': '灵', '靜': '静', '響': '响', '頂': '顶', '順': '顺',
	'須': '须', '預': '预', '領': '领', '頭': '头', '題': '题',
	'顏': '颜', '類': '类', '顧': '顾', '飛': '飞', '飯': '饭',
	'飲': '饮', '館': '馆', '馬': '马', '鳥': '鸟', '魚': '鱼',
	'鳳': '凤', '鳴': '鸣', '黃': '黄', '點': '点', '齊': '齐',
	'齒': '齿', '齡': '龄', '龜': '龟', '華': '华', '葉': '叶',
	'萬': '万', '東': '东', '車': '车', '長': '长', '見': '见',
	'貝': '贝', '負': '负', '財': '财', '責': '责', '賢': '贤',
	'敗': '败', '貨': '货', '質': '质', '購': '购', '貓': '猫',
	'韓': '韩', '韻': '韵', '顯': '显', '驗': '验', '驚': '惊',
	'體': '体', '髮': '发', '鬥': '斗', '鬧': '闹', '鬱': '郁',
	'魯': '鲁', '鮮': '鲜', '麗': '丽', '麥': '麦', '麼': '么',
	'黨': '党', '齋': '斋', '龐': '庞',
}

// foldDiacritic 拉丁变音符号折叠：ROSÉ=ROSE、Beyoncé=
// Beyonce、JAŸ-Z=JAY-Z、Kê$hĀ=Ke$ha（审计实证波点
// 《TiK ToK》真候选 219s 歌手写 Kê$hĀ 被拒）。
func foldDiacritic(r rune) rune {
	switch r {
	case 'à', 'á', 'â', 'ã', 'ä', 'å', 'ā', 'ă', 'ą', 'ǎ', 'ạ', 'ả', 'ấ', 'ầ', 'ẩ', 'ẫ', 'ậ', 'ắ', 'ằ', 'ẳ', 'ẵ', 'ặ':
		return 'a'
	case 'ç', 'ć', 'ĉ', 'ċ', 'č':
		return 'c'
	case 'ď', 'đ', 'ð':
		return 'd'
	case 'è', 'é', 'ê', 'ë', 'ē', 'ĕ', 'ė', 'ę', 'ě', 'ẹ', 'ẻ', 'ẽ', 'ế', 'ề', 'ể', 'ễ', 'ệ':
		return 'e'
	case 'ĝ', 'ğ', 'ġ', 'ģ':
		return 'g'
	case 'ĥ', 'ħ':
		return 'h'
	case 'ì', 'í', 'î', 'ï', 'ĩ', 'ī', 'ĭ', 'į', 'ı', 'ị', 'ỉ':
		return 'i'
	case 'ĵ':
		return 'j'
	case 'ķ':
		return 'k'
	case 'ĺ', 'ļ', 'ľ', 'ŀ', 'ł':
		return 'l'
	case 'ñ', 'ń', 'ņ', 'ň', 'ŋ':
		return 'n'
	case 'ò', 'ó', 'ô', 'õ', 'ö', 'ø', 'ō', 'ŏ', 'ő', 'ǒ', 'ọ', 'ỏ', 'ố', 'ồ', 'ổ', 'ỗ', 'ộ', 'ớ', 'ờ', 'ở', 'ỡ', 'ợ':
		return 'o'
	case 'ŕ', 'ŗ', 'ř':
		return 'r'
	case 'ś', 'ŝ', 'ş', 'š', 'ș':
		return 's'
	case 'ţ', 'ť', 'ŧ', 'ț':
		return 't'
	case 'ù', 'ú', 'û', 'ü', 'ũ', 'ū', 'ŭ', 'ů', 'ű', 'ų', 'ǔ', 'ụ', 'ủ', 'ứ', 'ừ', 'ử', 'ữ', 'ự':
		return 'u'
	case 'ý', 'ÿ', 'ŷ', 'ỵ', 'ỷ', 'ỹ':
		return 'y'
	case 'ź', 'ż', 'ž':
		return 'z'
	case 'æ':
		return 'a' // æ 折 a（后跟 e 时 contains 仍可能对不上，歌手名罕见）
	case 'œ':
		return 'o'
	case 'ß':
		return 's'
	}
	return r
}

func normalizeArtistPart(v string) string {
	return normalizeArtistPartMode(v, true)
}

// normalizeArtistPartMode bangI=true 时 ! 读 i（R!N=RIN），
// false 时 ! 直接去掉（Panic! At The Disco=Panic At The
// Disco，审计抽样英文标点艺名）。$ 读 s（ke$ha=Kesha、
// A$AP=ASAP，审计实证）。两种读法都试，任一对上算对上。
func normalizeArtistPartMode(v string, bangI bool) string {
	if alias, ok := artistAlias[v]; ok {
		v = alias
	}
	var b strings.Builder
	for _, r := range v {
		switch {
		case r == '!' || r == '！':
			if bangI {
				b.WriteRune('i')
			}
		case r == '$' || r == '＄':
			b.WriteRune('s')
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			r = simpRune(r)
			b.WriteRune(foldDiacritic(r))
		}
	}
	return b.String()
}

// artistPartMatch 单个歌手段对上：! 两种读法都试
// （R!N=RIN 读 i、Panic! At The Disco 去掉）。
func artistPartMatch(a, b string) bool {
	if learnedAliasMatch(normalizeArtistPart(a), normalizeArtistPart(b)) {
		return true
	}
	for _, bangI := range []bool{true, false} {
		na := normalizeArtistPartMode(a, bangI)
		nb := normalizeArtistPartMode(b, bangI)
		if na != "" && nb != "" && (strings.Contains(nb, na) || strings.Contains(na, nb)) {
			return true
		}
	}
	return false
}

// artistSubsetMatch 署名子集：候选歌手段全部能在源里对上、
// 或源全部能在候选里对上（至少一段对上）。单独用会放独唱/
// 合唱版，只在专辑+时长都精确时才用（见 pickFallbackSong）。
func artistSubsetMatch(want, cand string) bool {
	wp, cp := artistParts(want), artistParts(cand)
	if len(wp) == 0 || len(cp) == 0 {
		return false
	}
	allIn := func(parts, pool []string) bool {
		for _, p := range parts {
			ok := false
			for _, q := range pool {
				if artistPartMatch(p, q) {
					ok = true
					break
				}
			}
			if !ok {
				return false
			}
		}
		return true
	}
	return allIn(cp, wp) || allIn(wp, cp)
}

// normalizeAlbum 专辑名归一（子集署名精确比对用）：
// 小写、去空白标点、繁简异体同歌手表。
func normalizeAlbum(v string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(v)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			r = simpRune(r)
			b.WriteRune(foldDiacritic(r))
		}
	}
	return b.String()
}

func artistMatch(want, cand string) bool {
	wp, cp := artistParts(want), artistParts(cand)
	if len(wp) == 0 || len(cp) == 0 {
		return false
	}
	match := artistPartMatch
	// 双向全对上（旧任一对上算对上）：源「邓紫棋」候选
	// 「张新航&邓紫棋」是翻唱合唱版、源「徐良、小凌」候选只剩
	// 「徐良」是独唱版，都曾能混过。G.E.M.邓紫棋 这类署名前缀
	// 靠 contains 仍对上，不误杀（坏女孩教训）。
	for _, w := range wp {
		ok := false
		for _, c := range cp {
			if match(w, c) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	for _, c := range cp {
		ok := false
		for _, w := range wp {
			if match(w, c) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	return true
}

// albumVersionTag 专辑名里的版本标记：候选歌名干净、专辑是
// Demo/Live/演唱会专辑时，音频是另一版。captain 实测《越来越
// 不懂》蔡健雅：原版专辑 Goodbye & Hello 249s，Demo 专辑
// 「Close To 蔡健雅 Original X Tanya Demo」229s，歌名歌手都
// 一样无标记，只查歌名版本标记漏掉这一版。
func albumVersionTag(album string) string {
	lower := strings.ToLower(toSimplified(album))
	for _, tag := range []string{"demo", "live", "演唱会", "现场", "伴奏", "翻唱", "dj", "remix", "unplugged", "acoustic", "instrumental", "消音", "cover"} {
		if strings.Contains(lower, tag) {
			return tag
		}
	}
	return ""
}

// hardVersionTag 硬异版标记：带这些词的歌名与无标记版是
// 不同录音（Live/DJ/翻唱/变速/语种等），时长精确相等也不放行。
// 200 首审计：副标题/出处/编制括号（一无所有（我曾经问个不休）、
// Moonlight Sonata (Beethoven)、Sunflower (Spider-Man: Into
// the Spider-Verse)、春江花月夜（民乐合奏版）、二泉映月（二胡版）、
// Hope (Original Mix)）真候选同歌手同时长到秒被版本标记误拒；
// 这类软标记在歌手全对上+时长精确相等时认同一录音，硬标记仍拒
// （消愁 Live/STAY Explicit/中英文版儿歌防线不变）。
func hardVersionTag(name string) bool {
	low := strings.ToLower(toSimplified(name))
	for _, kw := range []string{"live", "dj", "remix", "cover", "karaoke", "instrumental", "acoustic", "demo", "sped", "slowed", "nightcore", "explicit", "clean", "part", "伴奏", "翻唱", "现场", "直播", "演唱会", "合唱", "片段", "试听", "男版", "女版", "烟嗓", "变速", "加速", "环绕", "3d", "8d", "混音", "纯音乐", "氛围版", "情绪版", "伤感版", "节奏版", "改编", "新唱", "中英文", "英文版", "英语版", "中文版", "国语", "普通话", "粤语", "韩语", "日语", "韩文版", "日文版", "korean ver", "japanese ver", "english ver", "jp version"} {
		if strings.Contains(low, kw) {
			return true
		}
	}
	// 横线后缀（- Part 2 / - Live / - 副标题）仍严格区分。
	return strings.Contains(name, " - ")
}

// hasAngleSibling 池里有同名同专辑同时长的尖括号伴奏兄弟版。
func hasAngleSibling(candidates []model.Song, c *model.Song) bool {
	for i := range candidates {
		o := &candidates[i]
		if o.ID == c.ID || o.Duration != c.Duration {
			continue
		}
		if strings.HasPrefix(versionTag(o.Name), "angle:") &&
			normalizeSongTitle(o.Name) == normalizeSongTitle(c.Name) &&
			normalizeAlbum(o.Album) == normalizeAlbum(c.Album) {
			return true
		}
	}
	return false
}

// langUntaggedOK 语种标记窄例外：源歌带单一语种标记
// （如「越难越爱 (粤语版)」lang:yue），候选无标记、全歌手
// 对上、时长精确相等，且池里有同名同歌手同专辑同时长的
// 异语种兄弟版（如酷我「越难越爱 (普通话版)」241s 与无
// 标记版同在 Love Collection 专辑）——平台把异语种版显式
// 标出来，无标记版正是源歌语种的原版，旧逻辑因源歌含硬
// 标记「粤语版」连软标记例外都不给，整首误拒（captain
// 2026-12-13 实测全平台没同版）。无异语种兄弟版证明时
// 不放行：波点把普通话版标记剥掉与粤语版同名同时长同
// 专辑，分不清就不补，防串普通话版。池里已有显式同语种
// 候选（同名全歌手时长精确）时也不放行无标记版，显式
// 标记的才是确证，防无标记异语种版抢先。
func langUntaggedOK(candidates []model.Song, c, song *model.Song, wantTag string) bool {
	if !strings.HasPrefix(wantTag, "lang:") || strings.Contains(wantTag, "|") ||
		versionTag(c.Name) != "" || hardVersionTag(c.Name) ||
		song.Duration <= 0 || c.Duration != song.Duration ||
		!artistMatch(song.Artist, c.Artist) ||
		albumVersionTag(c.Album) != albumVersionTag(song.Album) ||
		normalizeAlbum(c.Album) == "" {
		return false
	}
	otherLangSibling := false
	for i := range candidates {
		o := &candidates[i]
		if o.ID == c.ID || o.Duration != c.Duration ||
			normalizeSongTitle(o.Name) != normalizeSongTitle(c.Name) ||
			normalizeAlbum(o.Album) != normalizeAlbum(c.Album) ||
			!artistMatch(song.Artist, o.Artist) {
			continue
		}
		tag := versionTag(o.Name)
		if tag == wantTag {
			return false // 已有显式同语种版，无标记版不抢
		}
		if strings.HasPrefix(tag, "lang:") && !strings.Contains(tag, "|") {
			otherLangSibling = true
		}
	}
	return otherLangSibling
}

// pickFallbackSong 补播严格匹配：同名 + 歌手必须对上（空歌手不算
// 对上，旧逻辑 strings.Contains(x,"") 恒真）+ 歌名/专辑版本标记
// 一致 + 时长接近（双方都有时长时差 >10s 直接淘汰）。拿不准宁可
// 不补，不要货不对板。在合格候选里选时长最接近的；候选时长未知
// 不当满分（旧 diff=0 会抢在真候选前面），只在没有已知时长候选
// 时才用；源时长未知时，合格候选时长分成相差 >10s 的几堆说明
// 有多个版本，选候选最多的一堆（原版在各平台通常最常见），
// 堆内取第一个。
func pickFallbackSong(candidates []model.Song, song *model.Song) *model.Song {
	hits := pickFallbackSongs(candidates, song)
	if len(hits) == 0 {
		return nil
	}
	return hits[0]
}

// pickFallbackSongs 合格候选按可信度排序返回多个：同一录音在
// 平台常有多个 id（单曲/专辑/合集），第一个取链失败（权益/
// 死链）时逐个试下一个，不再一棵树吊死（根治取链失败：
// 候选池扩大到多候选降级）。排序：全歌手优先、时长差小优先、
// 时长未知垫底；源时长未知时人最多一堆的排前面。
func pickFallbackSongs(candidates []model.Song, song *model.Song) []*model.Song {
	_ = normalizeSongTitle(song.Name)
	wantTag := versionTag(song.Name)
	wantAlbumTag := albumVersionTag(song.Album)
	type qualifiedSong struct {
		song *model.Song
		full bool // 歌手双向全对上；子集例外为 false
	}
	var qualified []qualifiedSong
	for i := range candidates {
		c := &candidates[i]
		if !titlesMatch(c.Name, song.Name) {
			continue
		}
		versionOK, versionMaxDiff := versionTagsCompatible(song, c)
		if !versionOK {
			// 软标记例外：歌手全对上+时长精确相等+双方都无硬
			// 异版标记时，括号副标题/出处/编制差异认同一录音
			// （200 首审计实证，见 hardVersionTag）。专辑版本
			// 标记（Demo/Live 专辑）不在例外内。
			if albumVersionTag(c.Album) != wantAlbumTag ||
				song.Duration <= 0 || c.Duration != song.Duration ||
				hardVersionTag(song.Name) || hardVersionTag(c.Name) ||
				!artistMatch(song.Artist, c.Artist) {
				// 人声标记窄例外：源歌无标记但歌手含主唱
				// （Call your name 澤野弘之、R!N/Gemie），候选
				// 「(Gv)」只署作曲家、同专辑同时长精确，且池里
				// 有尖括号伴奏兄弟版「<gv>」——圆括号版正是人声
				// 版，旧逻辑整首误拒（captain 17:50 实测酷我/
				// 波点没同版）。无伴奏兄弟版证明时不放行，
				// 伴奏版 angle 标记本身永不进此例外。
				gvOK := wantTag == "" && versionTag(c.Name) == "paren:gv" &&
					song.Duration > 0 && c.Duration == song.Duration &&
					artistSubsetMatch(song.Artist, c.Artist) &&
					len(artistParts(c.Artist)) < len(artistParts(song.Artist)) &&
					normalizeAlbum(c.Album) != "" &&
					(song.Album == "" || normalizeAlbum(song.Album) == normalizeAlbum(c.Album)) &&
					hasAngleSibling(candidates, c)
				if !gvOK && !langUntaggedOK(candidates, c, song, wantTag) {
					continue
				}
			}
		}
		if !versionOK {
			versionMaxDiff = 10 // 软标记/人声/语种例外已要求时长精确，沿用原上限
		}
		fullArtist := artistMatch(song.Artist, c.Artist) || remixQualifierArtistOK(song, c)
		if !fullArtist {
			// 署名子集例外：同专辑（归一精确相等、非空）+
			// 时长差 ≤2s + 歌名/版本标记已精确一致时，
			// 是同一录音署名不全，不是独唱/合唱异版。
			// captain 实测《Call your name (Gv)》酷我/波点
			// 候选只署「澤野弘之」（缺 RIN/Gemie），但专辑
			// 同为进击巨人 Season3 OST、时长同 259s。
			// 专辑对不上/时长差大仍拒（坏女孩独唱版防线）。
			diff := song.Duration - c.Duration
			if diff < 0 {
				diff = -diff
			}
			album := normalizeAlbum(song.Album)
			// 源专辑为空是歌单常态（knight 历史/队列 album 全空，
			// captain 实测 Call your name 子集例外从没触发）：
			// 此时要求更严——时长精确相等、候选专辑非空、候选
			// 署名是源的子集（只署主唱），才认同一录音。
			emptyAlbumOK := album == "" && normalizeAlbum(c.Album) != "" &&
				diff == 0 && artistSubsetMatch(song.Artist, c.Artist) &&
				len(artistParts(c.Artist)) < len(artistParts(song.Artist))
			// 反向子集（200 首审计《Mortals》Warriyo）：源只署
			// 主唱、候选多署 featuring 歌手（Laura Brehm），
			// 时长精确相等且候选专辑就是歌名单曲专辑时认同一
			// 录音；专辑不是歌名/时长不精确仍拒（往后余生
			// 合唱版时长差 41s 防线不变）。
			reverseSubsetOK := album == "" && diff == 0 &&
				artistSubsetMatch(song.Artist, c.Artist) &&
				len(artistParts(song.Artist)) < len(artistParts(c.Artist)) &&
				normalizeAlbum(c.Album) == normalizeSongTitle(song.Name)
			if !(album != "" && album == normalizeAlbum(c.Album) && diff <= 2 &&
				artistSubsetMatch(song.Artist, c.Artist)) && !emptyAlbumOK && !reverseSubsetOK {
				continue
			}
			if song.Duration <= 0 || c.Duration <= 0 {
				continue
			}
		}
		if song.Duration > 0 && c.Duration > 0 {
			diff := song.Duration - c.Duration
			if diff < 0 {
				diff = -diff
			}
			if diff > versionMaxDiff {
				continue
			}
		}
		qualified = append(qualified, qualifiedSong{c, fullArtist})
	}
	// 子集歧义防线：OST 人声版与伴奏版同专辑同时长、只署
	// 作曲家，平台还会剥伴奏标记（波点实证：酷我同 id
	// 「<gv> (Instrumental)」到波点只剩「<gv>」）。但子集
	// 候选能进名单说明其版本标记与源歌精确一致（软标记例外
	// 只给全歌手），兄弟版标记不同反而证明候选就是源歌那一
	// 版——captain 2026-12-13 回归实测：源「(Gv)」、酷我/
	// 波点人声版「(Gv)」259s 与伴奏版「<gv>」同池，旧防线
	// 把人声版一并误杀，QQ 接口 500 时整首播不了（候选池
	// 合并后兄弟版必在池，误杀从偶发变必发）。只有兄弟版
	// 标记与候选相同（同名同专辑同时长同标记、标题写法不同）
	// 才真分不清，宁可不补；全歌手候选不受影响。
	filtered := qualified[:0]
	for _, q := range qualified {
		if !q.full && q.song.Duration > 0 && normalizeAlbum(q.song.Album) != "" {
			ambiguous := false
			for i := range candidates {
				o := &candidates[i]
				if o.ID == q.song.ID || o.Name == q.song.Name || o.Duration <= 0 {
					continue
				}
				if versionTag(o.Name) != versionTag(q.song.Name) {
					continue
				}
				d := o.Duration - q.song.Duration
				if d < 0 {
					d = -d
				}
				if d <= 2 && normalizeSongTitle(o.Name) == normalizeSongTitle(q.song.Name) &&
					normalizeAlbum(o.Album) == normalizeAlbum(q.song.Album) {
					ambiguous = true
					break
				}
			}
			if ambiguous {
				continue
			}
		}
		filtered = append(filtered, q)
	}
	qualified = filtered
	if len(qualified) == 0 {
		return nil
	}
	// 全歌手候选优先于子集例外：歌手齐全证明是人声版，
	// 子集候选可能是同专辑伴奏版，时长再精确也不抢。
	// 子集只在没有全歌手候选时才进名单。
	var fullOnly []qualifiedSong
	for _, q := range qualified {
		if q.full {
			fullOnly = append(fullOnly, q)
		}
	}
	if len(fullOnly) > 0 {
		qualified = fullOnly
	}
	diffOf := func(c *model.Song) int {
		if song.Duration <= 0 || c.Duration <= 0 {
			return 1 << 30
		}
		d := song.Duration - c.Duration
		if d < 0 {
			d = -d
		}
		return d
	}
	clusterOf := func(c *model.Song) int {
		if c.Duration <= 0 {
			return 0
		}
		count := 0
		for _, oq := range qualified {
			if oq.song.Duration > 0 {
				d := c.Duration - oq.song.Duration
				if d < 0 {
					d = -d
				}
				if d <= 10 {
					count++
				}
			}
		}
		return count
	}
	sort.SliceStable(qualified, func(i, j int) bool {
		if song.Duration > 0 {
			return diffOf(qualified[i].song) < diffOf(qualified[j].song)
		}
		ci, cj := clusterOf(qualified[i].song), clusterOf(qualified[j].song)
		if ci != cj {
			return ci > cj
		}
		return qualified[i].song.Duration > 0 && qualified[j].song.Duration <= 0
	})
	out := make([]*model.Song, 0, len(qualified))
	seenID := map[string]bool{}
	for _, q := range qualified {
		if q.song.ID != "" && seenID[q.song.ID] {
			continue
		}
		seenID[q.song.ID] = true
		out = append(out, q.song)
	}
	return out
}

// fallbackQualities 补播取链的档位顺序：先所要档位，拿不到
// 逐档降级。之前把 hires 原样传给各平台，歌曲在该平台最高
// 只有 lossless/320k 时严格校验直接失败，明明有歌补不了。
// auto/未知档位按 high 起降（补播不强求最高档，能播优先）。
func fallbackQualities(requested string) []string {
	if qualityIndex(normalizeQuality(requested)) < 0 {
		return []string{"high", "standard"}
	}
	return append([]string{normalizeQuality(requested)}, degradeTiers(requested)...)
}

// fallbackResult 单个平台补播尝试的结果。失败时 fail 是给
// captain 看的人话原因（哪个平台、登录失效还是无版权），
// 汇总进取链失败提示，不再笼统「试试重登录」让人猜重登哪个。
type fallbackResult struct {
	url, platform, ext, quality string
	ok                          bool
	fail                        string
	fails                       []fallbackResult
	// kind：platform=来源平台直取、fallback=跨平台搜同版、
	// 空=酷狗源歌直取（前端不标补播）。
	kind string
	// exact：按歌曲 ID 直取（身份确定），同音质时优先于
	// 搜索候选，防串歌；不是平台优先。
	exact bool
	order int
	// skipped：竞速已出结果、延迟启动的搜索尝试被取消。
	skipped bool
}

// platformDisplayName 平台中文名（报错用）。
func platformDisplayName(name string) string {
	if name == "kugou" || name == "kugou-fallback" {
		return "酷狗"
	}
	if name == kugouLitePlatform || name == "kugou-lite-fallback" {
		return "酷狗概念版"
	}
	if cn, ok := platformPlaylistNames[name]; ok {
		return cn
	}
	return name
}

// classifyPlatformFail 把平台接口错误翻成人话并标明平台：
// 登录失效类明确说重登录哪个平台，版权/权益类说无版权，
// 接口无响应类说接口异常。没证据不乱断言登录失效。
func classifyPlatformFail(name string, err error) string {
	cn := platformDisplayName(name)
	if err == nil {
		return cn + "取链失败"
	}
	msg := strings.ToLower(err.Error())
	// 裸 403/forbidden 是接口拒绝/风控，没证据断言登录失效
	// （网易搜索端点 403 曾误导 captain 重扫，登录其实有效）；
	// 汽水 1000006/ERR_REQUEST_FORBIDDEN 是实证登录失效码，保留。
	for _, mark := range []string{"1000016", "1000006", "err_request_forbidden", "登录失效", "未登录", "unauthorized", "401"} {
		if strings.Contains(msg, mark) {
			return cn + "登录可能已失效，请在登录页重登录" + cn
		}
	}
	for _, mark := range []string{"20018", "未解锁", "试听", "无版权", "版权", "付费", "vip", "status=3", "status=7"} {
		if strings.Contains(msg, mark) {
			return cn + "无版权或账号权益不足"
		}
	}
	for _, mark := range []string{"empty response", "403", "forbidden", "500", "502", "503", "429", "412", "timeout", "deadline", "connection", "eof", "reset"} {
		if strings.Contains(msg, mark) {
			return cn + "接口无响应"
		}
	}
	return cn + "取链失败"
}

// kugouFailText 酷狗取链失败的人话原因：已有明确原因
// （未登录/仅网页登录缺 App 字段）原样保留并标明重登酷狗；
// 逐档全失败没证据断言登录失效，如实说无版权或取链失败。
func kugouFailText(err error) string {
	if err != nil {
		msg := err.Error()
		if strings.Contains(msg, "扫码") || strings.Contains(msg, "尚未登录") || strings.Contains(msg, "已被顶掉") {
			return msg
		}
	}
	return "酷狗无版权或取链失败"
}

// tryFallbackPlatform 单个平台补播：搜同名同歌手、逐档降级取链。
// 搜索/取链各 8 秒上限（旧 20 秒，串行时一个平台卡住整首歌
// 就没声几十秒）。
// fallbackKeywords 补播搜索关键词逐级放宽：全歌手串→歌名+
// 首位歌手→只歌名。captain 实测《Angel》QQ 登录态搜全串
// 只回 3 候选且无真候选（本地匿名同关键词回 10 首含真
// 候选），一家搜索召回差就整首失败。放宽只扩大候选池，
// 严格匹配（同名+歌手双向+版本+时长）不变，不串歌。
func fallbackKeywords(song *model.Song) []string {
	seen := map[string]bool{}
	var out []string
	add := func(kw string) {
		kw = strings.TrimSpace(kw)
		if kw != "" && !seen[kw] {
			seen[kw] = true
			out = append(out, kw)
		}
	}
	add(toSimplified(song.Name + " " + song.Artist))
	// Live/Remix 版完整后缀国内搜索常只回录音室版，紧跟补
	// 版本词变体（主标题+Live/现场版/Remix），候选池先有同版。
	for _, kw := range versionSearchKeywords(song) {
		add(toSimplified(kw))
	}
	add(song.Name + " " + song.Artist)
	parts := strings.FieldsFunc(song.Artist, func(r rune) bool {
		switch r {
		case '、', '，', ',', ';', '；', '&', '/', '／':
			return true
		}
		return false
	})
	if len(parts) > 0 {
		add(toSimplified(song.Name + " " + strings.TrimSpace(parts[0])))
		add(song.Name + " " + strings.TrimSpace(parts[0]))
	}
	add(toSimplified(song.Name))
	add(song.Name)
	return out
}

// validateFallbackURL 补播/直取链接探活：取到 URL 不等于能播
// （captain 实测酷我补播 Hi-Res stream 秒断、反复重取同一死链，
// 竞速先成功先播把死链当成功，QQ 真链反而没机会）。探活失败
// 当该档失败继续降级/等其他平台；探到实际格式与声称档位不符
// 时如实降标（波点 hires 实测回 MP3 字节却报 flac/Hi-Res）。
func validateFallbackURL(u, claimedQuality string, duration int) (ext, actualQuality string, ok bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	ext, size := probeAudioHead(ctx, u)
	if ext == "" {
		return "", "", false
	}
	actualQuality = claimedQuality
	if size > 0 && duration > 0 {
		if got := normalizeQuality(classifyKugouQuality(ext, 0, size, duration)); got != "" {
			// 只降不升：平台声称档位是上限，探活分类更低时
			// 如实报低的；分类更高不冒充（体积推断有误差）。
			if qualityIndex(got) > qualityIndex(claimedQuality) {
				actualQuality = got
			}
		}
	} else if (claimedQuality == "hires" || claimedQuality == "lossless") &&
		ext != "flac" && ext != "ape" && ext != "wav" {
		// 声称无损实际是 mp3/ogg 且体积未知：最高按 high 报，
		// 不再把 MP3 标 Hi-Res。
		actualQuality = "high"
	}
	return ext, actualQuality, true
}

// transientSearchErr 搜索瞬时失败（接口 500/502/503/429、
// 超时、空响应、412 风控）：值得重试一次或换关键词继续，
// 不该一家搜索抖一下整平台放弃（captain 实测 Avid：QQ 搜索
// 接口全 500，旧逻辑第一关键词失败直接整平台返回）。
func transientSearchErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, mark := range []string{"500", "502", "503", "429", "412", "timeout", "deadline", "empty response", "connection", "eof", "reset"} {
		if strings.Contains(msg, mark) {
			return true
		}
	}
	return false
}

// bilibiliTitleCandidates B站候选是视频：标题常为
// 「【Hi-Res无损】｜《罗生门（Follow）》- 梨冻紧/Wiz_H张子豪 -…」、
// Artist 是 UP 主，严格同名同歌手永远对不上，B站补播形同虚设
// （captain 2026-12-13 实测《罗生门》酷狗无版权、网易登录失效、
// QQ 500、汽水空响应、酷我/波点只有翻唱版，B站明明有原版
// 音频视频 244s 却报没找到同版）。窄例外：标题归一后同时含
// 歌名与全部歌手段、时长差 ≤6s（视频常多几秒片头尾）、标题
// 无伴奏/翻唱/教学/和声/背景板/3D/8D 等异版标记时，才把
// 候选改写成源歌名/歌手进严格匹配池；其余原样保留（仍被
// 严格匹配拒），防串翻唱/伴奏。
func bilibiliTitleCandidates(candidates []model.Song, song *model.Song) []model.Song {
	if song.Duration <= 0 {
		return candidates
	}
	title := normalizeAlbum(normalizeSongTitle(song.Name))
	parts := artistParts(song.Artist)
	if title == "" || len(parts) == 0 {
		return candidates
	}
	out := make([]model.Song, len(candidates))
	copy(out, candidates)
	for i := range out {
		c := &out[i]
		diff := c.Duration - song.Duration
		if diff < 0 {
			diff = -diff
		}
		if c.Duration <= 0 || diff > 6 {
			continue
		}
		low := strings.ToLower(c.Name)
		bad := false
		for _, kw := range []string{"伴奏", "翻唱", "教学", "弹唱", "吉他谱", "简谱", "乐谱", "和声", "背景板", "背景", "3d", "8d", "环绕", "ktv", "原唱", "纯音乐", "副歌", "片段", "试听", "live", "现场", "dj", "remix", "cover", "karaoke", "instrumental", "sped", "slowed", "nightcore", "变速", "加速", "烟嗓", "男版", "女版", "改编", "新唱", "合唱", "演唱会", "直播"} {
			if strings.Contains(low, kw) {
				bad = true
				break
			}
		}
		if bad {
			continue
		}
		flat := normalizeAlbum(c.Name)
		if !strings.Contains(flat, title) {
			continue
		}
		ok := true
		for _, p := range parts {
			if !strings.Contains(flat, normalizeAlbum(p)) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		c.Name = song.Name
		c.Artist = song.Artist
		c.Album = ""
	}
	return out
}

// fallbackPlatformBudget 单平台补播总预算（搜索+取链）：
// 三级关键词串行、单次 8 秒超时还重试，最坏一家拖 50 秒，
// 竞速只能等满总超时（2026-12-23 captain 实测一直缓冲）。
// 预算内单次超时取剩余时间，耗尽早停如实报，不拖整轮。
var fallbackPlatformBudget = 14 * time.Second

// errFallbackBudget 预算耗尽标记：文案避开瞬时错误标记词，
// 不被重试逻辑再打一轮。
var errFallbackBudget = fmt.Errorf("补播预算耗尽")

func tryFallbackPlatform(name string, client fallbackClient, song *model.Song, keyword, quality string) fallbackResult {
	// 熔断中直接跳过该平台（其他平台竞速不受影响），不顶着
	// 风控/接口故障连打。只拦新尝试，在途请求不中断。
	if !breakerAllow(name) {
		return fallbackResult{platform: name, fail: platformDisplayName(name) + "接口无响应"}
	}
	deadline := time.Now().Add(fallbackPlatformBudget)
	// 单次调用超时：常规 8 秒，预算剩余更少时按剩余截断；
	// 剩余不足 1 秒视为预算耗尽，调用方早停。
	callTimeout := func() (time.Duration, bool) {
		remain := time.Until(deadline)
		if remain < time.Second {
			return 0, false
		}
		if remain < 8*time.Second {
			return remain, true
		}
		return 8 * time.Second, true
	}
	// 候选池合并：三级关键词结果合并去重再严格匹配，全歌手
	// 优先与子集歧义防线在完整池上判断，不再第一关键词命中
	// 就 break（池太小会漏全歌手版、误判子集歧义）。
	var pool []model.Song
	seenID := map[string]bool{}
	total := 0
	var lastSearchErr error
	searchOK := false
	for _, kw := range fallbackKeywords(song) {
		var songs []model.Song
		var err error
		for attempt := 0; attempt < 2; attempt++ {
			timeout, ok := callTimeout()
			if !ok {
				err = errFallbackBudget
				break
			}
			songs, err = withTimeout(timeout, func() ([]model.Song, error) {
				return client.Search(kw)
			})
			breakerRecord(name, err)
			if err == nil || !transientSearchErr(err) {
				break
			}
			if attempt == 0 {
				fallbackSleep(retryBackoff(err))
			}
		}
		if err != nil {
			log.Printf("[sidecar] 补播 %s 搜索失败 kw=%q: %v（继续下一关键词）", name, kw, err)
			lastSearchErr = err
			continue
		}
		searchOK = true
		total += len(songs)
		if name == "bilibili" {
			songs = bilibiliTitleCandidates(songs, song)
		}
		for _, c := range songs {
			if c.ID != "" && seenID[c.ID] {
				continue
			}
			seenID[c.ID] = true
			pool = append(pool, c)
		}
		// 池里已有全歌手精确命中就不必再放宽关键词省时间。
		if hits := pickFallbackSongs(pool, song); len(hits) > 0 && artistMatch(song.Artist, hits[0].Artist) && hits[0].Duration == song.Duration && song.Duration > 0 {
			break
		}
	}
	if !searchOK {
		return fallbackResult{platform: name, fail: classifyPlatformFail(name, lastSearchErr)}
	}
	hits := pickFallbackSongs(pool, song)
	if len(hits) == 0 && learnAliasFromPool(pool, song) {
		// 安全条件学到新别名（同专辑同时长锚点段对上），
		// 用新别名再严格匹配一次，防线本身不放松。
		hits = pickFallbackSongs(pool, song)
	}
	if len(hits) == 0 {
		log.Printf("[sidecar] 补播 %s 没搜到同名歌曲（候选 %d 首，严格匹配未过）", name, total)
		return fallbackResult{platform: name, fail: platformDisplayName(name) + "没找到同版歌曲"}
	}
	if len(hits) > 3 {
		hits = hits[:3]
	}
	fail := platformDisplayName(name) + "取链失败"
	for _, hit := range hits {
		// 命中候选留痕：串歌时日志能直接看出补的是哪一版。
		log.Printf("[sidecar] 补播 %s 命中 %q 歌手=%q 时长=%ds 专辑=%q（源时长=%ds）",
			name, hit.Name, hit.Artist, hit.Duration, hit.Album, song.Duration)
		for _, q := range cappedFallbackQualities(name, song, quality) {
			if isDeadLink(name, hit.ID, q) {
				continue // 已知死链组合，跳过省时间
			}
			var u string
			var err error
			for attempt := 0; attempt < 2; attempt++ {
				timeout, ok := callTimeout()
				if !ok {
					err = errFallbackBudget
					break
				}
				u, err = withTimeout(timeout, func() (string, error) {
					return client.GetDownloadURLWithQuality(hit, q)
				})
				breakerRecord(name, err)
				if err == nil || !transientErr(err) {
					break
				}
				if attempt == 0 {
					fallbackSleep(retryBackoff(err))
				}
			}
			if err == nil && u != "" {
				ext, actualQ, valid := validateFallbackURL(u, q, hit.Duration)
				if !valid {
					rememberDeadLink(name, hit.ID, q)
					log.Printf("[sidecar] 补播 %s 链接探活失败 quality=%s，继续降级", name, q)
					continue
				}
				if actualQ != quality {
					log.Printf("[sidecar] 补播 %s 档位降级 %s→%s", name, quality, actualQ)
				}
				if qualityIndex(actualQ) > qualityIndex(normalizeQuality(quality)) {
					// 只记降级结果：同档成功不锁死以后升档尝试。
					rememberQualityCap(name, song, actualQ)
				}
				return fallbackResult{url: u, platform: name, ext: ext, quality: actualQ, ok: true, kind: "fallback"}
			}
			log.Printf("[sidecar] 补播 %s 取链失败 quality=%s: %v", name, q, err)
			if rightsErr(err) {
				if lower := nextLowerQuality(q); lower != "" {
					rememberQualityCap(name, song, lower)
				}
			}
			if c := classifyPlatformFail(name, err); !strings.HasSuffix(c, "取链失败") {
				fail = c
			}
			// 登录失效类错误换候选/换档位都没用，早停省时间，
			// 且文案明确重登录哪个平台。
			if strings.Contains(fail, "重登录") {
				return fallbackResult{platform: name, fail: fail}
			}
		}
	}
	return fallbackResult{platform: name, fail: fail}
}

// platformSearchDelay 搜索尝试的启动延迟：来源直取先跑一小步，
// 若它立刻拿到所要档位，就不必惊动其他平台搜索（省请求、
// 少风控）。这不是平台优先——直取只拿到低档时，搜索平台
// 拿到更高档照样胜出；直取失败时搜索也已在跑。
var platformSearchDelay = 350 * time.Millisecond

// platformRaceGrace 第一家拿到可播链后，再等更高音质的窗口：
// 有版权权益优先（先有可播链才算），音质次之（窗口内更高
// 档胜出）。窗口有界，不让慢平台拖住出声。
var platformRaceGrace = 1500 * time.Millisecond

// platformAttempt 单个平台的一次取链尝试。
type platformAttempt struct {
	platform string
	exact    bool
	delay    time.Duration
	run      func() fallbackResult
}

// qualityRank 音质排序键：越小越好。auto 按 high 计（库的
// VIP 优先逻辑通常给 320k 以上，探活分类后会改成实际档）；
// 未知档位最差。
func qualityRank(q string) int {
	q = normalizeQuality(q)
	if q == "auto" {
		return qualityIndex("high")
	}
	if idx := qualityIndex(q); idx >= 0 {
		return idx
	}
	return len(qualityLadder) + 1
}

// raceTargetQuality 竞速目标档：显式档位拿到即出声（用户选了
// standard 就不为 hires 多等）；auto 以 hires 为目标，靠
// grace 窗口有界等待。
func raceTargetQuality(requested string) string {
	if qualityIndex(normalizeQuality(requested)) >= 0 {
		return normalizeQuality(requested)
	}
	return "hires"
}

// betterPlatformResult 胜负判定：音质高者胜；同音质时 ID 直取
// 胜过搜索候选（身份确定防串歌）；再同则先到者胜（速度），
// 不看平台名——酷狗不优先，来源平台也不优先。
func betterPlatformResult(r, best fallbackResult) bool {
	if qualityRank(r.quality) != qualityRank(best.quality) {
		return qualityRank(r.quality) < qualityRank(best.quality)
	}
	return r.exact && !best.exact
}

// racePlatformAttempts 全平台并行竞速（captain 2026-12-13 定：
// 不要酷狗优先，哪个平台有 VIP 且有版权哪个优先，音质次之）。
// 能拿到完整可播链即证明该账号在该平台有版权/VIP 权益
// （付费歌无权益取不到整首链，试听片段被探活/档位校验挡）；
// 第一家成功后开 grace 窗口等更高音质，拿到目标档立刻返回，
// 全失败或超时返回未成功并带各平台失败原因。落败尝试在
// 后台跑完即弃；还没启动的延迟搜索直接取消。
func racePlatformAttempts(attempts []platformAttempt, requested string, timeout, grace time.Duration) fallbackResult {
	if len(attempts) == 0 {
		return fallbackResult{}
	}
	results := make(chan fallbackResult, len(attempts))
	var cancelled atomic.Bool
	for i, a := range attempts {
		go func(order int, a platformAttempt) {
			if a.delay > 0 {
				time.Sleep(a.delay)
				if cancelled.Load() {
					results <- fallbackResult{platform: a.platform, order: order, skipped: true}
					return
				}
			}
			r := a.run()
			if r.platform == "" {
				r.platform = a.platform
			}
			r.exact = a.exact
			r.order = order
			results <- r
		}(i, a)
	}
	target := qualityRank(raceTargetQuality(requested))
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	var graceTimer *time.Timer
	var graceC <-chan time.Time
	defer func() {
		if graceTimer != nil {
			graceTimer.Stop()
		}
	}()
	var best *fallbackResult
	var fails []fallbackResult
	finish := func() fallbackResult {
		cancelled.Store(true)
		if best != nil {
			out := *best
			out.fails = fails
			return out
		}
		return fallbackResult{fails: fails}
	}
	for remaining := len(attempts); remaining > 0; {
		select {
		case r := <-results:
			remaining--
			if r.skipped {
				continue
			}
			if !r.ok {
				fails = append(fails, r)
				continue
			}
			if best == nil || betterPlatformResult(r, *best) {
				winner := r
				best = &winner
				if qualityRank(r.quality) <= target {
					return finish()
				}
			}
			if graceTimer == nil {
				if grace <= 0 {
					return finish()
				}
				// 已有档位离目标差两档以上（如只有 standard、
				// 要 hires）多等一倍，给有 VIP 高音质的平台
				// 搜+取链留时间；仍有界，不无限拖出声。
				wait := grace
				if qualityRank(best.quality)-target >= 2 {
					wait = grace * 2
				}
				graceTimer = time.NewTimer(wait)
				graceC = graceTimer.C
			}
		case <-graceC:
			return finish()
		case <-deadline.C:
			if best == nil {
				log.Printf("[sidecar] 全平台竞速 %s 未拿到链，放弃", timeout)
			}
			return finish()
		}
	}
	return finish()
}

// resolveAcrossPlatforms 全平台取链总入口：来源平台 ID 直取与
// 所有已登录平台搜同版一起竞速（酷狗也在内，非酷狗源歌时
// 酷狗搜同版参与）。严格匹配防线不变（pickFallbackSongs），
// 搜索候选拿不准不进池。全失败时 failSummary 按尝试顺序
// 汇总各平台原因（哪个要重登录、哪个无版权）。
func (s *server) resolveAcrossPlatforms(song *model.Song, quality string) (fallbackResult, string) {
	res, summary, _ := s.resolveAcrossPlatformsReport(song, quality, true)
	return res, summary
}

// resolveAcrossPlatformsReport 同 resolveAcrossPlatforms，
// 另回逐平台结构化报告（补播失败原因面板）；record=true
// 时记为最近一次报告供 /api/fallback/last 拉取。下载取链
// 传 record=false，不覆盖播放失败面板的记录。
func (s *server) resolveAcrossPlatformsReport(song *model.Song, quality string, record bool) (fallbackResult, string, *fallbackReport) {
	source := strings.TrimSpace(song.Source)
	if source == "" {
		source = "kugou"
	}
	keyword := strings.TrimSpace(song.Name + " " + song.Artist)
	var attempts []platformAttempt
	// attemptMeta 与 attempts 同序，供失败报告标直取/搜同版；
	// notLogged 记未登录没参与的平台，面板明说未登录，
	// 不再静默跳过让人猜。
	var attemptMeta []fallbackAttemptMeta
	var notLogged []string
	addAttempt := func(a platformAttempt, kind string) {
		attempts = append(attempts, a)
		attemptMeta = append(attemptMeta, fallbackAttemptMeta{platform: a.platform, kind: kind})
	}
	// 来源直取：身份确定的候选，但不优先，音质低照样输。
	switch {
	case source == "kugou" || source == kugouLitePlatform:
		// 酷狗源歌直取：正式版优先、失败概念版补（只登录
		// 一边用那一边），来源标注分清酷狗/酷狗概念版。
		addAttempt(platformAttempt{
			platform: "kugou", exact: true,
			run: func() fallbackResult {
				resolved, plat, err := s.resolveKugouDirect(song, quality)
				if err != nil {
					fail := kugouFailText(err)
					if plat == kugouLitePlatform && !strings.Contains(fail, "概念版") {
						fail = "酷狗概念版无版权或取链失败"
					}
					return fallbackResult{platform: plat, fail: fail}
				}
				q := resolved.quality
				ext := extForResolved(resolved.url, q, resolved.ext)
				if qualityIndex(normalizeQuality(q)) < 0 {
					// auto 档位未知：探活分类成实际档再参与
					// 音质排序；探活失败不判死（酷狗链可能
					// 不认 Range），按 auto 档位计。
					if probeExt, actualQ, valid := validateFallbackURL(resolved.url, "hires", song.Duration); valid {
						ext, q = probeExt, actualQ
					}
				}
				return fallbackResult{url: resolved.url, platform: plat, ext: ext, quality: q, ok: true}
			},
		}, "direct")
	case platformPlaylistNames[source] != "":
		addAttempt(platformAttempt{
			platform: source, exact: true,
			run: func() fallbackResult {
				fu, fext, gotQuality, directFail, directOK := s.resolvePlatformSong(song, quality)
				if !directOK {
					return fallbackResult{platform: source, fail: directFail}
				}
				return fallbackResult{url: fu, platform: source, ext: fext, quality: gotQuality, ok: true, kind: "platform"}
			},
		}, "direct")
	default:
		addAttempt(platformAttempt{
			platform: source, exact: true,
			run: func() fallbackResult {
				return fallbackResult{platform: source, fail: platformDisplayName(source) + "不支持直取"}
			},
		}, "direct")
	}
	// 各已登录平台搜同版（来源平台也搜：直取 ID 权益不足时，
	// 同平台另一发行 ID 可能有版权，旧补播逻辑保留）。
	for _, name := range fallbackOrder {
		cookie := s.platformCookie(name)
		if cookie == "" {
			notLogged = append(notLogged, name) // 未登录不参与，报告里明说
			continue
		}
		client, supported := s.fallbackClient(name, cookie)
		if !supported {
			continue
		}
		name, client := name, client
		addAttempt(platformAttempt{
			platform: name, delay: platformSearchDelay,
			run: func() fallbackResult {
				return tryFallbackPlatform(name, client, song, keyword, quality)
			},
		}, "search")
	}
	// 非酷狗源歌：酷狗同样搜同版参与竞速，不优先也不缺席；
	// 酷狗内部正式版优先、失败概念版补（captain 分开定），
	// 合成一个尝试顺序试，来源标注分清。只登录一边用那一边。
	if source != "kugou" && source != kugouLitePlatform {
		formalIn := s.kg.LoggedIn()
		liteIn := s.kgLite != nil && s.kgLite.LoggedIn()
		if !formalIn && !liteIn {
			notLogged = append(notLogged, "kugou")
		} else {
			addAttempt(platformAttempt{
				platform: "kugou", delay: platformSearchDelay,
				run: func() fallbackResult {
					var last fallbackResult
					if formalIn {
						if client, supported := s.fallbackClient("kugou", s.kg.Cookie()); supported {
							last = tryFallbackPlatform("kugou", client, song, keyword, quality)
							if last.ok {
								return last
							}
						}
					}
					if liteIn {
						if client, supported := s.fallbackClient(kugouLitePlatform, s.kgLite.Cookie()); supported {
							r := tryFallbackPlatform(kugouLitePlatform, client, song, keyword, quality)
							if r.ok {
								return r
							}
							if last.fail != "" {
								r.fail = last.fail + "；" + r.fail
							}
							return r
						}
					}
					return last
				},
			}, "search")
		}
	}
	// 竞速总超时 20 秒（2026-12-23 captain 实测《修炼爱情》
	// 全平台没同版等满 30 秒只显缓冲）：单平台另有总预算
	// fallbackPlatformBudget，慢平台不再拖满整轮。
	r := racePlatformAttempts(attempts, quality, 20*time.Second, platformRaceGrace)
	if r.ok {
		if r.platform != source || r.kind == "fallback" {
			log.Printf("[sidecar] 全平台竞速胜出 %s quality=%s（源平台 %s）", r.platform, r.quality, source)
		}
		rep := buildFallbackReport(song, source, quality, attemptMeta, r, "", notLogged)
		if record {
			s.recordFallbackReport(rep)
		}
		return r, "", rep
	}
	// 按尝试顺序汇总失败原因，相同文案去重。
	byOrder := map[int]string{}
	for _, f := range r.fails {
		if f.fail != "" {
			byOrder[f.order] = f.fail
		}
	}
	var parts []string
	seen := map[string]bool{}
	for i := range attempts {
		fail, ok := byOrder[i]
		if !ok || seen[fail] {
			continue
		}
		seen[fail] = true
		parts = append(parts, fail)
	}
	if len(parts) == 0 {
		parts = append(parts, "全平台取链超时")
	}
	summary := strings.Join(parts, "；")
	rep := buildFallbackReport(song, source, quality, attemptMeta, r, summary, notLogged)
	if record {
		s.recordFallbackReport(rep)
	}
	return r, summary, rep
}
