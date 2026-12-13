package main

import (
	"crypto/md5"
	"math/big"
	"sort"
	"strings"
)

// 网页登录 Cookie 导入：字段解析与合并。
//
// 背景（music-lib v1.1.3-0.20261116162321-90b29428b646 源码实测）：
//   - 扫码登录的 Cookie 只有 App 字段：token、userid、KUGOU_API_GUID、
//     KUGOU_API_MID、KUGOU_API_MAC、KUGOU_API_DEV（login.go）。
//   - V5 / PrivURLV6 / 我的歌单要求 App 字段 token + userid + KUGOU_API_MID
//    （缺一不可，见 fetchURLV5、fetchPrivURLV6、kugouHasAppCookie）。
//   - songinfo v2 硬性要求网页字段 t + KugooID（fetchSonginfoV2，
//     否则直接报错 "kugou songinfo v2 requires cookie t and KugooID"），
//     另用 mid/kg_mid、uuid、dfid/kg_dfid。
//   - tracker 与 vip.kugou.com 不解析字段，整串 Cookie 原样发，服务端自认。
//
// 所以纯网页 Cookie 不能直接替换扫码 Cookie：换了会断 V5/PrivURLV6/
// 我的歌单。正确做法是合并：保留 App 身份字段，叠加网页字段。
// 这样 V5/PrivURLV6/我的歌单继续走 App 字段，songinfo v2 靠 t/KugooID
// 解锁，tracker 与 VIP 接口拿到合并后的整串。
//
// 安全：这里只处理字段名，绝不把 Cookie 值写进日志或任何返回里；
// 返回给前端的只有字段名清单和布尔值。

// appIdentityKeys 是 App 身份字段：网页 Cookie 里的同名项绝不覆盖它们。
// 万一浏览器 Cookie 里也有一个 token（与 App token 不同源），
// 覆盖会直接断掉 V5 取链。
var appIdentityKeys = map[string]bool{
	"token":          true,
	"userid":         true,
	"KUGOU_API_MID":  true,
	"KUGOU_API_GUID": true,
	"KUGOU_API_MAC":  true,
	"KUGOU_API_DEV":  true,
}

// webIdentityKeys 是网页登录带来的身份字段：导入后向前端汇报
// 实际补上了其中哪几项（只报字段名，不报值）。
var webIdentityKeys = []string{
	"t", "KugooID", "mid", "kg_mid", "uuid", "dfid", "kg_dfid",
	"vip_token", "viptoken", "vip_type", "vipType",
}

// requiredWebKeys 是 songinfo v2 的硬性要求：缺了它就走不通。
var requiredWebKeys = []string{"t", "KugooID"}

// parseCookieFields 解析 "k=v; k2=v2" 形式的 Cookie 串。
// 值里含 "=" 时只按第一个 "=" 切；空项与无 "=" 的项跳过；
// 同名字段后出现的覆盖先出现的。与 music-lib 的
// parseKugouCookie 同义。
func parseCookieFields(s string) map[string]string {
	out := map[string]string{}
	for _, part := range strings.Split(s, ";") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		kv := strings.SplitN(part, "=", 2)
		if len(kv) != 2 {
			continue
		}
		k := strings.TrimSpace(kv[0])
		if k == "" {
			continue
		}
		out[k] = strings.TrimSpace(kv[1])
	}
	return out
}

// joinCookieFields 把字段表拼回 "k=v; k2=v2" 串，键按字典序排，
// 保证同一组字段每次拼出来的串一致（便于测试与比对）。
func joinCookieFields(m map[string]string) string {
	keys := make([]string, 0, len(m))
	for k, v := range m {
		if strings.TrimSpace(v) == "" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		parts = append(parts, k+"="+m[k])
	}
	return strings.Join(parts, "; ")
}

// hasAppCookie：Cookie 里有 V5/PrivURLV6/我的歌单要的 App 三件套。
// 与 music-lib 的 kugouHasAppCookie 同义。
func hasAppCookie(cookie string) bool {
	f := parseCookieFields(cookie)
	return strings.TrimSpace(f["token"]) != "" &&
		strings.TrimSpace(f["userid"]) != "" &&
		strings.TrimSpace(f["userid"]) != "0" &&
		strings.TrimSpace(f["KUGOU_API_MID"]) != ""
}

// calculateKugouMID 与 music-lib 的同名函数相同：MD5(seed)
// 转十进制大整数。扫码登录时库就是这样由 GUID 算出 MID 的，
// MID 本身只是设备标识、不是凭据，缺了可以照此补算。
func calculateKugouMID(seed string) string {
	sum := md5.Sum([]byte(seed))
	return new(big.Int).SetBytes(sum[:]).String()
}

// normalizeAppCookie 补齐 App 三件套里能补的字段：
//   - 有 token、userid 缺了但有 KugooID（同一账号的网页 ID）：
//     userid 补成 KugooID；
//   - 有 token+userid、KUGOU_API_MID 缺了：按库的算法由
//     KUGOU_API_GUID（没有就用 userid）补算 MID。
//
// 背景（2026-12-13 captain 实报取链全失败）：knight 上存的
// Cookie 只剩网页字段（app_cookie=false），/v5/url 与库取链
// 都因缺 App 三件套被跳过，tracker/getSongInfo.php 又全空，
// 只剩补播、补播搜索还被各平台拒。token 本身补不了（网页 t
// 与 App token 不同源，绝不冒充），但 userid/MID 这两样能补
// 就补，存量串里只要还有 token 就能恢复 v5 取链。
// 无 token 时原样返回，不造假登录态。
func normalizeAppCookie(cookie string) string {
	f := parseCookieFields(cookie)
	if strings.TrimSpace(f["token"]) == "" {
		return cookie
	}
	changed := false
	if (strings.TrimSpace(f["userid"]) == "" || strings.TrimSpace(f["userid"]) == "0") &&
		strings.TrimSpace(f["KugooID"]) != "" {
		f["userid"] = strings.TrimSpace(f["KugooID"])
		changed = true
	}
	if strings.TrimSpace(f["userid"]) == "" || strings.TrimSpace(f["userid"]) == "0" {
		return cookie
	}
	if strings.TrimSpace(f["KUGOU_API_MID"]) == "" {
		seed := strings.TrimSpace(f["KUGOU_API_GUID"])
		if seed == "" {
			seed = strings.TrimSpace(f["userid"])
		}
		f["KUGOU_API_MID"] = calculateKugouMID(seed)
		changed = true
	}
	if !changed {
		return cookie
	}
	return joinCookieFields(f)
}

