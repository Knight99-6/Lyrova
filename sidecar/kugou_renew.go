package main

// 酷狗 App 登录自动续期（2026-12-13 captain 定）。
//
// 背景：kugou_auth.go 查清 token 几分钟就死是被顶/风控，不是
// 自然过期；当时没做 login_by_token 续期，理由是「刷新等于
// 重登录、会顶手机」——后来确认这条判断没证据：续期
// 本就是保活路径，取 VIP 地址前用现有 token 调 login_token
// （KuGouMusicApi 的 login_token 模块，底层 POST
// login.user.kugou.com/v5/login_by_token，lite 概念版加密），
// 换回新 token/t1/vip_token/vip_type 落盘。同一设备会话
// 续期是官方客户端的正常保活路径，理论上不该像扫码重登
// 那样顶手机；但没实证，部署后 captain 观察手机端是否被顶，
// 再决定保留与否（如实标注，不冒充已验证）。
//
// 节流：每次运行首次取链续一次，之后 6 小时一次；
// 被拒（status=0/error_code）10 分钟后再试；无响应/超时
// （8 秒）1 分钟后再试。挂在取链入口（ResolveURLInfo）上，
// 不搞独立定时器；已有 vip_token 时后台异步续、不挡出声，
// 没有 vip_token 时等续期（最多 8 秒）再取链。
// 续期失败一律降级：旧 token
// 照常取链，绝不因为续期失败把本来能播的歌播失败。
//
// 同账号校验：只采纳同 userid 的续期结果，且续期
// 期间登录态变了（重扫/退出/换号）就丢弃结果；vip_type=0
// 或续期不再给 vip_token 时删掉旧 vip_token/vip_type
// （权益已失效，留着只会拿预览链冒充）。
//
// 设备身份：t1/t2 加密里带 GUID/MAC/DEV，续期与重扫都必须
// 用同一套设备字段，否则看着像换设备共号招风控。重扫保留
// 见 server.go saveQRLoginCookie 的 preserveKugouDeviceIdentity；
// 存量 Cookie 缺设备字段时按 userid 确定性派生并随续期结果
// 一并落盘，之后恒定。
//
// 续期只在 server 接好落盘回调（onRenewedCookie）后才启用：
// 单元测试直构 kugouClient 不会真发续期请求。

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	cryptorand "crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// 节流常量。
const (
	kugouRenewInterval      = 6 * time.Hour
	kugouRenewRefusedRetry  = 10 * time.Minute
	kugouRenewUnansweredTTL = time.Minute
	kugouRenewTimeout       = 8 * time.Second
)

// kugouRenewBase 是 login_by_token 的地址。KuGouMusicApi 用
// http（https 实探连不上，2026-12-13 本地 curl 000），
// token 在 p3 里 AES 加密、query 里明文是上游协议原样，
// 改 https 会直接续期失败，不擅自改。
var kugouRenewBase = "http://login.user.kugou.com/v5/login_by_token"

// lite 概念版续期加密常量，与 KuGouMusicApi module/login_token.js
// 的 lite 分支逐项一致（Lyrova 扫码 appid 3116 同为 lite 槽位）。
const (
	kugouRenewLiteKey   = "c24f74ca2820225badc01946dba4fdf7"
	kugouRenewLiteIV    = "adc01946dba4fdf7"
	kugouRenewLiteT2Key = "fd14b35e3f81af3817a20ae7adae7020"
	kugouRenewLiteT2IV  = "17a20ae7adae7020"
	kugouRenewLiteT1Key = "5e4ef500e9597fe004bd09a46d8add98"
	kugouRenewLiteT1IV  = "04bd09a46d8add98"
)

