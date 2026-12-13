package main

// 我的歌单自写链（2026-12-13 captain 实报：酷狗已登录 VIP
// 网页合并却显示暂无歌单、汽水 ERR_REQUEST_FORBIDDEN）。
//
// 酷狗：库 getUserPlaylistsGateway 的 dfid 缺失时填 "-"、
// body userid 发字符串、parse 把 status=0 也当成功空列表，
// 接口真拒绝时界面只剩「暂无歌单」无从查起（knight 日志
// /api/user/playlists 20-89ms 返回、无任何错误行）。自写
// 同一 gateway v7/get_all_list：dfid 缺失按 v5 同法生成、
// userid 发数字、status!=1 如实报错并留日志（status/errcode/
// 条数，不带凭据）。
//
// 汽水：库 fetchPCMe 用 PC App 参数（device_platform=windows
// 等假设备指纹）+抖音 passport session，knight 实测回
// 1000006 ERR_REQUEST_FORBIDDEN。本地匿名实探：web 参数
// （aid=386088&device_platform=web&channel=pc_web）回
// 1000016 登录失效，是正常鉴权路径。自写 me/user-playlist
// 走 web 参数带同一 session；仍被拒时如实报抖音 session
// 不被汽水接口接受，不再甩原始英文错误。

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

var userPlaylistHTTPClient = &http.Client{Timeout: 20 * time.Second}

// ---------- 酷狗 ----------

var kugouAllListBase = "https://gateway.kugou.com/v7/get_all_list"

type kugouAllListItem struct {
	ListID             json.RawMessage `json:"listid"`
	SpecialID          int             `json:"specialid"`
	GlobalSpecialID    string          `json:"global_specialid"`
	GlobalCollectionID string          `json:"global_collection_id"`
	SpecialName        string          `json:"specialname"`
	Name               string          `json:"name"`
	ImgURL             string          `json:"imgurl"`
	Pic                string          `json:"pic"`
	Intro              string          `json:"intro"`
	PlayCount          int             `json:"playcount"`
	SongCount          int             `json:"songcount"`
	Count              json.RawMessage `json:"count"`
	Username           string          `json:"username"`
	NickName           string          `json:"nickname"`
	ListCreateUsername string          `json:"list_create_username"`
}

func rawNumericString(raw json.RawMessage) string {
	s := strings.Trim(strings.TrimSpace(string(raw)), `"`)
	if s == "" || s == "null" || s == "0" {
		return ""
	}
	return s
}

