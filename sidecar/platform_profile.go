package main

// 登录页账号头像/昵称（captain 2026-12-22 定，v3 预览批准）：
// 左列与账号区显示各平台真实头像+昵称，不再显示账号 ID。
// 逐平台用已存登录凭据拉账号资料，加密缓存本机
// （<platform>-profile），打开登录页时先回缓存、后台异步刷新，
// 前端延时重拉一次拿新资料。拉不到的平台只回空名空头像，
// 前端显示平台名，绝不回退显示 ID。

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type accountProfile struct {
	Name      string `json:"name"`
	Avatar    string `json:"avatar"`
	FetchedAt int64  `json:"fetched_at"`
	// Identity 账号标识哈希（不存原值）：换号后缓存失效重拉，
	// 不把旧号头像昵称挂到新号上。
	Identity string `json:"identity"`
	// Ver 资料提取版本：提取逻辑修错抓时旧缓存要强制重拉，
	// 不能等 24 小时 TTL（QQ 头像误抓门户图标，见下）。
	Ver int `json:"ver,omitempty"`
}

// currentProfileVer 2：QQ 头像改结构化取 info.logo，旧缓存
// 里可能是 aiLogoPortal/dynamicLogoPortal 的 icon 误抓图。
const currentProfileVer = 2

// profileStaleAfter 资料过期线（captain 2026-12-23 定：头像
// 昵称改了不用重新登录、不用关登录页重开才更新）：缓存超过
// 1 分钟就后台刷新，登录页打开期间前端轮询原地更新。旧版
// 24 小时 TTL 是「改了头像一天不更新、只能重登」的根因。
const profileStaleAfter = time.Minute

var profileHTTPClient = &http.Client{Timeout: 8 * time.Second, Transport: foreignProxyTransport()}

var profileRefreshMu sync.Mutex
var profileRefreshing = map[string]bool{}

// profileAttemptAt 上次刷新尝试时刻：资料拉不到/只拉到一半时
// 节流重试，别每次开登录页都连环打接口刷日志。
var profileAttemptAt = map[string]time.Time{}

// profileRetryInterval 同平台两次刷新尝试最小间隔：防登录页
// 轮询连环打接口。失败也只挡 1 分钟（旧版 10 分钟），重登
// 清节流逻辑保留。
const profileRetryInterval = time.Minute

// profileIdentity 账号标识哈希：优先平台标识字段，酷狗用
// userid/KugooID；没有标识的平台（网易云）用凭据哈希，
// 换号凭据变、哈希变，同样失效。
func profileIdentity(platform, cookie string) string {
	id := platformIdentity(platform, cookie)
	if id == "" {
		id = cookieUserID(cookie)
	}
	if id == "" {
		id = cookie
	}
	sum := sha256.Sum256([]byte(platform + "\x00" + id))
	return hex.EncodeToString(sum[:8])
}

func (s *server) cachedProfile(platform, cookie string) accountProfile {
	var p accountProfile
	if !s.loadJSONPlatform(platform+"-profile", &p) {
		return accountProfile{}
	}
	if p.Identity != profileIdentity(platform, cookie) {
		return accountProfile{}
	}
	if !validProfileName(p.Name) {
		// 旧缓存里可能存了误抓的账号串（网易云
		// account.userName 脱敏串），清掉触发重拉，
		// 界面先显示平台名，不再显示那串东西。
		p.Name = ""
	}
	if platform == "qq" && isQQPlaceholderAvatar(p.Avatar) {
		// 旧缓存里微信 musicid 拼的 qlogo 默认占位图，
		// 不是真头像，清掉显示平台图标。
		p.Avatar = ""
	}
	if platform == "qq" && p.Ver < currentProfileVer {
		// 旧提取把 GetLoginUserInfo 里 aiLogoPortal /
		// dynamicLogoPortal 的 icon 当头像（knight 真机实证：
		// 真头像在 info.logo=thirdwx.qlogo.cn，误抓的是
		// music-file6 ocs 100x100 门户图标，captain 实报
		// 跟他设置的不一样）。清头像并置过期强制重拉，
		// 昵称保留，界面先显示首字、刷新后换真头像。
		p.Avatar = ""
		p.FetchedAt = 0
	}
	return p
}

// profileFor 平台账号资料：回缓存，过期/无缓存时后台刷新。
// cookie 为空（未登录）不拉不清。
func (s *server) profileFor(platform, cookie string) accountProfile {
	if strings.TrimSpace(cookie) == "" {
		return accountProfile{}
	}
	p := s.cachedProfile(platform, cookie)
	if profileNeedsRefresh(p, time.Now()) {
		s.refreshProfileAsync(platform, cookie)
	}
	return p
}

// profileNeedsRefresh 缺项或缓存过期都要刷：只拉到一半
// （QQ 只有头像、汽水只有昵称）重试补全；齐全但超过
// profileStaleAfter 也刷，平台上改了头像昵称自动跟上。
func profileNeedsRefresh(p accountProfile, now time.Time) bool {
	if p.Name == "" || p.Avatar == "" {
		return true
	}
	return now.Sub(time.Unix(p.FetchedAt, 0)) > profileStaleAfter
}

