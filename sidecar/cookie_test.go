package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

// 测试里用的 Cookie 值全是编造的占位串，不是真实凭据。

const (
	// 扫码登录给的 App 风格 Cookie（字段名与 login.go 的 QR 结果一致）。
	testAppCookie = "token=APPTOKEN; userid=1000000001; KUGOU_API_GUID=guid-1; KUGOU_API_MID=mid-app; KUGOU_API_MAC=mac-1; KUGOU_API_DEV=dev-1"
	// 网页登录给的 Cookie（字段名与 songinfo v2 读的键一致）。
	testWebCookie = "t=WEBTOKEN; KugooID=1000000001; mid=mid-web; kg_mid=mid-web; uuid=uuid-web; dfid=dfid-web; kg_dfid=dfid-web"
)

func TestParseCookieFields(t *testing.T) {
	f := parseCookieFields("token=abc; userid=123; empty=; baditem; t=x=y=z")
	if f["token"] != "abc" || f["userid"] != "123" {
		t.Fatalf("基本解析错误: %v", f)
	}
	if f["t"] != "x=y=z" {
		t.Fatalf("值里含 = 时应只按第一个 = 切，得到 %q", f["t"])
	}
	if _, ok := f["baditem"]; ok {
		t.Fatalf("无 = 的项应跳过，得到 %v", f)
	}
	// 同名字段后出现的覆盖先出现的。
	f = parseCookieFields("token=old; token=new")
	if f["token"] != "new" {
		t.Fatalf("重复字段应以后者为准，得到 %q", f["token"])
	}
	if len(parseCookieFields("")) != 0 || len(parseCookieFields("   ")) != 0 {
		t.Fatalf("空串应解析为空表")
	}
}

func TestMergeWebCookieKeepsAppIdentity(t *testing.T) {
	merged, added, missing := mergeImportedCookie(testAppCookie, testWebCookie)
	f := parseCookieFields(merged)
	// App 身份字段一个都不能被网页串改掉。
	if f["token"] != "APPTOKEN" || f["userid"] != "1000000001" || f["KUGOU_API_MID"] != "mid-app" {
		t.Fatalf("App 身份字段被改动: token=%q userid=%q KUGOU_API_MID=%q", f["token"], f["userid"], f["KUGOU_API_MID"])
	}
	// 网页字段要叠加进来。
	if f["t"] != "WEBTOKEN" || f["KugooID"] != "1000000001" || f["dfid"] != "dfid-web" {
		t.Fatalf("网页字段没叠加进来: t=%q KugooID=%q dfid=%q", f["t"], f["KugooID"], f["dfid"])
	}
	if len(missing) != 0 {
		t.Fatalf("合并后不应再缺网页必需字段，缺 %v", missing)
	}
	for _, want := range []string{"t", "KugooID", "mid", "dfid"} {
		found := false
		for _, a := range added {
			if a == want {
				found = true
			}
		}
		if !found {
			t.Fatalf("added 里应有 %s，得到 %v", want, added)
		}
	}
	if !hasAppCookie(merged) || !hasWebCookie(merged) || cookieKind(merged) != "merged" {
		t.Fatalf("合并后应同时满足 App 与网页判定，kind=%s", cookieKind(merged))
	}
}

func TestMergeWebCookieNeverOverridesAppToken(t *testing.T) {
	// 浏览器串里万一也有一个 token（与 App token 不同源），
	// 绝不能覆盖扫码登录的 App token，否则 V5 直接断。
	web := "token=WEBTOKEN; t=WEBTOKEN; KugooID=1000000001"
	merged, _, _ := mergeImportedCookie(testAppCookie, web)
	if parseCookieFields(merged)["token"] != "APPTOKEN" {
		t.Fatalf("网页串里的 token 覆盖了 App token: %q", parseCookieFields(merged)["token"])
	}
}

