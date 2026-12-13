package main

// 波点私有接口（captain 定接，2026-12-12）：波点没有官方开放
// API、也没有网页版登录，这里走波点桌面端同款私有接口
// bd-api.kuwo.cn：扫码登录（波点 App 扫）、搜索、取播放链，
// 凭据（uid/token/dev_id）加密存本机，酷狗缺版权时补播。
// 非官方接口，随时可能因改版/风控失效，免责声明已覆盖。
// 协议要点（实测）：请求带桌面端头与 devid，query 带 uid/token，
// 签名接口另带 timestamp+sign（md5 种子签名，见 bodianSign）。

import (
	"bytes"
	"crypto/md5"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

const bodianAPIBase = "https://bd-api.kuwo.cn"

// bodianClient 波点客户端。cookie 为本机加密存的凭据串
// （uid=...; token=...; dev_id=...），未登录时为空。
type bodianClient struct {
	uid      string
	token    string
	deviceID string
	base     string // 测试可覆盖
	// kuwoSearchURL 波点备用通道（酷我搜索）端点，测试可覆盖。
	kuwoSearchURL string
	http          *http.Client
	now           func() time.Time
}

func newBodianClient(cookie string) *bodianClient {
	c := &bodianClient{
		base: bodianAPIBase,
		http: &http.Client{Timeout: 15 * time.Second},
		now:  time.Now,
	}
	for _, part := range strings.Split(cookie, ";") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(kv[0])) {
		case "uid":
			c.uid = strings.TrimSpace(kv[1])
		case "token":
			c.token = strings.TrimSpace(kv[1])
		case "dev_id", "devid", "device_id":
			c.deviceID = strings.TrimSpace(kv[1])
		}
	}
	if c.deviceID == "" {
		c.deviceID = bodianNewDeviceID()
	}
	return c
}

// bodianNewDeviceID 生成 uuid 形态的设备标识（接口只认稳定串）。
func bodianNewDeviceID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("lyrova-%d", time.Now().UnixNano())
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

// bodianSign 桌面端签名：种子 = "kuwotest" + 编码后 query 里
// 全部字母数字字符排序拼接，有 body 再接 md5(body+"kuwotest")，
// 最后 md5(种子+路径)。query 须已含 timestamp、未含 sign。
func bodianSign(path string, query url.Values, body string) string {
	encoded := query.Encode()
	chars := make([]byte, 0, len(encoded))
	for i := 0; i < len(encoded); i++ {
		ch := encoded[i]
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') {
			chars = append(chars, ch)
		}
	}
	sort.Slice(chars, func(i, j int) bool { return chars[i] < chars[j] })
	seed := "kuwotest" + string(chars)
	if body != "" {
		seed += fmt.Sprintf("%x", md5.Sum([]byte(body+"kuwotest")))
	}
	return fmt.Sprintf("%x", md5.Sum([]byte(seed+path)))
}

type bodianEnvelope struct {
	Code int             `json:"code"`
	Msg  string          `json:"msg"`
	Data json.RawMessage `json:"data"`
}

// bodianError 带上游 code 的错误（扫码未确认 11027 等靠它区分）。
type bodianError struct {
	code int
	msg  string
}

func (e *bodianError) Error() string {
	if e.msg != "" {
		return fmt.Sprintf("波点接口错误 code=%d: %s", e.code, e.msg)
	}
	return fmt.Sprintf("波点接口错误 code=%d", e.code)
}

// call 调一个波点接口。anonymous 时不带登录态（uid=-1）。
// 返回 data 原始 JSON。
func (c *bodianClient) call(path string, params url.Values, body any, signed, anonymous bool) (json.RawMessage, error) {
	query := url.Values{}
	for k, vs := range params {
		for _, v := range vs {
			query.Add(k, v)
		}
	}
	if anonymous || c.uid == "" {
		query.Set("uid", "-1")
		query.Set("token", "")
	} else {
		query.Set("uid", c.uid)
		query.Set("token", c.token)
	}
	var bodyText string
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		bodyText = string(raw)
	}
	if signed {
		query.Set("timestamp", strconv.FormatInt(c.now().UnixMilli(), 10))
		query.Set("sign", bodianSign(path, query, bodyText))
	}
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		method = http.MethodPost
		reader = bytes.NewReader([]byte(bodyText))
	}
	req, err := http.NewRequest(method, c.base+path+"?"+query.Encode(), reader)
	if err != nil {
		return nil, err
	}
	// 桌面端同款请求头，接口靠 plat/devid 认客户端。
	req.Header.Set("User-Agent", "Dart/3.3 (dart:io)")
	req.Header.Set("plat", "win")
	req.Header.Set("channel", "W1")
	req.Header.Set("ver", "1.1.7")
	req.Header.Set("svrver", "13")
	req.Header.Set("api-ver", "application/json")
	req.Header.Set("brand", "Windows")
	req.Header.Set("net", "wifi")
	req.Header.Set("devid", c.deviceID)
	req.Header.Set("qimei36", c.deviceID)
	req.Header.Set("Content-Type", "application/json")
	if !anonymous && c.uid != "" {
		req.Header.Set("uid", c.uid)
		req.Header.Set("token", c.token)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("波点请求失败: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &bodianError{code: resp.StatusCode, msg: "HTTP 状态异常"}
	}
	var env bodianEnvelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return nil, fmt.Errorf("波点返回无法解析: %w", err)
	}
	if env.Code != 200 {
		return nil, &bodianError{code: env.Code, msg: env.Msg}
	}
	return env.Data, nil
}