func (s *server) refreshProfileAsync(platform, cookie string) {
	profileRefreshMu.Lock()
	if profileRefreshing[platform] ||
		time.Since(profileAttemptAt[platform]) < profileRetryInterval {
		profileRefreshMu.Unlock()
		return
	}
	profileRefreshing[platform] = true
	profileAttemptAt[platform] = time.Now()
	profileRefreshMu.Unlock()
	go func() {
		defer func() {
			profileRefreshMu.Lock()
			delete(profileRefreshing, platform)
			profileRefreshMu.Unlock()
		}()
		name, avatar, err := s.fetchAccountProfile(platform, cookie)
		if err != nil || (name == "" && avatar == "") {
			// 拉不到如实留日志（平台+错误，不带凭据），缓存不动，
			// 前端显示平台名，不回退 ID。
			log.Printf("platform profile platform=%s err=%v", platform, err)
			return
		}
		old := s.cachedProfile(platform, cookie)
		if name == "" {
			name = old.Name
		}
		if avatar == "" {
			avatar = old.Avatar
		}
		p := accountProfile{
			Name: name, Avatar: avatar,
			FetchedAt: time.Now().Unix(),
			Identity:  profileIdentity(platform, cookie),
			Ver:       currentProfileVer,
		}
		if err := s.saveJSONPlatform(platform+"-profile", p); err != nil {
			log.Printf("platform profile save platform=%s err=%v", platform, err)
			return
		}
		log.Printf("platform profile platform=%s ok name=%v avatar=%v",
			platform, name != "", avatar != "")
	}()
}

func (s *server) clearProfile(platform string) {
	_ = s.creds.ClearPlatform(platform + "-profile")
}

// resetProfileThrottle 登录存新凭据后清重试节流：旧凭据
// 资料拉取失败记的 10 分钟节流不能挡住重登后的新凭据
// （knight 真机实证：23:00 旧凭据拉 QQ 资料失败，23:03
// captain 重新登录成功，节流未到期一直不拉，登录页仍
// 无头像昵称）。缓存不清理，换号靠 Identity 哈希失效。
func resetProfileThrottle(platform string) {
	profileRefreshMu.Lock()
	delete(profileAttemptAt, platform)
	profileRefreshMu.Unlock()
}

// fetchAccountProfile 逐平台拉昵称头像。YT Music 已有
// （登录时存下）；Spotify/Apple 两种登录都拉资料。
func (s *server) fetchAccountProfile(platform, cookie string) (string, string, error) {
	switch platform {
	case "kugou":
		return fetchKugouProfile(s.kg)
	case kugouLitePlatform:
		return fetchKugouProfile(s.kgLite)
	case "netease":
		return fetchNeteaseProfile(cookie)
	case "qq":
		return fetchQQProfile(cookie)
	case "bilibili":
		return fetchBilibiliProfile(cookie)
	case "soda":
		return fetchSodaProfile(cookie)
	case "kuwo":
		return fetchKuwoProfile(cookie)
	case "bodian":
		return fetchBodianProfile(cookie)
	case "spotify":
		return s.fetchSpotifyProfile()
	case "apple":
		return s.fetchAppleProfile()
	}
	return "", "", fmt.Errorf("平台 %s 不拉账号资料", platform)
}

// ---------- 通用 JSON 字段提取 ----------

// validProfileName 昵称形态守卫：账号串/脱敏串/邮箱/纯数字 ID/
// URL/超长串都不是昵称。网易云 account.userName 是
// 「1_********017」形态脱敏账号，误抓后登录页就显示一串东西。
func validProfileName(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" || len([]rune(s)) > 40 {
		return false
	}
	if strings.Contains(s, "://") || strings.Contains(s, "*") ||
		strings.Contains(s, "@") || strings.Contains(s, "%u") {
		return false
	}
	digits := true
	for _, r := range s {
		if r < '0' || r > '9' {
			digits = false
			break
		}
	}
	return !digits
}

