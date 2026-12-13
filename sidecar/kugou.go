package main

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/kugou"
	"github.com/guohuiyuan/music-lib/model"
)

// qualityLadder 是从高到低的真实音质档位：服务端只有
// 128/320/flac/high 四种文件，只留 hires/lossless/high/standard，
// low（问 128，与 standard 同文件）和 higher
// （问 320 会被判定拒绝回退 auto）是假档位，已从菜单去掉；
// 旧设置里若还存着这两个值，normalizeQuality 映射到真实档位。
// 内部判定（classify/match/v5 映射）的 low/higher 分支保留无害，
// 请求端不会再产生这两个值，缓存旧条目照常按切换优先处理。
var qualityLadder = []string{"hires", "lossless", "high", "standard"}

// normalizeQuality 把已删假档位映射到真实档位：low→standard、
// higher→high；其余值原样（小写去空格，空值回 auto）。
func normalizeQuality(q string) string {
	q = strings.ToLower(strings.TrimSpace(q))
	switch q {
	case "":
		return "auto"
	case "low":
		return "standard"
	case "higher":
		return "high"
	default:
		return q
	}
}

func qualityIndex(q string) int {
	for i, v := range qualityLadder {
		if v == q {
			return i
		}
	}
	return -1
}

// kugouClient 是对 music-lib 酷狗客户端的薄封装：
// 持有一个带登录 Cookie 的实例，登录态变化时重建。
type kugouClient struct {
	mu     sync.Mutex
	kg     *kugou.Kugou
	cookie string

	vipCachedAt time.Time
	vipCacheTTL time.Duration
	vipCached   bool

	// authExpiredAt 是 App token 确认被顶的时间（kugou_auth.go）；
	// authProbeAt 是上次云歌单探活时间，5 分钟内不重复探。
	authExpiredAt time.Time
	authProbeAt   time.Time

	// 自动续期状态（kugou_renew.go）：renewMu 串行化
	// 续期；renewCheckedToken/renewUntil 是节流记录（成功 6 小时、
	// 被拒 10 分钟、无响应 1 分钟）；renewInFlight 防异步续期堆积；
	// onRenewedCookie 是 server 接的落盘回调，未接时不续期。
	renewMu           sync.Mutex
	renewCheckedToken string
	renewUntil        time.Time
	renewInFlight     bool
	onRenewedCookie   func(cookie string) error
}

// pcUA 与 music-lib 的 PCUserAgent 相同：tracker 直连沿用它。
const pcUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"

func newKugouClient(cookie string) *kugouClient {
	// 存量串可能只有 token+网页字段、缺 userid/MID（app_cookie
	// 判 false，v5 取链全被跳过）；能补的先补齐再建客户端。
	cookie = normalizeAppCookie(cookie)
	return &kugouClient{kg: kugou.New(cookie), cookie: cookie}
}

// rebuildClient 重建底层的 music-lib 客户端，清掉库内缓存
// （isVipCache、availableQualityCache）。登录态变化、或 VIP
// 判定被库内缓存污染时用。
func (c *kugouClient) rebuildClient() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.kg = kugou.New(c.cookie)
	c.vipCachedAt = time.Time{}
	c.vipCacheTTL = 0
}

func (c *kugouClient) setCookie(cookie string) {
	cookie = normalizeAppCookie(cookie)
	c.mu.Lock()
	oldToken := strings.TrimSpace(parseCookieFields(c.cookie)["token"])
	newToken := strings.TrimSpace(parseCookieFields(cookie)["token"])
	c.cookie = cookie
	if oldToken != newToken {
		// 换了新 token（重扫/换号/退出）：被顶标记与探活缓存清掉。
		// 同 token 的网页字段合并保存不清，免得把已确认的被顶洗掉。
		c.authExpiredAt = time.Time{}
		c.authProbeAt = time.Time{}
	}
	c.mu.Unlock()
	c.rebuildClient()
}

func (c *kugouClient) Cookie() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cookie
}

func (c *kugouClient) LoggedIn() bool {
	return strings.TrimSpace(c.Cookie()) != ""
}

// IsVIP 探测当前账号是否是 VIP。
// 注意：music-lib 的 IsVipAccount 与取链共用一个库内 isVipCache，
// fetchVIPSongInfo 一次失败就会把该缓存写成 false，此后
// IsVipAccount 直接返回 false，不再问 vip.kugou.com。
// 实测：2026-12-11 早 08:4x 返回 vip:false，09:0x 又变 true，
// 中间没有重登录——就是这次失败污染 + 某次取链成功翻回来。
// 所以 false 不可信：重建 client 清掉库内缓存，再探一次；
// 两次都说不是才信，且只信 2 分钟（true 缓存 10 分钟）。
func (c *kugouClient) IsVIP() (bool, error) {
	c.mu.Lock()
	if !c.vipCachedAt.IsZero() && time.Since(c.vipCachedAt) < c.vipCacheTTL {
		v := c.vipCached
		c.mu.Unlock()
		return v, nil
	}
	kg := c.kg
	c.mu.Unlock()

	v, err := kg.IsVipAccount()
	if err != nil {
		return false, err
	}
	if !v {
		c.rebuildClient()
		c.mu.Lock()
		kg = c.kg
		c.mu.Unlock()
		v2, err := kg.IsVipAccount()
		if err != nil {
			return false, err
		}
		v = v2
	}
	ttl := 10 * time.Minute
	if !v {
		ttl = 2 * time.Minute
	}
	c.mu.Lock()
	c.vipCached = v
	c.vipCachedAt = time.Now()
	c.vipCacheTTL = ttl
	c.mu.Unlock()
	return v, nil
}

func (c *kugouClient) Search(keyword string) ([]model.Song, error) {
	// 酷狗搜索接口从共享出口 IP 调用时偶发返回空列表（疑似限流/风控），
	// 空结果重试 3 次；3 次都空才认定为真的没搜到。
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		songs, err := c.kg.Search(keyword)
		if err != nil {
			lastErr = err
		} else if len(songs) > 0 {
			return songs, nil
		}
		if attempt < 2 {
			time.Sleep(800 * time.Millisecond)
		}
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return []model.Song{}, nil
}

func (c *kugouClient) SearchPlaylist(keyword string) ([]model.Playlist, error) {
	return c.kg.SearchPlaylist(keyword)
}

func (c *kugouClient) SearchAlbum(keyword string) ([]model.Playlist, error) {
	return c.kg.SearchAlbum(keyword)
}

func (c *kugouClient) GetAlbumSongs(id string) ([]model.Song, error) {
	return c.kg.GetAlbumSongs(id)
}

func (c *kugouClient) GetPlaylistSongs(id string) ([]model.Song, error) {
	return c.kg.GetPlaylistSongs(id)
}

func (c *kugouClient) GetRecommendedPlaylists() ([]model.Playlist, error) {
	return c.kg.GetRecommendedPlaylists()
}

func (c *kugouClient) GetTopLists() ([]model.TopList, error) {
	return c.kg.GetTopLists()
}

func (c *kugouClient) GetTopListSongs(id string) ([]model.Song, error) {
	return c.kg.GetTopListSongs(id)
}

func (c *kugouClient) GetHotSongs(limit int) ([]model.Song, error) {
	return c.kg.GetHotSongs(limit)
}