// CreateQRLogin 生成波点扫码登录二维码。Key 里带上本次设备号
// （qrCode|devID），轮询/换 token 时用同一设备，免服务端状态。
func (c *bodianClient) CreateQRLogin() (*model.QRLoginSession, error) {
	data, err := c.call("/api/ucenter/login/qrCode", nil, nil, true, true)
	if err != nil {
		return nil, err
	}
	var out struct {
		QRCode string `json:"qrCode"`
	}
	if err := json.Unmarshal(data, &out); err != nil || out.QRCode == "" {
		return nil, fmt.Errorf("波点没返回二维码")
	}
	// 二维码内容是波点官方下载/登录落地页带登录参数，App 扫码识别。
	qrURL := "https://bodian-oia.kuwo.cn/bodian/download.html?pageName=login_pc&pt=3&id=" +
		url.QueryEscape(out.QRCode)
	return &model.QRLoginSession{
		Source: "bodian",
		Key:    out.QRCode + "|" + c.deviceID,
		URL:    qrURL,
	}, nil
}

// CheckQRLogin 轮询扫码状态：1 等待、2 过期、3 已扫待确认后
// 换 token（上游 11027 = 已扫未确认）。成功回 Cookie 凭据串，
// 由调用方加密存本机，绝不回传前端。
func (c *bodianClient) CheckQRLogin(key string) (*model.QRLoginResult, error) {
	qrCode, deviceID, _ := strings.Cut(key, "|")
	if qrCode == "" {
		return nil, fmt.Errorf("缺少扫码 key")
	}
	if deviceID != "" {
		c.deviceID = deviceID
	}
	res := &model.QRLoginResult{Source: "bodian", Key: key}
	data, err := c.call("/api/ucenter/login/qrCodeStatus",
		url.Values{"qrCode": {qrCode}}, nil, true, true)
	if err != nil {
		return nil, err
	}
	var status struct {
		Status int `json:"status"`
	}
	if err := json.Unmarshal(data, &status); err != nil {
		return nil, fmt.Errorf("波点扫码状态无法解析")
	}
	switch status.Status {
	case 1:
		res.Status = model.QRLoginStatusWaiting
		res.Message = "等待扫码"
		return res, nil
	case 2:
		res.Status = model.QRLoginStatusExpired
		res.Message = "二维码已过期"
		return res, nil
	case 3:
		// 已扫码，换登录 token；未在 App 确认时上游回 11027。
	default:
		return nil, fmt.Errorf("波点扫码状态未知: %d", status.Status)
	}
	loginData, err := c.call("/api/ucenter/users/login", nil,
		map[string]any{"authType": 10, "qrCode": qrCode}, true, true)
	if err != nil {
		if be, ok := err.(*bodianError); ok && be.code == 11027 {
			res.Status = model.QRLoginStatusScanned
			res.Message = "已扫码，请在波点 App 确认"
			return res, nil
		}
		return nil, err
	}
	var login struct {
		UID      json.RawMessage `json:"uid"`
		ID       json.RawMessage `json:"id"`
		Token    string          `json:"token"`
		UserInfo struct {
			UID json.RawMessage `json:"uid"`
			ID  json.RawMessage `json:"id"`
		} `json:"userInfo"`
	}
	if err := json.Unmarshal(loginData, &login); err != nil || login.Token == "" {
		return nil, fmt.Errorf("波点登录没返回 token")
	}
	uid := ""
	for _, raw := range []json.RawMessage{login.UID, login.ID, login.UserInfo.UID, login.UserInfo.ID} {
		if s := bodianIDString(raw); s != "" {
			uid = s
			break
		}
	}
	if uid == "" {
		return nil, fmt.Errorf("波点登录没返回 uid")
	}
	res.Status = model.QRLoginStatusSuccess
	res.Message = "登录成功"
	res.Cookie = fmt.Sprintf("uid=%s; token=%s; dev_id=%s", uid, login.Token, c.deviceID)
	return res, nil
}