// findProfileFields 在任意嵌套 JSON 里按候选键名找昵称/头像。
// 各平台字段名不一（nickname/uname/nick、avatar/face/pic），
// 递归找第一个非空字符串，头像须是 http(s) 链接。
func findProfileFields(body []byte, nameKeys, avatarKeys []string) (string, string) {
	var root any
	if json.Unmarshal(body, &root) != nil {
		return "", ""
	}
	var name, avatar string
	var walk func(v any)
	walk = func(v any) {
		switch t := v.(type) {
		case map[string]any:
			for _, k := range nameKeys {
				if name == "" {
					if s, ok := t[k].(string); ok && validProfileName(s) {
						name = strings.TrimSpace(s)
					}
				}
			}
			for _, k := range avatarKeys {
				if avatar == "" {
					if nested, ok := t[k].(map[string]any); ok {
						// 汽水 avatar 是 {urls:[...]} / {url_list:[...]}
						// 对象，钻进去找图链。
						for _, listKey := range []string{"urls", "url_list", "urlList"} {
							if urls, ok := nested[listKey].([]any); ok {
								for _, u := range urls {
									if us, ok := u.(string); ok && strings.HasPrefix(us, "http") {
										avatar = us
										break
									}
								}
							}
							if avatar != "" {
								break
							}
						}
						if avatar == "" {
							for _, uk := range []string{"url", "uri", "src"} {
								if us, ok := nested[uk].(string); ok && strings.HasPrefix(us, "http") {
									avatar = us
									break
								}
							}
						}
					}
					if s, ok := t[k].(string); ok {
						s = strings.TrimSpace(s)
						if strings.HasPrefix(s, "//") {
							s = "https:" + s
						}
						if strings.HasPrefix(s, "http") {
							avatar = s
						}
					}
				}
			}
			for _, child := range t {
				walk(child)
			}
		case []any:
			for _, child := range t {
				walk(child)
			}
		}
	}
	walk(root)
	return name, avatar
}

// profileCodeOK 响应成功码守卫：未登录响应里也有图片字段
// （B站 nav 的 wbi_img），不守卫会把背景图当头像。
func profileCodeOK(body []byte, keys ...string) bool {
	var root map[string]any
	if json.Unmarshal(body, &root) != nil {
		return false
	}
	for _, k := range keys {
		if v, ok := root[k]; ok {
			switch n := v.(type) {
			case float64:
				return n == 0 || n == 1 || n == 200
			case bool:
				return n
			}
		}
	}
	return true
}

var profileNameKeys = []string{"nickname", "nickName", "nick_name", "uname", "nick", "public_name", "username", "userName", "user_name", "name"}
var profileAvatarKeys = []string{"larger_avatar_url", "medium_avatar_url", "thumb_avatar_url", "avatarUrl", "avatar_url", "avatar", "face", "headpic", "head_pic", "head_img", "headImg", "pic", "imgurl", "image_url", "icon", "avatar_thumb", "avatar_medium", "avatar_larger", "profile_image", "head_url", "headUrl", "userPic", "user_pic", "photo", "portrait"}

func profileGET(rawURL, cookie string, headers map[string]string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", pcUA)
	req.Header.Set("Accept", "application/json")
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := profileHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("http %d", resp.StatusCode)
	}
	return body, nil
}

// ---------- 酷狗 / 概念版 ----------

// fetchKugouProfile gateway v3/get_my_info（与我的歌单同签名
// 链）：data.nickname / data.pic。正式版概念版各用各客户端。
func fetchKugouProfile(c *kugouClient) (string, string, error) {
	ck := c.Cookie()
	f := parseCookieFields(ck)
	userID := strings.TrimSpace(f["userid"])
	if userID == "" {
		userID = cookieUserID(ck)
	}
	if userID == "" {
		return "", "", fmt.Errorf("酷狗凭据里没有 userid（网页登录态），拉不到账号资料")
	}
	clienttime := strconv.FormatInt(time.Now().Unix(), 10)
	dfid := stableKugouDFID(f)
	params := map[string]string{
		"dfid": dfid, "mid": strings.TrimSpace(f["KUGOU_API_MID"]),
		"uuid": "-", "appid": kugouLiteAppID, "clientver": kugouLiteVer,
		"clienttime": clienttime, "token": strings.TrimSpace(f["token"]),
		"userid": userID, "plat": "1",
	}
	// get_my_info 是 POST + x-router=usercenter.kugou.com +
	// RSA p 参数（KuGouMusicApi user_detail 同法）；GET 变体
	// knight 实测全 502/404。
	pPlain, _ := json.Marshal(map[string]any{
		"token":      strings.TrimSpace(f["token"]),
		"clienttime": time.Now().Unix(),
	})
	pEnc, err := kugouRSAEncryptHex(pPlain)
	if err != nil {
		return "", "", err
	}
	uidNum, _ := strconv.ParseInt(userID, 10, 64)
	reqBody, _ := json.Marshal(map[string]any{
		"visit_time": time.Now().Unix(), "usertype": 1,
		"p": pEnc, "userid": uidNum,
	})
	apiURL := buildKugouAndroidURL("https://gateway.kugou.com/v3/get_my_info", params, string(reqBody))
	req, err := http.NewRequest(http.MethodPost, apiURL, bytes.NewReader(reqBody))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", v5URLUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-router", "usercenter.kugou.com")
	req.Header.Set("dfid", dfid)
	req.Header.Set("clienttime", clienttime)
	req.Header.Set("mid", params["mid"])
	req.Header.Set("kg-rc", "1")
	req.Header.Set("kg-thash", "5d816a0")
	req.Header.Set("kg-rec", "1")
	req.Header.Set("kg-rf", "B9EDA08A64250DEFFBCADDEE00F8F25F")
	req.Header.Set("Cookie", ck)
	resp, err := profileHTTPClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("http %d", resp.StatusCode)
	}
	if !profileCodeOK(body, "status", "errcode") {
		return "", "", fmt.Errorf("酷狗账号接口拒绝（登录可能已失效）")
	}
	name, avatar := findProfileFields(body, profileNameKeys, profileAvatarKeys)
	avatar = strings.Replace(avatar, "{size}", "240", 1)
	if name == "" && avatar == "" {
		return "", "", fmt.Errorf("酷狗账号接口没返回昵称头像")
	}
	return name, avatar, nil
}

