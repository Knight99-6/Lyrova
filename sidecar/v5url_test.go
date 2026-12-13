package main

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// TestV5QualityParam 验证档位到 /v5/url quality 参数的映射，
// 与 KuGouMusicApi 的映射相同。
func TestV5QualityParam(t *testing.T) {
	cases := map[string]string{
		"standard": "128",
		"low":      "128",
		"high":     "320",
		"higher":   "320",
		"lossless": "flac",
		"hires":    "high",
		"auto":     "",
		"unknown":  "",
	}
	for requested, want := range cases {
		if got := v5QualityParam(requested); got != want {
			t.Errorf("v5QualityParam(%q) = %q，想要 %q", requested, got, want)
		}
	}
}

// md5HexIndependent 是测试里独立算 MD5 的办法：
// 直接调 crypto/md5，不走 sidecar 自己的 md5Hex，
// 防止两边抄了同一个错。
func md5HexIndependent(s string) string {
	h := md5.New()
	h.Write([]byte(s))
	return hex.EncodeToString(h.Sum(nil))
}

// TestV5KeyAndSignature 验证 key 公式与 signature 公式：
// 对照库的算法（fetchURLV5、buildKugouAndroidURL、
// signKugouAndroidParams）用测试里独立写的 MD5 算一遍，
// 常量与拼接顺序错一个字符就会对不上。
func TestV5KeyAndSignature(t *testing.T) {
	hash := "b3a52a7a958bf0aed0ebfba2e9a818b7"
	mid := "mid123"
	userID := "1000000001"

	// key = MD5(hash + KugouLiteKey + KugouLiteAppID + mid + userid)
	wantKey := md5HexIndependent(hash + "185672dd44712f60bb1736df5a377e82" + "3116" + mid + userID)
	fields := map[string]string{
		"token": "tok", "userid": userID, "KUGOU_API_MID": mid, "dfid": "DFID0123456789ABCDEF0123",
	}
	song := &model.Song{ID: strings.ToUpper(hash), AlbumID: "123", Extra: map[string]string{"album_audio_id": "456"}}
	params, _, _ := buildV5URLParams(fields, song, hash, "320")
	if params["key"] != wantKey {
		t.Errorf("key = %q，想要 %q（MD5 公式或常量不对）", params["key"], wantKey)
	}

	// signature = MD5(盐 + 排好序的 "k=v" 串 + "" + 盐)，
	// 参数表含 key（库里先算 key 再算签名）。
	salt := "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA"
	pairs := make([]string, 0, len(params))
	for k, v := range params {
		pairs = append(pairs, k+"="+v)
	}
	sort.Strings(pairs)
	wantSig := md5HexIndependent(salt + strings.Join(pairs, "") + "" + salt)
	if got := signKugouAndroidParams(params, ""); got != wantSig {
		t.Errorf("signature = %q，想要 %q", got, wantSig)
	}
	built := buildKugouAndroidURL("https://gateway.kugou.com/v5/url", params, "")
	u, err := url.Parse(built)
	if err != nil {
		t.Fatalf("buildKugouAndroidURL 拼出的 URL 解析失败：%v", err)
	}
	if u.Query().Get("signature") != wantSig {
		t.Errorf("URL 里的 signature = %q，想要 %q", u.Query().Get("signature"), wantSig)
	}
	if u.Query().Get("key") != wantKey {
		t.Errorf("URL 里的 key = %q，想要 %q", u.Query().Get("key"), wantKey)
	}
	if len(u.Query().Get("signature")) != 32 || len(u.Query().Get("key")) != 32 {
		t.Errorf("signature/key 应为 32 位 hex，得到 signature=%q key=%q",
			u.Query().Get("signature"), u.Query().Get("key"))
	}
}

