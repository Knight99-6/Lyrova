package main

// 网易云补播搜索自写（captain 实报重扫后仍 403 登录失效）：
// knight 日志 2026-12-13 20:47:50 扫码 success，20:47:54
// 补播搜索仍 http post failed: status 403；同机带已存凭据调
// 网易歌单接口 200 回真实歌单，登录本身有效。根因是库版
// Search 走 http://music.163.com/api/linux/forward（linux
// 转发端点）+ 随机 IP 头，该端点已被网易拒绝（knight 403、
// 本地匿名 502），与登录无关，重扫多少次都一样。明文
// https://music.163.com/api/cloudsearch/pc 本地匿名实探
// 200 回真候选（《罗生门》梨冻紧在列），自写走这条、带
// 登录 Cookie、不加随机 IP 头；取链仍走库版带登录 Cookie。
// 也不过滤 privilege.fl==0（库版非 VIP 过滤付费歌，真候选
// 进不了池，同 QQ payplay/酷我 bitSwitch 教训）：候选先
// 进池严格匹配，取链权益不足如实报错。

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/netease"
)

type neteaseFallbackClient struct {
	inner  *netease.Netease
	cookie string
	// searchURL 测试可换本地 httptest 地址。
	searchURL    string
	legacyGetURL string
}

func newNeteaseFallbackClient(cookie string) *neteaseFallbackClient {
	return &neteaseFallbackClient{
		inner:     netease.New(cookie),
		cookie:    cookie,
		searchURL: "https://music.163.com/api/cloudsearch/pc",
	}
}

func (c *neteaseFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	return c.inner.GetDownloadURLWithQuality(song, quality)
}

func (c *neteaseFallbackClient) Search(keyword string) ([]model.Song, error) {
	form := url.Values{}
	form.Set("s", keyword)
	form.Set("type", "1")
	form.Set("offset", "0")
	form.Set("limit", "30")
	req, err := http.NewRequest(http.MethodPost, c.searchURL,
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
		return nil, fmt.Errorf("netease search status %d", resp.StatusCode)
	}
	return parseNeteaseSearch(body)
}

// parseNeteaseSearch 解析 cloudsearch/pc 响应，不过滤
// privilege.fl==0 的付费/受限候选（见文件头）。
func parseNeteaseSearch(body []byte) ([]model.Song, error) {
	var resp struct {
		Code   int `json:"code"`
		Result struct {
			Songs []struct {
				ID   int64  `json:"id"`
				Name string `json:"name"`
				Ar   []struct {
					Name string `json:"name"`
				} `json:"ar"`
				Al struct {
					Name   string `json:"name"`
					PicURL string `json:"picUrl"`
				} `json:"al"`
				Dt int `json:"dt"`
			} `json:"songs"`
		} `json:"result"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("netease json parse error: %w", err)
	}
	if resp.Code != 0 && resp.Code != 200 {
		return nil, fmt.Errorf("netease search code %d", resp.Code)
	}
	var songs []model.Song
	for _, item := range resp.Result.Songs {
		name := strings.TrimSpace(item.Name)
		if item.ID == 0 || name == "" {
			continue
		}
		var artists []string
		for _, ar := range item.Ar {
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
			Album:    item.Al.Name,
			Duration: item.Dt / 1000,
			Cover:    item.Al.PicURL,
			Link:     fmt.Sprintf("https://music.163.com/#/song?id=%s", id),
			Extra:    map[string]string{"song_id": id},
		})
	}
	return songs, nil
}
