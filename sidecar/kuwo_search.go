package main

// 酷我补播搜索自写（200 首审计实证）：库版 kuwo.Search 只取
// rn=10 且把 bitSwitch==0 的候选全过滤。匿名实探《董小姐》
// 宋冬野原始 10 首 bitSwitch 全 0（真候选 313s 在列），过滤后
// 0 首；200 首审计酷我 miss 时三级关键词候选平均只有 2 首、
// 32 首为 0，命中率 102/198 远低于 QQ 175、波点 169，
// 是召回被过滤掐死，不是匹配误拒。bitSwitch=0 多为无可用
// 档位/版权受限，匿名取链只回 low 被档位校验拒；但登录态
// 权益不同可能取到标准档，且候选先进池严格匹配、取链失败
// 如实报错，不假报「没找到同版」。自写 rn=30 不过滤
// bitSwitch，取链仍走库版带登录 Cookie。

import (
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/kuwo"
	"github.com/guohuiyuan/music-lib/model"
)

type kuwoFallbackClient struct {
	inner  *kuwo.Kuwo
	cookie string
	// 测试可覆盖端点（主通道 / r.s 第三路）。
	searchURL string
	rsURL     string
}

func newKuwoFallbackClient(cookie string) *kuwoFallbackClient {
	return &kuwoFallbackClient{inner: kuwo.New(cookie), cookie: cookie}
}

func (c *kuwoFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	return c.inner.GetDownloadURLWithQuality(song, quality)
}

func (c *kuwoFallbackClient) Search(keyword string) ([]model.Song, error) {
	params := url.Values{}
	params.Set("vipver", "1")
	params.Set("client", "kt")
	params.Set("ft", "music")
	params.Set("cluster", "0")
	params.Set("strategy", "2012")
	params.Set("encoding", "utf8")
	params.Set("rformat", "json")
	params.Set("mobi", "1")
	params.Set("issubtitle", "1")
	params.Set("show_copyright_off", "1")
	params.Set("pn", "0")
	params.Set("rn", "30")
	params.Set("all", keyword)
	endpoint := c.searchURL
	if endpoint == "" {
		endpoint = "https://www.kuwo.cn/search/searchMusicBykeyWord"
	}
	req, err := http.NewRequest(http.MethodGet,
		endpoint+"?"+params.Encode(), nil)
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
		return nil, fmt.Errorf("kuwo search status %d", resp.StatusCode)
	}
	return parseKuwoSearch(body)
}

// parseKuwoSearch 解析酷我搜索响应，不过滤 bitSwitch==0
// （库版过滤是酷我补播召回被掐死的根因，见文件头）。
func parseKuwoSearch(body []byte) ([]model.Song, error) {
	var resp struct {
		AbsList []struct {
			MusicRID string `json:"MUSICRID"`
			SongName string `json:"SONGNAME"`
			Artist   string `json:"ARTIST"`
			Album    string `json:"ALBUM"`
			Duration string `json:"DURATION"`
			HtsMVPic string `json:"hts_MVPIC"`
		} `json:"abslist"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("kuwo json parse error: %w", err)
	}
	var songs []model.Song
	for _, item := range resp.AbsList {
		cleanID := strings.TrimPrefix(strings.TrimSpace(item.MusicRID), "MUSIC_")
		name := strings.TrimSpace(html.UnescapeString(item.SongName))
		if cleanID == "" || name == "" {
			continue
		}
		duration, _ := strconv.Atoi(item.Duration)
		songs = append(songs, model.Song{
			Source:   "kuwo",
			ID:       cleanID,
			Name:     name,
			Artist:   strings.TrimSpace(html.UnescapeString(item.Artist)),
			Album:    strings.TrimSpace(html.UnescapeString(item.Album)),
			Duration: duration,
			Cover:    item.HtsMVPic,
			Link:     fmt.Sprintf("http://www.kuwo.cn/play_detail/%s", cleanID),
			Extra:    map[string]string{"rid": cleanID},
		})
	}
	return songs, nil
}