// ---------- 网易云 ----------

func fetchNeteaseProfile(cookie string) (string, string, error) {
	body, err := profileGET("https://music.163.com/api/nuser/account/get", cookie,
		map[string]string{"Referer": "https://music.163.com/"})
	if err != nil {
		return "", "", err
	}
	if !profileCodeOK(body, "code") {
		return "", "", fmt.Errorf("网易云账号接口拒绝（登录可能已失效）")
	}
	name, avatar := neteaseProfileFields(body)
	if name == "" && avatar == "" {
		return "", "", fmt.Errorf("网易云账号接口没返回昵称头像（登录可能已失效）")
	}
	return name, avatar, nil
}

// neteaseProfileFields 网易云只认 profile.nickname/avatarUrl。
// account/get 响应里 account.userName 是脱敏账号串
// （「1_********017」形态），通用递归按 map 随机顺序遍历，
// account 先于 profile 被走时就会误抓 userName 当昵称，
// knight 真机实证 name=1_********017。兜底也只找昵称类键，
// 绝不认 username/userName/name。
func neteaseProfileFields(body []byte) (string, string) {
	var resp struct {
		Profile struct {
			Nickname  string `json:"nickname"`
			AvatarURL string `json:"avatarUrl"`
		} `json:"profile"`
	}
	if json.Unmarshal(body, &resp) == nil {
		name := strings.TrimSpace(resp.Profile.Nickname)
		if !validProfileName(name) {
			name = ""
		}
		avatar := strings.TrimSpace(resp.Profile.AvatarURL)
		if !strings.HasPrefix(avatar, "http") {
			avatar = ""
		}
		if name != "" || avatar != "" {
			return name, avatar
		}
	}
	return findProfileFields(body,
		[]string{"nickname", "nickName", "nick_name", "uname", "nick"},
		[]string{"avatarUrl", "avatar_url", "avatar"})
}

// ---------- QQ音乐 ----------

// qqGTK QQ 网页接口 g_tk：5381 起逐字 hash musickey 类凭据。
func qqGTK(cookie string) string {
	f := parseCookieFields(cookie)
	key := ""
	for _, k := range []string{"musickey", "qqmusic_key", "p_skey", "skey", "qm_keyst"} {
		if v := strings.TrimSpace(f[k]); v != "" {
			key = v
			break
		}
	}
	if key == "" {
		return "5381"
	}
	hash := 5381
	for i := 0; i < len(key); i++ {
		hash += (hash << 5) + int(key[i])
	}
	return strconv.Itoa(hash & 0x7fffffff)
}

// isQQPlaceholderAvatar qlogo 链接 nk 超 11 位是微信 musicid
// 拼的默认占位图，不是真头像。
func isQQPlaceholderAvatar(avatar string) bool {
	if !strings.Contains(avatar, "qlogo.cn") {
		return false
	}
	i := strings.Index(avatar, "nk=")
	if i < 0 {
		return false
	}
	nk := avatar[i+3:]
	if j := strings.IndexAny(nk, "&"); j >= 0 {
		nk = nk[:j]
	}
	return len(nk) > 11
}

// qqNumberIdentity 真 QQ 号形态的标识（≤11 位数字）：微信登录
// 的 wxuin 是 19 位 musicid，不是 QQ 号，拿它拼 qlogo 只会拿到
// 默认占位图（真机实证），主页接口也认不了。
func qqNumberIdentity(cookie string) string {
	f := parseCookieFields(cookie)
	for _, k := range []string{"uin", "userid"} {
		v := strings.TrimLeft(strings.TrimSpace(f[k]), "oO")
		v = strings.TrimLeft(v, "0")
		if v == "" || len(v) > 11 {
			continue
		}
		if _, err := strconv.ParseInt(v, 10, 64); err == nil {
			return v
		}
	}
	return ""
}

