package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestFindProfileFields(t *testing.T) {
	cases := []struct {
		body       string
		name, avat string
	}{
		{`{"data":{"nickname":"酷狗昵称","pic":"https://img.example/a.jpg"}}`, "酷狗昵称", "https://img.example/a.jpg"},
		{`{"profile":{"nickname":"网易昵称","avatarUrl":"https://p1.music.126.net/a.jpg"}}`, "网易昵称", "https://p1.music.126.net/a.jpg"},
		{`{"data":{"uname":"B站昵称","face":"//i0.hdslb.com/a.jpg"}}`, "B站昵称", "https://i0.hdslb.com/a.jpg"},
		{`{"my_info":{"nickname":"汽水昵称","avatar_url":"https://example.com/s.jpg"}}`, "汽水昵称", "https://example.com/s.jpg"},
		{`{"my_info":{"nickname":"汽水昵称","larger_avatar_url":{"uri":"x","urls":["https://example.com/big.jpg"]},"medium_avatar_url":{"urls":["https://example.com/med.jpg"]}}}`, "汽水昵称", "https://example.com/big.jpg"},
		{`{"code":-101,"message":"账号未登录"}`, "", ""},
	}
	for _, c := range cases {
		name, avatar := findProfileFields([]byte(c.body), profileNameKeys, profileAvatarKeys)
		if name != c.name || avatar != c.avat {
			t.Errorf("findProfileFields(%s) = %q,%q want %q,%q", c.body, name, avatar, c.name, c.avat)
		}
	}
}

func TestNeteaseProfileFields(t *testing.T) {
	// account 在 profile 前：旧通用递归会误抓 account.userName
	// 脱敏账号串当昵称（knight 真机 name=1_********017）。
	body := `{"code":200,"account":{"id":123,"userName":"1_********017","type":1},"profile":{"nickname":"网易昵称","avatarUrl":"https://p2.music.126.net/a.jpg"}}`
	name, avatar := neteaseProfileFields([]byte(body))
	if name != "网易昵称" || avatar != "https://p2.music.126.net/a.jpg" {
		t.Errorf("neteaseProfileFields = %q,%q", name, avatar)
	}
	// 只有 account 没有 profile：宁可空名显示平台名，不显示账号串。
	name, avatar = neteaseProfileFields([]byte(`{"code":200,"account":{"userName":"1_********017"}}`))
	if name != "" || avatar != "" {
		t.Errorf("neteaseProfileFields account-only = %q,%q", name, avatar)
	}
}

func TestValidProfileName(t *testing.T) {
	for _, bad := range []string{"", "1_********017", "12345678", "a@163.com",
		"https://example.com/x", "%u5C3D"} {
		if validProfileName(bad) {
			t.Errorf("validProfileName(%q) 应为 false", bad)
		}
	}
	for _, good := range []string{"网易昵称", "T", "Knight Builds"} {
		if !validProfileName(good) {
			t.Errorf("validProfileName(%q) 应为 true", good)
		}
	}
}

func TestProfileIdentitySwitch(t *testing.T) {
	a := profileIdentity("bilibili", "DedeUserID=111; SESSDATA=x")
	b := profileIdentity("bilibili", "DedeUserID=222; SESSDATA=y")
	if a == b {
		t.Error("换号后标识哈希应不同，旧缓存须失效")
	}
	if a != profileIdentity("bilibili", "DedeUserID=111; SESSDATA=z") {
		t.Error("同号换 session 标识哈希应相同")
	}
}

func TestKuwoCookieProfile(t *testing.T) {
	name, avatar := kuwoCookieProfile("pic3=https%3A%2F%2Fimg.example%2Fk.jpg; uname3=%E9%85%B7%E6%88%91%E6%98%B5%E7%A7%B0; kw_token=x")
	if name != "酷我昵称" || avatar != "https://img.example/k.jpg" {
		t.Errorf("kuwoCookieProfile = %q,%q", name, avatar)
	}
	if n, a := kuwoCookieProfile("pic3=not-a-url; uname3="); n != "" || a != "" {
		t.Errorf("非链接头像不应认: %q,%q", n, a)
	}
	// 微信扫码重登 pic3 带双引号包裹（knight 真机
	// "https://thirdwx.qlogo.cn/..." len=166），须去引号认头像。
	if _, a := kuwoCookieProfile(`pic3="https://thirdwx.qlogo.cn/mmopen/vi_32/x/132"; uname3=%u5C3D`); a != "https://thirdwx.qlogo.cn/mmopen/vi_32/x/132" {
		t.Errorf("kuwoCookieProfile 引号头像 = %q", a)
	}
	// uname3 JS escape 形态（knight 真机 %u5C3D）须解码。
	if n, _ := kuwoCookieProfile("uname3=%u5C3D"); n != "尽" {
		t.Errorf("kuwoCookieProfile %%u 解码 = %q", n)
	}
}