func (c *kugouClient) GetUserPlaylists(page, limit int) ([]model.Playlist, error) {
	// 缺 App 三件套时绝不能调库的 GetUserPlaylists：库会退到
	// m.kugou.com/plist/index/<userid> 公开接口，那个接口不认
	// 账号、返回的是公开推荐歌单（创建者昵称为空、库拿 userid
	// 兜底填），界面上看着像“我的歌单”其实全是别人的
	// （2026-12-13 captain 实报：歌单一大堆、原歌单没导入）。
	// 真实我的歌单只有 gateway v7/get_all_list 一条路，硬性
	// 要求 token+userid+KUGOU_API_MID；token 在时
	// normalizeAppCookie 已补齐 userid/MID，能走到这里说明
	// token 本身缺失，只能扫码补。宁可如实报错，不拿假歌单充数。
	ck := c.Cookie()
	if !hasAppCookie(ck) {
		f := parseCookieFields(ck)
		log.Printf("user playlists blocked: missing app cookie fields token=%v userid=%v mid=%v web=%v",
			strings.TrimSpace(f["token"]) != "",
			strings.TrimSpace(f["userid"]) != "" && strings.TrimSpace(f["userid"]) != "0",
			strings.TrimSpace(f["KUGOU_API_MID"]) != "",
			hasWebCookie(ck))
		return nil, errors.New("仅网页登录拿不到真实的我的歌单（公开接口返回的是推荐歌单，不是你的）；请在登录页用酷狗 App 扫码补上 App 登录字段后再看，我的歌单会自动导入")
	}
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 30
	}
	if limit > 100 {
		limit = 100
	}
	// 自写 gateway 链（user_playlists.go）：库版 dfid="-"、
	// status=0 当成功空列表，接口拒绝时界面只剩暂无歌单。
	return c.fetchUserPlaylistsGateway(page, limit)
}

// GetLyrics 取歌词。music-lib 内部已处理 KRC 解码：
// 先到 krcs.kugou.com 查候选，再下载 fmt=krc 的内容，
// DecodeKRCBase64 解码后 ParseKRC 解析，最后转成带逐字时间戳的
// verbatim LRC 文本返回；拿不到 KRC 时退 LRC。
func (c *kugouClient) GetLyrics(s *model.Song) (string, error) {
	return c.kg.GetLyrics(s)
}

// md5Hex 与 music-lib 的 utils.MD5 相同：小写 hex。
func md5Hex(s string) string {
	h := md5.New()
	h.Write([]byte(s))
	return hex.EncodeToString(h.Sum(nil))
}

func isValidHash(h string) bool {
	if len(h) != 32 {
		return false
	}
	for _, r := range h {
		if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f' || r >= 'A' && r <= 'F') {
			return false
		}
	}
	return true
}

// trackerURLs 是酷狗 trackercdn 取链的三个地址，与 music-lib
// fetchTrackerSongInfo 用的公式相同：hash 小写，key=MD5(hash+盐)。
// 它按 hash 返回该 hash 对应的真实文件（不像 V5 那样固定给 FLAC），
// 是目前唯一能拿到低档位真实链接的路。
func trackerURLs(hash string) []string {
	h := strings.ToLower(strings.TrimSpace(hash))
	return []string{
		"https://trackercdn.kugou.com/i/v2/?cdnBackup=1&behavior=download&pid=1&cmd=21&appid=1001&hash=" + h + "&key=" + md5Hex(h+"kgcloudv2"),
		"http://trackercdnbj.kugou.com/i/v2/?cmd=23&pid=1&behavior=download&hash=" + h + "&key=" + md5Hex(h+"kgcloudv2"),
		"http://trackercdn.kugou.com/i/?cmd=4&pid=1&forceDown=0&vip=1&hash=" + h + "&key=" + md5Hex(h+"kgcloud"),
	}
}

type trackerInfo struct {
	URL      string
	Ext      string
	Bitrate  int
	Size     int64
	Duration int
}

// trackerClient 只限制首字节响应头超时（10 秒），整首不走这里，
// 只拿 JSON，不下载音频。
var trackerClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: 10 * time.Second}}

// fetchTrackerDirect 直接问 trackercdn：给一个分档 hash，
// 返回它对应的真实文件信息。匿名调会被拒（errcode 20028 /
// 需要付费），必须带登录 Cookie。
func (c *kugouClient) fetchTrackerDirect(ctx context.Context, hash string) (*trackerInfo, error) {
	var lastErr error
	for i, u := range trackerURLs(hash) {
		req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", pcUA)
		req.Header.Set("Referer", "https://www.kugou.com/")
		if ck := c.Cookie(); ck != "" {
			req.Header.Set("Cookie", ck)
		}
		resp, err := trackerClient.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		var raw struct {
			Status    int         `json:"status"`
			Errcode   int         `json:"errcode"`
			URL       interface{} `json:"url"`
			BackupURL interface{} `json:"backup_url"`
			BitRate   int         `json:"bitRate"`
			ExtName   string      `json:"extName"`
			FileSize  int64       `json:"fileSize"`
			TimeLen   int         `json:"timeLength"`
		}
		decErr := json.NewDecoder(resp.Body).Decode(&raw)
		resp.Body.Close()
		if decErr != nil {
			lastErr = decErr
			continue
		}
		downloadURL := pickURL(raw.URL)
		if downloadURL == "" {
			downloadURL = pickURL(raw.BackupURL)
		}
		// 诊断日志：只记 hash 前 8 位与接口返回字段，不记 Cookie/链接。
		// 2026-12-11 登录态实测探 standard/high 仍回退 auto，需定位是
		// tracker 拒了、还是分类把拿到的文件判掉了。
		ext := strings.ToLower(strings.TrimSpace(raw.ExtName))
		if ext == "" {
			ext = extFromURL(downloadURL)
		}
		log.Printf("tracker hash=%.8s url=%d status=%d errcode=%d ext=%q bitrate=%d size=%d hasURL=%v", hash, i+1, raw.Status, raw.Errcode, ext, raw.BitRate, raw.FileSize, downloadURL != "")
		if downloadURL == "" || raw.Errcode != 0 {
			lastErr = fmt.Errorf("trackercdn errcode=%d", raw.Errcode)
			continue
		}
		return &trackerInfo{
			URL: downloadURL, Ext: ext,
			Bitrate: raw.BitRate, Size: raw.FileSize, Duration: raw.TimeLen,
		}, nil
	}
	if lastErr == nil {
		lastErr = errors.New("trackercdn 无可用地址")
	}
	return nil, lastErr
}

