package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 推荐歌单轮换扩池（captain 实报推荐来推荐去都是那一批）：
// music-lib 首页推荐固定第一页。改走 tag/specialList 分页：
// 页码 1-20 随机抽、不重复（抽过的落盘，抽完一轮再洗牌且
// 不与上一批同页）；同一页混三种排序（sort=1/2/3，最热/
// 最新/收藏）并行拉、去重打乱后随机取 12 个。分页全失败
// 时回退首页推荐并轮换顺序，同时把失败原因带回前端小字
// 提示，不假装换成功了。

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
	return c.fetchSpecialListPageSort(page, 2)
}

func (c *kugouClient) fetchSpecialListPageSort(page, sort int) ([]model.Playlist, error) {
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
	q.Set("sort", strconv.Itoa(sort))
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

// specialListSorts 三种排序混拉扩池：1/2/3 对应最热/最新/
// 收藏（酷狗未公开枚举，任一排序无效返回空时其余照常混入，
// 不因猜错一个值整批失败）。
var specialListSorts = []int{1, 2, 3}

var (
	homeRandMu sync.Mutex
	homeRand   = rand.New(rand.NewSource(time.Now().UnixNano()))
)

func homeShufflePlaylists(list []model.Playlist) {
	homeRandMu.Lock()
	defer homeRandMu.Unlock()
	homeRand.Shuffle(len(list), func(i, j int) { list[i], list[j] = list[j], list[i] })
}

// mixSpecialPlaylists 多排序结果去重打乱，随机取 n 个。
func mixSpecialPlaylists(groups [][]model.Playlist, n int) []model.Playlist {
	seen := map[string]bool{}
	var pool []model.Playlist
	for _, g := range groups {
		for _, pl := range g {
			if pl.ID == "" || seen[pl.ID] {
				continue
			}
			seen[pl.ID] = true
			pool = append(pool, pl)
		}
	}
	homeShufflePlaylists(pool)
	if n > 0 && len(pool) > n {
		pool = pool[:n]
	}
	return pool
}

// GetRecommendedPlaylistsPage 拉随机页的三种排序混池取 12。
// 分页全失败回退首页推荐轮换，并把分页失败原因作为 error
// 一并带回（data 非空+err 非空=回退成功但要小字提示）。
func (c *kugouClient) GetRecommendedPlaylistsPage(page int) ([]model.Playlist, error) {
	if page < 1 {
		page = 1
	}
	type result struct {
		list []model.Playlist
		err  error
	}
	results := make(chan result, len(specialListSorts))
	for _, sort := range specialListSorts {
		go func(sort int) {
			list, err := c.fetchSpecialListPageSort(page, sort)
			results <- result{list, err}
		}(sort)
	}
	var groups [][]model.Playlist
	var firstErr error
	for range specialListSorts {
		r := <-results
		if r.err != nil {
			if firstErr == nil {
				firstErr = r.err
			}
			continue
		}
		groups = append(groups, r.list)
	}
	if mixed := mixSpecialPlaylists(groups, 12); len(mixed) > 0 {
		return mixed, nil
	}
	playlists, err := c.kg.GetRecommendedPlaylists()
	if err != nil {
		if firstErr != nil {
			return nil, fmt.Errorf("推荐歌单分页失败（%v），首页推荐也拉不到：%w", firstErr, err)
		}
		return nil, err
	}
	rotated := rotatePlaylists(playlists, page)
	if len(rotated) > 12 {
		rotated = rotated[:12]
	}
	if firstErr != nil {
		return rotated, fmt.Errorf("推荐歌单分页拉取失败（%v），先显示首页推荐", firstErr)
	}
	return rotated, nil
}