func TestMergeWebCookieMissingFields(t *testing.T) {
	// 匿名状态下只贴网页串：合并结果就是网页串本身。
	merged, _, missing := mergeImportedCookie("", "t=WEBTOKEN")
	if parseCookieFields(merged)["t"] != "WEBTOKEN" {
		t.Fatalf("匿名合并失败: %q", merged)
	}
	if len(missing) != 1 || missing[0] != "KugooID" {
		t.Fatalf("缺 KugooID 应报出来，得到 %v", missing)
	}
	// 既无网页字段又无 App 字段：两边都不满足。
	merged, _, missing = mergeImportedCookie("", "foo=bar")
	if hasAppCookie(merged) || hasWebCookie(merged) {
		t.Fatalf("无意义的串不应被判定为登录 Cookie: %q", merged)
	}
	if len(missing) != 2 {
		t.Fatalf("应同时缺 t 与 KugooID，得到 %v", missing)
	}
}

func TestMergeImportedCookieAppOntoWeb(t *testing.T) {
	// 回归：网页登录后，再贴一条完整 App 串，App 字段必须真的写进去，
	// 不能因为“网页串不覆盖 App 身份”的保护规则被丢掉。
	// （2026-12-11 真跑 sidecar 发现：旧实现里这一步把 App 字段全丢了，
	// 合并结果仍是纯网页串，app_cookie 一直是 false。）
	merged, _, missing := mergeImportedCookie(testWebCookie, testAppCookie)
	f := parseCookieFields(merged)
	if f["token"] != "APPTOKEN" || f["userid"] != "1000000001" || f["KUGOU_API_MID"] != "mid-app" {
		t.Fatalf("App 串贴到网页 Cookie 上后 App 字段丢了: token=%q userid=%q KUGOU_API_MID=%q", f["token"], f["userid"], f["KUGOU_API_MID"])
	}
	if f["t"] != "WEBTOKEN" || f["KugooID"] != "1000000001" {
		t.Fatalf("原有网页字段被冲掉了: t=%q KugooID=%q", f["t"], f["KugooID"])
	}
	if len(missing) != 0 || cookieKind(merged) != "merged" {
		t.Fatalf("双向合并后应为 merged 且不缺字段，kind=%s missing=%v", cookieKind(merged), missing)
	}
}

func TestHandleAuthCookieAppOntoWeb(t *testing.T) {
	// 处理器级回归：先导网页串、再导 App 串，两轮下来应为 merged，
	// 且文案不能再说“songinfo v2 仍不可用”（网页字段明明还在）。
	srv := newTestServer(t, "")
	if code, _ := postCookie(t, srv, testWebCookie); code != http.StatusOK {
		t.Fatalf("第一轮网页导入失败: %d", code)
	}
	code, out := postCookie(t, srv, testAppCookie)
	if code != http.StatusOK {
		t.Fatalf("第二轮 App 导入失败: %d: %v", code, out)
	}
	if out["cookie_source"] != "merged" || out["app_cookie"] != true || out["web_cookie"] != true {
		t.Fatalf("两轮导入后应为 merged，得到 %v", out)
	}
	if msg, _ := out["message"].(string); !strings.Contains(msg, "songinfo v2 已可用") {
		t.Fatalf("文案应说明 songinfo v2 可用，得到 %q", msg)
	}
	saved, err := srv.creds.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cookieKind(saved) != "merged" {
		t.Fatalf("存进去的应是合并串，kind=%s", cookieKind(saved))
	}
}