// pickURL 与 music-lib 的 pickKugouURL 同义：url 可能是字符串
// 也可能是字符串数组，取第一个非空的。
func pickURL(v interface{}) string {
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	case []interface{}:
		for _, item := range t {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func extFromURL(downloadURL string) string {
	u, err := url.Parse(downloadURL)
	if err != nil {
		return ""
	}
	p := strings.ToLower(u.Path)
	switch {
	case strings.HasSuffix(p, ".flac"):
		return "flac"
	case strings.HasSuffix(p, ".ogg"):
		return "ogg"
	case strings.HasSuffix(p, ".mp3"):
		return "mp3"
	case strings.HasSuffix(p, ".ape"):
		return "ape"
	case strings.HasSuffix(p, ".m4s"), strings.HasSuffix(p, ".m4a"),
		strings.HasSuffix(p, ".mp4"), strings.HasSuffix(p, ".aac"):
		// B站 DASH 音频段是 .m4s（AAC 装 MP4 盒），旧表不认，
		// 探活 ext 为空整链判死（captain 实测《好想爱这个
		// 世界啊》B站命中却链接探活失败）。
		return "m4a"
	}
	return ""
}

// audioRefererForURL 部分平台音频 CDN 有防盗链：B站
// bilivideo/akamaized 不带 Referer 直接 403，探活/stream
// 全判死链（captain 实测《好想爱这个世界啊》：酷狗/网易/
// QQ 付费专辑无权益、酷我/波点只有翻唱，B站原版命中却
// 探活失败；本地实探无 Referer ext 空、带 bilibili
// Referer 206 回数据）。只给 B站 CDN 域名带，不外泄给
// 其他平台。
func audioRefererForURL(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host == "bilivideo.com" || strings.HasSuffix(host, ".bilivideo.com") ||
		host == "bilibili.com" || strings.HasSuffix(host, ".bilibili.com") ||
		(strings.HasPrefix(host, "upos-") && strings.HasSuffix(host, ".akamaized.net")) {
		return "https://www.bilibili.com/"
	}
	return ""
}

// setAudioReferer 给音频直链请求带上防盗链 Referer（如需）。
func setAudioReferer(req *http.Request, rawURL string) {
	if ref := audioRefererForURL(rawURL); ref != "" {
		req.Header.Set("Referer", ref)
	}
}

// inferBitrate 与 music-lib 的 inferKugouBitrate 相同：
// 码率字段 >1000 时是 bps，先除以 1000；没有就按体积/时长推算。
func inferBitrate(bitrate int, size int64, duration int) int {
	if bitrate > 1000 {
		bitrate /= 1000
	}
	if bitrate > 0 {
		return bitrate
	}
	if duration > 1000 {
		duration /= 1000
	}
	if size <= 0 || duration <= 0 {
		return 0
	}
	return int(size * 8 / int64(duration) / 1000)
}

// classifyKugouQuality 与 music-lib 的 kugouSongQuality 相同档位线：
// flac 且码率>=1000 为 hires；无损（flac/ape/wav、码率>=700、
// 体积>=20MB）为 lossless；>=280 high；>=180 higher；>=96 standard；
// 其余 low。
func classifyKugouQuality(ext string, bitrate int, size int64, duration int) string {
	b := inferBitrate(bitrate, size, duration)
	ext = strings.ToLower(strings.TrimSpace(ext))
	if ext == "flac" && b >= 1000 {
		return "hires"
	}
	if ext == "flac" || ext == "ape" || ext == "wav" || b >= 700 || size >= 20*1024*1024 {
		return "lossless"
	}
	switch {
	case b >= 280:
		return "high"
	case b >= 180:
		return "higher"
	case b >= 96:
		return "standard"
	default:
		return "low"
	}
}

// hashesForQuality 是某档位对应的分档 hash 键，与 music-lib
// kugouHashesForQuality 的键表相同。
func hashesForQuality(s *model.Song, quality string) []string {
	var keys []string
	switch quality {
	case "low", "standard":
		keys = []string{"ogg_128_hash", "file_hash", "hash"}
	case "higher":
		keys = []string{"ogg_320_hash", "hq_hash", "res_hash", "hash"}
	case "high":
		keys = []string{"ogg_320_hash", "hq_hash", "res_hash", "file_hash", "hash"}
	case "lossless":
		keys = []string{"sq_hash", "hash"}
	case "hires":
		keys = []string{"res_hash", "sq_hash", "hash"}
	default:
		return nil
	}
	extra := func(k string) string {
		if s == nil || s.Extra == nil {
			return ""
		}
		return strings.TrimSpace(s.Extra[k])
	}
	seen := map[string]struct{}{}
	var out []string
	for _, k := range keys {
		h := strings.ToLower(extra(k))
		if !isValidHash(h) {
			continue
		}
		if _, dup := seen[h]; dup {
			continue
		}
		seen[h] = struct{}{}
		out = append(out, h)
	}
	if s != nil {
		if id := strings.ToLower(strings.TrimSpace(s.ID)); isValidHash(id) {
			if _, dup := seen[id]; !dup {
				out = append(out, id)
			}
		}
	}
	return out
}

// trackerDirectBudget 是轻量链路单次尝试的总预算：tracker 失败要
// 快进快出，不能拖垮外层 30 秒的取链上限。
const trackerDirectBudget = 15 * time.Second

// matchExplicitQuality：显式档位是否接受这个分类结果。
// “low”也接受 standard 文件——真实 64k 文件基本不存在，
// 128k（3.6MB）相对 24MB FLAC 已是可接受的降级，见 VALIDATION。
// 其余档位必须严格一致；高档冒充低档不接受（热点下要的是小文件）。
func matchExplicitQuality(requested, got string) bool {
	return got == requested || (requested == "low" && got == "standard")
}

// songinfoV2Budget 是 songinfo v2 单次尝试的总预算：库的
// GetDownloadURLBySonginfo 内部用 utils.Get（默认 2 分钟超时
// client），且 songinfo v2 本身是两个串行请求，不自己卡上限
// 会拖垮外层 30 秒的取链上限。
const songinfoV2Budget = 20 * time.Second

// songinfoV2ProbeClient 只限制首字节响应头超时（10 秒），
// 探链只读响应头与前 1KB，不下载整首。
var songinfoV2ProbeClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: 10 * time.Second}}

// extFromContentType 从音频直链的 Content-Type 推扩展名。
// application/octet-stream 说明不了类型，返回 ""。
func extFromContentType(ct string) string {
	ct = strings.ToLower(strings.TrimSpace(strings.SplitN(ct, ";", 2)[0]))
	switch ct {
	case "audio/mpeg", "audio/mp3", "audio/x-mp3":
		return "mp3"
	case "audio/flac", "audio/x-flac":
		return "flac"
	case "audio/ogg", "application/ogg":
		return "ogg"
	case "audio/mp4", "audio/x-m4a", "video/mp4":
		// B站音频段 Content-Type 是 video/mp4（AAC 在 MP4 盒里）。
		return "m4a"
	}
	return ""
}

