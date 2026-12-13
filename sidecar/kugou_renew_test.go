package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// 酷狗自动续期（2026-12-13 captain 定）：首次+6 小时
// 节流、被拒 10 分钟、无响应 1 分钟、同账号校验、失败降级、
// 设备身份跨重扫保留。全部注入假续期，不发真请求。

func withRenewFn(t *testing.T, fn func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error)) *int {
	t.Helper()
	old := kugouRenewFn
	calls := 0
	kugouRenewFn = func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		calls++
		return fn(ctx, fields)
	}
	t.Cleanup(func() { kugouRenewFn = old })
	return &calls
}

func renewTestClient(cookie string) (*kugouClient, *[]string) {
	kg := newKugouClient(cookie)
	saved := &[]string{}
	kg.onRenewedCookie = func(c string) error {
		*saved = append(*saved, c)
		return nil
	}
	return kg, saved
}

func TestKugouRenewAdoptsAndThrottles(t *testing.T) {
	calls := withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		if (fields["token"] != "APPTOKEN" && fields["token"] != "NEWTOKEN") || fields["userid"] != "1000000001" {
			t.Errorf("续期应带当前 token/userid，得到 token=%q userid=%q", fields["token"], fields["userid"])
		}
		return &kugouRenewResult{token: "NEWTOKEN", t1: "t1-new", vipToken: "vip-new", vipType: "6"}, false, nil
	})
	kg, saved := renewTestClient(testAppCookie + "; t=WEBTOKEN; KugooID=1000000001; vip_token=vip-old; vip_type=6")

	// 已有 vip_token 时 ensure 走异步（不挡出声），
	// 同步断言采纳结果走 renewKugouOnce。
	kg.renewKugouOnce()
	f := parseCookieFields(kg.Cookie())
	if f["token"] != "NEWTOKEN" || f["t1"] != "t1-new" || f["vip_token"] != "vip-new" || f["vip_type"] != "6" {
		t.Errorf("续期字段应采纳，得到 %v", f)
	}
	if f["t"] != "WEBTOKEN" || f["KUGOU_API_GUID"] != "guid-1" {
		t.Errorf("网页字段与设备字段应保留，得到 %v", f)
	}
	if len(*saved) != 1 || parseCookieFields((*saved)[0])["token"] != "NEWTOKEN" {
		t.Errorf("续期结果应落盘一次，saved=%v", *saved)
	}
	// 6 小时节流：紧接着再取链不重复续（新 token 已记为已续）。
	kg.ensureKugouRenewed()
	kg.renewKugouOnce()
	if *calls != 1 {
		t.Errorf("节流期内续期调用 %d 次，想要 1 次", *calls)
	}
	// 节流到期后可再续。
	kg.mu.Lock()
	kg.renewUntil = time.Now().Add(-time.Minute)
	kg.mu.Unlock()
	kg.renewKugouOnce()
	if *calls != 2 {
		t.Errorf("节流到期后应再续，调用 %d 次", *calls)
	}
}

func TestKugouRenewAsyncWhenVipTokenPresent(t *testing.T) {
	calls := withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		return &kugouRenewResult{token: "NEWTOKEN", vipToken: "vip-new", vipType: "6"}, false, nil
	})
	kg, _ := renewTestClient(testAppCookie + "; vip_token=vip-old; vip_type=6")
	kg.ensureKugouRenewed() // 异步：不挡取链
	deadline := time.Now().Add(2 * time.Second)
	for parseCookieFields(kg.Cookie())["token"] != "NEWTOKEN" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if parseCookieFields(kg.Cookie())["token"] != "NEWTOKEN" || *calls != 1 {
		t.Errorf("后台续期应完成一次，calls=%d cookie=%q", *calls, kg.Cookie())
	}
	// 无 vip_token 时同步续：ensure 返回即已采纳。
	kg2, _ := renewTestClient(testAppCookie)
	kg2.ensureKugouRenewed()
	if parseCookieFields(kg2.Cookie())["token"] != "NEWTOKEN" {
		t.Error("无 vip_token 时 ensure 应同步续完")
	}
}