func TestSaveQRLoginCookieKeepsWebFields(t *testing.T) {
	// 死结的另一半：先导网页 Cookie、再扫码成功，网页字段必须保留，
	// 扫码的新 App 字段换成新的，两轮下来仍是 merged。
	// 旧实现是整串覆盖（creds.Save(res.Cookie)），导完的 t/KugooID
	// 会被新扫码串冲掉，songinfo v2 又断了。
	srv := newTestServer(t, "")
	if code, _ := postCookie(t, srv, testWebCookie); code != http.StatusOK {
		t.Fatalf("网页导入失败: %d", code)
	}
	newQR := "token=NEWTOKEN; userid=1000000001; KUGOU_API_GUID=guid-2; KUGOU_API_MID=mid-new; KUGOU_API_MAC=mac-2; KUGOU_API_DEV=dev-2"
	merged, err := srv.saveQRLoginCookie(newQR)
	if err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(merged)
	if f["token"] != "NEWTOKEN" || f["KUGOU_API_MID"] != "mid-new" {
		t.Fatalf("扫码的新 App 字段应覆盖旧的，得到 token=%q KUGOU_API_MID=%q", f["token"], f["KUGOU_API_MID"])
	}
	if f["t"] != "WEBTOKEN" || f["KugooID"] != "1000000001" {
		t.Fatalf("已导入的网页字段被扫码盖掉了: t=%q KugooID=%q", f["t"], f["KugooID"])
	}
	if cookieKind(merged) != "merged" {
		t.Fatalf("扫码后应仍为 merged，得到 %s", cookieKind(merged))
	}
	saved, err := srv.creds.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cookieKind(saved) != "merged" {
		t.Fatalf("存进去的应是合并串，kind=%s", cookieKind(saved))
	}
}

func TestCookieKind(t *testing.T) {
	cases := []struct{ cookie, want string }{
		{"", "anonymous"},
		{testAppCookie, "app"},
		{testWebCookie, "web"},
	}
	for _, c := range cases {
		if got := cookieKind(c.cookie); got != c.want {
			t.Errorf("cookieKind(%q) = %s，想要 %s", c.cookie, got, c.want)
		}
	}
	merged, _, _ := mergeImportedCookie(testAppCookie, testWebCookie)
	if cookieKind(merged) != "merged" {
		t.Errorf("合并后 kind 应为 merged，得到 %s", cookieKind(merged))
	}
}

func TestCookieUserIDFallback(t *testing.T) {
	if got := cookieUserID(testAppCookie); got != "1000000001" {
		t.Errorf("App Cookie 的 user_id 应为 1000000001，得到 %q", got)
	}
	if got := cookieUserID(testWebCookie); got != "1000000001" {
		t.Errorf("网页 Cookie 应回退到 KugooID，得到 %q", got)
	}
	if got := cookieUserID(""); got != "" {
		t.Errorf("空 Cookie 的 user_id 应为空，得到 %q", got)
	}
}

// newTestServer 搭一个用临时目录的 server（凭据与缓存都写临时目录，
// 不碰真实数据），供 handleAuthCookie 的 httptest 用。
func newTestServer(t *testing.T, cookie string) *server {
	t.Helper()
	dir := t.TempDir()
	creds, err := openCredentials(filepath.Join(dir, "creds"))
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStore(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	// Windows 上 DB 文件开着时 t.TempDir 清理删不掉会让测试失败，
	// 必须在 TempDir 清理前关掉（Cleanup 后注册先执行）。
	t.Cleanup(func() { _ = st.Close() })
	return newServer(st, creds, filepath.Join(dir, "data"), cookie)
}

func postCookie(t *testing.T, srv *server, cookie string) (int, map[string]any) {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"cookie": cookie})
	req := httptest.NewRequest(http.MethodPost, "/api/auth/cookie", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleAuthCookie(rec, req)
	var envelope map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &envelope)
	out, _ := envelope["data"].(map[string]any)
	if out == nil {
		out = envelope
	}
	return rec.Code, out
}