// TestBuildV5URLParams 验证参数表与库的 fetchURLV5 逐项一致，
// 只差 quality 是传进来的参数。
func TestBuildV5URLParams(t *testing.T) {
	fields := map[string]string{
		"token": "tok123", "userid": "1000000001", "KUGOU_API_MID": "midABC",
		"dfid": "DFID0123456789ABCDEF0123",
	}
	song := &model.Song{
		ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7", AlbumID: "789",
		Duration: 269,
		Extra:    map[string]string{"album_audio_id": "456", "album_id": "789", "hash": "B3A52A7A958BF0AED0EBFBA2E9A818B7"},
	}
	params, dfid, clienttime := buildV5URLParams(fields, song, "B3A52A7A958BF0AED0EBFBA2E9A818B7", "320")
	want := map[string]string{
		"dfid": "DFID0123456789ABCDEF0123", "mid": "midABC", "uuid": "-",
		"appid": "3116", "clientver": "11440", "token": "tok123",
		"userid": "1000000001", "album_id": "789", "area_code": "1",
		"hash": "b3a52a7a958bf0aed0ebfba2e9a818b7", "ssa_flag": "is_fromtrack",
		"version": "11436", "page_id": "967177915", "quality": "320",
		"album_audio_id": "456", "behavior": "play", "pid": "411",
		"cmd": "26", "pidversion": "3001", "IsFreePart": "0",
		"ppage_id": "356753938,823673182,967485191", "cdnBackup": "1",
		"kcard": "0", "module": "",
	}
	for k, v := range want {
		if params[k] != v {
			t.Errorf("参数 %s = %q，想要 %q", k, params[k], v)
		}
	}
	if len(params) != len(want)+2 { // +2 是 clienttime（下面单独校验）与 key
		t.Errorf("参数表共 %d 项，想要 %d 项（%d 固定参数 + clienttime + key）", len(params), len(want)+2, len(want)+1)
	}
	if dfid != "DFID0123456789ABCDEF0123" {
		t.Errorf("dfid = %q，想要 Cookie 里的 dfid", dfid)
	}
	ct, err := strconv.ParseInt(clienttime, 10, 64)
	if err != nil || ct < time.Now().Unix()-10 || ct > time.Now().Unix()+10 {
		t.Errorf("clienttime = %q，不是当前 Unix 秒", clienttime)
	}
	if params["clienttime"] != clienttime {
		t.Errorf("参数表里的 clienttime = %q，与返回的 %q 不一致", params["clienttime"], clienttime)
	}

	// Cookie 里没有 dfid 时随机生成：24 位大写 hex。
	fields2 := map[string]string{"token": "tok", "userid": "1", "KUGOU_API_MID": "m"}
	_, dfid2, _ := buildV5URLParams(fields2, song, "b3a52a7a958bf0aed0ebfba2e9a818b7", "128")
	if len(dfid2) != 24 || dfid2 != strings.ToUpper(dfid2) {
		t.Errorf("随机 dfid = %q，想要 24 位大写 hex", dfid2)
	}

	// 歌曲没有 Extra album_id/album_audio_id 时默认 "0"。
	bare := &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7"}
	params3, _, _ := buildV5URLParams(fields, bare, "b3a52a7a958bf0aed0ebfba2e9a818b7", "128")
	if params3["album_id"] != "0" || params3["album_audio_id"] != "0" {
		t.Errorf("无 Extra 时 album_id = %q、album_audio_id = %q，想要都是 0",
			params3["album_id"], params3["album_audio_id"])
	}
}

// TestPickV5ResponseURL 验证响应取链顺序与库的
// pickKugouResponseURL 相同：顶层 url → backup_url →
// data.url → data.backup_url → data[flac|high|320|128|super]。
func TestPickV5ResponseURL(t *testing.T) {
	cases := []struct {
		name string
		resp map[string]interface{}
		want string
	}{
		{"顶层 url", map[string]interface{}{"url": "https://x/a.flac"}, "https://x/a.flac"},
		{"顶层 backup_url", map[string]interface{}{"backup_url": "https://x/b.flac"}, "https://x/b.flac"},
		{"data.url", map[string]interface{}{"data": map[string]interface{}{"url": "https://x/c.flac"}}, "https://x/c.flac"},
		{"data.backup_url", map[string]interface{}{"data": map[string]interface{}{"backup_url": "https://x/d.flac"}}, "https://x/d.flac"},
		{"data.flac 优先于 320", map[string]interface{}{"data": map[string]interface{}{
			"320":  map[string]interface{}{"url": "https://x/320.ogg"},
			"flac": map[string]interface{}{"url": "https://x/f.flac"},
		}}, "https://x/f.flac"},
		{"data.320", map[string]interface{}{"data": map[string]interface{}{
			"320": map[string]interface{}{"url": "https://x/320.ogg"},
		}}, "https://x/320.ogg"},
		{"data.128", map[string]interface{}{"data": map[string]interface{}{
			"128": map[string]interface{}{"backup_url": "https://x/128.mp3"},
		}}, "https://x/128.mp3"},
		{"url 是数组取第一个", map[string]interface{}{"url": []interface{}{"", "https://x/e.flac"}}, "https://x/e.flac"},
		{"反斜杠转义还原", map[string]interface{}{"url": `https:\/\/x\/f.flac`}, "https://x/f.flac"},
		{"都没有", map[string]interface{}{"status": 0}, ""},
		{"data 不是对象", map[string]interface{}{"data": "x"}, ""},
	}
	for _, c := range cases {
		if got := pickV5ResponseURL(c.resp); got != c.want {
			t.Errorf("%s：pickV5ResponseURL = %q，想要 %q", c.name, got, c.want)
		}
	}
}