// hasWebCookie：Cookie 里有 songinfo v2 要的网页两件套。
func hasWebCookie(cookie string) bool {
	f := parseCookieFields(cookie)
	return strings.TrimSpace(f["t"]) != "" &&
		strings.TrimSpace(f["KugooID"]) != ""
}

// hasAnyWebField：Cookie 里至少有一个网页登录字段。
// 导入校验用：只有 t、缺 KugooID 的串也认（接受进来、
// 报缺字段），而不是一棍子打成“无法识别”。
func hasAnyWebField(cookie string) bool {
	f := parseCookieFields(cookie)
	return strings.TrimSpace(f["t"]) != "" ||
		strings.TrimSpace(f["KugooID"]) != ""
}

// cookieKind 说明当前 Cookie 的来源构成，供 /api/auth/status
// 与导入结果展示用：merged（App+网页，最完整）、app（仅扫码）、
// web（仅网页导入）、anonymous（无）。
func cookieKind(cookie string) string {
	app, web := hasAppCookie(cookie), hasWebCookie(cookie)
	switch {
	case app && web:
		return "merged"
	case app:
		return "app"
	case web:
		return "web"
	default:
		return "anonymous"
	}
}

// mergeImportedCookie 把新粘贴的 Cookie 合并进已存 Cookie：
//   - 网页字段（t/KugooID/mid/dfid 等）全部叠加进来；
//   - App 身份字段（token/userid/KUGOU_API_MID）只有当粘贴的串本身
//     带有完整 App 三件套时才覆盖——扫码登录的 App token 绝不能被
//     网页串里零散的同名字段冲掉，反过来，网页登录后补贴 App 串时，
//     App 字段也必须真的能写进去（否则 V5/我的歌单永远断着）。
// 返回合并后的串、这次实际补上的网页身份字段名、
// 以及合并后仍缺的 songinfo v2 必需字段名。
// 只返回字段名，不返回任何字段值。
func mergeImportedCookie(existing, pasted string) (merged string, added, missing []string) {
	base := parseCookieFields(existing)
	before := parseCookieFields(existing)
	pastedMap := parseCookieFields(pasted)
	pastedHasApp := hasAppCookie(pasted)
	// 半套 App 串（有 token+userid、缺 KUGOU_API_MID）也不能把
	// token/userid 丢掉：已存串没有完整 App 三件套时接受进来，
	// MID 后面 normalizeAppCookie 补算。已存串已有完整三件套时
	// 照旧保护，不让网页串里零散的同名字段冲掉扫码 token。
	pastedHasIdentity := strings.TrimSpace(pastedMap["token"]) != "" &&
		strings.TrimSpace(pastedMap["userid"]) != "" &&
		strings.TrimSpace(pastedMap["userid"]) != "0"
	// App 与网页登录必须同时存在、互不冲掉（captain 定）：
	// 带网页字段的串（内嵌网页登录抓取/手动导入）永远不覆盖
	// 已存 App 身份，哪怕网页串里凑齐了 token/userid/MID 同名
	// 字段——那是网页同名字段、不是扫码下发的 App 凭据，覆盖
	// 会把 App 登录冲成仅网页（取链/我的歌单全断）。只有纯
	// App 串（扫码结果/手动贴 App 串，无网页字段）才更新 App
	// 身份；已存没有 App 三件套时，半套 App 串也接受进来补齐。
	acceptIdentity := !hasAnyWebField(pasted) &&
		(pastedHasApp || pastedHasIdentity)
	if hasAnyWebField(pasted) && !hasAppCookie(existing) && pastedHasApp {
		// 已存只有网页登录、这次串里真带完整 App 三件套时接受，
		// 否则 App 字段永远补不进来；已存有 App 时上面已保护。
		acceptIdentity = true
	}
	for k, v := range pastedMap {
		if strings.TrimSpace(v) == "" {
			continue // 空字段不删已存字段
		}
		if appIdentityKeys[k] && !acceptIdentity {
			continue
		}
		base[k] = v
	}
	for _, k := range webIdentityKeys {
		if strings.TrimSpace(base[k]) != "" && strings.TrimSpace(before[k]) == "" {
			added = append(added, k)
		}
	}
	for _, k := range requiredWebKeys {
		if strings.TrimSpace(base[k]) == "" {
			missing = append(missing, k)
		}
	}
	return normalizeAppCookie(joinCookieFields(base)), added, missing
}

// unionCookieFields 合并两串 Cookie：overlay 非空字段覆盖 base，
// base 独有字段保留。保存前把内存串与磁盘串并起来用，防止
// 启动时磁盘凭据没读进内存、或内存串是旧的，一保存就把另一
// 半登录（App 或网页）整串冲掉。
func unionCookieFields(base, overlay string) string {
	m := parseCookieFields(base)
	for k, v := range parseCookieFields(overlay) {
		if strings.TrimSpace(v) == "" {
			continue
		}
		m[k] = v
	}
	return joinCookieFields(m)
}