func TestKugouRenewRefusedAndUnansweredThrottle(t *testing.T) {
	// 被拒：10 分钟节流，旧 token 不动（降级）。
	calls := withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		return nil, true, errors.New("续期被拒 status=0 error_code=20018")
	})
	kg, saved := renewTestClient(testAppCookie)
	kg.ensureKugouRenewed()
	kg.ensureKugouRenewed()
	if *calls != 1 {
		t.Errorf("被拒后节流内调用 %d 次，想要 1 次", *calls)
	}
	if parseCookieFields(kg.Cookie())["token"] != "APPTOKEN" || len(*saved) != 0 {
		t.Error("续期被拒应保留旧 token 且不落盘")
	}
	kg.mu.Lock()
	until := kg.renewUntil
	kg.mu.Unlock()
	if d := time.Until(until); d < 9*time.Minute || d > 11*time.Minute {
		t.Errorf("被拒节流应约 10 分钟，得到 %s", d)
	}

	// 无响应：1 分钟节流。
	calls2 := withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		return nil, false, errors.New("dial timeout")
	})
	kg2, _ := renewTestClient(testAppCookie)
	kg2.ensureKugouRenewed()
	kg2.ensureKugouRenewed()
	if *calls2 != 1 {
		t.Errorf("无响应后节流内调用 %d 次，想要 1 次", *calls2)
	}
	kg2.mu.Lock()
	until2 := kg2.renewUntil
	kg2.mu.Unlock()
	if d := time.Until(until2); d < 30*time.Second || d > 90*time.Second {
		t.Errorf("无响应节流应约 1 分钟，得到 %s", d)
	}
}

func TestKugouRenewVipLapsedDeletesVipToken(t *testing.T) {
	withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		return &kugouRenewResult{token: "NEWTOKEN", t1: "t1-new", vipType: "0"}, false, nil
	})
	kg, _ := renewTestClient(testAppCookie + "; vip_token=vip-old; vip_type=6")
	kg.renewKugouOnce()
	f := parseCookieFields(kg.Cookie())
	if f["vip_token"] != "" || f["vip_type"] != "" {
		t.Errorf("权益失效后应删 vip_token/vip_type，得到 %v", f)
	}
	if f["token"] != "NEWTOKEN" {
		t.Error("token 续期仍应采纳")
	}
}

func TestKugouRenewDroppedWhenSessionChanges(t *testing.T) {
	var kg *kugouClient
	withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		// 续期期间 captain 重扫了新 token。
		kg.setCookie("token=RESCANTOKEN; userid=1000000001; KUGOU_API_MID=mid-app")
		return &kugouRenewResult{token: "NEWTOKEN", vipToken: "vip-new", vipType: "6"}, false, nil
	})
	var saved *[]string
	kg, saved = renewTestClient(testAppCookie)
	kg.renewKugouOnce()
	if parseCookieFields(kg.Cookie())["token"] != "RESCANTOKEN" {
		t.Error("会话已变时续期结果应丢弃，不覆盖重扫 token")
	}
	if len(*saved) != 0 {
		t.Error("丢弃的续期不应落盘")
	}
}

func TestKugouRenewNotEnabledWithoutPersist(t *testing.T) {
	calls := withRenewFn(t, func(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
		return &kugouRenewResult{token: "NEWTOKEN"}, false, nil
	})
	kg := newKugouClient(testAppCookie) // 未接落盘回调
	kg.ensureKugouRenewed()
	if *calls != 0 {
		t.Error("未接落盘回调时不应发续期（单元测试防真请求）")
	}
	// 纯网页登录不续期。
	kg2, _ := renewTestClient(testWebCookie)
	kg2.ensureKugouRenewed()
	if *calls != 0 {
		t.Error("无 App 登录时不应续期")
	}
}