// v5TestServer 搭一个假的 /v5/url：收到请求后记下
// 请求头与参数，按预设的响应返回。
type v5TestServer struct {
	srv      *httptest.Server
	hits     int
	seenUA   string
	seenXR   string
	seenDfid string
	seenMid  string
	seenCk   string
	seenIP   string
	seenQ    url.Values
	// 响应：顶层字段。
	respURL     string
	respBitRate int
	respExt     string
	respSize    int64
	respStatus  int
	respErrcode int
	respBadJSON bool
}

func newV5TestServer() *v5TestServer {
	s := &v5TestServer{
		respURL: "https://fs.kugou.com/test/ogg320.ogg", respBitRate: 320,
		respExt: "ogg", respSize: 11920000,
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/v5/url", func(w http.ResponseWriter, r *http.Request) {
		s.hits++
		s.seenUA = r.Header.Get("User-Agent")
		s.seenXR = r.Header.Get("x-router")
		s.seenDfid = r.Header.Get("dfid")
		s.seenMid = r.Header.Get("mid")
		s.seenCk = r.Header.Get("Cookie")
		s.seenIP = r.Header.Get("X-Forwarded-For")
		s.seenQ = r.URL.Query()
		if s.respBadJSON {
			fmt.Fprint(w, "{not json")
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"url": s.respURL, "bitRate": s.respBitRate, "fileType": s.respExt,
			"fileSize": s.respSize, "status": s.respStatus, "error_code": s.respErrcode,
		})
	})
	s.srv = httptest.NewServer(mux)
	return s
}

func (s *v5TestServer) close() { s.srv.Close() }

// withV5URLBase 把 /v5/url 地址指向测试服务器，用完恢复。
func withV5URLBase(t *testing.T, s *v5TestServer) {
	t.Helper()
	old := v5URLBase
	v5URLBase = s.srv.URL + "/v5/url"
	t.Cleanup(func() { v5URLBase = old })
}

const v5TestCookie = "token=tok123; userid=1000000001; KUGOU_API_MID=midABC; dfid=DFID0123456789ABCDEF0123"