// parseContentRangeTotal 从 "bytes 0-1023/31633244" 里取总体积，
// 格式不对返回 0。Range 探测优先用它：206 响应的 Content-Length
// 只是本次返回的 1024 字节，不能当总体积。
func parseContentRangeTotal(cr string) int64 {
	cr = strings.TrimSpace(cr)
	i := strings.LastIndex(cr, "/")
	if i < 0 {
		return 0
	}
	n, err := strconv.ParseInt(strings.TrimSpace(cr[i+1:]), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// probeAudioHead 对一个音频直链做 Range 探测，只读响应头与前 1KB，
// 拿扩展名（URL 后缀优先，缺了用 Content-Type）与总体积，
// 供档位判定用。不下载整首；ctx 超时即放弃。
func probeAudioHead(ctx context.Context, downloadURL string) (ext string, size int64) {
	req, err := http.NewRequestWithContext(ctx, "GET", downloadURL, nil)
	if err != nil {
		return "", 0
	}
	req.Header.Set("User-Agent", audioUA)
	req.Header.Set("Range", "bytes=0-1023")
	setAudioReferer(req, downloadURL)
	resp, err := songinfoV2ProbeClient.Do(req)
	if err != nil {
		return "", 0
	}
	defer resp.Body.Close()
	// 状态码不对（403 防盗链/404 失效）不是音频：旧逻辑不查
	// 状态，URL 后缀 .flac 就能冒充探活成功，死链照样胜出
	// 竞速、前端 stream 秒断反复重取（captain 实测酷我补播
	// Hi-Res 播不了）。
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return "", 0
	}
	// 只读一小段就关掉，验证能出数据即可。
	n, _ := io.CopyN(io.Discard, resp.Body, 1024)
	if n == 0 {
		return "", 0
	}
	ext = extFromURL(downloadURL)
	if ext == "" {
		ext = extFromContentType(resp.Header.Get("Content-Type"))
	}
	if total := parseContentRangeTotal(resp.Header.Get("Content-Range")); total > 0 {
		return ext, total
	}
	// 没返回 Content-Range 时，只有 200 响应的 Content-Length
	// 才是总体积；206 的 Content-Length 只是本次的 1024 字节。
	if resp.StatusCode == http.StatusOK {
		if n, err := strconv.ParseInt(strings.TrimSpace(resp.Header.Get("Content-Length")), 10, 64); err == nil && n > 0 {
			return ext, n
		}
	}
	return ext, 0
}

// acceptSonginfoV2Result：v2 探链结果能不能按所要档位用。
// 分类走与库相同的档位线（classifyKugouQuality），接受规则与
// tracker 路相同（matchExplicitQuality）。
// 只有一条额外限制：没拿到体积时，lossy 档的码率无从推断
// （320k 也会被算成 low），宁可放弃这次结果走后路，不错标；
// 只有无损扩展名本身能定档（flac/ape/wav 不靠体积也判无损），
// 不受这条限制。
func acceptSonginfoV2Result(requested, ext string, size int64, duration int) (got string, ok bool) {
	got = classifyKugouQuality(ext, 0, size, duration)
	if size <= 0 && got != "hires" && got != "lossless" {
		return got, false
	}
	return got, matchExplicitQuality(requested, got)
}

// resolveViaSonginfoV2 对显式档位走 songinfo v2 取链：库的
// GetDownloadURLBySonginfo 只返回一个 URL 字符串（码率/体积/
// 扩展名都在库内丢了），档位由服务端定，所以必须自己探链推断
// 再判定：分类与所要档位一致才用。
// 只有 Cookie 里有网页字段（t + KugooID）时才走这条路，
// 否则库会直接报错 "requires cookie t and KugooID"，
// 匿名/纯扫码登录不浪费这一次请求。
// 失败（没网页字段、取链失败、探不到体积、档位不符）一律返回
// 错误，调用方继续走后路（库逐档、回退 auto），不影响播放。
// fetchSonginfoV2File 走库的 songinfo v2 拿一个链接并探链分类，
// 返回链接/扩展名/体积/分类档位，不做档位接受判定。
// 失败原因记日志（只记 hash 前 8 位与错误文案，不记 Cookie/链接）：
// 之前失败静默，knight 日志里 v2 一条都没有，无从定位卡在哪。
func (c *kugouClient) fetchSonginfoV2File(ctx context.Context, s *model.Song) (u, ext string, size int64, got string, err error) {
	if !hasWebCookie(c.Cookie()) {
		return "", "", 0, "", errors.New("songinfo v2 需要网页 Cookie（t + KugooID），当前没有")
	}
	// 库调用是同步的、内部用 2 分钟超时 client，包一层
	// goroutine+channel 卡上限；超时后 goroutine 在后台继续跑完
	//（与 withTimeout 同一取舍，见 server.go）。
	type result struct {
		u   string
		err error
	}
	ch := make(chan result, 1)
	go func() {
		u, err := c.kg.GetDownloadURLBySonginfo(s)
		ch <- result{strings.TrimSpace(u), err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			log.Printf("songinfo v2 hash=%.8s failed: %v", s.ID, r.err)
			return "", "", 0, "", fmt.Errorf("songinfo v2 取链失败: %w", r.err)
		}
		if r.u == "" {
			log.Printf("songinfo v2 hash=%.8s failed: empty url", s.ID)
			return "", "", 0, "", errors.New("songinfo v2 返回了空播放链接")
		}
		u = r.u
	case <-ctx.Done():
		log.Printf("songinfo v2 hash=%.8s failed: timeout", s.ID)
		return "", "", 0, "", errors.New("songinfo v2 取链超时")
	}
	ext, size = probeAudioHead(ctx, u)
	got = classifyKugouQuality(ext, 0, size, s.Duration)
	return u, ext, size, got, nil
}

func (c *kugouClient) resolveViaSonginfoV2(ctx context.Context, s *model.Song, requested string) (url, quality, ext string, err error) {
	u, ext, size, _, err := c.fetchSonginfoV2File(ctx, s)
	if err != nil {
		return "", "", "", err
	}
	got, ok := acceptSonginfoV2Result(requested, ext, size, s.Duration)
	// 诊断日志：只记 hash 前 8 位与判定结果，不记 Cookie/链接。
	log.Printf("songinfo v2 hash=%.8s requested=%s got=%s ext=%q size=%d duration=%d ok=%v", s.ID, requested, got, ext, size, s.Duration, ok)
	if !ok {
		if size <= 0 && got != "hires" && got != "lossless" {
			return "", "", "", errors.New("songinfo v2 链接无体积，无法判定 lossy 档位")
		}
		return "", "", "", fmt.Errorf("songinfo v2 返回档位 %s 与所要 %s 不符", got, requested)
	}
	return u, got, ext, nil
}

// resolveViaSonginfoV2Any 是降级兜底：songinfo v2 拿到什么档
// 就播什么档，如实报实际档位；探不到体积定不了档时报 auto
// （不冒充具体档位）。网页态（缺 App 三件套）时 v5/库取链全
// 被跳过，v2 是酷狗唯一可能出链的路，之前只认 exact 档位，
// hires 请求拿到 320k 也被拒、最后报错没声（2026-12-13 实报）。
func (c *kugouClient) resolveViaSonginfoV2Any(ctx context.Context, s *model.Song) (url, quality, ext string, err error) {
	u, ext, size, got, err := c.fetchSonginfoV2File(ctx, s)
	if err != nil {
		return "", "", "", err
	}
	if size <= 0 && got != "hires" && got != "lossless" {
		got = "auto"
	}
	log.Printf("songinfo v2 any hash=%.8s got=%s ext=%q size=%d", s.ID, got, ext, size)
	return u, got, ext, nil
}

// songInfoBudget 是 getSongInfo.php 单次尝试的总预算：
// 与 v2 路一致，20 秒。
const songInfoBudget = 20 * time.Second

// songInfoClient 只限制首字节响应头超时（10 秒），
// getSongInfo.php 只返回小 JSON，不下载音频。
var songInfoClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: 10 * time.Second}}

// mobileUA/mobileReferer 与 music-lib 的 MobileUserAgent/MobileReferer
// 相同：getSongInfo.php 是移动端接口。
const mobileUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1"
const mobileReferer = "http://m.kugou.com"

// songInfoBaseURL 是 getSongInfo.php 的地址，变量形式只为测试
// 能指向本地 httptest 服务器；生产值就是库用的地址。
var songInfoBaseURL = "http://m.kugou.com/app/i/getSongInfo.php"

// chinaIPPrefixes 与 music-lib utils.RandomChinaIP 用的前缀相同。
var chinaIPPrefixes = [][2]int{
	{116, 255}, {116, 228}, {218, 192}, {124, 0}, {14, 132},
	{183, 14}, {58, 14}, {113, 116}, {120, 230},
}

// randomChinaIP 与 music-lib 的 utils.RandomChinaIP 相同：
// 随机一个中国大陆 IP，放到 X-Forwarded-For/X-Real-IP。
func randomChinaIP() string {
	p := chinaIPPrefixes[rand.Intn(len(chinaIPPrefixes))]
	return fmt.Sprintf("%d.%d.%d.%d", p[0], p[1], rand.Intn(254)+1, rand.Intn(254)+1)
}

// songInfoFile 是 getSongInfo.php 对一个 hash 返回的文件信息。
type songInfoFile struct {
	URL      string
	Ext      string
	Bitrate  int
	Size     int64
	Duration int
}