func TestQQProfileFieldsNested(t *testing.T) {
	name, avatar := qqProfileFields([]byte(`{"code":0,"data":{"creator":{"nick":"QQ昵称","headurl":"https://example.com/q.jpg"},"mydiss":[{"name":"歌单名"}]}}`))
	if name != "QQ昵称" || avatar != "https://example.com/q.jpg" {
		t.Errorf("qqProfileFields creator = %q,%q", name, avatar)
	}
	name, _ = qqProfileFields([]byte(`{"req_1":{"data":{"userInfo":{"qq_nick_name":"嵌套昵称"}}}}`))
	if name != "嵌套昵称" {
		t.Errorf("qqProfileFields nick兜底 = %q", name)
	}
}

func TestQQProfileFieldsMusicuInfoLogo(t *testing.T) {
	// knight 真机形态（微信登录 GetLoginUserInfo）：真资料在
	// req_1.data.info.nick/logo，响应里还有 aiLogoPortal.icon、
	// dynamicLogoPortal.icon、banner.picOfBanner 门户图。
	// 旧提取认 icon 且随机序，误抓门户图标当头像，
	// captain 实报跟他设置的不一样。多次跑防随机序漏检。
	body := `{"code":0,"req_1":{"code":0,"data":{` +
		`"aiLogoPortal":{"icon":"https://music-file6.y.qq.com/ocs/x/icon.png","isShow":true},` +
		`"dynamicLogoPortal":{"icon":"https://y.qq.com/music/photo_new/logo.gif","isShow":true},` +
		`"banner":{"picOfBanner":"https://music-file6.y.qq.com/ocs/y/banner.png","isShow":true},` +
		`"celebrityInfo":{"name":"","pendantInfo":{"status":0}},` +
		`"info":{"nick":"尽","logo":"https://thirdwx.qlogo.cn/mmopen/x/132","isAiLogo":false}}}}`
	for i := 0; i < 20; i++ {
		name, avatar := qqProfileFields([]byte(body))
		if name != "尽" || avatar != "https://thirdwx.qlogo.cn/mmopen/x/132" {
			t.Fatalf("qqProfileFields musicu = %q,%q", name, avatar)
		}
	}
	// 只有门户图没有资料：宁可空头像显示首字，不拿图标冒充。
	name, avatar := qqProfileFields([]byte(
		`{"req_1":{"data":{"aiLogoPortal":{"icon":"https://music-file6.y.qq.com/ocs/x/icon.png"}}}}`))
	if name != "" || avatar != "" {
		t.Errorf("门户 icon 不应认作头像: %q,%q", name, avatar)
	}
}

func TestQQProfileCacheOldVerRefetch(t *testing.T) {
	// 旧版缓存里误抓的门户图标头像：清头像置过期强制重拉，
	// 昵称保留；新版缓存原样回。
	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := &server{creds: creds}
	cookie := "wxuin=1152921505390756596; tmeLoginType=1"
	old := accountProfile{Name: "尽",
		Avatar:    "https://music-file6.y.qq.com/ocs/x/icon.png",
		FetchedAt: time.Now().Unix(),
		Identity:  profileIdentity("qq", cookie)}
	if err := s.saveJSONPlatform("qq-profile", old); err != nil {
		t.Fatal(err)
	}
	p := s.cachedProfile("qq", cookie)
	if p.Name != "尽" || p.Avatar != "" || p.FetchedAt != 0 {
		t.Errorf("旧版 QQ 缓存应清头像置过期: %+v", p)
	}
	old.Ver = currentProfileVer
	old.Avatar = "https://thirdwx.qlogo.cn/mmopen/x/132"
	if err := s.saveJSONPlatform("qq-profile", old); err != nil {
		t.Fatal(err)
	}
	p = s.cachedProfile("qq", cookie)
	if p.Avatar != old.Avatar || p.FetchedAt == 0 {
		t.Errorf("新版 QQ 缓存应原样回: %+v", p)
	}
}