// TestFetchV5URLDirect 验证直接调 /v5/url：
// 请求参数、签名与请求头与库的 fetchURLV5 完全一致，
// 只差 quality 是传进来的参数；响应字段解析正确；
// 取不到链接、JSON 损坏都算失败。
func TestFetchV5URLDirect(t *testing.T) {
	s := newV5TestServer()
	defer s.close()
	withV5URLBase(t, s)

	kg := newKugouClient(v5TestCookie)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	song := &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7", Duration: 269,
		Extra: map[string]string{"album_id": "789", "album_audio_id": "456"}}
	f, err := kg.fetchV5URLDirect(ctx, song, "b3a52a7a958bf0aed0ebfba2e9a818b7", "320")
	if err != nil {
		t.Fatalf("fetchV5URLDirect 失败：%v", err)
	}
	if f.URL != "https://fs.kugou.com/test/ogg320.ogg" || f.Ext != "ogg" ||
		f.Bitrate != 320 || f.Size != 11920000 {
		t.Errorf("解析结果不对：%+v", f)
	}
	q := s.seenQ
	for k, want := range map[string]string{
		"cmd": "26", "quality": "320", "hash": "b3a52a7a958bf0aed0ebfba2e9a818b7",
		"album_id": "789", "album_audio_id": "456", "appid": "3116",
		"clientver": "11440", "token": "tok123", "userid": "1000000001",
		"mid": "midABC", "pid": "411", "page_id": "967177915",
		"behavior": "play", "area_code": "1", "version": "11436",
	} {
		if q.Get(k) != want {
			t.Errorf("参数 %s = %q，想要 %q", k, q.Get(k), want)
		}
	}
	if len(q.Get("signature")) != 32 || len(q.Get("key")) != 32 {
		t.Errorf("signature = %q、key = %q，应为 32 位 hex", q.Get("signature"), q.Get("key"))
	}
	if s.seenUA != v5URLUA {
		t.Errorf("User-Agent = %q，想要 %q", s.seenUA, v5URLUA)
	}
	if s.seenXR != "trackercdn.kugou.com" {
		t.Errorf("x-router = %q，想要 trackercdn.kugou.com", s.seenXR)
	}
	if s.seenDfid != "DFID0123456789ABCDEF0123" {
		t.Errorf("dfid 头 = %q，想要 Cookie 里的 dfid", s.seenDfid)
	}
	if s.seenMid != "midABC" {
		t.Errorf("mid 头 = %q，想要 midABC", s.seenMid)
	}
	if s.seenCk != v5TestCookie {
		t.Errorf("Cookie = %q，想要整串 Cookie 原样传", s.seenCk)
	}
	// 带 token 取链不发随机 IP 头（kugou_auth.go）。
	if s.seenIP != "" {
		t.Errorf("X-Forwarded-For = %q，带 token 请求不应带随机 IP 头", s.seenIP)
	}
}