func parseKugouAllList(body []byte, userID string) ([]model.Playlist, error) {
	var resp struct {
		Status  int    `json:"status"`
		Errcode int    `json:"errcode"`
		Error   string `json:"error"`
		Data    struct {
			Info []kugouAllListItem `json:"info"`
			List []kugouAllListItem `json:"list"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("酷狗我的歌单接口返回解析失败: %w", err)
	}
	log.Printf("kugou user playlists status=%d errcode=%d info=%d list=%d",
		resp.Status, resp.Errcode, len(resp.Data.Info), len(resp.Data.List))
	if resp.Status != 1 {
		return nil, fmt.Errorf("酷狗我的歌单接口拒绝（status=%d errcode=%d %s），App 登录可能已被手机端登录顶掉（酷狗同账号多端互踢，网页登录也拿不到云歌单）；重新扫码会反过来顶掉手机，请自行决定",
			resp.Status, resp.Errcode, strings.TrimSpace(resp.Error))
	}
	items := append(resp.Data.Info, resp.Data.List...)
	playlists := make([]model.Playlist, 0, len(items))
	for _, item := range items {
		name := firstNonEmptyStr(item.Name, item.SpecialName)
		if name == "" {
			continue
		}
		id := ""
		extra := map[string]string{"user_id": userID}
		if listID := rawNumericString(item.ListID); listID != "" {
			id = "cloudlist:" + listID
			extra["cloud_listid"] = listID
			if item.GlobalCollectionID != "" {
				extra["global_collection_id"] = item.GlobalCollectionID
			}
		} else if item.SpecialID > 0 {
			id = strconv.Itoa(item.SpecialID)
		} else if item.GlobalSpecialID != "" {
			id = item.GlobalSpecialID
		}
		if id == "" {
			continue
		}
		trackCount := item.SongCount
		if n, err := strconv.Atoi(rawNumericString(item.Count)); err == nil && n > 0 {
			trackCount = n
		}
		playlists = append(playlists, model.Playlist{
			Source:      "kugou",
			ID:          id,
			Name:        name,
			Cover:       strings.Replace(firstNonEmptyStr(item.Pic, item.ImgURL), "{size}", "240", 1),
			TrackCount:  trackCount,
			PlayCount:   item.PlayCount,
			Creator:     firstNonEmptyStr(item.ListCreateUsername, item.Username, item.NickName, userID),
			Description: item.Intro,
			Extra:       extra,
		})
	}
	return playlists, nil
}

func (c *kugouClient) fetchUserPlaylistsGateway(page, limit int) ([]model.Playlist, error) {
	ck := c.Cookie()
	f := parseCookieFields(ck)
	userID := strings.TrimSpace(f["userid"])
	uidNum, _ := strconv.ParseInt(userID, 10, 64)
	clienttime := strconv.FormatInt(time.Now().Unix(), 10)
	dfid := stableKugouDFID(f)
	data, err := json.Marshal(map[string]any{
		"userid":    uidNum,
		"token":     strings.TrimSpace(f["token"]),
		"total_ver": 979,
		"type":      2,
		"page":      page,
		"pagesize":  limit,
	})
	if err != nil {
		return nil, err
	}
	params := map[string]string{
		"dfid":       dfid,
		"mid":        strings.TrimSpace(f["KUGOU_API_MID"]),
		"uuid":       "-",
		"appid":      kugouLiteAppID,
		"clientver":  kugouLiteVer,
		"clienttime": clienttime,
		"token":      strings.TrimSpace(f["token"]),
		"userid":     userID,
		"plat":       "1",
	}
	apiURL := buildKugouAndroidURL(kugouAllListBase, params, string(data))
	req, err := http.NewRequest(http.MethodPost, apiURL, strings.NewReader(string(data)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", v5URLUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-router", "cloudlist.service.kugou.com")
	req.Header.Set("dfid", dfid)
	req.Header.Set("clienttime", clienttime)
	req.Header.Set("mid", params["mid"])
	req.Header.Set("kg-rc", "1")
	req.Header.Set("kg-thash", "5d816a0")
	req.Header.Set("kg-rec", "1")
	req.Header.Set("kg-rf", "B9EDA08A64250DEFFBCADDEE00F8F25F")
	req.Header.Set("Cookie", ck)
	resp, err := userPlaylistHTTPClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("酷狗我的歌单接口请求失败: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	return parseKugouAllList(body, userID)
}

// ---------- 汽水 ----------

var sodaAPIBase = "https://api.qishui.com"

func sodaWebParams() url.Values {
	p := url.Values{}
	p.Set("aid", "386088")
	p.Set("device_platform", "web")
	p.Set("channel", "pc_web")
	return p
}

type sodaStatusInfo struct {
	StatusMsg string `json:"status_msg"`
}

func sodaAPIError(what string, code int, msg string) error {
	if code == 1000006 || strings.Contains(msg, "FORBIDDEN") {
		return fmt.Errorf("汽水接口拒绝当前抖音登录 session（%s status_code=%d），抖音扫码的凭据可能不被汽水歌单接口接受；补播不受影响，可在登录页汽水页签重新扫码试", what, code)
	}
	if code == 1000016 {
		return fmt.Errorf("汽水登录已失效，请在登录页汽水页签重新扫码")
	}
	return fmt.Errorf("汽水%s失败 status_code=%d %s", what, code, msg)
}

func sodaGetJSON(cookie, path string, params url.Values, out any) error {
	req, err := http.NewRequest(http.MethodGet, sodaAPIBase+path+"?"+params.Encode(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", pcUA)
	req.Header.Set("Accept", "application/json")
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	resp, err := userPlaylistHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(body, out)
}

type sodaPlaylistClient struct {
	cookie string
	// songs 歌单歌曲仍走库客户端（detail 接口与 me 不同链）。
	songs func(id string) ([]model.Song, error)
}

func (s *sodaPlaylistClient) GetPlaylistSongs(id string) ([]model.Song, error) {
	return s.songs(id)
}

func (s *sodaPlaylistClient) GetUserPlaylists(page, limit int) ([]model.Playlist, error) {
	if page < 1 {
		page = 1
	}
	if limit <= 0 {
		limit = 30
	}
	var me struct {
		StatusCode int            `json:"status_code"`
		StatusInfo sodaStatusInfo `json:"status_info"`
		MyInfo     struct {
			ID       string `json:"id"`
			Nickname string `json:"nickname"`
		} `json:"my_info"`
	}
	if err := sodaGetJSON(s.cookie, "/luna/pc/me", sodaWebParams(), &me); err != nil {
		return nil, fmt.Errorf("汽水账号接口请求失败: %w", err)
	}
	log.Printf("soda me status_code=%d has_id=%v", me.StatusCode, me.MyInfo.ID != "")
	if me.StatusCode != 0 {
		return nil, sodaAPIError("账号接口", me.StatusCode, me.StatusInfo.StatusMsg)
	}
	if me.MyInfo.ID == "" {
		return nil, fmt.Errorf("汽水账号接口没返回用户 ID，登录可能已失效，请重新扫码")
	}
	target := page * limit
	cursor := ""
	seen := map[string]bool{}
	var all []model.Playlist
	for attempts := 0; attempts < 20 && len(all) < target; attempts++ {
		params := sodaWebParams()
		params.Set("user_id", me.MyInfo.ID)
		params.Set("cursor", cursor)
		params.Set("count", "50")
		var resp struct {
			StatusCode int            `json:"status_code"`
			StatusInfo sodaStatusInfo `json:"status_info"`
			NextCursor string         `json:"next_cursor"`
			HasMore    bool           `json:"has_more"`
			Playlists  []struct {
				ID          string `json:"id"`
				Title       string `json:"title"`
				PublicTitle string `json:"public_title"`
				Desc        string `json:"desc"`
				URLCover    struct {
					Urls []string `json:"urls"`
					Uri  string   `json:"uri"`
				} `json:"url_cover"`
				CountTracks int `json:"count_tracks"`
				ResourceCnt struct {
					TrackCnt int `json:"track_cnt"`
				} `json:"resource_cnt"`
				Owner struct {
					Nickname   string `json:"nickname"`
					PublicName string `json:"public_name"`
				} `json:"owner"`
			} `json:"playlists"`
		}
		if err := sodaGetJSON(s.cookie, "/luna/pc/user/playlist", params, &resp); err != nil {
			return nil, fmt.Errorf("汽水歌单接口请求失败: %w", err)
		}
		if resp.StatusCode != 0 {
			return nil, sodaAPIError("歌单接口", resp.StatusCode, resp.StatusInfo.StatusMsg)
		}
		for _, item := range resp.Playlists {
			if item.ID == "" || seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			cover := ""
			if len(item.URLCover.Urls) > 0 {
				cover = item.URLCover.Urls[0]
				if item.URLCover.Uri != "" && !strings.Contains(cover, item.URLCover.Uri) {
					cover = strings.TrimSuffix(cover, "/") + "/" + item.URLCover.Uri
				}
			}
			trackCount := item.CountTracks
			if trackCount == 0 {
				trackCount = item.ResourceCnt.TrackCnt
			}
			all = append(all, model.Playlist{
				Source:      "soda",
				ID:          item.ID,
				Name:        firstNonEmptyStr(item.Title, item.PublicTitle, item.ID),
				Cover:       cover,
				TrackCount:  trackCount,
				Creator:     firstNonEmptyStr(item.Owner.PublicName, item.Owner.Nickname, me.MyInfo.Nickname),
				Description: item.Desc,
			})
		}
		if resp.NextCursor == "" || resp.NextCursor == cursor || !resp.HasMore {
			break
		}
		cursor = resp.NextCursor
	}
	start := (page - 1) * limit
	if start >= len(all) {
		return []model.Playlist{}, nil
	}
	end := start + limit
	if end > len(all) {
		end = len(all)
	}
	return all[start:end], nil
}
