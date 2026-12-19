package main

import (
	"fmt"
	"strings"

	"github.com/guohuiyuan/music-lib/model"
)

// 酷狗概念版扫码（2026-12-18 captain 定加）。
//
// 接口证据：现有扫码底层 music-lib login.go 本就走 lite 槽位——
// 建码 qrcode_txt 带 appid=3116、轮询 get_userinfo_qrcode 带
// appid=3116/clientver=11440、lite 签名盐，与 KuGouMusicApi
// platform=lite 及公开实现的概念版 appid/clientver 一致；
// 续期 login_by_token 也已是 lite 加密。也就是说现有二维码
// 拿到的本就是概念版槽位 token，只是二维码内容 URL 里没带
// appid，概念版 App 扫时可能不认。概念版选项与现有扫码的
// 区别只在二维码内容显式带 appid=3116 供概念版 App 识别。
// 2026-12-18 captain 定分开：左竖列酷狗/酷狗概念版两个
// 独立项，凭据分开存互不覆盖，取链正式版优先、失败概念
// 版补，来源标注分清；换号覆盖只覆盖同项。

const kugouLiteQRKeyPrefix = "lite|"

// kugouLitePlatform 概念版独立平台标识：凭据文件
// cookie-kugou-lite.enc、来源标注与歌单导入都用它，
// 与正式版 kugou 分开（captain 2026-12-18 定分开）。
const kugouLitePlatform = "kugou-lite"

// kugouClientFor 按边取客户端：lite=概念版，其余正式版。
func (s *server) kugouClientFor(variant string) *kugouClient {
	if variant == "lite" && s.kgLite != nil {
		return s.kgLite
	}
	return s.kg
}

// normalizeKugouQRVariant 归一扫码变体：空/app=现有酷狗 App
// 扫码，lite=概念版扫码，其余报错不静默降级。
func normalizeKugouQRVariant(v string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "", "app":
		return "app", nil
	case "lite":
		return "lite", nil
	default:
		return "", fmt.Errorf("未知酷狗扫码方式 %q", v)
	}
}

// decorateKugouLiteQRSession 把建码结果改成概念版二维码：
// 内容 URL 显式带 appid=3116，key 加 lite| 前缀供轮询路由
// 辨认（轮询时剥掉再交给底层，底层 key 原样不变）。
func decorateKugouLiteQRSession(sess *model.QRLoginSession) *model.QRLoginSession {
	if sess == nil {
		return nil
	}
	out := *sess
	if !strings.Contains(out.URL, "appid=") {
		sep := "?"
		if strings.Contains(out.URL, "?") {
			sep = "&"
		}
		out.URL = out.URL + sep + "appid=" + kugouLiteAppID
	}
	if !strings.HasPrefix(out.Key, kugouLiteQRKeyPrefix) {
		out.Key = kugouLiteQRKeyPrefix + out.Key
	}
	return &out
}

// stripKugouLiteQRKey 剥掉概念版 key 前缀，返回底层 key 与
// 是否概念版。普通 key 原样返回。
func stripKugouLiteQRKey(key string) (string, bool) {
	if strings.HasPrefix(key, kugouLiteQRKeyPrefix) {
		return strings.TrimPrefix(key, kugouLiteQRKeyPrefix), true
	}
	return key, false
}

// CreateQRLoginVariant 按变体建码：app 走现有扫码原样，
// lite 在同一建码结果上做概念版标记。
func (c *kugouClient) CreateQRLoginVariant(variant string) (*model.QRLoginSession, error) {
	v, err := normalizeKugouQRVariant(variant)
	if err != nil {
		return nil, err
	}
	sess, err := c.kg.CreateQRLogin()
	if err != nil || v != "lite" {
		return sess, err
	}
	return decorateKugouLiteQRSession(sess), nil
}

// CheckQRLoginVariant 轮询：概念版 key 剥前缀后同一轮询
// 接口，成功凭据由 server 按边走 saveQRLoginCookieFor
// 分开保存，换号只覆盖同项。
func (c *kugouClient) CheckQRLoginVariant(key string) (*model.QRLoginResult, error) {
	raw, _ := stripKugouLiteQRKey(strings.TrimSpace(key))
	return c.kg.CheckQRLogin(raw)
}