func fetchQQProfile(cookie string) (string, string, error) {
	uin := platformIdentity("qq", cookie)
	f := parseCookieFields(cookie)
	// comm 与搜索/续期同款全量参数：旧版只有 ct/cv=0，
	// GetLoginUserInfo 回 code=1000 无 data（knight 真机实证）。
	comm := map[string]any{"cv": 4747474, "ct": 24, "format": "json",
		"inCharset": "utf-8", "outCharset": "utf-8", "notice": 0,
		"platform": "yqq.json", "needNewCode": 1}
	if uin != "" {
		if n, err := strconv.ParseInt(uin, 10, 64); err == nil {
			comm["uin"] = n
		}
	}
	musickey := ""
	for _, k := range []string{"musickey", "qm_keyst", "qqmusic_key"} {
		if v := strings.TrimSpace(f[k]); v != "" {
			musickey = v
			comm["authst"] = v
			break
		}
	}
	// tmeLoginType：1 微信、2 QQ（与续期同判定）。
	loginType := 2
	if v := strings.TrimSpace(f["tmeLoginType"]); v == "1" || v == "2" {
		loginType, _ = strconv.Atoi(v)
	} else if strings.HasPrefix(musickey, "W_X_") || f["wxopenid"] != "" {
		loginType = 1
	}
	comm["tmeLoginType"] = loginType
	payload, _ := json.Marshal(map[string]any{
		"comm": comm,
		"req_1": map[string]any{
			"module": "music.UserInfo.userInfoServer",
			"method": "GetLoginUserInfo",
			"param":  map[string]any{},
		},
	})
	req, err := http.NewRequest(http.MethodPost,
		"https://u.y.qq.com/cgi-bin/musicu.fcg", bytes.NewReader(payload))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("User-Agent", pcUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Referer", "https://y.qq.com/")
	req.Header.Set("Cookie", cookie)
	resp, err := profileHTTPClient.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", "", err
	}
	name, avatar := "", ""
	if profileCodeOK(body, "code") {
		name, avatar = qqProfileFields(body)
	}
	if name == "" {
		// 只记响应键路径，定位昵称嵌套字段/拒绝原因，不记值。
		log.Printf("qq profile musicu keys=%s paths=%s", jsonTopKeys(body), jsonKeyPaths(body))
	}
	qqNum := qqNumberIdentity(cookie)
	if (name == "" || avatar == "") && qqNum != "" {
		// 通道二：主页资料接口，须带 loginUin+g_tk（旧版只带
		// userid 被拒）；c6 与 c 两个域名各试一次。微信登录
		// 没有真 QQ 号，这条通道走不了，只靠 musicu。
		for _, host := range []string{"c6.y.qq.com", "c.y.qq.com"} {
			gtk := qqGTK(cookie)
			u := "https://" + host + "/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&reqfrom=1&userid=" + qqNum +
				"&loginUin=" + qqNum + "&hostUin=0&notice=0&needNewCode=0&g_tk=" + gtk +
				"&format=json&inCharset=utf-8&outCharset=utf-8"
			body2, err2 := profileGET(u, cookie, map[string]string{"Referer": "https://y.qq.com/"})
			if err2 != nil {
				continue
			}
			if i := bytes.IndexByte(body2, '{'); i > 0 {
				body2 = bytes.TrimRight(body2[i:], "); \r\n\t")
			}
			n2, a2 := qqProfileFields(body2)
			if n2 != "" {
				name = n2
			}
			if avatar == "" {
				avatar = a2
			}
			if name != "" && avatar != "" {
				break
			}
			var st struct {
				Code    int    `json:"code"`
				Subcode int    `json:"subcode"`
				Msg     string `json:"msg"`
			}
			_ = json.Unmarshal(body2, &st)
			log.Printf("qq profile homepage host=%s code=%d subcode=%d msg=%s paths=%s", host, st.Code, st.Subcode, st.Msg, jsonKeyPaths(body2))
		}
	}
	if avatar == "" && qqNum != "" {
		// QQ 头像可由真 QQ 号直达 qlogo；只拼图床链接，不显示 ID。
		// 微信登录的 19 位 musicid 拼 qlogo 是默认占位图，不冒充头像。
		avatar = "https://q1.qlogo.cn/g?b=qq&nk=" + qqNum + "&s=100"
	}
	if name == "" && avatar == "" {
		return "", "", fmt.Errorf("QQ账号接口没返回昵称头像")
	}
	return name, avatar, nil
}

// qqStructuredFields 按已知资料容器优先级提取：musicu
// req_1.data.info 在前，主页 data.creator/userinfo 次之。
// 昵称头像分别取第一个非空，门户节点（aiLogoPortal 等）
// 不在容器表里，永远不会被当资料。
func qqStructuredFields(body []byte, nameKeys, avatarKeys []string) (string, string) {
	var root map[string]any
	if json.Unmarshal(body, &root) != nil {
		return "", ""
	}
	get := func(m map[string]any, keys ...string) map[string]any {
		for _, k := range keys {
			next, ok := m[k].(map[string]any)
			if !ok {
				return nil
			}
			m = next
		}
		return m
	}
	containers := []map[string]any{
		get(root, "req_1", "data", "info"),
		get(root, "data", "info"),
		get(root, "req_1", "data", "creator"),
		get(root, "data", "creator"),
		get(root, "req_1", "data", "userinfo"),
		get(root, "data", "userinfo"),
		get(root, "req_1", "data", "userInfo"),
		get(root, "data", "userInfo"),
	}
	name, avatar := "", ""
	for _, c := range containers {
		if c == nil {
			continue
		}
		if name == "" {
			for _, k := range nameKeys {
				if s, ok := c[k].(string); ok && validProfileName(s) {
					name = strings.TrimSpace(s)
					break
				}
			}
		}
		if avatar == "" {
			for _, k := range avatarKeys {
				if s, ok := c[k].(string); ok {
					s = strings.TrimSpace(s)
					if strings.HasPrefix(s, "//") {
						s = "https:" + s
					}
					if strings.HasPrefix(s, "http") {
						avatar = s
						break
					}
				}
			}
		}
		if name != "" && avatar != "" {
			break
		}
	}
	return name, avatar
}