func TestFetchV5URLDirectErrors(t *testing.T) {
	cases := []struct {
		name        string
		url         string
		status      int
		errcode     int
		badJSON     bool
		wantContain string
	}{
		{"url 空", "", 0, 0, false, "status=0 error_code=0"},
		{"服务端拒了", "", 200, 20028, false, "status=200 error_code=20028"},
		{"JSON 损坏", "https://x/y.mp3", 0, 0, true, "解析失败"},
	}
	for _, c := range cases {
		s := newV5TestServer()
		s.respURL = c.url
		s.respStatus = c.status
		s.respErrcode = c.errcode
		s.respBadJSON = c.badJSON
		withV5URLBase(t, s)
		kg := newKugouClient(v5TestCookie)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, err := kg.fetchV5URLDirect(ctx, &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7"}, "b3a52a7a958bf0aed0ebfba2e9a818b7", "320")
		cancel()
		s.close()
		if err == nil || !strings.Contains(err.Error(), c.wantContain) {
			t.Errorf("%s：应返回包含 %q 的错误，得到 %v", c.name, c.wantContain, err)
		}
	}
}

// TestFetchV5URLDirectNoAppCookie：缺 App 三件套时直接返回错误，
// 不发任何请求。
func TestFetchV5URLDirectNoAppCookie(t *testing.T) {
	s := newV5TestServer()
	defer s.close()
	withV5URLBase(t, s)
	for _, cookie := range []string{
		"",                   // 匿名
		"t=abc; KugooID=123", // 只有网页字段（无 token，补不了）
		// token+userid 缺 MID 不在此列：normalizeAppCookie 会
		// 补算 MID（设备标识非凭据），补齐后 v5 正常发请求，
		// 见 TestNormalizeAppCookieFillsUseridAndMID。
		"token=tok123; userid=0; KUGOU_API_MID=midABC", // userid 是 0
		"userid=1000000001; KUGOU_API_MID=midABC",      // 缺 token
	} {
		s.hits = 0
		kg := newKugouClient(cookie)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, err := kg.fetchV5URLDirect(ctx, &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7"}, "b3a52a7a958bf0aed0ebfba2e9a818b7", "320")
		cancel()
		if err == nil {
			t.Errorf("Cookie %q：缺 App 三件套应返回错误", cookie)
		}
		if s.hits != 0 {
			t.Errorf("Cookie %q：不应发请求，实际发了 %d 次", cookie, s.hits)
		}
	}
}

// TestResolveViaV5URLNoAppCookie：缺 App 三件套时直接返回错误，
// 不发任何请求（耗时远小于一次真实网络调用）。
func TestResolveViaV5URLNoAppCookie(t *testing.T) {
	s := newV5TestServer()
	defer s.close()
	withV5URLBase(t, s)
	start := time.Now()
	kg := newKugouClient("")
	_, _, _, err := kg.resolveViaV5URL(context.Background(), &model.Song{ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7", Duration: 269}, "high")
	if err == nil {
		t.Fatalf("匿名应返回错误")
	}
	if s.hits != 0 {
		t.Fatalf("匿名不应发请求，实际发了 %d 次", s.hits)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("缺凭据应立即返回，耗时 %v（疑似发了真实请求）", time.Since(start))
	}
}

// TestResolveViaV5URLEndToEnd：假 /v5/url 返回 320k ogg 元数据时，
// resolveViaV5URL 拿到 high；返回 128k 时档位不符，返回错误；
// standard 问 128k 能拿到；higher 问 320k 会判成 high、不符拒绝。
func TestResolveViaV5URLEndToEnd(t *testing.T) {
	song := &model.Song{
		ID: "B3A52A7A958BF0AED0EBFBA2E9A818B7", Duration: 269,
		Extra: map[string]string{"album_id": "789", "album_audio_id": "456"},
	}
	kg := newKugouClient(v5TestCookie)
	s := newV5TestServer()
	defer s.close()
	withV5URLBase(t, s)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// 320k ogg：high 拿到。
	s.respURL = "https://fs.kugou.com/test/ogg320.ogg"
	s.respBitRate = 320
	s.respExt = "ogg"
	s.respSize = 11920000
	u, q, ext, err := kg.resolveViaV5URL(ctx, song, "high")
	if err != nil {
		t.Fatalf("应拿到 high 链接，得到错误 %v", err)
	}
	if q != "high" || ext != "ogg" || u != "https://fs.kugou.com/test/ogg320.ogg" {
		t.Errorf("得到 (%q, %q, %q)，想要 high/ogg/ogg320 链接", u, q, ext)
	}
	if s.seenQ.Get("quality") != "320" {
		t.Errorf("high 发的 quality 参数 = %q，想要 320", s.seenQ.Get("quality"))
	}

	// 320k 回复但要 higher：分类判成 high，不符拒绝。
	_, _, _, err = kg.resolveViaV5URL(ctx, song, "higher")
	if err == nil {
		t.Fatalf("higher 问到 320k 文件时应拒绝（判成 high，不符）")
	}

	// 128k 回复：high 档位不符，返回错误。
	s.respURL = "https://webfs.kugou.com/test/ogg128.mp3"
	s.respBitRate = 128
	s.respExt = "mp3"
	s.respSize = 4317292
	_, _, _, err = kg.resolveViaV5URL(ctx, song, "high")
	if err == nil {
		t.Fatalf("只给 128k 时应返回错误（档位不符）")
	}

	// 128k 回复：standard 拿到。
	u, q, ext, err = kg.resolveViaV5URL(ctx, song, "standard")
	if err != nil {
		t.Fatalf("应拿到 standard 链接，得到错误 %v", err)
	}
	if q != "standard" || ext != "mp3" {
		t.Errorf("得到 (%q, %q)，想要 standard/mp3", q, ext)
	}
	if s.seenQ.Get("quality") != "128" {
		t.Errorf("standard 发的 quality 参数 = %q，想要 128", s.seenQ.Get("quality"))
	}

	// FLAC 回复：lossless 拿到，standard 拒绝。
	s.respURL = "https://fs.kugou.com/test/a.flac"
	s.respBitRate = 0
	s.respExt = "flac"
	s.respSize = 31633244
	u, q, ext, err = kg.resolveViaV5URL(ctx, song, "lossless")
	if err != nil || q != "lossless" || ext != "flac" {
		t.Fatalf("应拿到 lossless 链接，得到 (%q, %q, %q, %v)", u, q, ext, err)
	}
	if s.seenQ.Get("quality") != "flac" {
		t.Errorf("lossless 发的 quality 参数 = %q，想要 flac", s.seenQ.Get("quality"))
	}
	_, _, _, err = kg.resolveViaV5URL(ctx, song, "standard")
	if err == nil {
		t.Fatalf("standard 问到 FLAC 时应拒绝")
	}
}