// fetchSongInfoDirect 直接问 getSongInfo.php：给一个分档 hash，
// 返回它对应的文件信息。请求与库的 fetchSongInfo 完全一致
// （cmd=playInfo、Mobile UA/Referer、整串 Cookie、随机 IP 头），
// 只是库里这个函数没导出，sidecar 自己调一遍。
// errcode 非 0 或 url 空算失败。Cookie 只用整串，不区分
// App/网页字段——这条路不要网页 Cookie 门槛（匿名调它会返回
// 空 url，失败走后路，不影响播放）。
func (c *kugouClient) fetchSongInfoDirect(ctx context.Context, hash string) (*songInfoFile, error) {
	params := url.Values{}
	params.Set("cmd", "playInfo")
	params.Set("hash", strings.ToLower(strings.TrimSpace(hash)))
	apiURL := songInfoBaseURL + "?" + params.Encode()
	req, err := http.NewRequestWithContext(ctx, "GET", apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", mobileUA)
	req.Header.Set("Referer", mobileReferer)
	ck := c.Cookie()
	if ck != "" {
		req.Header.Set("Cookie", ck)
	} else {
		// 带登录凭据时不发随机 IP 头：每请求换 IP 看着像异地
		// 共号，招风控顶 token（kugou_auth.go）。匿名才发。
		ip := randomChinaIP()
		req.Header.Set("X-Forwarded-For", ip)
		req.Header.Set("X-Real-IP", ip)
	}
	resp, err := songInfoClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var raw struct {
		URL        string `json:"url"`
		BitRate    int    `json:"bitRate"`
		ExtName    string `json:"extName"`
		TimeLength int    `json:"timeLength"`
		FileSize   int64  `json:"fileSize"`
		Errcode    int    `json:"errcode"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("getSongInfo.php 返回解析失败: %w", err)
	}
	u := strings.TrimSpace(raw.URL)
	ext := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(raw.ExtName), ".")))
	if ext == "" {
		ext = extFromURL(u)
	}
	// 诊断日志：只记 hash 前 8 位与接口返回字段，不记 Cookie/链接。
	log.Printf("songinfo hash=%.8s errcode=%d ext=%q bitrate=%d size=%d duration=%d hasURL=%v", hash, raw.Errcode, ext, raw.BitRate, raw.FileSize, raw.TimeLength, u != "")
	if raw.Errcode != 0 || u == "" {
		return nil, fmt.Errorf("getSongInfo.php 不可用，errcode=%d", raw.Errcode)
	}
	return &songInfoFile{URL: u, Ext: ext, Bitrate: raw.BitRate, Size: raw.FileSize, Duration: raw.TimeLength}, nil
}

// acceptSongInfoFile：getSongInfo.php 返回的文件能不能按所要档位用。
// 优先用接口返回的元数据（bitRate/fileSize/extName/timeLength）
// 分类——比探链更直接；元数据不足以定档时（无码率、无体积、
// lossy 扩展名）才探链补体积，仍补不到就拒绝。分类走与库相同
// 的档位线（classifyKugouQuality），接受规则与 v2 路相同
// （matchExplicitQuality）；宁可放弃也不错标。
func acceptSongInfoFile(ctx context.Context, requested string, f *songInfoFile, songDuration int) (got string, ok bool) {
	duration := f.Duration
	if duration <= 0 {
		duration = songDuration
	}
	got = classifyKugouQuality(f.Ext, f.Bitrate, f.Size, duration)
	if f.Size > 0 || f.Bitrate > 0 || got == "hires" || got == "lossless" {
		return got, matchExplicitQuality(requested, got)
	}
	// 元数据不足：探链补体积（与 v2 路同一条探链函数）。
	// 探到的扩展名只在原扩展名缺失时用，体积只在原体积缺失时用。
	probeExt, probeSize := probeAudioHead(ctx, f.URL)
	ext := f.Ext
	if ext == "" {
		ext = probeExt
	}
	size := f.Size
	if size <= 0 {
		size = probeSize
	}
	got = classifyKugouQuality(ext, f.Bitrate, size, duration)
	if size <= 0 && got != "hires" && got != "lossless" {
		return got, false
	}
	return got, matchExplicitQuality(requested, got)
}

// resolveViaSongInfo 对显式档位走 getSongInfo.php 取链：
// 库的 fetchSongInfo（m.kugou.com/app/i/getSongInfo.php）是库内
// 取链的最后一步，但显式档位时被 V5 遮住了——库的
// fetchKugouQualityInfo 里 V5 先返回 FLAC 就直接返回，轮不到它；
// 我们的 ResolveURLInfo 里也没调过它。它是按 hash 取文件的，
// 用所要档位的分档 hash 直接问它，理论上可能返回 320k 链接
// （v2 只给一个服务端定的 play_url，tracker 又全空，这是剩下的
// 唯一一条没试过的路）。分档 hash 复用现有 hash 表
// （hashesForQuality：high 用 ogg_320_hash、higher 用 hq_hash、
// standard/low 用 ogg_128_hash）。
// Cookie 只用整串，不要网页 Cookie 门槛。失败（无分档 hash、
// 取链失败、档位不符）一律返回错误，调用方继续走后路
// （库逐档、回退 auto），不影响播放。
func (c *kugouClient) resolveViaSongInfo(ctx context.Context, s *model.Song, requested string) (url, quality, ext string, err error) {
	for _, hash := range hashesForQuality(s, requested) {
		file, err := c.fetchSongInfoDirect(ctx, hash)
		if err != nil || file == nil || file.URL == "" {
			continue
		}
		got, ok := acceptSongInfoFile(ctx, requested, file, s.Duration)
		// 诊断日志：只记 hash 前 8 位与判定结果，不记 Cookie/链接。
		log.Printf("songinfo accept hash=%.8s requested=%s got=%s ext=%q bitrate=%d size=%d ok=%v", hash, requested, got, file.Ext, file.Bitrate, file.Size, ok)
		if ok {
			return file.URL, got, file.Ext, nil
		}
	}
	return "", "", "", errors.New("getSongInfo.php 未拿到对应档位")
}

// v5URL* 是 /v5/url 取链的常量，与 music-lib fetchURLV5 相同。
// 库的 fetchURLV5 把 quality 写死成 "flac"，sidecar 自己重写这一调，
// quality 当参数传——其他参数、签名、请求头一字不差。
const (
	kugouLiteSign  = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA"
	kugouLiteKey   = "185672dd44712f60bb1736df5a377e82"
	kugouLiteAppID = "3116"
	kugouLiteVer   = "11440"
)

// v5URLBase 是 /v5/url 的地址，变量形式只为测试能指向本地
// httptest 服务器；生产值就是库用的 gateway 地址。
var v5URLBase = "https://gateway.kugou.com/v5/url"

// v5URLBudget 是 /v5/url 单次尝试的总预算：与 v2/getSongInfo.php
// 两路一致，20 秒。
const v5URLBudget = 20 * time.Second

// v5URLClient 只限制首字节响应头超时（10 秒），/v5/url 只返回
// 小 JSON，不下载音频。
var v5URLClient = &http.Client{Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, ResponseHeaderTimeout: 10 * time.Second}}

// v5URLUA 是 /v5/url 用的 Android UA，与库的 fetchURLV5 相同。
const v5URLUA = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi"

// v5QualityParam 把所要档位映射成 /v5/url 的 quality 参数，
// 与 KuGouMusicApi 的映射相同：standard→128、high→320、
// lossless→flac、hires→high。higher 在服务端没有对应的值，
// 用 320 问，分类会判成 high、不符就拒绝，不硬认；
// low 用 128 问，low 接受 standard 的既有规则覆盖。
func v5QualityParam(requested string) string {
	switch requested {
	case "standard", "low":
		return "128"
	case "high", "higher":
		return "320"
	case "lossless":
		return "flac"
	case "hires":
		return "high"
	default:
		return ""
	}
}

// randomKugouDFID 与 music-lib 的 randomKugouDFID 相同：
// 当前纳秒时间的 MD5，大写，取前 24 位。Cookie 里没有 dfid 时用。
func randomKugouDFID() string {
	v := strings.ToUpper(md5Hex(strconv.FormatInt(time.Now().UnixNano(), 10)))
	if len(v) > 24 {
		return v[:24]
	}
	return v
}

// signKugouAndroidParams 与 music-lib 的同名函数相同：
// 全部参数排好序拼成 "k=v" 串，MD5(盐 + 串 + data + 盐)。
func signKugouAndroidParams(params map[string]string, data string) string {
	pairs := make([]string, 0, len(params))
	for k, v := range params {
		pairs = append(pairs, k+"="+v)
	}
	sort.Strings(pairs)
	return md5Hex(kugouLiteSign + strings.Join(pairs, "") + data + kugouLiteSign)
}

// buildKugouAndroidURL 与 music-lib 的同名函数相同：
// 参数表拼进 URL，再加 signature 参数。
func buildKugouAndroidURL(baseURL string, params map[string]string, data string) string {
	query := url.Values{}
	for k, v := range params {
		query.Set(k, v)
	}
	query.Set("signature", signKugouAndroidParams(params, data))
	return baseURL + "?" + query.Encode()
}

// firstNonEmptyStr 返回第一个非空（去空格后）字符串，都空返回 ""。
func firstNonEmptyStr(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}

// buildV5URLParams 拼 /v5/url 的参数表，与 music-lib fetchURLV5
// 的参数表逐项一致，只差 quality 是传进来的参数。
// 同时返回 dfid 与 clienttime——它俩还要放进请求头。
// 注意：key 参数先算进参数表，再对含 key 的全表算 signature，
// 与库的顺序一致（fetchURLV5 里先 params["key"]=... 再
// buildKugouAndroidURL）。
func buildV5URLParams(fields map[string]string, s *model.Song, hash, quality string) (map[string]string, string, string) {
	token := strings.TrimSpace(fields["token"])
	userID := strings.TrimSpace(fields["userid"])
	mid := strings.TrimSpace(fields["KUGOU_API_MID"])
	albumAudioID := "0"
	albumID := "0"
	if s != nil {
		albumID = firstNonEmptyStr(s.AlbumID, albumID)
		if s.Extra != nil {
			albumAudioID = firstNonEmptyStr(s.Extra["album_audio_id"], s.Extra["audio_id"], albumAudioID)
			albumID = firstNonEmptyStr(s.Extra["album_id"], albumID)
		}
	}
	hash = strings.ToLower(strings.TrimSpace(hash))
	clienttime := strconv.FormatInt(time.Now().Unix(), 10)
	dfid := stableKugouDFID(fields)
	params := map[string]string{
		"dfid":           dfid,
		"mid":            mid,
		"uuid":           "-",
		"appid":          kugouLiteAppID,
		"clientver":      kugouLiteVer,
		"clienttime":     clienttime,
		"token":          token,
		"userid":         userID,
		"album_id":       albumID,
		"area_code":      "1",
		"hash":           hash,
		"ssa_flag":       "is_fromtrack",
		"version":        "11436",
		"page_id":        "967177915",
		"quality":        quality,
		"album_audio_id": albumAudioID,
		"behavior":       "play",
		"pid":            "411",
		"cmd":            "26",
		"pidversion":     "3001",
		"IsFreePart":     "0",
		"ppage_id":       "356753938,823673182,967485191",
		"cdnBackup":      "1",
		"kcard":          "0",
		"module":         "",
	}
	params["key"] = md5Hex(hash + kugouLiteKey + kugouLiteAppID + mid + userID)
	return params, dfid, clienttime
}

// pickV5ResponseURL 与 music-lib 的 pickKugouResponseURL 相同：
// 先顶层 url/backup_url，再 data.url/data.backup_url，
// 再 data[flac|high|320|128|super] 里的 url/backup_url；
// 反斜杠转义的 "\/" 还原成 "/"。
func pickV5ResponseURL(resp map[string]interface{}) string {
	if u := pickURL(resp["url"]); u != "" {
		return strings.ReplaceAll(u, "\\/", "/")
	}
	if u := pickURL(resp["backup_url"]); u != "" {
		return strings.ReplaceAll(u, "\\/", "/")
	}
	data, ok := resp["data"].(map[string]interface{})
	if !ok {
		return ""
	}
	if u := pickURL(data["url"]); u != "" {
		return strings.ReplaceAll(u, "\\/", "/")
	}
	if u := pickURL(data["backup_url"]); u != "" {
		return strings.ReplaceAll(u, "\\/", "/")
	}
	for _, key := range []string{"flac", "high", "320", "128", "super"} {
		item, ok := data[key].(map[string]interface{})
		if !ok {
			continue
		}
		if u := pickURL(item["url"]); u != "" {
			return strings.ReplaceAll(u, "\\/", "/")
		}
		if u := pickURL(item["backup_url"]); u != "" {
			return strings.ReplaceAll(u, "\\/", "/")
		}
	}
	return ""
}

// findV5String/findV5Int/findV5Int64 与 music-lib 的
// findKugouString/findKugouInt/findKugouInt64 相同：
// 顶层没有就到 data 里找；数字可能是 float64/int/int64/string。
func findV5String(resp map[string]interface{}, keys ...string) string {
	for _, key := range keys {
		if value, ok := resp[key]; ok {
			if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	if data, ok := resp["data"].(map[string]interface{}); ok {
		return findV5String(data, keys...)
	}
	return ""
}

func findV5Int(resp map[string]interface{}, keys ...string) int {
	for _, key := range keys {
		if value, ok := resp[key]; ok {
			switch n := value.(type) {
			case float64:
				return int(n)
			case int:
				return n
			case int64:
				return int(n)
			case string:
				if i, err := strconv.Atoi(strings.TrimSpace(n)); err == nil {
					return i
				}
			}
		}
	}
	if data, ok := resp["data"].(map[string]interface{}); ok {
		return findV5Int(data, keys...)
	}
	return 0
}

func findV5Int64(resp map[string]interface{}, keys ...string) int64 {
	for _, key := range keys {
		if value, ok := resp[key]; ok {
			switch n := value.(type) {
			case float64:
				return int64(n)
			case int:
				return int64(n)
			case int64:
				return n
			case string:
				if i, err := strconv.ParseInt(strings.TrimSpace(n), 10, 64); err == nil {
					return i
				}
			}
		}
	}
	if data, ok := resp["data"].(map[string]interface{}); ok {
		return findV5Int64(data, keys...)
	}
	return 0
}

// normalizeV5Ext 与 music-lib 的 normalizeKugouExt 基本相同：
// extName 非空就用它（小写），缺了按 URL 后缀推；
// 库的推断只认 flac/ape/mp3，sidecar 的 extFromURL 还多认 ogg
// （320k 常是 ogg，不认会被库的默认值误标成 flac）；
// 实在推不出来默认 flac，与库的 fetchURLV5 一致。
func normalizeV5Ext(extName, downloadURL string) string {
	extName = strings.ToLower(strings.TrimSpace(extName))
	if extName != "" {
		return extName
	}
	if ext := extFromURL(downloadURL); ext != "" {
		return ext
	}
	return "flac"
}

// fetchV5URLDirect 直接调 /v5/url：给主 hash 与 quality 参数，
// 返回它对应的文件信息。参数表、签名、请求头与库的 fetchURLV5
// 完全一致，只差 quality 是参数不是写死的 "flac"。
// 取不到链接算失败（记 status/error_code）。
func (c *kugouClient) fetchV5URLDirect(ctx context.Context, s *model.Song, hash, quality string) (*songInfoFile, error) {
	fields := parseCookieFields(c.Cookie())
	token := strings.TrimSpace(fields["token"])
	userID := strings.TrimSpace(fields["userid"])
	mid := strings.TrimSpace(fields["KUGOU_API_MID"])
	if token == "" || userID == "" || userID == "0" || mid == "" {
		return nil, errors.New("v5 url 需要 App 登录（token + userid + KUGOU_API_MID），当前没有")
	}
	params, dfid, clienttime := buildV5URLParams(fields, s, hash, quality)
	apiURL := buildKugouAndroidURL(v5URLBase, params, "")
	req, err := http.NewRequestWithContext(ctx, "GET", apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", v5URLUA)
	req.Header.Set("x-router", "trackercdn.kugou.com")
	req.Header.Set("dfid", dfid)
	req.Header.Set("clienttime", clienttime)
	req.Header.Set("mid", mid)
	req.Header.Set("kg-rc", "1")
	req.Header.Set("kg-thash", "5d816a0")
	req.Header.Set("kg-rec", "1")
	req.Header.Set("kg-rf", "B9EDA08A64250DEFFBCADDEE00F8F25F")
	if ck := c.Cookie(); ck != "" {
		req.Header.Set("Cookie", ck)
	}
	// 带 token 取链不发随机 IP 头，理由见 kugou_auth.go。
	resp, err := v5URLClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var raw map[string]interface{}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("v5 url 返回解析失败: %w", err)
	}
	u := pickV5ResponseURL(raw)
	ext := normalizeV5Ext(findV5String(raw, "fileType", "extName", "extname"), u)
	size := findV5Int64(raw, "fileSize", "filesize")
	bitrate := findV5Int(raw, "bitRate", "bitrate")
	status := findV5Int(raw, "status")
	errcode := findV5Int(raw, "error_code", "errcode")
	// 诊断日志：只记 hash 前 8 位、quality 参数与接口返回字段，
	// 不记 Cookie/链接。
	log.Printf("v5 url hash=%.8s quality=%s status=%d errcode=%d ext=%q bitrate=%d size=%d hasURL=%v", hash, quality, status, errcode, ext, bitrate, size, u != "")
	c.noteKugouV5Result(errcode, strings.TrimSpace(u) != "")
	if strings.TrimSpace(u) == "" {
		return nil, fmt.Errorf("v5 url 不可用，status=%d error_code=%d", status, errcode)
	}
	return &songInfoFile{
		URL: u, Ext: ext, Bitrate: bitrate, Size: size,
		Duration: findV5Int(raw, "timeLength", "time_length"),
	}, nil
}

// resolveViaV5URL 对显式档位走 /v5/url 取链：主 hash + quality
// 参数（KuGouMusicApi 的路子）。music-lib 的 V5 调的是
// 同一个端点，唯一的区别是它把 quality 写死成 "flac"；
// 我们自己重写这一调，quality 当参数传——端点、签名、Cookie
// 都已验证能通（V5 拿 FLAC 就是走的它），只改 quality 一个参数。
// 拿到的链接过已有的判定（acceptSongInfoFile：接口元数据优先，
// 不足时探链补体积，档位不符就拒绝，绝不错标）。
// 只有 App 三件套（token + userid + KUGOU_API_MID）齐全才走这步，
// 缺了直接跳过；失败一律返回错误，调用方继续走后路。
func (c *kugouClient) resolveViaV5URL(ctx context.Context, s *model.Song, requested string) (url, quality, ext string, err error) {
	if !hasAppCookie(c.Cookie()) {
		// 跳过原因记日志：之前静默跳过，日志里 v5 一条都没有，
		// 看不出是没走还是走了失败（2026-12-13 实报定位靠猜）。
		hash := ""
		if s != nil {
			hash = s.ID
		}
		log.Printf("v5 url skipped hash=%.8s requested=%s: no app cookie (cookie_source=%s)", hash, requested, cookieKind(c.Cookie()))
		return "", "", "", errors.New("v5 url 需要 App 登录（token + userid + KUGOU_API_MID），当前没有")
	}
	qp := v5QualityParam(requested)
	if qp == "" {
		return "", "", "", fmt.Errorf("v5 url 不支持档位 %s", requested)
	}
	hash := ""
	if s != nil {
		if s.Extra != nil {
			hash = strings.TrimSpace(s.Extra["hash"])
		}
		if hash == "" {
			hash = strings.TrimSpace(s.ID)
		}
	}
	hash = strings.ToLower(hash)
	if !isValidHash(hash) {
		return "", "", "", errors.New("v5 url 需要有效的歌曲 hash，当前没有")
	}
	file, err := c.fetchV5URLDirect(ctx, s, hash, qp)
	if err != nil || file == nil || file.URL == "" {
		if err == nil {
			err = errors.New("v5 url 返回了空播放链接")
		}
		return "", "", "", err
	}
	got, ok := acceptSongInfoFile(ctx, requested, file, s.Duration)
	// 诊断日志：只记 hash 前 8 位与判定结果，不记 Cookie/链接。
	log.Printf("v5 url accept hash=%.8s quality=%s requested=%s got=%s ext=%q bitrate=%d size=%d ok=%v", hash, qp, requested, got, file.Ext, file.Bitrate, file.Size, ok)
	if !ok {
		return "", "", "", fmt.Errorf("v5 url 返回档位 %s 与所要 %s 不符", got, requested)
	}
	return file.URL, got, file.Ext, nil
}

// resolveViaTracker 对显式档位先走 tracker 直连：逐个分档 hash 问
// trackercdn，拿到文件后按档位线分类，分类与所要档位一致才返回。
func (c *kugouClient) resolveViaTracker(ctx context.Context, s *model.Song, requested string) (url, quality, ext string, err error) {
	for _, hash := range hashesForQuality(s, requested) {
		info, err := c.fetchTrackerDirect(ctx, hash)
		if err != nil || info == nil || info.URL == "" {
			continue
		}
		got := classifyKugouQuality(info.Ext, info.Bitrate, info.Size, s.Duration)
		log.Printf("tracker classify hash=%.8s requested=%s got=%s ext=%q bitrate=%d size=%d duration=%d", hash, requested, got, info.Ext, info.Bitrate, info.Size, s.Duration)
		if matchExplicitQuality(requested, got) {
			return info.URL, got, info.Ext, nil
		}
	}
	return "", "", "", errors.New("tracker 直连未拿到对应档位")
}

// ResolveURL 按 requested 音质取播放链接，取不到自动向低档位降级。
// requested 为 "auto" 或空时先走库自带的 VIP 优先逻辑，失败再按阶梯降级。
// 返回实际档位和链接；全部档位都失败才返回错误。
func (c *kugouClient) ResolveURL(s *model.Song, requested string) (url, quality string, err error) {
	u, q, _, err := c.ResolveURLInfo(s, requested)
	return u, q, err
}

// ResolveURLInfo 与 ResolveURL 相同，额外返回链接文件的扩展名
// （tracker 直连时由接口返回，供缓存按正确后缀存文件；
// 库路径沿用原来的后缀/档位推断，ext 为空）。
func (c *kugouClient) ResolveURLInfo(s *model.Song, requested string) (url, quality, ext string, err error) {
	// 取链前自动续期（kugou_renew.go）：首次+6 小时
	// 节流，失败降级不挡取链；已有 vip_token 时异步续。
	c.ensureKugouRenewed()
	requested = normalizeQuality(requested)
	// 缓冲慢（2026-12-13 captain 实报，knight 日志取链每首
	// 7–10 秒）：仅网页登录时 v5/tracker/getSongInfo.php/库逐档
	// 注定全失败，串行走完才轮到唯一能出链的 songinfo v2。
	// 网页态直接走 v2 任意档（最终结果与走完全链相同，少烧
	// 几秒）；失败再落回下面全链兜底。
	if !hasAppCookie(c.Cookie()) && hasWebCookie(c.Cookie()) {
		ctxV2, cancelV2 := context.WithTimeout(context.Background(), songinfoV2Budget)
		u, q, e, err := c.resolveViaSonginfoV2Any(ctxV2, s)
		cancelV2()
		if err == nil && u != "" {
			return u, q, e, nil
		}
	}
	if requested == "auto" {
		if u, err := c.kg.GetDownloadURL(s); err == nil && u != "" {
			return u, "auto", "", nil
		}
		// auto 失败：从 hires 开始逐档降级。
		if u, q, err := c.resolveLadder(s, qualityIndex("hires")); err == nil {
			return u, q, "", nil
		}
		// 库的 auto 从不走 songinfo v2，网页态下只剩这条路。
		ctxV2, cancelV2 := context.WithTimeout(context.Background(), songinfoV2Budget)
		defer cancelV2()
		if u, q, e, err := c.resolveViaSonginfoV2Any(ctxV2, s); err == nil {
			return u, q, e, nil
		}
		return "", "", "", c.resolveFailedError(requested)
	}
	if qualityIndex(requested) >= 0 {
		// 1. /v5/url（带 quality 参数）：KuGouMusicApi 的路子，
		// 放在第一步。music-lib 的 V5 调的是同一个端点
		// （gateway.kugou.com/v5/url，cmd=26，Android 签名），
		// 唯一的区别是它把 quality 写死成 flac；我们自己重写这一调，
		// quality 当参数传（standard→128、high→320、lossless→flac、
		// hires→high）。端点、签名、Cookie 都已验证能通——V5 拿 FLAC
		// 就是走的它，只改 quality 一个参数。失败不影响后路。
		// 只有 App 三件套齐全才走这步，匿名/纯网页登录直接跳过。
		ctxV5, cancelV5 := context.WithTimeout(context.Background(), v5URLBudget)
		defer cancelV5()
		if u, q, e, err := c.resolveViaV5URL(ctxV5, s, requested); err == nil {
			return u, q, e, nil
		}
		// tracker 直连已删：实测三个地址全返回空 URL（死的），
		// 每首白烧一轮请求是缓冲慢的一部分（2026-12-13）。
		// 3. songinfo v2：放在 /v5/url、tracker 之后、getSongInfo.php
		// 之前。库的逐档（V5）对显式低档位注定失败——V5 参数写死 flac，
		// 库内校验随即判“档位不符”，走它只是白烧时间；v2 是可能返回
		// 真正低档位文件的路之一（只返回一个 play_url，档位由服务端定，
		// 内部先探链分类，不符就不要）。失败不影响后路。没有网页
		// 字段时这一步直接跳过。
		ctxV2, cancelV2 := context.WithTimeout(context.Background(), songinfoV2Budget)
		defer cancelV2()
		if u, q, e, err := c.resolveViaSonginfoV2(ctxV2, s, requested); err == nil {
			return u, q, e, nil
		}
		// 4. getSongInfo.php：放在 v2 之后、库逐档之前。v2 在前因为它
		// 已验证能出 128k；这条路是库内取链的最后一步，但显式档位
		// 时被 V5 遮住了——库的 fetchKugouQualityInfo 里 V5 先返回
		// FLAC 就直接返回，轮不到它。它按 hash 取文件，用所要档位
		// 的分档 hash 直接问，理论上可能返回 320k 链接。失败不影响
		// 后路。不要网页 Cookie 门槛，匿名调它只会返回空 url。
		ctxSongInfo, cancelSongInfo := context.WithTimeout(context.Background(), songInfoBudget)
		defer cancelSongInfo()
		if u, q, e, err := c.resolveViaSongInfo(ctxSongInfo, s, requested); err == nil {
			return u, q, e, nil
		}
		// 5. 库的逐档：只试所要档位一次，不再向下爬——low/standard
		// 用同一套 hash，向下爬只是重复同一批失败，白白烧掉几十秒
		//（库内单次调用最长 2 分钟，外层 30 秒上限一到就直接报错，
		// 连回退 auto 的机会都没了）。
		if u, err := c.kg.GetDownloadURLWithQuality(s, requested); err == nil && strings.TrimSpace(u) != "" {
			return u, requested, "", nil
		}
		// 6. 显式档位拿不到就逐档降级（hires→lossless→high→
		// standard），走 /v5/url 带 quality 参数逐档问。之前只有
		// “exact + auto”两步：歌曲最高只有 320k 时，hires 全路
		// 失败、auto 又固定按 FLAC 取链也失败，明明能播却报错
		// （2026-12-13 私人 FM《容易受伤的女人》hires 取链失败）。
		// 降级拿到哪档如实报哪档；standard 已是最低档，无可降。
		if u, q, e, err := c.resolveViaV5Ladder(s, qualityIndex(requested)+1); err == nil {
			log.Printf("explicit quality degrade requested=%s got=%s", requested, q)
			return u, q, e, nil
		}
		// 6b. songinfo v2 任意档位兜底：网页态缺 App 三件套时
		// v5 阶梯整段跳过，v2 exact 又只认所要档位；拿到什么
		// 档播什么档、如实报档，能播优先于报错。
		ctxV2Any, cancelV2Any := context.WithTimeout(context.Background(), songinfoV2Budget)
		defer cancelV2Any()
		if u, q, e, err := c.resolveViaSonginfoV2Any(ctxV2Any, s); err == nil {
			log.Printf("explicit quality degrade via songinfo v2 requested=%s got=%s", requested, q)
			return u, q, e, nil
		}
		// 7. 显式档位全部失败时回退到 auto：上游 V5 接口固定按 FLAC 取链，
		// 库的逐档校验会拒绝“低档位请求却拿到无损链接”的情况，而阶梯
		// 只向下不向上，会把本来能播的 FLAC 也判失败。回退可能返回比
		// 请求更高的音质，实际档位会如实返回给前端展示；auto 也失败
		// 时仍返回原错误。
		if au, aerr := c.kg.GetDownloadURL(s); aerr == nil && au != "" {
			return au, "auto", "", nil
		}
		return "", "", "", c.resolveFailedError(requested)
	}
	// 未知档位名：按 auto 处理。
	if u, err := c.kg.GetDownloadURL(s); err == nil && u != "" {
		return u, "auto", "", nil
	}
	return "", "", "", fmt.Errorf("不支持的音质档位: %s", requested)
}

// resolveFailedError 汇总取链全失败的报错。仅网页登录（缺
// App 三件套）时把真因写明：v5/库取链被跳过，要扫码补 App
// 字段，而不是让用户对着“登录失效或版权限制”瞎猜。
func (c *kugouClient) resolveFailedError(requested string) error {
	ck := c.Cookie()
	if !hasAppCookie(ck) && hasWebCookie(ck) {
		return fmt.Errorf("音质 %s 取链失败：当前仅网页登录、缺 App 登录字段（token/userid），请在登录页用酷狗 App 扫码登录补上后再播", requested)
	}
	if strings.TrimSpace(ck) == "" {
		return fmt.Errorf("音质 %s 取链失败：尚未登录酷狗，请先扫码登录", requested)
	}
	if expired, _ := c.authExpired(); expired {
		return fmt.Errorf("音质 %s 取链失败：酷狗 App 登录已被顶掉（多为手机端登录互踢或风控，token 不是自然过期）；在登录页重新扫码可恢复，但会反过来顶掉手机端，请自行决定。网页登录不受影响", requested)
	}
	return fmt.Errorf("音质 %s 取链失败，逐档降级与回退 auto 仍失败", requested)
}

// degradeTiers 返回 requested 以下（不含本身）的降级档位，
// 从高到低；standard/auto/未知档位无可降，返回空。
func degradeTiers(requested string) []string {
	idx := qualityIndex(normalizeQuality(requested))
	if idx < 0 || idx+1 >= len(qualityLadder) {
		return nil
	}
	out := make([]string, 0, len(qualityLadder)-idx-1)
	return append(out, qualityLadder[idx+1:]...)
}

// resolveViaV5Ladder 从 qualityLadder[from] 起逐档用 /v5/url
// 取链，拿到哪档返回哪档。每档 8 秒预算，失败快进下一档，
// 不拖垮外层 30 秒上限。无 App 登录时 v5 直接报错跳过。
func (c *kugouClient) resolveViaV5Ladder(s *model.Song, from int) (string, string, string, error) {
	var lastErr error
	for i := from; i < len(qualityLadder); i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		u, q, e, err := c.resolveViaV5URL(ctx, s, qualityLadder[i])
		cancel()
		if err == nil && u != "" {
			return u, q, e, nil
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = errors.New("没有可降级的音质档位")
	}
	return "", "", "", lastErr
}

func (c *kugouClient) resolveLadder(s *model.Song, from int) (string, string, error) {
	// 先走 /v5/url 逐档（quality 是参数，能拿真 320k/128k）；
	// 库的逐档 V5 写死 flac，歌曲没有 FLAC 时注定全失败。
	if u, q, _, err := c.resolveViaV5Ladder(s, from); err == nil {
		return u, q, nil
	}
	var lastErr error
	for i := from; i < len(qualityLadder); i++ {
		q := qualityLadder[i]
		u, err := c.kg.GetDownloadURLWithQuality(s, q)
		if err == nil && strings.TrimSpace(u) != "" {
			return u, q, nil
		}
		if err != nil {
			lastErr = err
		} else {
			lastErr = errors.New("酷狗返回了空播放链接")
		}
	}
	if lastErr == nil {
		lastErr = errors.New("没有可用音质档位")
	}
	return "", "", fmt.Errorf("全部音质档位取链失败: %w", lastErr)
}

func (c *kugouClient) CreateQRLogin() (*model.QRLoginSession, error) {
	return c.kg.CreateQRLogin()
}

func (c *kugouClient) CheckQRLogin(key string) (*model.QRLoginResult, error) {
	return c.kg.CheckQRLogin(key)
}

func (c *kugouClient) ListQualityOptions() []model.AudioQualityOption {
	// 只列真实四档：music-lib 的表里还有 low/higher 两个假档位
	//（服务端没有对应文件），滤掉，顺序保持库的从高到低。
	var out []model.AudioQualityOption
	for _, opt := range kugou.ListQualityOptions() {
		if qualityIndex(string(opt.Value)) >= 0 {
			out = append(out, opt)
		}
	}
	return out
}

func (c *kugouClient) AvailableQualityOptions() ([]model.AudioQualityOption, error) {
	return c.kg.AvailableQualityOptions()
}