// qqProfileFields QQ 昵称头像提取。musicu GetLoginUserInfo
// 真机形态（knight 2026-12-22 实拉，微信登录）：
// req_1.data.info.nick + info.logo（thirdwx.qlogo.cn 微信
// 头像）才是账号真资料；同一响应里还有 aiLogoPortal.icon、
// dynamicLogoPortal.icon、banner.picOfBanner 等门户图，
// 旧通用递归认 icon 键、子节点随机序，先撞到哪个门户
// 图标就把哪个当头像，captain 实报跟他设置的不一样。
// 所以先结构化认已知资料容器（info/creator/userinfo），
// 通用兜底也只认 logo/head/avatar 类键，绝不认
// icon/pic/face/imgurl 这类门户与封面图键。
func qqProfileFields(body []byte) (string, string) {
	nameKeys := []string{"nickname", "nickName", "nick_name", "uname", "nick",
		"creator_nick", "user_nick", "qq_nick", "display_name", "alias", "my_nick"}
	avatarKeys := []string{"logo", "headurl", "headUrl", "head_url", "headpic", "head_pic",
		"headImg", "avatarUrl", "avatar_url", "avatar"}
	if name, avatar := qqStructuredFields(body, nameKeys, avatarKeys); name != "" || avatar != "" {
		return name, avatar
	}
	name, avatar := findProfileFields(body, nameKeys, avatarKeys)
	if name != "" {
		return name, avatar
	}
	var root any
	if json.Unmarshal(body, &root) != nil {
		return name, avatar
	}
	var walk func(v any)
	walk = func(v any) {
		switch t := v.(type) {
		case map[string]any:
			for k, child := range t {
				if name == "" && strings.Contains(strings.ToLower(k), "nick") {
					if s, ok := child.(string); ok && validProfileName(s) {
						name = strings.TrimSpace(s)
					}
				}
				walk(child)
			}
		case []any:
			for _, child := range t {
				walk(child)
			}
		}
	}
	walk(root)
	return name, avatar
}

// jsonKeyPaths 响应键路径（诊断日志用，只记键名不记值），
// 深度与条数封顶防刷屏。
func jsonKeyPaths(body []byte) string {
	var root any
	if json.Unmarshal(body, &root) != nil {
		return "unparseable"
	}
	var paths []string
	var walk func(prefix string, v any, depth int)
	walk = func(prefix string, v any, depth int) {
		if depth > 4 || len(paths) >= 60 {
			return
		}
		switch t := v.(type) {
		case map[string]any:
			keys := make([]string, 0, len(t))
			for k := range t {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				p := k
				if prefix != "" {
					p = prefix + "." + k
				}
				paths = append(paths, p)
				walk(p, t[k], depth+1)
			}
		case []any:
			if len(t) > 0 {
				walk(prefix+"[]", t[0], depth+1)
			}
		}
	}
	walk("", root, 0)
	return strings.Join(paths, ",")
}