func TestHandleAuthCookieMerge(t *testing.T) {
	// 已扫码登录的状态下导入网页 Cookie：应合并，不丢 App 字段。
	srv := newTestServer(t, testAppCookie)
	code, out := postCookie(t, srv, testWebCookie)
	if code != http.StatusOK {
		t.Fatalf("导入应返回 200，得到 %d: %v", code, out)
	}
	if out["logged_in"] != true || out["cookie_source"] != "merged" ||
		out["app_cookie"] != true || out["web_cookie"] != true ||
		out["songinfo_v2"] != true {
		t.Fatalf("导入结果字段不对: %v", out)
	}
	if out["user_id"] != "1000000001" {
		t.Fatalf("user_id 应为 1000000001，得到 %v", out["user_id"])
	}
	// 合并结果要真的存进去了：重读凭据文件，应同时含 App 与网页字段。
	saved, err := srv.creds.Load()
	if err != nil {
		t.Fatal(err)
	}
	if !hasAppCookie(saved) || !hasWebCookie(saved) {
		t.Fatalf("存进去的 Cookie 应是合并后的，kind=%s", cookieKind(saved))
	}
	if parseCookieFields(saved)["token"] != "APPTOKEN" {
		t.Fatalf("存进去的 App token 被改了")
	}
}

func TestHandleAuthCookieRejectsUnrecognized(t *testing.T) {
	srv := newTestServer(t, "")
	for _, bad := range []string{"", "   ", "foo=bar; hello=world"} {
		code, out := postCookie(t, srv, bad)
		if code != http.StatusBadRequest {
			t.Fatalf("无法识别的 Cookie %q 应返回 400，得到 %d: %v", bad, code, out)
		}
	}
	// 拒绝后不应把垃圾串存进去。
	if _, err := srv.creds.Load(); err == nil {
		t.Fatalf("拒绝导入后不应有凭据文件")
	}
}

func TestHandleAuthCookieWebOnly(t *testing.T) {
	// 匿名状态下只导入网页 Cookie：接受，来源为 web，songinfo v2 可用。
	srv := newTestServer(t, "")
	code, out := postCookie(t, srv, testWebCookie)
	if code != http.StatusOK {
		t.Fatalf("网页 Cookie 导入应返回 200，得到 %d: %v", code, out)
	}
	if out["cookie_source"] != "web" || out["app_cookie"] != false || out["web_cookie"] != true {
		t.Fatalf("匿名+网页 Cookie 的结果字段不对: %v", out)
	}
	// 缺 KugooID 的网页串：仍接受（t 在），但要报缺字段。
	// 用全新 server 测，避免上一轮已存的 KugooID 干扰。
	srv2 := newTestServer(t, "")
	code, out = postCookie(t, srv2, "t=WEBTOKEN")
	if code != http.StatusOK {
		t.Fatalf("缺 KugooID 的串应仍接受（只报缺字段），得到 %d: %v", code, out)
	}
	missing, _ := out["missing_web_fields"].([]any)
	found := false
	for _, m := range missing {
		if m == "KugooID" {
			found = true
		}
	}
	if !found {
		t.Fatalf("缺 KugooID 应在 missing_web_fields 里报出来，得到 %v", out)
	}
}

func TestHandleAuthCookieDoesNotLeakValues(t *testing.T) {
	// 返回体与错误信息里绝不能出现 Cookie 字段值。
	srv := newTestServer(t, testAppCookie)
	_, out := postCookie(t, srv, testWebCookie)
	raw, _ := json.Marshal(out)
	for _, secret := range []string{"APPTOKEN", "WEBTOKEN", "mid-app", "dfid-web"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("返回体里出现了 Cookie 值 %q: %s", secret, raw)
		}
	}
}