// bodianIDString id 可能是数字或字符串，统一成十进制串。
func bodianIDString(raw json.RawMessage) string {
	s := strings.Trim(strings.TrimSpace(string(raw)), `"`)
	if s == "" || s == "null" || s == "0" || s == "-1" {
		return ""
	}
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return ""
		}
	}
	return s
}

// Search 搜歌（补播用）。带登录态搜，权益以波点账号为准。
func (c *bodianClient) Search(keyword string) ([]model.Song, error) {
	data, err := c.call("/api/search/music/list", url.Values{
		"keyword": {keyword}, "correct": {"1"}, "pn": {"0"}, "rn": {"20"},
	}, nil, false, false)
	if err != nil {
		return nil, err
	}
	var out struct {
		ResultList []struct {
			ID       json.RawMessage `json:"id"`
			Name     string          `json:"name"`
			Artist   string          `json:"artist"`
			Album    string          `json:"album"`
			AlbumPic string          `json:"albumPic"`
			Duration int             `json:"duration"`
		} `json:"resultList"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("波点搜索结果无法解析: %w", err)
	}
	songs := make([]model.Song, 0, len(out.ResultList))
	for _, item := range out.ResultList {
		id := bodianIDString(item.ID)
		if id == "" || item.Name == "" {
			continue
		}
		songs = append(songs, model.Song{
			ID: id, Name: item.Name, Artist: item.Artist, Album: item.Album,
			Cover: item.AlbumPic, Duration: item.Duration,
			Source: "bodian", Ext: "mp3",
		})
	}
	return songs, nil
}

// bodianQuality 档位映射：波点无 Hi-Res 直链档，hires 降无损。
func bodianQuality(quality string) (format, br, ext string) {
	switch quality {
	case "standard", "low":
		return "mp3", "128kmp3", "mp3"
	case "lossless", "hires":
		return "flac", "2000kflac", "flac"
	default: // high / auto / 未知按 320k
		return "mp3", "320kmp3", "mp3"
	}
}

// GetDownloadURLWithQuality 取播放链：先查权益（checkRight），
// 只有试听（status=3）或需额外权益（status=7）时如实报错，
// 绝不把试听片段当整首补播；有权益再取 audioUrl。
func (c *bodianClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	if song == nil || bodianIDString(json.RawMessage(strconv.Quote(song.ID))) == "" {
		return "", fmt.Errorf("波点歌曲 id 不合法")
	}
	// 实测（2026-12-13）：checkRight/audioUrl 带 POST body 上游
	// 直接 HTTP500 Service error，GET 无 body 正常（匿名试听
	// status=3、audioUrl 回 20018 未解锁），故两接口走 GET。
	rightData, err := c.call("/api/play/music/v2/checkRight",
		url.Values{"musicId": {song.ID}, "freeSign": {""}},
		nil, true, false)
	if err != nil {
		return "", err
	}
	var right struct {
		Status *int `json:"status"`
	}
	if err := json.Unmarshal(rightData, &right); err != nil || right.Status == nil {
		return "", fmt.Errorf("波点权益状态未知")
	}
	switch *right.Status {
	case 3:
		return "", fmt.Errorf("波点只有试听权益（会员/版权限制），不补播片段")
	case 7:
		return "", fmt.Errorf("波点需要额外播放权益")
	}
	format, br, ext := bodianQuality(quality)
	audioData, err := c.call("/api/play/music/v2/audioUrl",
		url.Values{
			"devId": {c.deviceID}, "musicId": {song.ID},
			"format": {format}, "br": {br}, "freeSign": {""},
		}, nil, true, false)
	if err != nil {
		return "", err
	}
	var audio struct {
		AudioHTTPSURL string `json:"audioHttpsUrl"`
		AudioURL      string `json:"audioUrl"`
	}
	if err := json.Unmarshal(audioData, &audio); err != nil {
		return "", fmt.Errorf("波点播放链无法解析")
	}
	u := audio.AudioHTTPSURL
	if u == "" {
		u = audio.AudioURL
	}
	parsed, err := url.Parse(u)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("波点没返回可用播放链")
	}
	song.Ext = ext
	return u, nil
}
