package main

// B站补播搜索防 412（captain 实测日志 B站 412、本地匿名
// 同端点 200）：B站 web 搜索风控认 buvid3/buvid4 设备
// Cookie，登录 Cookie 里常缺这两项，knight 网络下被 412
// 拦截。补播前先向 finger/spi 取 buvid 拼进 Cookie 再搜；
// 仍 412 就换一组 buvid 重试一次。搜索/取链本体仍走库版，
// 解析与字段不变。412 分类为接口无响应，不误报登录失效。

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/bilibili"
	"github.com/guohuiyuan/music-lib/model"
)

type bilibiliFallbackClient struct {
	cookie string
	// 测试可覆盖：spi 端点与内层搜索。
	spiURL   string
	searchFn func(cookie, keyword string) ([]model.Song, error)
	// all/v2 第三路端点与 cid 取法（测试可覆盖）。
	allV2URL string
	viewURL  string
	cidFn    func(bvid string) (string, error)
}

func newBilibiliFallbackClient(cookie string) *bilibiliFallbackClient {
	return &bilibiliFallbackClient{cookie: cookie}
}

func (c *bilibiliFallbackClient) innerSearch(cookie, keyword string) ([]model.Song, error) {
	if c.searchFn != nil {
		return c.searchFn(cookie, keyword)
	}
	return bilibili.New(cookie).Search(keyword)
}

func (c *bilibiliFallbackClient) GetDownloadURLWithQuality(song *model.Song, quality string) (string, error) {
	return bilibili.New(c.cookie).GetDownloadURLWithQuality(song, quality)
}

// fetchBuvid 向 finger/spi 取 buvid3/buvid4（匿名可取，
// 2026-12-13 本地实探 200 回 b_3/b_4）。
func (c *bilibiliFallbackClient) fetchBuvid() (string, error) {
	endpoint := c.spiURL
	if endpoint == "" {
		endpoint = "https://api.bilibili.com/x/frontend/finger/spi"
	}
	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", bilibili.UserAgent)
	req.Header.Set("Referer", bilibili.Referer)
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("bilibili spi status %d", resp.StatusCode)
	}
	var out struct {
		Code int `json:"code"`
		Data struct {
			B3 string `json:"b_3"`
			B4 string `json:"b_4"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || out.Data.B3 == "" {
		return "", fmt.Errorf("bilibili spi 没返回 buvid")
	}
	cookie := "buvid3=" + out.Data.B3
	if out.Data.B4 != "" {
		cookie += "; buvid4=" + out.Data.B4
	}
	return cookie, nil
}

// withBuvid 登录 Cookie 缺 buvid3 时拼上现取的 buvid；
// 已有 buvid3 原样用（不覆盖登录态设备标识）。
func (c *bilibiliFallbackClient) withBuvid() string {
	if strings.Contains(c.cookie, "buvid3=") {
		return c.cookie
	}
	buvid, err := c.fetchBuvid()
	if err != nil {
		return c.cookie
	}
	if c.cookie == "" {
		return buvid
	}
	return c.cookie + "; " + buvid
}

func (c *bilibiliFallbackClient) Search(keyword string) ([]model.Song, error) {
	songs, err := c.innerSearch(c.withBuvid(), keyword)
	if err == nil {
		return songs, nil
	}
	if !strings.Contains(err.Error(), "412") {
		return nil, err
	}
	// 412 风控：换一组新 buvid 重试一次，仍失败如实报
	// 接口错误（分类接口无响应，不误报登录失效）。
	buvid, ferr := c.fetchBuvid()
	if ferr != nil {
		return nil, err
	}
	cookie := buvid
	if c.cookie != "" {
		// 保留登录字段、去掉旧 buvid 段。
		var kept []string
		for _, part := range strings.Split(c.cookie, ";") {
			p := strings.TrimSpace(part)
			if p == "" || strings.HasPrefix(p, "buvid3=") || strings.HasPrefix(p, "buvid4=") {
				continue
			}
			kept = append(kept, p)
		}
		if len(kept) > 0 {
			cookie = strings.Join(kept, "; ") + "; " + buvid
		}
	}
	return c.innerSearch(cookie, keyword)
}