// 换号扫码：已存旧号 merged，新扫新号 → 整串替换，旧网页字段丢弃。
func TestSaveQRLoginCookieAccountSwitchReplaces(t *testing.T) {
	srv := newTestServer(t, "")
	if code, _ := postCookie(t, srv, testWebCookie); code != http.StatusOK {
		t.Fatalf("网页导入失败: %d", code)
	}
	if _, err := srv.saveQRLoginCookie(testAppCookie); err != nil {
		t.Fatal(err)
	}
	otherQR := "token=OTHERTOKEN; userid=9999888877; KUGOU_API_GUID=guid-9; KUGOU_API_MID=mid-other; KUGOU_API_MAC=mac-9; KUGOU_API_DEV=dev-9"
	saved, err := srv.saveQRLoginCookie(otherQR)
	if err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(saved)
	if f["userid"] != "9999888877" || f["token"] != "OTHERTOKEN" {
		t.Fatalf("换号后应为新号 App 字段: %v", f)
	}
	if f["t"] != "" || f["KugooID"] != "" {
		t.Fatalf("旧号网页字段必须丢弃，不能混账号: t=%q KugooID=%q", f["t"], f["KugooID"])
	}
	if cookieKind(saved) != "app" {
		t.Fatalf("换号覆盖后应为纯 app，得到 %s", cookieKind(saved))
	}
	stored, err := srv.creds.Load()
	if err != nil {
		t.Fatal(err)
	}
	if parseCookieFields(stored)["KugooID"] != "" {
		t.Fatalf("存盘串里不应有旧号 KugooID")
	}
}

// 首次扫码（已存为空）：正常存入。
func TestSaveQRLoginCookieFirstLogin(t *testing.T) {
	srv := newTestServer(t, "")
	saved, err := srv.saveQRLoginCookie(testAppCookie)
	if err != nil {
		t.Fatal(err)
	}
	if cookieKind(saved) != "app" || cookieUserID(saved) != "1000000001" {
		t.Fatalf("首次扫码应存为 app，kind=%s", cookieKind(saved))
	}
}

// 异号网页 Cookie 导入：拒绝 400 且不改已存凭据；同号导入仍合并。
func TestHandleAuthCookieRejectsOtherAccount(t *testing.T) {
	srv := newTestServer(t, testAppCookie)
	otherWeb := "t=OTHERWEB; KugooID=9999888877; mid=mid-other; dfid=dfid-other"
	code, out := postCookie(t, srv, otherWeb)
	if code != http.StatusBadRequest {
		t.Fatalf("异号导入应返回 400，得到 %d: %v", code, out)
	}
	raw, _ := json.Marshal(out)
	if !strings.Contains(string(raw), "账号不一致") {
		t.Fatalf("错误文案应说清账号不一致，得到 %s", raw)
	}
	if hasWebCookie(srv.kg.Cookie()) {
		t.Fatalf("异号导入被拒后不应写入网页字段")
	}
	// 同号导入行为不变。
	code, out = postCookie(t, srv, testWebCookie)
	if code != http.StatusOK || out["cookie_source"] != "merged" {
		t.Fatalf("同号导入应合并成功，得到 %d: %v", code, out)
	}
}

func TestNormalizeAppCookieFillsUseridAndMID(t *testing.T) {
	// 回归（2026-12-13 captain 实报取链全失败）：存量串只剩
	// token+网页字段、缺 userid/MID 时 app_cookie=false，
	// v5 取链全被跳过。userid 能从 KugooID 补、MID 能补算。
	ck := normalizeAppCookie("token=APPTOKEN; t=WEBTOKEN; KugooID=1000000002")
	if !hasAppCookie(ck) {
		t.Fatalf("补齐后应有 App 三件套: %q", ck)
	}
	f := parseCookieFields(ck)
	if f["userid"] != "1000000002" || f["KUGOU_API_MID"] == "" || f["t"] != "WEBTOKEN" {
		t.Fatalf("补齐字段不对: %v", f)
	}
	// 无 token 不造假：纯网页串原样返回，仍是 web。
	if got := normalizeAppCookie(testWebCookie); got != testWebCookie || cookieKind(got) != "web" {
		t.Fatalf("纯网页串不应被补成 App 态: %q kind=%s", got, cookieKind(got))
	}
	// 已完整的不动。
	if got := normalizeAppCookie(testAppCookie); got != testAppCookie {
		t.Fatalf("完整 App 串应原样返回: %q", got)
	}
}