func TestParseKugouRenewalSecuParams(t *testing.T) {
	tempKey := "abcdefgh12345678"
	secuPlain, _ := json.Marshal(map[string]any{"token": "SECU-TOKEN", "vip_token": "vip-secu"})
	secu, err := kugouAESEncryptHex(secuPlain, md5Hex(tempKey), md5Hex(tempKey)[16:32])
	if err != nil {
		t.Fatal(err)
	}
	raw := map[string]any{
		"status": float64(1),
		"data": map[string]any{
			"userid": float64(1000000001), "t1": "t1-x",
			"vip_type": float64(6), "secu_params": secu,
		},
	}
	res, refused, err := parseKugouRenewal(raw, tempKey, "1000000001")
	if err != nil || refused {
		t.Fatalf("parseKugouRenewal err=%v refused=%v", err, refused)
	}
	if res.token != "SECU-TOKEN" || res.vipToken != "vip-secu" || res.t1 != "t1-x" || res.vipType != "6" {
		t.Errorf("secu_params 解密合并错误: %+v", res)
	}
	// 异号拒绝采纳。
	raw["data"].(map[string]any)["userid"] = float64(9999888877)
	if _, refused, err := parseKugouRenewal(raw, tempKey, "1000000001"); err == nil || !refused {
		t.Errorf("异号续期应拒绝，refused=%v err=%v", refused, err)
	}
	// status=0 被拒。
	if _, refused, err := parseKugouRenewal(map[string]any{"status": float64(0), "error_code": float64(20018)}, tempKey, "1000000001"); err == nil || !refused {
		t.Errorf("status=0 应判被拒，refused=%v err=%v", refused, err)
	}
	// undefined 占位滤掉。
	raw2 := map[string]any{"status": float64(1), "data": map[string]any{
		"userid": "1000000001", "token": "undefined", "vip_token": "null", "vip_type": "0",
	}}
	res2, _, err := parseKugouRenewal(raw2, tempKey, "1000000001")
	if err != nil || res2.token != "" || res2.vipToken != "" {
		t.Errorf("undefined/null 占位应滤掉: %+v err=%v", res2, err)
	}
}

func TestKugouRenewBodyAndCrypto(t *testing.T) {
	fields := parseCookieFields(testAppCookie + "; dfid=dfid-1; t1=t1-old")
	body, tempKey, err := buildKugouRenewBody(fields, 1797168000000)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(body, &m); err != nil {
		t.Fatalf("续期正文应是合法 JSON: %v", err)
	}
	for _, k := range []string{"dfid", "p3", "plat", "t1", "t2", "t3", "pk", "params", "userid", "clienttime_ms", "dev"} {
		if _, ok := m[k]; !ok {
			t.Errorf("续期正文缺字段 %s", k)
		}
	}
	if m["userid"] != "1000000001" || m["dev"] != "dev-1" || m["dfid"] != "dfid-1" {
		t.Errorf("续期正文字段错误: %v", m)
	}
	if len(tempKey) != 16 {
		t.Errorf("临时密钥应 16 位，得到 %q", tempKey)
	}
	// p3 能用 lite key/iv 解回 token+clienttime。
	p3Plain, err := kugouAESDecryptHex(m["p3"].(string), kugouRenewLiteKey, kugouRenewLiteIV)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(p3Plain), "APPTOKEN") {
		t.Errorf("p3 解密应含 token，得到 %s", p3Plain)
	}
	// params 能用临时密钥解回 {}。
	paramsPlain, err := kugouAESDecryptHex(m["params"].(string), md5Hex(tempKey), md5Hex(tempKey)[16:32])
	if err != nil || string(paramsPlain) != "{}" {
		t.Errorf("params 解密应为 {}，得到 %s err=%v", paramsPlain, err)
	}
	// pk 是定长 256 位 hex（1024 位原始 RSA）。
	if pk, _ := m["pk"].(string); len(pk) != 256 {
		t.Errorf("pk 应 256 位 hex，得到 %d 位", len(pk))
	}
	// AES 往返。
	enc, err := kugouAESEncryptHex([]byte("hello lyrova"), kugouRenewLiteT1Key, kugouRenewLiteT1IV)
	if err != nil {
		t.Fatal(err)
	}
	dec, err := kugouAESDecryptHex(enc, kugouRenewLiteT1Key, kugouRenewLiteT1IV)
	if err != nil || string(dec) != "hello lyrova" {
		t.Errorf("AES 往返失败: %s err=%v", dec, err)
	}
}