// jsonTopKeys 响应顶层键名（诊断日志用，不带值不带凭据）。
func jsonTopKeys(body []byte) string {
	var root map[string]json.RawMessage
	if json.Unmarshal(body, &root) != nil {
		return "unparseable"
	}
	keys := make([]string, 0, len(root))
	for k := range root {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return strings.Join(keys, ",")
}

// ---------- B站 ----------

func fetchBilibiliProfile(cookie string) (string, string, error) {
	body, err := profileGET("https://api.bilibili.com/x/web-interface/nav", cookie,
		map[string]string{"Referer": "https://www.bilibili.com/"})
	if err != nil {
		return "", "", err
	}
	if !profileCodeOK(body, "code") {
		return "", "", fmt.Errorf("B站账号接口拒绝（登录可能已失效）")
	}
	name, avatar := findProfileFields(body, profileNameKeys, profileAvatarKeys)
	if name == "" && avatar == "" {
		return "", "", fmt.Errorf("B站账号接口没返回昵称头像（登录可能已失效）")
	}
	return name, avatar, nil
}

// ---------- 汽水 ----------

func fetchSodaProfile(cookie string) (string, string, error) {
	var raw json.RawMessage
	if err := sodaGetJSON(cookie, "/luna/pc/me", sodaWebParams(), &raw); err != nil {
		return "", "", err
	}
	var head struct {
		StatusCode int            `json:"status_code"`
		StatusInfo sodaStatusInfo `json:"status_info"`
	}
	_ = json.Unmarshal(raw, &head)
	if head.StatusCode != 0 {
		return "", "", sodaAPIError("账号接口", head.StatusCode, head.StatusInfo.StatusMsg)
	}
	name, avatar := findProfileFields(raw, profileNameKeys, profileAvatarKeys)
	if avatar == "" {
		// 只记字段名不记值，定位头像字段叫什么（含嵌套对象键名）。
		var probe struct {
			MyInfo map[string]json.RawMessage `json:"my_info"`
		}
		if json.Unmarshal(raw, &probe) == nil {
			parts := make([]string, 0, len(probe.MyInfo))
			for k, v := range probe.MyInfo {
				var nested map[string]json.RawMessage
				if json.Unmarshal(v, &nested) == nil && len(nested) > 0 {
					sub := make([]string, 0, len(nested))
					for sk := range nested {
						sub = append(sub, sk)
					}
					sort.Strings(sub)
					parts = append(parts, k+"{"+strings.Join(sub, ",")+"}")
				} else {
					parts = append(parts, k)
				}
			}
			sort.Strings(parts)
			log.Printf("soda profile my_info keys=%s", strings.Join(parts, " "))
		}
		// 通道二：会员信息接口也带账号资料，me 没头像时补拉。
		var raw2 json.RawMessage
		if err := sodaGetJSON(cookie, "/luna/pc/commerce/v2/commerce_info", sodaWebParams(), &raw2); err == nil {
			n2, a2 := findProfileFields(raw2, profileNameKeys, profileAvatarKeys)
			if name == "" {
				name = n2
			}
			if avatar == "" {
				avatar = a2
			}
			if avatar == "" {
				log.Printf("soda profile commerce keys=%s", jsonTopKeys(raw2))
			}
		}
	}
	if name == "" && avatar == "" {
		return "", "", fmt.Errorf("汽水账号接口没返回昵称头像")
	}
	return name, avatar, nil
}

// ---------- 酷我 ----------

func fetchKuwoProfile(cookie string) (string, string, error) {
	f := parseCookieFields(cookie)
	headers := map[string]string{"Referer": "https://www.kuwo.cn/"}
	if csrf := strings.TrimSpace(f["kw_token"]); csrf != "" {
		headers["csrf"] = csrf
		headers["Secret"] = csrf
	}
	// 凭据字段名日志（不记值）：酷我登录有网页 Cookie 与
	// uid/token 两种形态，接口认哪种先看清。
	{
		keys := make([]string, 0, len(f))
		for k := range f {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		log.Printf("kuwo profile cookie keys=%s", strings.Join(keys, ","))
	}
	ckName, ckAvatar := kuwoCookieProfile(cookie)
	if ckName != "" && ckAvatar != "" {
		log.Printf("kuwo profile cookie pic3/uname3 ok")
		return ckName, ckAvatar, nil
	}
	var lastErr error
	for _, u := range []string{
		"https://www.kuwo.cn/api/www/user/userInfo?httpsStatus=1&reqId=" + kuwoReqID(),
		"https://www.kuwo.cn/api/www/user/userInfo",
		"https://www.kuwo.cn/api/www/user/getUserInfo?httpsStatus=1&reqId=" + kuwoReqID(),
		"https://www.kuwo.cn/api/www/user/info?httpsStatus=1&reqId=" + kuwoReqID(),
	} {
		body, err := profileGET(u, cookie, headers)
		if err != nil {
			lastErr = err
			continue
		}
		if !profileCodeOK(body, "success", "code") {
			log.Printf("kuwo profile rejected keys=%s body=%.120s", jsonTopKeys(body), body)
			lastErr = fmt.Errorf("酷我账号接口拒绝（登录可能已失效）")
			continue
		}
		name, avatar := findProfileFields(body, profileNameKeys, profileAvatarKeys)
		if name == "" {
			name = ckName
		}
		if avatar == "" {
			avatar = ckAvatar
		}
		if name != "" || avatar != "" {
			return name, avatar, nil
		}
		log.Printf("kuwo profile empty keys=%s", jsonTopKeys(body))
		lastErr = fmt.Errorf("酷我账号接口没返回昵称头像")
	}
	if ckName != "" || ckAvatar != "" {
		return ckName, ckAvatar, nil
	}
	return "", "", lastErr
}

// ---------- 波点 ----------

// fetchBodianProfile 波点私有接口账号资料。主通道
// /api/ucenter/users/pub/{uid}（knight 真机实证：回
// userInfo.nickname/headImg，签名与否都通）；旧候选路径
// 全 404/500，只留作兜底。拉不到前端显示平台名。
var bodianProfileBase string // 测试可覆盖

func fetchBodianProfile(cookie string) (string, string, error) {
	client := newBodianClient(cookie)
	if bodianProfileBase != "" {
		client.base = bodianProfileBase
	}
	if client.uid != "" {
		data, err := client.call("/api/ucenter/users/pub/"+client.uid,
			url.Values{"fromUid": {client.uid}, "platform": {"ios"}}, nil, true, false)
		if err == nil {
			name, avatar := findProfileFields(data, profileNameKeys, profileAvatarKeys)
			if name != "" || avatar != "" {
				return name, avatar, nil
			}
			log.Printf("bodian profile pub empty keys=%s", jsonTopKeys(data))
		} else {
			log.Printf("bodian profile pub err=%v", err)
		}
	}
	var lastErr error
	for _, path := range []string{
		"/api/service/banner/myPage",
		"/api/ucenter/userInfo", "/api/ucenter/users/userInfo",
		"/api/ucenter/users/info", "/api/ucenter/user/info",
		"/api/ucenter/users/me", "/api/ucenter/user/me",
		"/api/ucenter/user/detail", "/api/ucenter/users/detail",
		"/api/ucenter/login/userInfo", "/api/user/info",
		"/api/ucenter/user/profile", "/api/ucenter/users/profile",
		"/api/my/info", "/api/mine/info", "/api/service/my/info",
		"/api/ucenter/my/info", "/api/user/myInfo",
	} {
		data, err := client.call(path, url.Values{}, nil, true, false)
		if err != nil {
			log.Printf("bodian profile path=%s err=%v", path, err)
			lastErr = err
			continue
		}
		name, avatar := findProfileFields(data, profileNameKeys, profileAvatarKeys)
		if name != "" || avatar != "" {
			log.Printf("bodian profile path=%s ok name=%v avatar=%v", path, name != "", avatar != "")
			return name, avatar, nil
		}
		log.Printf("bodian profile path=%s empty keys=%s", path, jsonTopKeys(data))
		lastErr = fmt.Errorf("%s 没返回昵称头像", path)
	}
	// GET 全败再试 POST 空 body（桌面端部分 ucenter 接口走 POST）。
	for _, path := range []string{"/api/ucenter/users/info", "/api/ucenter/user/detail"} {
		data, err := client.call(path, url.Values{}, map[string]any{}, true, false)
		if err != nil {
			lastErr = err
			continue
		}
		name, avatar := findProfileFields(data, profileNameKeys, profileAvatarKeys)
		if name != "" || avatar != "" {
			return name, avatar, nil
		}
	}
	return "", "", lastErr
}

// kuwoCookieProfile 酷我 cookie 自带资料：pic3 头像、
// uname3 昵称。官网前端头像就取 pic3 且 length>2 才显示
// （2026-12-22 官网 bundle 实证）。旧登录 pic3 只有
// 2 字符占位（没设头像）；微信扫码重登后 pic3 是带双引号
// 包裹的微信头像链接（"https://thirdwx.qlogo.cn/..."，
// knight 真机实证 len=166、直连 200），不去引号会被
// http 前缀校验拒收，界面仍无头像。www 接口带 Secret
// 签名真机仍回 illegal，无其他通道。
// 值可能 URL 编码/引号包裹，解码后头像须 http(s) 才认，
// 不显示 ID。
func kuwoCookieProfile(cookie string) (string, string) {
	f := parseCookieFields(cookie)
	decode := func(v string) string {
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		// uname3 可能是 JS escape 形态（%u5C3D，knight 真机实证），
		// 不解码登录页就显示一串 %u 编码。
		for {
			i := strings.Index(v, "%u")
			if i < 0 || i+6 > len(v) {
				break
			}
			n, err := strconv.ParseInt(v[i+2:i+6], 16, 32)
			if err != nil {
				break
			}
			v = v[:i] + string(rune(n)) + v[i+6:]
		}
		for i := 0; i < 3; i++ {
			d, err := url.QueryUnescape(v)
			if err != nil || d == v {
				break
			}
			v = d
		}
		// 引号也可能编码在值里（%22https://...%22），
		// 解码后再去一次。
		return strings.Trim(strings.TrimSpace(v), `"'`)
	}
	name := decode(f["uname3"])
	if name == "" {
		name = decode(f["uname"])
	}
	avatar := decode(f["pic3"])
	if avatar == "" {
		avatar = decode(f["pic"])
	}
	if strings.HasPrefix(avatar, "//") {
		avatar = "https:" + avatar
	}
	if !strings.HasPrefix(avatar, "http") {
		// 只记形态不记值：pic3 到底是相对路径还是编码残留。
		shape := "empty"
		if avatar != "" {
			shape = "len=" + strconv.Itoa(len(avatar)) +
				" slash=" + strconv.FormatBool(strings.HasPrefix(avatar, "/")) +
				" jpg=" + strconv.FormatBool(strings.Contains(avatar, ".jpg")) +
				" png=" + strconv.FormatBool(strings.Contains(avatar, ".png")) +
				" pct=" + strconv.FormatBool(strings.Contains(avatar, "%"))
		}
		log.Printf("kuwo profile pic3 shape %s", shape)
		avatar = ""
	}
	return name, avatar
}

// kuwoReqID 酷我 web 接口要 reqId（uuid 形态），缺了回 illegal。
func kuwoReqID() string {
	sum := sha256.Sum256([]byte(strconv.FormatInt(time.Now().UnixNano(), 10)))
	h := hex.EncodeToString(sum[:16])
	return h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}
