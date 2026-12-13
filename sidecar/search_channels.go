package main

// 每平台至少两条搜索通道（captain 2026-12-13：都备两条
// 以上）。原登记：QQ/网易/B站/酷我双通道、酷狗/汽水/波点
// 单通道。本文件给酷狗/汽水/波点补备用、给原四平台再加
// 一条，全部 2026-12-13 本地匿名实探过才加：
//
//   - 酷狗 mobilecdn api/v3/search/song：200 回真结果
//     （total=404），与主通道 songsearch 不同域名。
//   - QQ musicu szu.y.qq.com 域名：200 code=0（匿名空列表
//     与 u.y.qq.com 同行为，登录态回真候选）；旧
//     client_search_cp 实探 500 已死，不加。
//   - 网易 api/search/get：200 回真歌曲（旧字段格式）；
//     search/get/web 回加密串，不加。
//   - B站 x/web-interface/search/all/v2：200 code=0 回
//     video 段（同刻 search/type 匿名 412），cid 另取 view。
//   - 酷我 search.kuwo.cn/r.s：200 回真结果（单引号伪
//     JSON）；www api/www/search 实探 illegal，不加。
//   - 波点备用走酷我搜索端点：波点 id 与酷我 MUSICRID
//     同号（实探晴天两边都是 228908），候选 id 可直接给
//     波点 checkRight/audioUrl 用，端点与 bd-api 独立。
//   - 汽水 pcweb/android 两路匿名都是 200 空 body（与库版
//     主通道同行为，需登录 Cookie），自写带 Cookie 解析
//     result_groups，库版（内含签名/web/android 三路）
//     作第三路。空 body 报 empty response 走换通道/熔断，
//     不误报登录失效（实证登录码 1000006 才报重登录）。
//
// 通道登记与切换/探活在 channel_health.go，本文件只提供
// 各通道的搜索实现与解析。

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/bilibili"
	"github.com/guohuiyuan/music-lib/kuwo"
	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/soda"
)

// ---------- 酷狗备用：mobilecdn ----------

var kugouMobileSearchBase = "http://mobilecdn.kugou.com/api/v3/search/song"

// searchMobile 酷狗移动端搜索（备用通道，域名与主通道
// songsearch.kugou.com 独立）。字段与主通道同族，复用
// parseSearchSong（已补 sqhash/320hash 别名）。
func (c *kugouClient) searchMobile(keyword string) ([]model.Song, error) {
	params := url.Values{}
	params.Set("format", "json")
	params.Set("keyword", keyword)
	params.Set("page", "1")
	params.Set("pagesize", "30")
	params.Set("showtype", "1")
	raw, err := c.getSearchJSON(context.Background(),
		kugouMobileSearchBase+"?"+params.Encode(), searchMobileUA, true)
	if err != nil {
		return nil, err
	}
	if code := mapInt(raw, "errcode", "error_code"); code != 0 {
		return nil, fmt.Errorf("kugou mobile search errcode %d", code)
	}
	isVip, _ := c.IsVIP()
	songs := []model.Song{}
	for _, item := range findList(raw, "info", "lists", "list") {
		if song, ok := parseSearchSong(item, isVip); ok {
			songs = append(songs, song)
		}
	}
	return songs, nil
}

// ---------- 网易第三路：api/search/get（旧格式） ----------

func (c *neteaseFallbackClient) searchLegacyGet(keyword string) ([]model.Song, error) {
	endpoint := c.legacyGetURL
	if endpoint == "" {
		endpoint = "https://music.163.com/api/search/get"
	}
	form := url.Values{}
	form.Set("s", keyword)
	form.Set("type", "1")
	form.Set("offset", "0")
	form.Set("total", "true")
	form.Set("limit", "30")
	req, err := http.NewRequest(http.MethodPost, endpoint,
		strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Referer", "https://music.163.com/")
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36")
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("netease search/get status %d", resp.StatusCode)
	}
	return parseNeteaseLegacyGet(body)
}