func TestPreserveKugouDeviceIdentity(t *testing.T) {
	existing := testAppCookie + "; dfid=dfid-1; t=WEBTOKEN; KugooID=1000000001"
	rescan := "token=NEWTOKEN; userid=1000000001; KUGOU_API_GUID=guid-2; KUGOU_API_MID=mid-2; KUGOU_API_MAC=mac-2; KUGOU_API_DEV=dev-2; dfid=dfid-2"
	out := parseCookieFields(preserveKugouDeviceIdentity(existing, rescan))
	if out["KUGOU_API_GUID"] != "guid-1" || out["KUGOU_API_MID"] != "mid-app" ||
		out["KUGOU_API_MAC"] != "mac-1" || out["KUGOU_API_DEV"] != "dev-1" || out["dfid"] != "dfid-1" {
		t.Errorf("重扫应保留旧设备身份，得到 %v", out)
	}
	if out["token"] != "NEWTOKEN" {
		t.Error("新 token 应保留")
	}
	// 纯网页已存串：不拿网页 dfid 冒充 App dfid，设备字段留新串的。
	out2 := parseCookieFields(preserveKugouDeviceIdentity(testWebCookie, rescan))
	if out2["dfid"] != "dfid-2" || out2["KUGOU_API_GUID"] != "guid-2" {
		t.Errorf("网页串不应覆盖设备身份，得到 %v", out2)
	}
	// 已存为空：原样返回。
	if got := preserveKugouDeviceIdentity("", rescan); got != rescan {
		t.Errorf("已存为空应原样返回，得到 %q", got)
	}
}

func TestSaveQRLoginCookiePreservesDeviceIdentity(t *testing.T) {
	srv := newTestServer(t, "")
	if _, err := srv.saveQRLoginCookie(testAppCookie + "; dfid=dfid-1"); err != nil {
		t.Fatal(err)
	}
	// 同号重扫：库生成新设备字段，应被旧设备身份覆盖。
	rescan := "token=NEWTOKEN; userid=1000000001; KUGOU_API_GUID=guid-2; KUGOU_API_MID=mid-2; KUGOU_API_MAC=mac-2; KUGOU_API_DEV=dev-2; dfid=dfid-2"
	saved, err := srv.saveQRLoginCookie(rescan)
	if err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(saved)
	if f["token"] != "NEWTOKEN" || f["KUGOU_API_GUID"] != "guid-1" || f["KUGOU_API_MID"] != "mid-app" || f["dfid"] != "dfid-1" {
		t.Errorf("同号重扫应保留设备身份换新 token，得到 %v", f)
	}
	// 换号扫码：账号字段换新、旧网页字段丢弃，设备身份仍保留。
	other := "token=OTHERTOKEN; userid=9999888877; KUGOU_API_GUID=guid-9; KUGOU_API_MID=mid-9; KUGOU_API_MAC=mac-9; KUGOU_API_DEV=dev-9"
	saved2, err := srv.saveQRLoginCookie(other)
	if err != nil {
		t.Fatal(err)
	}
	f2 := parseCookieFields(saved2)
	if f2["userid"] != "9999888877" || f2["KUGOU_API_GUID"] != "guid-1" || f2["KUGOU_API_MID"] != "mid-app" {
		t.Errorf("换号应换账号保留设备，得到 %v", f2)
	}
}

func TestFillKugouDeviceIdentityStable(t *testing.T) {
	fields := map[string]string{"token": "t", "userid": "1000000001", "KUGOU_API_MID": "mid-app"}
	filled := fillKugouDeviceIdentity(fields)
	if len(filled) != 3 || fields["KUGOU_API_GUID"] == "" {
		t.Fatalf("缺设备字段应补齐三件，filled=%v", filled)
	}
	again := map[string]string{"token": "t2", "userid": "1000000001", "KUGOU_API_MID": "mid-app"}
	fillKugouDeviceIdentity(again)
	if again["KUGOU_API_GUID"] != fields["KUGOU_API_GUID"] ||
		again["KUGOU_API_MAC"] != fields["KUGOU_API_MAC"] ||
		again["KUGOU_API_DEV"] != fields["KUGOU_API_DEV"] {
		t.Error("同账号派生设备字段应恒定")
	}
	// 已有字段不动。
	existing := parseCookieFields(testAppCookie)
	if filled := fillKugouDeviceIdentity(existing); len(filled) != 0 {
		t.Errorf("已有设备字段不应改，filled=%v", filled)
	}
}
