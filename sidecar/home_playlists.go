package main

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
)

// 推荐歌单刷新轮换（captain 实报点刷新没新歌单）：music-lib 的
// GetRecommendedPlaylists 走 m.kugou.com/plist/index 固定第一页，
// 只绕本地缓存重拉必然拿回同一批。刷新时改走 tag/specialList
// 分页接口拉下一页；分页拉不到/为空时回退固定页，再把已拉到的
// 一批按页轮换顺序，前端只显前 12 个也能看到没显过的新歌单。

var kugouSpecialListURL = "http://mobilecdn.kugou.com/api/v3/tag/specialList"

const specialListUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1"

type kugouSpecialItem struct {
	SpecialID       int    `json:"specialid"`
	GlobalSpecialID string `json:"global_specialid"`
	SpecialName     string `json:"specialname"`
	ImgURL          string `json:"imgurl"`
	PlayCount       int    `json:"playcount"`
	SongCount       int    `json:"songcount"`
	Username        string `json:"username"`
	SingerName      string `json:"singername"`
	Intro           string `json:"intro"`
	PubTime         string `json:"publishtime"`
}

func buildSpecialPlaylists(items []kugouSpecialItem) []model.Playlist {
	out := make([]model.Playlist, 0, len(items))
	for _, item := range items {
		id := strconv.Itoa(item.SpecialID)
		if item.SpecialID <= 0 {
			id = strings.TrimSpace(item.GlobalSpecialID)
		}
		name := strings.TrimSpace(item.SpecialName)
		if id == "" || name == "" {
			continue
		}
		creator := strings.TrimSpace(item.Username)
		if creator == "" {
			creator = strings.TrimSpace(item.SingerName)
		}
		out = append(out, model.Playlist{
			Source:      "kugou",
			ID:          id,
			Name:        name,
			Cover:       strings.Replace(item.ImgURL, "{size}", "240", 1),
			TrackCount:  item.SongCount,
			PlayCount:   item.PlayCount,
			Creator:     creator,
			Description: item.Intro,
			Link:        fmt.Sprintf("https://www.kugou.com/yy/special/single/%s.html", id),
			Extra: map[string]string{
				"global_specialid": item.GlobalSpecialID,
				"publish_time":     item.PubTime,
			},
		})
	}
	return out
}

func (c *kugouClient) fetchSpecialListPage(page int) ([]model.Playlist, error) {
	parsed, err := url.Parse(kugouSpecialListURL)
	if err != nil {
		return nil, err
	}
	q := parsed.Query()
	q.Set("plat", "0")
	q.Set("page", strconv.Itoa(page))
	q.Set("tagid", "0")
	q.Set("pagesize", "30")
	q.Set("ugc", "1")
	q.Set("id", "0")
	q.Set("sort", "2")
	parsed.RawQuery = q.Encode()

	req, err := http.NewRequest(http.MethodGet, parsed.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", specialListUA)
	req.Header.Set("Referer", "https://m.kugou.com/")
	if cookie := c.Cookie(); cookie != "" {
		req.Header.Set("Cookie", cookie)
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
	var payload struct {
		Status  int    `json:"status"`
		Errcode int    `json:"errcode"`
		Error   string `json:"error"`
		Data    struct {
			Info []kugouSpecialItem `json:"info"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("推荐歌单分页解析失败: %w", err)
	}
	playlists := buildSpecialPlaylists(payload.Data.Info)
	if len(playlists) == 0 {
		if payload.Error != "" {
			return nil, fmt.Errorf("推荐歌单分页接口错误: %s", payload.Error)
		}
		return nil, fmt.Errorf("推荐歌单第 %d 页为空", page)
	}
	return playlists, nil
}

// rotatePlaylists 按页轮换顺序：每页错开 12 个（前端一屏显 12 个），
// 同一批歌单也能轮着显没显过的。
func rotatePlaylists(list []model.Playlist, page int) []model.Playlist {
	if len(list) <= 1 || page <= 1 {
		return list
	}
	offset := ((page - 1) * 12) % len(list)
	if offset == 0 {
		return list
	}
	out := make([]model.Playlist, 0, len(list))
	out = append(out, list[offset:]...)
	out = append(out, list[:offset]...)
	return out
}

// GetRecommendedPlaylistsPage 第 1 页走 music-lib 首页推荐；
// 刷新轮换到后续页走分页接口，拉不到回退第 1 页并轮换顺序，
// 保证点刷新看到的是新一批而不是原样重拉。
func (c *kugouClient) GetRecommendedPlaylistsPage(page int) ([]model.Playlist, error) {
	if page <= 1 {
		return c.kg.GetRecommendedPlaylists()
	}
	if playlists, err := c.fetchSpecialListPage(page); err == nil && len(playlists) > 0 {
		return playlists, nil
	}
	playlists, err := c.kg.GetRecommendedPlaylists()
	if err != nil {
		return nil, err
	}
	return rotatePlaylists(playlists, page), nil
}
