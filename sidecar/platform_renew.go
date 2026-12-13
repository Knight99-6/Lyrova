package main

// 各平台登录续期（captain 定都续上，2026-12-13）：
//   - QQ：musickey 约 3 天到期，存 refresh_key/
//     refresh_token（扫码下发已在 cookie 串里），每小时
//     检查、到期前 6 小时窗口内调 music.login.LoginServer
//     续期换新 musickey；失败不清会话。
//   - 网易云：POST /api/login/token/refresh 带 MUSIC_U，
//     Set-Cookie 合并回存（匿名实探端点 200）。
//   - B站：官方 cookie 刷新流程（info 查 refresh→RSA
//     correspond→refresh_csrf→cookie/refresh→confirm），
//     refresh_token 扫码时在 Extra 里，保存时并入凭据
//     ac_time_value 字段（此前没存，续不了）。
//   - 汽水/酷我/波点：无公开续期接口，
//     每日带登录访问官网首页，Set-Cookie 合并回存，
//     服务端若顺延 session 就接住；不假装真续期。
// 续期失败只记日志、不清登录、不挡播放。凭据值不进日志。

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const renewStampField = "lyrova_renew_at"

var (
	qqRenewURL       = "https://u.y.qq.com/cgi-bin/musicu.fcg"
	neteaseRenewURL  = "https://music.163.com/api/login/token/refresh"
	biliInfoURL      = "https://passport.bilibili.com/x/passport-login/web/cookie/info"
	biliCorrespond   = "https://www.bilibili.com/correspond/1/"
	biliRefreshURL   = "https://passport.bilibili.com/x/passport-login/web/cookie/refresh"
	biliConfirmURL   = "https://passport.bilibili.com/x/passport-login/web/confirm/refresh"
	platformProbeURL = map[string]string{
		"soda":   "https://www.qishui.com/",
		"kuwo":   "https://www.kuwo.cn/",
		"bodian": "https://bd-api.kuwo.cn/",
	}
)

// renewInterval 各平台续期检查间隔（到期窗口另算）。
var renewInterval = map[string]time.Duration{
	"qq":       time.Hour, // 每小时查、到期前 6h 内续
	"netease":  24 * time.Hour,
	"bilibili": 24 * time.Hour,
	"soda":     24 * time.Hour,
	"kuwo":     24 * time.Hour,
	"bodian":   24 * time.Hour,
}

func renewStamp(cookie string) int64 {
	v, _ := strconv.ParseInt(parseCookieFields(cookie)[renewStampField], 10, 64)
	return v
}

func withRenewStamp(cookie string, now time.Time) string {
	f := parseCookieFields(cookie)
	f[renewStampField] = strconv.FormatInt(now.Unix(), 10)
	return joinCookieFields(f)
}

// mergeSetCookies 把响应 Set-Cookie 非空字段合并进已存串。
func mergeSetCookies(cookie string, resp *http.Response) string {
	f := parseCookieFields(cookie)
	changed := false
	for _, c := range resp.Cookies() {
		if c.Name == "" || strings.TrimSpace(c.Value) == "" {
			continue
		}
		if f[c.Name] != c.Value {
			f[c.Name] = c.Value
			changed = true
		}
	}
	if !changed {
		return cookie
	}
	return joinCookieFields(f)
}

func renewHTTPClient() *http.Client { return &http.Client{Timeout: 15 * time.Second} }