func TestQQNumberIdentity(t *testing.T) {
	if got := qqNumberIdentity("uin=o0123456789; qm_keyst=x"); got != "123456789" {
		t.Errorf("QQ 登录应取真 QQ 号: %q", got)
	}
	// 微信登录只有 19 位 musicid，不是 QQ 号，不拼 qlogo 占位图。
	if got := qqNumberIdentity("wxuin=1152921505390756596; wxopenid=x"); got != "" {
		t.Errorf("微信 musicid 不应认作 QQ 号: %q", got)
	}
	// 旧缓存里 musicid 拼的 qlogo 占位图要清掉。
	if !isQQPlaceholderAvatar("https://q1.qlogo.cn/g?b=qq&nk=1152921505390756596&s=100") {
		t.Error("musicid qlogo 应判占位图")
	}
	if isQQPlaceholderAvatar("https://q1.qlogo.cn/g?b=qq&nk=123456789&s=100") {
		t.Error("真 QQ 号 qlogo 不应判占位图")
	}
}

func TestBodianProfilePub(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/ucenter/users/pub/") {
			http.NotFound(w, r)
			return
		}
		writeBodian(w, 200, map[string]any{"userInfo": map[string]any{
			"nickname": "波点昵称", "headImg": "https://thirdwx.qlogo.cn/mmopen/x/132",
		}})
	}))
	defer srv.Close()
	bodianProfileBase = srv.URL
	defer func() { bodianProfileBase = "" }()
	name, avatar, err := fetchBodianProfile("uid=42; token=tok; dev_id=dev-1")
	if err != nil || name != "波点昵称" || avatar != "https://thirdwx.qlogo.cn/mmopen/x/132" {
		t.Errorf("fetchBodianProfile pub = %q,%q,%v", name, avatar, err)
	}
}

func TestResetProfileThrottleOnRelogin(t *testing.T) {
	// 旧凭据资料拉取失败记节流；重新登录存新凭据后必须
	// 清掉，否则 10 分钟内登录页仍无头像昵称（knight 实证）。
	profileRefreshMu.Lock()
	profileAttemptAt["qq"] = time.Now()
	profileAttemptAt["kuwo"] = time.Now()
	profileRefreshMu.Unlock()
	resetProfileThrottle("qq")
	profileRefreshMu.Lock()
	defer profileRefreshMu.Unlock()
	if _, ok := profileAttemptAt["qq"]; ok {
		t.Error("重登后 qq 资料节流应清掉")
	}
	if _, ok := profileAttemptAt["kuwo"]; !ok {
		t.Error("只清登录平台的节流，不动其他平台")
	}
	delete(profileAttemptAt, "kuwo")
}

func TestProfileNeedsRefresh(t *testing.T) {
	// captain 定：头像昵称改了自动更新，不用重登。齐全但
	// 超过 1 分钟要刷；刚刷完不刷；缺项立刻刷。
	now := time.Now()
	fresh := accountProfile{Name: "n", Avatar: "https://x/y.png", FetchedAt: now.Unix()}
	if profileNeedsRefresh(fresh, now) {
		t.Error("刚拉到的完整资料不应立刻重刷")
	}
	stale := fresh
	stale.FetchedAt = now.Add(-2 * time.Minute).Unix()
	if !profileNeedsRefresh(stale, now) {
		t.Error("超过 1 分钟的资料应自动刷新跟平台改名改头像")
	}
	if !profileNeedsRefresh(accountProfile{Name: "n", FetchedAt: now.Unix()}, now) {
		t.Error("缺头像应重试补全")
	}
	if !profileNeedsRefresh(accountProfile{}, now) {
		t.Error("无缓存应拉取")
	}
	if profileStaleAfter > 5*time.Minute || profileRetryInterval > 5*time.Minute {
		t.Error("资料过期/节流不能再是小时级，否则改了头像不更新")
	}
}
