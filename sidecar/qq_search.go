package main

// QQ 补播搜索自写（captain 实测《Call your name (Gv)》部署后
// 仍失败）：库版 qq.Search 把 payplay=1（付费/VIP 播放）的歌
// 对非 VIP 账号直接过滤掉。knight 网络下真候选「澤野弘之、
// R!N/Gemie」259s payplay=1，三级关键词原始各 10 首、过滤后
// 8+8+7=23 首，与 knight 日志「候选 23 首严格匹配未过」
// 正好对上——真候选根本没进候选池，R!N 归一修了也白修。
// 本机匿名探 payplay=0 能命中，所以本地测不出来。
// 自写搜索不过滤付费标记：候选先进池严格匹配，取链时账号
// 权益不足会如实失败报错（QQ 无版权或权益不足），不再假报
// 「没找到同版」。取链仍走库版带登录 Cookie。

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/qq"
)

type qqFallbackClient struct {
	inner  *qq.QQ
	cookie string
	// 测试可覆盖的搜索端点。
	musicuURL string
	legacyURL string
}

func newQQFallbackClient(cookie string) *qqFallbackClient {
	return &qqFallbackClient{inner: qq.New(cookie), cookie: cookie}
}

// qqUinFromCookie 从登录 Cookie 取真实 uin。库版取链请求把
// uin 写死 0，付费/VIP 歌（payplay=1）purl 恒空：captain
// 实测 Call your name/Angel/整张澤野弘之 QQ 命中后全档
// unavailable，登录了也白登。自写取链带真实 uin。
func qqUinFromCookie(cookie string) string {
	for _, part := range strings.Split(cookie, ";") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			continue
		}
		switch strings.ToLower(k) {
		case "uin", "wxuin", "musicid", "userid":
			v = strings.TrimLeft(strings.TrimSpace(v), "oO")
			if v != "" && v != "0" {
				return v
			}
		}
	}
	return "0"
}

var qqQualityFile = map[string][2]string{
	"standard": {"M500", "mp3"},
	"high":     {"M800", "mp3"},
	"lossless": {"F000", "flac"},
}