func renewRequest(method, rawURL, cookie, referer string, body io.Reader, contentType string) (*http.Response, []byte, error) {
	req, err := http.NewRequest(method, rawURL, body)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	if referer != "" {
		req.Header.Set("Referer", referer)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := renewHTTPClient().Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp, raw, err
}

// --- QQ ---

// qqRenewDue musickey 约 3 天到期：登录/上次续期后
// 2 天 18 小时起（到期前 6 小时窗口）才续；无时间戳
// （旧登录）立即试一次。30 天封顶由服务端拒绝后重扫。
func qqRenewDue(cookie string, now time.Time) bool {
	stamp := renewStamp(cookie)
	if stamp == 0 {
		return true
	}
	return now.Unix()-stamp >= int64((66 * time.Hour).Seconds())
}

func renewQQ(cookie string) (string, error) {
	f := parseCookieFields(cookie)
	musickey := firstNonEmpty(f["musickey"], f["qm_keyst"], f["qqmusic_key"])
	if musickey == "" || f["refresh_key"] == "" || f["refresh_token"] == "" {
		return cookie, fmt.Errorf("qq 无 refresh_key/refresh_token，需重扫一次才有续期凭据")
	}
	loginType := 2 // QQ
	if strings.HasPrefix(musickey, "W_X_") || f["wxopenid"] != "" {
		loginType = 1 // 微信
	}
	musicID := firstNonEmpty(f["musicid"], qqUinFromCookie(cookie))
	musicIDNum, _ := strconv.ParseInt(musicID, 10, 64)
	param := map[string]any{
		"openid": f["openid"], "access_token": firstNonEmpty(f["access_token"], f["wxaccess_token"]),
		"refresh_token": f["refresh_token"], "musickey": musickey,
		"unionid": f["unionid"], "refresh_key": f["refresh_key"],
		"musicid": musicIDNum, "str_musicid": musicID, "loginMode": 2,
	}
	payload, _ := json.Marshal(map[string]any{
		"comm": map[string]any{"cv": 4747474, "ct": 24, "format": "json",
			"inCharset": "utf-8", "outCharset": "utf-8", "notice": 0,
			"platform": "yqq.json", "needNewCode": 1, "uin": musicIDNum,
			"tmeLoginType": loginType},
		"req_1": map[string]any{"module": "music.login.LoginServer",
			"method": "Login", "param": param},
	})
	resp, raw, err := renewRequest(http.MethodPost, qqRenewURL, cookie,
		"https://y.qq.com/", bytes.NewReader(payload), "application/json")
	if err != nil {
		return cookie, err
	}
	var parsed struct {
		Req1 struct {
			Code int                    `json:"code"`
			Data map[string]interface{} `json:"data"`
		} `json:"req_1"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return cookie, fmt.Errorf("qq renew parse: %w", err)
	}
	if parsed.Req1.Code != 0 {
		return cookie, fmt.Errorf("qq renew code %d", parsed.Req1.Code)
	}
	out := mergeSetCookies(cookie, resp)
	// data 里回新 musickey/refresh_* 就采纳（字段名与扫码一致）。
	fields := parseCookieFields(out)
	for _, k := range []string{"musickey", "refresh_key", "refresh_token", "access_token", "openid", "unionid"} {
		if v, ok := parsed.Req1.Data[k].(string); ok && strings.TrimSpace(v) != "" {
			fields[k] = v
		}
	}
	if mk := fields["musickey"]; mk != "" {
		fields["qm_keyst"] = mk
		fields["qqmusic_key"] = mk
	}
	return joinCookieFields(fields), nil
}

// --- 网易云 ---

func renewNetease(cookie string) (string, error) {
	if !cookieHasField(cookie, "music_u") { // cookieHasField 小写比对
		return cookie, fmt.Errorf("netease 无 MUSIC_U")
	}
	resp, raw, err := renewRequest(http.MethodPost, neteaseRenewURL, cookie,
		"https://music.163.com/", strings.NewReader(""), "application/x-www-form-urlencoded")
	if err != nil {
		return cookie, err
	}
	if resp.StatusCode != http.StatusOK {
		return cookie, fmt.Errorf("netease renew http %d", resp.StatusCode)
	}
	var parsed struct {
		Code int `json:"code"`
	}
	_ = json.Unmarshal(raw, &parsed)
	if parsed.Code != 0 && parsed.Code != 200 {
		return cookie, fmt.Errorf("netease renew code %d", parsed.Code)
	}
	return mergeSetCookies(cookie, resp), nil
}

// --- B站 ---

const biliPubKeyPEM = "-----BEGIN PUBLIC KEY-----\n" +
	"MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDLgd2OAkcGVtoE3ThUREbio0Eg\n" +
	"Uc/prcajMKXvkCKFCWhJYJcLkcM2DKKcSeFpD/j6Boy538YXnR6VhcuUJOhH2x71\n" +
	"nzPjfdTcqMz7djHum0qSZA0AyCBDABUqCrfNgCiJ00Ra7GmRj+YCK1NJEuewlb40\n" +
	"JNrRuoEUXpabUzGB8QIDAQAB\n-----END PUBLIC KEY-----"

func biliCorrespondPath(ts int64) (string, error) {
	block, _ := pem.Decode([]byte(biliPubKeyPEM))
	if block == nil {
		return "", fmt.Errorf("bili pubkey decode")
	}
	pubAny, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return "", err
	}
	pub, ok := pubAny.(*rsa.PublicKey)
	if !ok {
		return "", fmt.Errorf("bili pubkey type")
	}
	enc, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, pub,
		[]byte(fmt.Sprintf("refresh_%d", ts)), nil)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(enc), nil
}

var biliRefreshCSRFRe = regexp.MustCompile(`id="1-name">([^<]+)<`)

func renewBilibili(cookie string) (string, error) {
	f := parseCookieFields(cookie)
	refreshToken := firstNonEmpty(f["ac_time_value"], f["refresh_token"])
	if f["SESSDATA"] == "" || refreshToken == "" {
		return cookie, fmt.Errorf("bilibili 无 refresh_token，需重扫一次才有续期凭据")
	}
	_, raw, err := renewRequest(http.MethodGet,
		biliInfoURL+"?csrf="+url.QueryEscape(f["bili_jct"]), cookie,
		"https://www.bilibili.com/", nil, "")
	if err != nil {
		return cookie, err
	}
	var info struct {
		Code int `json:"code"`
		Data struct {
			Refresh   bool  `json:"refresh"`
			Timestamp int64 `json:"timestamp"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &info); err != nil || info.Code != 0 {
		return cookie, fmt.Errorf("bilibili cookie info code %d", info.Code)
	}
	if !info.Data.Refresh {
		return cookie, nil // 服务端说不用刷，不硬刷
	}
	path, err := biliCorrespondPath(info.Data.Timestamp)
	if err != nil {
		return cookie, err
	}
	_, htmlRaw, err := renewRequest(http.MethodGet, biliCorrespond+path, cookie,
		"https://www.bilibili.com/", nil, "")
	if err != nil {
		return cookie, err
	}
	m := biliRefreshCSRFRe.FindSubmatch(htmlRaw)
	if m == nil {
		return cookie, fmt.Errorf("bilibili refresh_csrf 未取到")
	}
	form := url.Values{
		"csrf": {f["bili_jct"]}, "refresh_csrf": {string(m[1])},
		"source": {"main_web"}, "refresh_token": {refreshToken},
	}
	resp, raw, err := renewRequest(http.MethodPost, biliRefreshURL, cookie,
		"https://www.bilibili.com/", strings.NewReader(form.Encode()),
		"application/x-www-form-urlencoded")
	if err != nil {
		return cookie, err
	}
	var refreshed struct {
		Code int `json:"code"`
		Data struct {
			RefreshToken string `json:"refresh_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &refreshed); err != nil || refreshed.Code != 0 {
		return cookie, fmt.Errorf("bilibili refresh code %d", refreshed.Code)
	}
	out := mergeSetCookies(cookie, resp)
	fields := parseCookieFields(out)
	if refreshed.Data.RefreshToken != "" {
		fields["ac_time_value"] = refreshed.Data.RefreshToken
	}
	out = joinCookieFields(fields)
	// 确认更新：新 cookie + 旧 refresh_token。
	confirm := url.Values{"csrf": {fields["bili_jct"]}, "refresh_token": {refreshToken}}
	if _, _, err := renewRequest(http.MethodPost, biliConfirmURL, out,
		"https://www.bilibili.com/", strings.NewReader(confirm.Encode()),
		"application/x-www-form-urlencoded"); err != nil {
		log.Printf("platform renew bilibili confirm failed: %v", err)
	}
	return out, nil
}

// --- 汽水/酷我/波点：Set-Cookie 探活合并 ---

func probeSetCookie(platform, cookie string) (string, error) {
	endpoint := platformProbeURL[platform]
	if endpoint == "" {
		return cookie, fmt.Errorf("no probe for %s", platform)
	}
	resp, _, err := renewRequest(http.MethodGet, endpoint, cookie, "", nil, "")
	if err != nil {
		return cookie, err
	}
	return mergeSetCookies(cookie, resp), nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// renewPlatformOnce 单平台续期一次（到期判断在内），
// 成功落盘并更新时间戳；失败只记日志不清会话。
func (s *server) renewPlatformOnce(platform string, now time.Time) {
	cookie := s.platformCookie(platform)
	if cookie == "" {
		return
	}
	if platform == "qq" {
		if !qqRenewDue(cookie, now) {
			return
		}
	} else if stamp := renewStamp(cookie); stamp != 0 &&
		now.Unix()-stamp < int64(renewInterval[platform].Seconds()) {
		return
	}
	var out string
	var err error
	switch platform {
	case "qq":
		out, err = renewQQ(cookie)
	case "netease":
		out, err = renewNetease(cookie)
	case "bilibili":
		out, err = renewBilibili(cookie)
	default:
		out, err = probeSetCookie(platform, cookie)
	}
	if err != nil {
		log.Printf("platform renew %s failed: %v", platform, err)
		// 失败也记时间戳节流，避免每小时打死接口招风控；
		// QQ 失败 6 小时后再试（窗口内还有机会）。
		retry := now.Add(-renewInterval[platform] + time.Hour)
		if platform == "qq" {
			retry = now.Add(-60 * time.Hour) // 66h 窗口-6h
		}
		_ = s.creds.SavePlatform(platform, withRenewStamp(cookie, retry))
		return
	}
	out = withRenewStamp(out, now)
	if out != cookie {
		if err := s.creds.SavePlatform(platform, out); err != nil {
			log.Printf("platform renew %s save failed: %v", platform, err)
			return
		}
	}
	log.Printf("platform renew %s ok changed=%v", platform, out != cookie)
}

func (s *server) startPlatformRenewLoop() {
	go func() {
		time.Sleep(60 * time.Second)
		for {
			now := time.Now()
			for _, platform := range fallbackOrder {
				s.renewPlatformOnce(platform, now)
			}
			time.Sleep(time.Hour)
		}
	}()
}