func TestMergePartialAppCookieKeepsToken(t *testing.T) {
	// 半套 App 串（token+userid、缺 MID）贴到网页串上，
	// token/userid 不能被保护规则丢掉，MID 补算后应为 merged。
	merged, _, _ := mergeImportedCookie(testWebCookie, "token=APPTOKEN; userid=1000000001")
	f := parseCookieFields(merged)
	if f["token"] != "APPTOKEN" || f["userid"] != "1000000001" || f["KUGOU_API_MID"] == "" {
		t.Fatalf("半套 App 串字段丢了: %v", f)
	}
	if cookieKind(merged) != "merged" {
		t.Fatalf("合并后应为 merged，得到 %s", cookieKind(merged))
	}
	// 已存完整 App 串时，网页串里的零散 token 照旧不覆盖。
	merged2, _, _ := mergeImportedCookie(testAppCookie, "t=WEBTOKEN; KugooID=1000000001; token=WEBFAKE; userid=1000000001")
	if parseCookieFields(merged2)["token"] != "APPTOKEN" {
		t.Fatalf("网页串 token 冲掉了扫码 token: %q", merged2)
	}
}

func TestWebCookieWithAppLikeFieldsNeverClobbersApp(t *testing.T) {
	// 回归（captain 定 App 与网页同时存在）：网页串里就算凑齐
	// token/userid/KUGOU_API_MID 同名字段，也不能覆盖扫码 App
	// 身份——旧规则 pastedHasApp 就接受，App 登录会被网页串
	// 冲成仅网页，取链/我的歌单全断。
	web := "t=WEBTOKEN; KugooID=1000000001; token=WEBFAKE; userid=1000000001; KUGOU_API_MID=mid-web; KUGOU_API_GUID=guid-web"
	merged, _, _ := mergeImportedCookie(testAppCookie, web)
	f := parseCookieFields(merged)
	if f["token"] != "APPTOKEN" || f["KUGOU_API_MID"] != "mid-app" || f["KUGOU_API_GUID"] != "guid-1" {
		t.Fatalf("网页串冲掉了 App 身份: %v", f)
	}
	if f["t"] != "WEBTOKEN" || cookieKind(merged) != "merged" {
		t.Fatalf("网页字段应叠加且为 merged: %v kind=%s", f, cookieKind(merged))
	}
	// 空字段不删已存字段。
	merged2, _, _ := mergeImportedCookie(merged, "t=; KugooID=1000000001")
	if parseCookieFields(merged2)["t"] != "WEBTOKEN" {
		t.Fatalf("空 t 不应删掉已存网页登录: %q", merged2)
	}
}

func TestStoredKugouCookieUnionsDiskAndMemory(t *testing.T) {
	// 磁盘有 App、内存只有网页（启动没读全/内存落后）时，
	// 保存前并集应两半都在，不整串冲掉。
	srv := newTestServer(t, testWebCookie)
	if err := srv.creds.Save(testAppCookie); err != nil {
		t.Fatal(err)
	}
	got := srv.storedKugouCookie()
	if cookieKind(got) != "merged" {
		t.Fatalf("内存+磁盘并集应为 merged，得到 %s: %q", cookieKind(got), got)
	}
	// 再走网页导入保存，落盘仍是 merged。
	if code, out := postCookie(t, srv, testWebCookie); code != http.StatusOK || out["cookie_source"] != "merged" {
		t.Fatalf("网页导入后应 merged，得到 %d %v", code, out)
	}
	saved, err := srv.creds.Load()
	if err != nil {
		t.Fatal(err)
	}
	if parseCookieFields(saved)["token"] != "APPTOKEN" || parseCookieFields(saved)["t"] != "WEBTOKEN" {
		t.Fatalf("落盘应 App+网页共存: %q", saved)
	}
}