func (c *qqFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	prefix, ok := qqQualityFile[quality]
	if !ok {
		return c.inner.GetDownloadURLWithQuality(song, quality)
	}
	mid := song.ID
	if song.Extra != nil && song.Extra["songmid"] != "" {
		mid = song.Extra["songmid"]
	}
	if mid == "" {
		return "", fmt.Errorf("qq song id is empty")
	}
	uin := qqUinFromCookie(c.cookie)
	uinNum, _ := strconv.ParseInt(uin, 10, 64)
	filename := fmt.Sprintf("%s%s%s.%s", prefix[0], mid, mid, prefix[1])
	guid := fmt.Sprintf("%d", rand.New(rand.NewSource(time.Now().UnixNano())).Int63n(9000000000)+1000000000)
	reqData := map[string]any{
		"comm": map[string]any{
			"cv": 4747474, "ct": 24, "format": "json", "inCharset": "utf-8",
			"outCharset": "utf-8", "notice": 0, "platform": "yqq.json",
			"needNewCode": 1, "uin": uinNum,
		},
		"req_1": map[string]any{
			"module": "music.vkey.GetVkey", "method": "UrlGetVkey",
			"param": map[string]any{
				"guid": guid, "songmid": []string{mid}, "songtype": []int{0},
				"uin": uin, "loginflag": 1, "platform": "20",
				"filename": []string{filename},
			},
		},
	}
	body, err := json.Marshal(reqData)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest(http.MethodPost,
		"https://u.y.qq.com/cgi-bin/musicu.fcg", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", qq.UserAgent)
	req.Header.Set("Referer", qq.DownloadReferer)
	req.Header.Set("Content-Type", "application/json")
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var result struct {
		Req1 struct {
			Code int `json:"code"`
			Data struct {
				MidURLInfo []struct {
					Filename string `json:"filename"`
					Purl     string `json:"purl"`
				} `json:"midurlinfo"`
			} `json:"data"`
		} `json:"req_1"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return "", fmt.Errorf("qq geturl json parse error: %w", err)
	}
	if result.Req1.Code != 0 {
		return "", fmt.Errorf("qq geturl api error code: %d", result.Req1.Code)
	}
	for _, info := range result.Req1.Data.MidURLInfo {
		if info.Purl != "" {
			return "https://ws.stream.qqmusic.qq.com/" + info.Purl, nil
		}
	}
	return "", fmt.Errorf("qq audio quality %s is unavailable for this song or account", quality)
}

// Search 补播搜索：旧 soso/search_for_qq_cp 端点已死
// （2026-12-13 本地匿名 http/https 全 500，knight 日志同），
// 改走桌面端 musicu DoSearchForQQMusicDesktop 带登录 Cookie
// +真实 uin（匿名回空列表、登录态才回真候选）；musicu
// 空/失败时回退旧端点，旧端点也失败如实报接口错误，
// 不误报登录失效/没同版。两路都不过滤 payplay 付费候选。
func (c *qqFallbackClient) Search(keyword string) ([]model.Song, error) {
	if songs, err := c.searchMusicu(keyword); err == nil && len(songs) > 0 {
		return songs, nil
	}
	return c.searchLegacy(keyword)
}

// searchMusicuSzu musicu 深圳域名（第三路，匿名实探
// 200 code=0 与 u 域名同行为）。
func (c *qqFallbackClient) searchMusicuSzu(keyword string) ([]model.Song, error) {
	return c.searchMusicuHost("https://szu.y.qq.com/cgi-bin/musicu.fcg", keyword)
}

func (c *qqFallbackClient) searchMusicu(keyword string) ([]model.Song, error) {
	return c.searchMusicuHost("", keyword)
}

func (c *qqFallbackClient) searchMusicuHost(hostEndpoint, keyword string) ([]model.Song, error) {
	uin := qqUinFromCookie(c.cookie)
	uinNum, _ := strconv.ParseInt(uin, 10, 64)
	reqData := map[string]any{
		"comm": map[string]any{
			"cv": 4747474, "ct": 24, "format": "json", "inCharset": "utf-8",
			"outCharset": "utf-8", "notice": 0, "platform": "yqq.json",
			"needNewCode": 1, "uin": uinNum,
		},
		"req_1": map[string]any{
			"method": "DoSearchForQQMusicDesktop",
			"module": "music.search.SearchCgiService",
			"param": map[string]any{
				"num_per_page": 20, "page_num": 1,
				"query": keyword, "search_type": 0,
			},
		},
	}
	body, err := json.Marshal(reqData)
	if err != nil {
		return nil, err
	}
	endpoint := c.musicuURL
	if endpoint == "" {
		endpoint = hostEndpoint
	}
	if endpoint == "" {
		endpoint = "https://u.y.qq.com/cgi-bin/musicu.fcg"
	}
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", qq.UserAgent)
	req.Header.Set("Referer", qq.SearchReferer)
	req.Header.Set("Content-Type", "application/json")
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("qq search status %d", resp.StatusCode)
	}
	return parseQQMusicuSearch(raw)
}

// parseQQMusicuSearch 解析 musicu 桌面搜索响应，不过滤
// pay.pay_play 付费候选（同 parseQQSearch 理由）。
func parseQQMusicuSearch(body []byte) ([]model.Song, error) {
	var resp struct {
		Req1 struct {
			Code int `json:"code"`
			Data struct {
				Body struct {
					Song struct {
						List []struct {
							ID       int64  `json:"id"`
							MID      string `json:"mid"`
							Name     string `json:"name"`
							Title    string `json:"title"`
							Interval int    `json:"interval"`
							Singer   []struct {
								Name string `json:"name"`
							} `json:"singer"`
							Album struct {
								Name string `json:"name"`
								MID  string `json:"mid"`
							} `json:"album"`
							File struct {
								Size128  int64 `json:"size_128mp3"`
								Size320  int64 `json:"size_320mp3"`
								SizeFlac int64 `json:"size_flac"`
							} `json:"file"`
						} `json:"list"`
					} `json:"song"`
				} `json:"body"`
			} `json:"data"`
		} `json:"req_1"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("qq json parse error: %w", err)
	}
	if resp.Req1.Code != 0 {
		return nil, fmt.Errorf("qq search api error code: %d", resp.Req1.Code)
	}
	var songs []model.Song
	for _, item := range resp.Req1.Data.Body.Song.List {
		name := item.Name
		if name == "" {
			name = item.Title
		}
		if item.MID == "" || name == "" {
			continue
		}
		var artistNames []string
		for _, s := range item.Singer {
			artistNames = append(artistNames, s.Name)
		}
		var coverURL string
		if item.Album.MID != "" {
			coverURL = fmt.Sprintf("https://y.gtimg.cn/music/photo_new/T002R300x300M000%s.jpg", item.Album.MID)
		}
		fileSize, bitrate := item.File.Size128, 128
		if item.File.SizeFlac > 0 {
			fileSize = item.File.SizeFlac
			if item.Interval > 0 {
				bitrate = int(fileSize * 8 / 1000 / int64(item.Interval))
			} else {
				bitrate = 800
			}
		} else if item.File.Size320 > 0 {
			fileSize, bitrate = item.File.Size320, 320
		}
		songs = append(songs, model.Song{
			Source:   "qq",
			ID:       item.MID,
			Name:     name,
			Artist:   strings.Join(artistNames, "、"),
			Album:    item.Album.Name,
			Duration: item.Interval,
			Size:     fileSize,
			Bitrate:  bitrate,
			Cover:    coverURL,
			Link:     fmt.Sprintf("https://y.qq.com/n/ryqq/songDetail/%s", item.MID),
			Extra: map[string]string{
				"songmid": item.MID,
				"song_id": strconv.FormatInt(item.ID, 10),
			},
		})
	}
	return songs, nil
}

func (c *qqFallbackClient) searchLegacy(keyword string) ([]model.Song, error) {
	params := url.Values{}
	params.Set("w", keyword)
	params.Set("format", "json")
	params.Set("p", "1")
	params.Set("n", "20")
	endpoint := c.legacyURL
	if endpoint == "" {
		endpoint = "https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp"
	}
	req, err := http.NewRequest(http.MethodGet,
		endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", qq.UserAgent)
	req.Header.Set("Referer", qq.SearchReferer)
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("qq search status %d", resp.StatusCode)
	}
	return parseQQSearch(body)
}

// parseQQSearch 解析 QQ 搜索响应，不过滤 payplay 付费标记
// （库版过滤是《Call your name (Gv)》真候选进不了候选池的
// 根因，见文件头）。
func parseQQSearch(body []byte) ([]model.Song, error) {
	var resp struct {
		Data struct {
			Song struct {
				List []struct {
					SongID    int64  `json:"songid"`
					SongName  string `json:"songname"`
					SongMID   string `json:"songmid"`
					AlbumName string `json:"albumname"`
					AlbumMID  string `json:"albummid"`
					Interval  int    `json:"interval"`
					Size128   int64  `json:"size128"`
					Size320   int64  `json:"size320"`
					SizeFlac  int64  `json:"sizeflac"`
					Singer    []struct {
						Name string `json:"name"`
					} `json:"singer"`
				} `json:"list"`
			} `json:"song"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("qq json parse error: %w", err)
	}
	var songs []model.Song
	for _, item := range resp.Data.Song.List {
		var artistNames []string
		for _, s := range item.Singer {
			artistNames = append(artistNames, s.Name)
		}
		var coverURL string
		if item.AlbumMID != "" {
			coverURL = fmt.Sprintf("https://y.gtimg.cn/music/photo_new/T002R300x300M000%s.jpg", item.AlbumMID)
		}
		fileSize, bitrate := item.Size128, 128
		if item.SizeFlac > 0 {
			fileSize = item.SizeFlac
			if item.Interval > 0 {
				bitrate = int(fileSize * 8 / 1000 / int64(item.Interval))
			} else {
				bitrate = 800
			}
		} else if item.Size320 > 0 {
			fileSize, bitrate = item.Size320, 320
		}
		songs = append(songs, model.Song{
			Source:   "qq",
			ID:       item.SongMID,
			Name:     item.SongName,
			Artist:   strings.Join(artistNames, "、"),
			Album:    item.AlbumName,
			Duration: item.Interval,
			Size:     fileSize,
			Bitrate:  bitrate,
			Cover:    coverURL,
			Link:     fmt.Sprintf("https://y.qq.com/n/ryqq/songDetail/%s", item.SongMID),
			Extra: map[string]string{
				"songmid": item.SongMID,
				"song_id": strconv.FormatInt(item.SongID, 10),
			},
		})
	}
	return songs, nil
}