// parseNeteaseLegacyGet 解析 api/search/get 旧格式：
// artists/album/duration(ms)，不过滤 fee 付费候选。
func parseNeteaseLegacyGet(body []byte) ([]model.Song, error) {
	var resp struct {
		Code   int `json:"code"`
		Result struct {
			Songs []struct {
				ID       int64  `json:"id"`
				Name     string `json:"name"`
				Duration int    `json:"duration"`
				Artists  []struct {
					Name string `json:"name"`
				} `json:"artists"`
				Album struct {
					Name string `json:"name"`
				} `json:"album"`
			} `json:"songs"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("netease search/get json parse error: %w", err)
	}
	if resp.Code != 0 && resp.Code != 200 {
		return nil, fmt.Errorf("netease search/get code %d", resp.Code)
	}
	var songs []model.Song
	for _, item := range resp.Result.Songs {
		name := strings.TrimSpace(item.Name)
		if item.ID == 0 || name == "" {
			continue
		}
		var artists []string
		for _, ar := range item.Artists {
			if n := strings.TrimSpace(ar.Name); n != "" {
				artists = append(artists, n)
			}
		}
		id := strconv.FormatInt(item.ID, 10)
		songs = append(songs, model.Song{
			Source:   "netease",
			ID:       id,
			Name:     name,
			Artist:   strings.Join(artists, "、"),
			Album:    item.Album.Name,
			Duration: item.Duration / 1000,
			Link:     fmt.Sprintf("https://music.163.com/#/song?id=%s", id),
			Extra:    map[string]string{"song_id": id},
		})
	}
	return songs, nil
}

// ---------- B站第三路：search/all/v2 ----------

// searchAllV2 B站综合搜索（备用/第三路）：匿名实探 200
// code=0（同刻 search/type 412）。只取 video 段，cid 逐条
// 取 view 补齐（取链要 bvid|cid），上限 10 条并行取。
func (c *bilibiliFallbackClient) searchAllV2(keyword string) ([]model.Song, error) {
	endpoint := c.allV2URL
	if endpoint == "" {
		endpoint = "https://api.bilibili.com/x/web-interface/search/all/v2"
	}
	params := url.Values{}
	params.Set("keyword", keyword)
	params.Set("page", "1")
	req, err := http.NewRequest(http.MethodGet, endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", bilibili.UserAgent)
	req.Header.Set("Referer", bilibili.Referer)
	if cookie := c.withBuvid(); cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("bilibili search/all/v2 status %d", resp.StatusCode)
	}
	items, err := parseBilibiliAllV2(body)
	if err != nil {
		return nil, err
	}
	if len(items) > 10 {
		items = items[:10]
	}
	// 并行补 cid，取不到的丢弃（没 cid 取不了链）。
	songs := make([]model.Song, len(items))
	var wg sync.WaitGroup
	for i, item := range items {
		wg.Add(1)
		go func(i int, item model.Song) {
			defer wg.Done()
			cid, err := c.fetchBilibiliCID(item.Extra["bvid"])
			if err != nil || cid == "" {
				return
			}
			item.ID = item.Extra["bvid"] + "|" + cid
			item.Extra["cid"] = cid
			songs[i] = item
		}(i, item)
	}
	wg.Wait()
	out := songs[:0]
	for _, s := range songs {
		if s.ID != "" {
			out = append(out, s)
		}
	}
	return out, nil
}

func (c *bilibiliFallbackClient) fetchBilibiliCID(bvid string) (string, error) {
	if c.cidFn != nil {
		return c.cidFn(bvid)
	}
	endpoint := c.viewURL
	if endpoint == "" {
		endpoint = "https://api.bilibili.com/x/web-interface/view"
	}
	req, err := http.NewRequest(http.MethodGet,
		endpoint+"?bvid="+url.QueryEscape(bvid), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", bilibili.UserAgent)
	req.Header.Set("Referer", bilibili.Referer)
	if cookie := c.withBuvid(); cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("bilibili view status %d", resp.StatusCode)
	}
	var out struct {
		Code int `json:"code"`
		Data struct {
			CID   int64 `json:"cid"`
			Pages []struct {
				CID int64 `json:"cid"`
			} `json:"pages"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return "", err
	}
	if out.Code != 0 {
		return "", fmt.Errorf("bilibili view code %d", out.Code)
	}
	cid := out.Data.CID
	if cid == 0 && len(out.Data.Pages) > 0 {
		cid = out.Data.Pages[0].CID
	}
	if cid == 0 {
		return "", fmt.Errorf("bilibili view 没返回 cid")
	}
	return strconv.FormatInt(cid, 10), nil
}

var biliEmTagRe = regexp.MustCompile(`<[^>]*>`)

// parseBilibiliAllV2 解析 search/all/v2 的 video 段。
// ID 先只放 bvid，cid 由 searchAllV2 补齐后拼 bvid|cid。
func parseBilibiliAllV2(body []byte) ([]model.Song, error) {
	var resp struct {
		Code int `json:"code"`
		Data struct {
			Result []struct {
				ResultType string `json:"result_type"`
				Data       []struct {
					BVID     string `json:"bvid"`
					Title    string `json:"title"`
					Author   string `json:"author"`
					Pic      string `json:"pic"`
					Duration string `json:"duration"`
				} `json:"data"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("bilibili search/all/v2 json parse error: %w", err)
	}
	if resp.Code != 0 {
		return nil, fmt.Errorf("bilibili search/all/v2 code %d", resp.Code)
	}
	var songs []model.Song
	for _, section := range resp.Data.Result {
		if section.ResultType != "video" {
			continue
		}
		for _, item := range section.Data {
			title := strings.TrimSpace(html.UnescapeString(
				biliEmTagRe.ReplaceAllString(item.Title, "")))
			if item.BVID == "" || title == "" {
				continue
			}
			cover := item.Pic
			if strings.HasPrefix(cover, "//") {
				cover = "https:" + cover
			}
			songs = append(songs, model.Song{
				Source:   "bilibili",
				Name:     title,
				Artist:   item.Author,
				Album:    item.BVID,
				Duration: parseBiliDuration(item.Duration),
				Cover:    cover,
				Link:     fmt.Sprintf("https://www.bilibili.com/video/%s?p=1", item.BVID),
				Extra:    map[string]string{"bvid": item.BVID},
			})
		}
	}
	return songs, nil
}

// parseBiliDuration "4:29" / "1:02:03" → 秒。
func parseBiliDuration(s string) int {
	total := 0
	for _, part := range strings.Split(strings.TrimSpace(s), ":") {
		n, err := strconv.Atoi(part)
		if err != nil {
			return 0
		}
		total = total*60 + n
	}
	return total
}

// ---------- 酷我第三路：search.kuwo.cn/r.s ----------

// searchRS 酷我旧搜索域名（第三路，与 www.kuwo.cn 独立）。
// 响应是单引号伪 JSON，parseKuwoRS 处理。
func (c *kuwoFallbackClient) searchRS(keyword string) ([]model.Song, error) {
	endpoint := c.rsURL
	if endpoint == "" {
		endpoint = "https://search.kuwo.cn/r.s"
	}
	params := url.Values{}
	params.Set("all", keyword)
	params.Set("ft", "music")
	params.Set("itemset", "web_2013")
	params.Set("client", "kt")
	params.Set("pn", "0")
	params.Set("rn", "30")
	params.Set("rformat", "json")
	params.Set("encoding", "utf8")
	req, err := http.NewRequest(http.MethodGet, endpoint+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", kuwo.UserAgent)
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kuwo r.s search status %d", resp.StatusCode)
	}
	return parseKuwoRS(body)
}

// parseKuwoRS 解析 r.s 单引号伪 JSON：先把单引号换双引号
// 按标准 JSON 解析（与 parseKuwoSearch 同字段）；歌名带
// 撇号等导致解析失败时如实报错，健康包装会换下一通道。
func parseKuwoRS(body []byte) ([]model.Song, error) {
	normalized := strings.ReplaceAll(string(body), "'", `"`)
	return parseKuwoSearch([]byte(normalized))
}

// ---------- 波点备用：酷我搜索端点（id 同号） ----------

// searchViaKuwo 波点备用通道：bd-api 死了时走酷我搜索
// 端点找候选。波点 id 与酷我 MUSICRID 同号（实探同歌
// 两边同 id），候选改 Source=bodian 后可直接走波点取链。
func (c *bodianClient) searchViaKuwo(keyword string) ([]model.Song, error) {
	kuwo := newKuwoFallbackClient("")
	if c.kuwoSearchURL != "" {
		kuwo.searchURL = c.kuwoSearchURL
	}
	songs, err := kuwo.Search(keyword)
	if err != nil {
		return nil, err
	}
	for i := range songs {
		songs[i].Source = "bodian"
		songs[i].Ext = "mp3"
		songs[i].Link = ""
	}
	return songs, nil
}

// ---------- 汽水：自写 pcweb/android + 库版 ----------

// sodaFallbackClient 汽水补播客户端：搜索分三路登记到
// 健康包装（pcweb 自写 / android 自写 / 库版内含签名+
// web+android），取链走库版。原先直接用库版，注册表里
// 只有一条、通道死了看不出来。
type sodaFallbackClient struct {
	inner  *soda.Soda
	cookie string
	// 测试可覆盖端点。
	pcwebURL   string
	androidURL string
}

func newSodaFallbackClient(cookie string) *sodaFallbackClient {
	return &sodaFallbackClient{inner: soda.New(cookie), cookie: cookie}
}

func (c *sodaFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	return c.inner.GetDownloadURLWithQuality(song, quality)
}

// Search 默认走 pcweb 自写（健康包装会按通道逐条试，
// 这里只给无包装调用兜底）。
func (c *sodaFallbackClient) Search(keyword string) ([]model.Song, error) {
	return c.searchPCWeb(keyword)
}

func sodaSearchID() string {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return fmt.Sprintf("lyrova-%d", time.Now().UnixNano())
	}
	raw[6] = (raw[6] & 0x0f) | 0x40
	raw[8] = (raw[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", raw[0:4], raw[4:6], raw[6:8], raw[8:10], raw[10:16])
}

// searchPCWeb 汽水 PC web 搜索（带登录 Cookie）。
// 匿名实探 200 空 body，空 body 报 empty response。
func (c *sodaFallbackClient) searchPCWeb(keyword string) ([]model.Song, error) {
	endpoint := c.pcwebURL
	if endpoint == "" {
		endpoint = "https://api.qishui.com/luna/pc/search/track"
	}
	params := url.Values{}
	params.Set("q", keyword)
	params.Set("cursor", "0")
	params.Set("count", "20")
	params.Set("search_id", sodaSearchID())
	params.Set("search_method", "input")
	params.Set("debug_params", "")
	params.Set("from_search_id", "")
	params.Set("search_scene", "")
	params.Set("aid", "386088")
	params.Set("device_platform", "web")
	params.Set("channel", "pc_web")
	return c.sodaSearchGET(endpoint+"?"+params.Encode(), map[string]string{
		"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
		"Accept":     "application/json",
		"Referer":    "https://www.qishui.com/",
	})
}

// searchAndroid 汽水 Android 搜索（带登录 Cookie，参数
// 照库版 android 通道）。匿名实探 200 空 body。
func (c *sodaFallbackClient) searchAndroid(keyword string) ([]model.Song, error) {
	endpoint := c.androidURL
	if endpoint == "" {
		endpoint = "https://api.qishui.com/luna/search/track"
	}
	params := url.Values{}
	for k, v := range map[string]string{
		"device_platform": "android", "os": "android", "ssmix": "a",
		"cdid":    "46556f98-1720-4248-83da-62b74b60b46a",
		"channel": "xiaomi_8478_64", "aid": "386088", "app_name": "luna",
		"version_code": "100198030", "version_name": "19.8.0",
		"manifest_version_code": "100198030", "update_version_code": "100198030",
		"resolution": "1080*1920", "dpi": "480", "device_type": "ABR-AL80",
		"device_brand": "HUAWEI", "language": "zh", "os_api": "35",
		"os_version": "15", "ac": "wifi", "device_model": "ABR-AL80",
		"package": "com.luna.music", "iid": "2204957404569386",
		"device_id": "2204957404565290", "tz_name": "Asia/Shanghai",
		"tz_offset": "28800",
	} {
		params.Set(k, v)
	}
	params.Set("_rticket", strconv.FormatInt(time.Now().UnixMilli(), 10))
	params.Set("q", keyword)
	params.Set("cursor", "0")
	params.Set("count", "20")
	return c.sodaSearchGET(endpoint+"?"+params.Encode(), map[string]string{
		"User-Agent":   "com.luna.music/100198030 (Linux; U; Android 15; zh_CN_#Hans; ABR-AL80; Build/V417IR;tt-ok/3.12.13.19)",
		"content-type": "application/json; charset=UTF-8",
	})
}

func (c *sodaFallbackClient) sodaSearchGET(rawURL string, headers map[string]string) ([]model.Song, error) {
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("soda search status %d", resp.StatusCode)
	}
	return parseSodaSearch(body)
}

// parseSodaSearch 解析汽水搜索 result_groups（pcweb 与
// android 同结构）。空 body 报 empty response（通道死，
// 健康包装换下一路）；status_code 非 0 原样带码报错，
// 1000006 实证登录失效由上层分类，不在这里吞。
func parseSodaSearch(body []byte) ([]model.Song, error) {
	if len(strings.TrimSpace(string(body))) == 0 {
		return nil, fmt.Errorf("soda search empty response")
	}
	var resp struct {
		StatusCode int `json:"status_code"`
		StatusInfo struct {
			StatusMsg string `json:"status_msg"`
		} `json:"status_info"`
		ResultGroups []struct {
			Data []struct {
				Entity struct {
					Track struct {
						ID       string `json:"id"`
						Name     string `json:"name"`
						Duration int    `json:"duration"`
						Artists  []struct {
							Name string `json:"name"`
						} `json:"artists"`
						Album struct {
							ID       string `json:"id"`
							Name     string `json:"name"`
							URLCover struct {
								URLs []string `json:"urls"`
								URI  string   `json:"uri"`
							} `json:"url_cover"`
						} `json:"album"`
					} `json:"track"`
				} `json:"entity"`
			} `json:"data"`
		} `json:"result_groups"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("soda search json parse error: %w", err)
	}
	if resp.StatusCode != 0 {
		return nil, fmt.Errorf("soda search status_code=%d %s",
			resp.StatusCode, resp.StatusInfo.StatusMsg)
	}
	var songs []model.Song
	seen := map[string]bool{}
	for _, group := range resp.ResultGroups {
		for _, item := range group.Data {
			track := item.Entity.Track
			if track.ID == "" || track.Name == "" || seen[track.ID] {
				continue
			}
			seen[track.ID] = true
			var artists []string
			for _, ar := range track.Artists {
				if n := strings.TrimSpace(ar.Name); n != "" {
					artists = append(artists, n)
				}
			}
			duration := track.Duration
			if duration > 10000 { // 毫秒
				duration /= 1000
			}
			cover := ""
			if len(track.Album.URLCover.URLs) > 0 && track.Album.URLCover.URI != "" {
				cover = track.Album.URLCover.URLs[0] + track.Album.URLCover.URI
			}
			songs = append(songs, model.Song{
				Source:   "soda",
				ID:       track.ID,
				Name:     track.Name,
				Artist:   strings.Join(artists, "、"),
				Album:    track.Album.Name,
				AlbumID:  track.Album.ID,
				Duration: duration,
				Cover:    cover,
				Link:     fmt.Sprintf("https://www.qishui.com/track/%s", track.ID),
				Extra:    map[string]string{"album_id": track.Album.ID},
			})
		}
	}
	return songs, nil
}