// kugouLitePublicKeyPEM 与 music-lib login.go 的同名常量相同，
// 也是 KuGouMusicApi util/crypto.js 的 publicLiteRasKey。
const kugouLitePublicKeyPEM = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDECi0Np2UR87scwrvTr72L6oO01rBbbBPriSDFPxr3Z5syug0O24QyQO8bg27+0+4kBzTBTBOZ/WWU0WryL1JSXRTXLgFVxtzIY41Pe7lPOgsfTCn5kZcvKhYKJesKnnJDNr5/abvTGf+rHG3YRwsCHcQ08/q6ifSioBszvb3QiwIDAQAB
-----END PUBLIC KEY-----`

var kugouRenewHTTPClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: kugouRenewTimeout}}

// kugouRenewResult 是一次续期的采纳结果（只含要写回 Cookie
// 的字段；空字符串表示该字段续期没给）。
type kugouRenewResult struct {
	token    string
	t1       string
	vipToken string
	vipType  string
}

// kugouRenewFn 发一次 login_by_token 并解析结果。变量形式供
// 测试注入；refused=true 表示酷狗明确拒绝（status=0 或
// error_code 非 0），与无响应/超时分开节流。
var kugouRenewFn = func(ctx context.Context, fields map[string]string) (res *kugouRenewResult, refused bool, err error) {
	return fetchKugouRenewal(ctx, fields)
}

// ensureKugouRenewed 取链前续期入口。无 App 登录、未接落盘
// 回调、或节流期内直接返回。已有 vip_token 时异步续不挡
// 出声；没有时同步等（内部 8 秒超时封顶）。任何失败只记
// 日志降级，绝不挡取链。
func (c *kugouClient) ensureKugouRenewed() {
	c.mu.Lock()
	enabled := c.onRenewedCookie != nil
	c.mu.Unlock()
	if !enabled || !hasAppCookie(c.Cookie()) {
		return
	}
	fields := parseCookieFields(c.Cookie())
	if strings.TrimSpace(fields["vip_token"]) != "" {
		c.mu.Lock()
		if c.renewInFlight {
			c.mu.Unlock()
			return
		}
		c.renewInFlight = true
		c.mu.Unlock()
		go func() {
			defer func() {
				c.mu.Lock()
				c.renewInFlight = false
				c.mu.Unlock()
			}()
			c.renewKugouOnce()
		}()
		return
	}
	c.renewKugouOnce()
}

// renewKugouOnce 节流内跳过；否则发一次续期并采纳结果。
// renewMu 串行化：并发取链只续一次，后到者等完再看节流。
func (c *kugouClient) renewKugouOnce() {
	c.renewMu.Lock()
	defer c.renewMu.Unlock()

	cookie := c.Cookie()
	if !hasAppCookie(cookie) {
		return
	}
	fields := parseCookieFields(cookie)
	token := strings.TrimSpace(fields["token"])
	userid := strings.TrimSpace(fields["userid"])

	c.mu.Lock()
	if c.renewCheckedToken == token && time.Now().Before(c.renewUntil) {
		c.mu.Unlock()
		return
	}
	persist := c.onRenewedCookie
	c.mu.Unlock()
	if persist == nil {
		return
	}

	// 设备字段缺失时确定性派生补齐（存量串可能只有 token+
	// userid+MID）；补齐的字段随续期结果落盘，之后恒定。
	deviceFilled := fillKugouDeviceIdentity(fields)

	ctx, cancel := context.WithTimeout(context.Background(), kugouRenewTimeout)
	res, refused, err := kugouRenewFn(ctx, fields)
	cancel()
	if err != nil {
		ttl := kugouRenewUnansweredTTL
		if refused {
			ttl = kugouRenewRefusedRetry
		}
		c.mu.Lock()
		c.renewCheckedToken = token
		c.renewUntil = time.Now().Add(ttl)
		c.mu.Unlock()
		// 只记原因分类与错误码类信息，不记 token/响应原文。
		log.Printf("kugou token renewal failed refused=%v retry_in=%s err=%v (degrade: keep old token)", refused, ttl, err)
		return
	}

	// 续期期间登录态变了（重扫/退出/换号）：丢弃结果，
	// 不把旧会话的续期写到新会话上。
	if cur := parseCookieFields(c.Cookie()); strings.TrimSpace(cur["token"]) != token ||
		strings.TrimSpace(cur["userid"]) != userid {
		log.Printf("kugou token renewal dropped: session changed during renewal")
		return
	}

	merged := parseCookieFields(c.Cookie())
	for k, v := range deviceFilled {
		if strings.TrimSpace(merged[k]) == "" {
			merged[k] = v
		}
	}
	if res.token != "" {
		merged["token"] = res.token
	}
	if res.t1 != "" {
		merged["t1"] = res.t1
	}
	if res.vipToken != "" && res.vipType != "0" {
		merged["vip_token"] = res.vipToken
	} else {
		// 续期不再给 VIP 凭据=权益失效，删旧的。
		delete(merged, "vip_token")
	}
	if res.vipType != "" && res.vipType != "0" {
		merged["vip_type"] = res.vipType
	} else {
		delete(merged, "vip_type")
	}
	newCookie := normalizeAppCookie(joinCookieFields(merged))

	// 先落盘再换内存：落盘失败仍采纳内存（本次运行保活，
	// 下次启动用旧 token 再续），如实记日志不假装存好。
	if err := persist(newCookie); err != nil {
		log.Printf("kugou token renewal persist failed: %v (adopted in memory only)", err)
	}
	c.setCookie(newCookie)
	// 续期成功清被顶标记；新 token 记为已续，6 小时内不再续。
	c.mu.Lock()
	c.authExpiredAt = time.Time{}
	c.authProbeAt = time.Time{}
	c.renewCheckedToken = strings.TrimSpace(parseCookieFields(newCookie)["token"])
	c.renewUntil = time.Now().Add(kugouRenewInterval)
	c.mu.Unlock()
	log.Printf("kugou token renewed userid=...%s vip_token=%v next_in=%s", last4(userid), res.vipToken != "", kugouRenewInterval)
}

// fillKugouDeviceIdentity 补齐续期 t2 要的设备字段
// （GUID/MAC/DEV），缺失时由 userid 确定性派生，同一账号
// 恒定同一套。返回这次补上的字段（供落盘）。已有字段不动。
func fillKugouDeviceIdentity(fields map[string]string) map[string]string {
	filled := map[string]string{}
	seed := firstNonEmptyStr(fields["userid"], fields["KUGOU_API_MID"], "lyrova")
	if strings.TrimSpace(fields["KUGOU_API_GUID"]) == "" {
		v := strings.ToUpper(md5Hex("lyrova-guid:" + seed))
		fields["KUGOU_API_GUID"] = v
		filled["KUGOU_API_GUID"] = v
	}
	if strings.TrimSpace(fields["KUGOU_API_MAC"]) == "" {
		v := strings.ToUpper(md5Hex("lyrova-mac:" + seed))[:12]
		fields["KUGOU_API_MAC"] = v
		filled["KUGOU_API_MAC"] = v
	}
	if strings.TrimSpace(fields["KUGOU_API_DEV"]) == "" {
		v := strings.ToUpper(md5Hex("lyrova-dev:" + seed))[:16]
		fields["KUGOU_API_DEV"] = v
		filled["KUGOU_API_DEV"] = v
	}
	return filled
}

// preserveKugouDeviceIdentity 重扫后保留旧设备身份：把已存
// 串的 GUID/MID/MAC/DEV（及已有 App 登录时的 dfid）写回
// 新串，覆盖扫码时库随机生成的新设备。设备是这台机器的
// 身份、不是账号字段，换号扫码也保留（设备 Cookie
// 与账号 Cookie 分开存、登出也保留）。已存串没有的字段
// 不造，留新串的。
func preserveKugouDeviceIdentity(existing, incoming string) string {
	old := parseCookieFields(existing)
	next := parseCookieFields(incoming)
	changed := false
	for _, k := range []string{"KUGOU_API_GUID", "KUGOU_API_MID", "KUGOU_API_MAC", "KUGOU_API_DEV"} {
		if v := strings.TrimSpace(old[k]); v != "" && next[k] != v {
			next[k] = v
			changed = true
		}
	}
	// dfid 只在已存是 App 登录时保留：纯网页串的 dfid 是网页
	// 设备号，拿它冒充 App dfid 反而对不上 GUID。
	if hasAppCookie(existing) {
		if v := strings.TrimSpace(old["dfid"]); v != "" && next["dfid"] != v {
			next["dfid"] = v
			changed = true
		}
	}
	if !changed {
		return incoming
	}
	return joinCookieFields(next)
}

// fetchKugouRenewal 真发 login_by_token。请求拼装与
// KuGouMusicApi login_token 模块 + util/request.js 的
// android 签名逐项一致：query 默认参数 dfid/mid/uuid/appid/
// clientver/clienttime/token/userid，signature 用 lite 盐
// 对参数表+JSON 正文签名（signKugouAndroidParams），请求头
// 同 /v5/url。带 token 不发随机 IP 头（kugou_auth.go）。
func fetchKugouRenewal(ctx context.Context, fields map[string]string) (*kugouRenewResult, bool, error) {
	token := strings.TrimSpace(fields["token"])
	userid := strings.TrimSpace(fields["userid"])
	if token == "" || userid == "" || userid == "0" {
		return nil, false, fmt.Errorf("续期需要 App 登录 token+userid")
	}
	nowMs := time.Now().UnixMilli()
	body, tempKey, err := buildKugouRenewBody(fields, nowMs)
	if err != nil {
		return nil, false, err
	}
	dfid := stableKugouDFID(fields)
	mid := firstNonEmptyStr(fields["KUGOU_API_MID"], "-")
	clienttime := strconv.FormatInt(nowMs/1000, 10)
	params := map[string]string{
		"dfid": dfid, "mid": mid, "uuid": "-",
		"appid": kugouLiteAppID, "clientver": kugouLiteVer,
		"clienttime": clienttime, "token": token, "userid": userid,
	}
	apiURL := buildKugouAndroidURL(kugouRenewBase, params, string(body))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, apiURL, bytes.NewReader(body))
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("User-Agent", v5URLUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("dfid", dfid)
	req.Header.Set("clienttime", clienttime)
	req.Header.Set("mid", mid)
	req.Header.Set("kg-rc", "1")
	req.Header.Set("kg-thash", "5d816a0")
	req.Header.Set("kg-rec", "1")
	req.Header.Set("kg-rf", "B9EDA08A64250DEFFBCADDEE00F8F25F")
	req.Header.Set("Cookie", joinCookieFields(fields))

	resp, err := kugouRenewHTTPClient.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()
	rawBody, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, false, err
	}
	if resp.StatusCode >= 400 {
		return nil, false, fmt.Errorf("续期接口 HTTP %d", resp.StatusCode)
	}
	var raw map[string]any
	if err := json.Unmarshal(rawBody, &raw); err != nil {
		return nil, false, fmt.Errorf("续期返回解析失败: %w", err)
	}
	return parseKugouRenewal(raw, tempKey, userid)
}

// buildKugouRenewBody 拼 login_by_token 的 JSON 正文，返回
// 正文与解密 secu_params 用的临时密钥。加密与
// KuGouMusicApi login_token.js lite 分支逐项一致。
func buildKugouRenewBody(fields map[string]string, nowMs int64) ([]byte, string, error) {
	token := strings.TrimSpace(fields["token"])
	userid := strings.TrimSpace(fields["userid"])

	p3Plain, _ := json.Marshal(map[string]any{
		"clienttime": nowMs / 1000, "token": token,
	})
	p3, err := kugouAESEncryptHex(p3Plain, kugouRenewLiteKey, kugouRenewLiteIV)
	if err != nil {
		return nil, "", err
	}
	// encryptParams：随机 16 位小写临时密钥，AES key=MD5(临时
	// 密钥) 的 32 位 hex、iv 取后 16 位，正文加密 "{}"；
	// 响应 secu_params 用同一临时密钥解（cryptoAesEncrypt({})）。
	tempKey := randomKugouRenewTempKey()
	paramsHex, err := kugouAESEncryptHex([]byte("{}"), md5Hex(tempKey), md5Hex(tempKey)[16:32])
	if err != nil {
		return nil, "", err
	}
	pkPlain, _ := json.Marshal(map[string]any{
		"clienttime_ms": nowMs, "key": tempKey,
	})
	pk, err := kugouRSAEncryptHex(pkPlain)
	if err != nil {
		return nil, "", err
	}
	t2Plain := fmt.Sprintf("%s|0f607264fc6318a92b9e13c65db7cd3c|%s|%s|%d",
		fields["KUGOU_API_GUID"], fields["KUGOU_API_MAC"], fields["KUGOU_API_DEV"], nowMs)
	t2, err := kugouAESEncryptHex([]byte(t2Plain), kugouRenewLiteT2Key, kugouRenewLiteT2IV)
	if err != nil {
		return nil, "", err
	}
	t1, err := kugouAESEncryptHex([]byte(fmt.Sprintf("%s|%d", strings.TrimSpace(fields["t1"]), nowMs)),
		kugouRenewLiteT1Key, kugouRenewLiteT1IV)
	if err != nil {
		return nil, "", err
	}
	// 字段顺序照 login_token.js 的 dataMap（签名对正文字符串
	// 算，顺序变了签名跟着变、服务端只认签名一致，但照原样
	// 拼最稳）。userid 按字符串发。
	body := fmt.Sprintf(`{"dfid":%s,"p3":%s,"plat":1,"t1":%s,"t2":%s,"t3":"MCwwLDAsMCwwLDAsMCwwLDA=","pk":%s,"params":%s,"userid":%s,"clienttime_ms":%d,"dev":%s}`,
		jsonString(stableKugouDFID(fields)), jsonString(p3), jsonString(t1),
		jsonString(t2), jsonString(pk), jsonString(paramsHex),
		jsonString(userid), nowMs, jsonString(fields["KUGOU_API_DEV"]))
	return []byte(body), tempKey, nil
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// parseKugouRenewal 解析续期响应：status=1 才采纳；
// secu_params 用临时密钥解密后并入 data（token 在里面）；
// 同账号校验：data.userid/user_id 存在且与当前不同则拒绝
// 采纳（当被拒节流，不写任何字段）。
func parseKugouRenewal(raw map[string]any, tempKey, userid string) (*kugouRenewResult, bool, error) {
	status := mapInt(raw, "status")
	errcode := mapInt(raw, "error_code", "errcode")
	if status != 1 {
		return nil, true, fmt.Errorf("续期被拒 status=%d error_code=%d", status, errcode)
	}
	data := asMap(raw["data"])
	if data == nil {
		return nil, true, fmt.Errorf("续期返回无 data")
	}
	if secu := mapString(data, "secu_params"); secu != "" {
		plain, err := kugouAESDecryptHex(secu, md5Hex(tempKey), md5Hex(tempKey)[16:32])
		if err != nil {
			return nil, false, fmt.Errorf("续期 secu_params 解密失败: %w", err)
		}
		var obj map[string]any
		if err := json.Unmarshal(plain, &obj); err == nil {
			for k, v := range obj {
				data[k] = v
			}
		} else if s := strings.TrimSpace(string(plain)); s != "" {
			data["token"] = s
		}
	}
	if rid := mapString(data, "userid", "user_id"); rid != "" && rid != "0" && rid != userid {
		return nil, true, fmt.Errorf("续期返回账号不一致，拒绝采纳")
	}
	res := &kugouRenewResult{
		token:    presentKugouField(mapString(data, "token")),
		t1:       presentKugouField(mapString(data, "t1")),
		vipToken: presentKugouField(mapString(data, "vip_token")),
		vipType:  presentKugouField(mapString(data, "vip_type")),
	}
	return res, false, nil
}

// presentKugouField 滤掉 JS 模板串写出的 "undefined"/"null"
// 占位，空值统一回 ""。
func presentKugouField(v string) string {
	v = strings.TrimSpace(v)
	if v == "undefined" || v == "null" {
		return ""
	}
	return v
}

// kugouAESEncryptHex AES-CBC/PKCS7 加密，key/iv 是字符串
// 字节本身（32 位 key 即 AES-256），输出小写 hex。
// 与 KuGouMusicApi cryptoAesEncrypt 带 key/iv 分支一致。
func kugouAESEncryptHex(plain []byte, key, iv string) (string, error) {
	block, err := aes.NewCipher([]byte(key))
	if err != nil {
		return "", err
	}
	pad := aes.BlockSize - len(plain)%aes.BlockSize
	padded := make([]byte, len(plain)+pad)
	copy(padded, plain)
	for i := len(plain); i < len(padded); i++ {
		padded[i] = byte(pad)
	}
	out := make([]byte, len(padded))
	cipher.NewCBCEncrypter(block, []byte(iv)).CryptBlocks(out, padded)
	return hex.EncodeToString(out), nil
}

func kugouAESDecryptHex(hexStr, key, iv string) ([]byte, error) {
	data, err := hex.DecodeString(strings.TrimSpace(hexStr))
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher([]byte(key))
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data)%aes.BlockSize != 0 {
		return nil, fmt.Errorf("密文长度不对")
	}
	out := make([]byte, len(data))
	cipher.NewCBCDecrypter(block, []byte(iv)).CryptBlocks(out, data)
	pad := int(out[len(out)-1])
	if pad < 1 || pad > aes.BlockSize || pad > len(out) {
		return nil, fmt.Errorf("PKCS7 填充不对")
	}
	for _, b := range out[len(out)-pad:] {
		if int(b) != pad {
			return nil, fmt.Errorf("PKCS7 填充不对")
		}
	}
	return out[:len(out)-pad], nil
}

// kugouRSAEncryptHex 原始 RSA（无填充）：明文右补零到密钥
// 长度后 m^e mod n，输出定长小写 hex。与 KuGouMusicApi
// cryptoRSAEncrypt 一致（不是 PKCS#1 v1.5）。
func kugouRSAEncryptHex(plain []byte) (string, error) {
	block, _ := pem.Decode([]byte(kugouLitePublicKeyPEM))
	if block == nil {
		return "", fmt.Errorf("lite 公钥解析失败")
	}
	pubAny, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return "", err
	}
	pub, ok := pubAny.(*rsa.PublicKey)
	if !ok {
		return "", fmt.Errorf("lite 公钥不是 RSA")
	}
	keyLen := (pub.N.BitLen() + 7) / 8
	if len(plain) > keyLen {
		return "", fmt.Errorf("RSA 明文超长")
	}
	padded := make([]byte, keyLen)
	copy(padded, plain)
	m := new(big.Int).SetBytes(padded)
	c := new(big.Int).Exp(m, big.NewInt(int64(pub.E)), pub.N)
	return fmt.Sprintf("%0*x", keyLen*2, c), nil
}

// randomKugouRenewTempKey 随机 16 位小写字母数字，
// 与 KuGouMusicApi randomString(16).toLowerCase() 同形。
func randomKugouRenewTempKey() string {
	const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
	buf := make([]byte, 16)
	if _, err := cryptorand.Read(buf); err != nil {
		seed := md5Hex(strconv.FormatInt(time.Now().UnixNano(), 10))
		return seed[:16]
	}
	for i, b := range buf {
		buf[i] = chars[int(b)%len(chars)]
	}
	return string(buf)
}
