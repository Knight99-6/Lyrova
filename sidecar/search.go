package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 搜索分页与歌手搜索：music-lib 的 Search/SearchPlaylist/SearchAlbum
// 把 page=1、pagesize=10 写死且没有歌手类型，所以照库的端点与参数
// 在 sidecar 自己重写，只把 page/pagesize 改成参数；歌手搜索用
// KuGouMusicApi 的 /v1/search/author（Android 签名，lite 身份与
// /v5/url 一致）。响应字段按库的解析口径，另兼容常见别名。

var (
	songSearchBase     = "http://songsearch.kugou.com/song_search_v2"
	playlistSearchBase = "http://mobilecdn.kugou.com/api/v3/search/special"
	albumSearchBase    = "http://mobilecdn.kugou.com/api/v3/search/album"
	gatewayBase        = "https://gateway.kugou.com"
	searchHTTPClient   = &http.Client{Timeout: 20 * time.Second}
)

const (
	searchMobileUA  = "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1"
	searchAndroidUA = "Mozilla/5.0 (Linux; Android 10; SM-G981B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.3987.162 Mobile Safari/537.36"
	gatewayUA       = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi"
)

type artistInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Cover       string `json:"cover"`
	SongCount   int    `json:"song_count"`
	AlbumCount  int    `json:"album_count"`
	FansCount   int64  `json:"fans_count"`
	Description string `json:"description"`
}

type searchPage[T any] struct {
	Items    []T
	Total    int
	Page     int
	PageSize int
	HasMore  bool
}

func normalizePage(page, pageSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 20
	}
	if pageSize > 50 {
		pageSize = 50
	}
	return page, pageSize
}

func hasMore(page, pageSize, total, got int) bool {
	if total > 0 {
		return page*pageSize < total
	}
	return got >= pageSize
}

var htmlTagRe = regexp.MustCompile(`<[^>]*>`)

func cleanSearchText(v string) string {
	return strings.TrimSpace(htmlTagRe.ReplaceAllString(html.UnescapeString(v), ""))
}

// ---- 通用 JSON map 取值（酷狗字段大小写/类型不统一） ----

func mapString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			switch t := v.(type) {
			case string:
				if strings.TrimSpace(t) != "" {
					return strings.TrimSpace(t)
				}
			case float64:
				if t != 0 {
					return strconv.FormatInt(int64(t), 10)
				}
			case json.Number:
				return t.String()
			}
		}
	}
	return ""
}

func mapInt64(m map[string]any, keys ...string) int64 {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			switch t := v.(type) {
			case float64:
				return int64(t)
			case json.Number:
				n, _ := t.Int64()
				return n
			case string:
				if n, err := strconv.ParseInt(strings.TrimSpace(t), 10, 64); err == nil {
					return n
				}
				if f, err := strconv.ParseFloat(strings.TrimSpace(t), 64); err == nil {
					return int64(f)
				}
			}
		}
	}
	return 0
}

func mapInt(m map[string]any, keys ...string) int {
	return int(mapInt64(m, keys...))
}

func asMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func asList(v any) []map[string]any {
	arr, _ := v.([]any)
	out := make([]map[string]any, 0, len(arr))
	for _, item := range arr {
		if m := asMap(item); m != nil {
			out = append(out, m)
		}
	}
	return out
}

// findList 在响应里找第一个像列表的数组：优先 data 下的常见键，
// 再递归找任意数组（歌手接口的嵌套层级没实测过，靠这个兜底）。
func findList(raw map[string]any, keys ...string) []map[string]any {
	if data := asMap(raw["data"]); data != nil {
		for _, k := range keys {
			if list := asList(data[k]); len(list) > 0 {
				return list
			}
		}
	}
	for _, k := range keys {
		if list := asList(raw[k]); len(list) > 0 {
			return list
		}
	}
	var walk func(v any) []map[string]any
	walk = func(v any) []map[string]any {
		switch t := v.(type) {
		case []any:
			if list := asList(t); len(list) > 0 {
				return list
			}
			for _, item := range t {
				if list := walk(item); len(list) > 0 {
					return list
				}
			}
		case map[string]any:
			for _, item := range t {
				if list := walk(item); len(list) > 0 {
					return list
				}
			}
		}
		return nil
	}
	return walk(raw)
}

func totalFrom(raw map[string]any) int {
	if data := asMap(raw["data"]); data != nil {
		if n := mapInt(data, "total", "totalcount", "total_count", "count", "totalCount"); n > 0 {
			return n
		}
	}
	return mapInt(raw, "total", "totalcount", "total_count", "count", "totalCount")
}

// coverURL 归一封面地址：替换 {size}、补协议相对地址；
// 裸文件名（如 20231222....jpg）不是可加载 URL，返回空让
// 调用方换下一个字段/前端显占位，不再产出破图地址
// （2026-12-13 captain 截图播放栏封面破图）。
func coverURL(raw string) string {
	cover := strings.Replace(strings.TrimSpace(raw), "{size}", "240", 1)
	if strings.HasPrefix(cover, "//") {
		cover = "https:" + cover
	}
	if !strings.HasPrefix(cover, "http://") && !strings.HasPrefix(cover, "https://") {
		return ""
	}
	return cover
}

// firstCoverURL 按字段优先序取第一个合法封面 URL：
// cover 可能是裸文件名、sizable_cover 才是完整地址，
// 只取第一个非空字段会把裸文件名当封面产出破图。
func firstCoverURL(item map[string]any, keys ...string) string {
	for _, key := range keys {
		if cover := coverURL(mapString(item, key)); cover != "" {
			return cover
		}
	}
	return ""
}

// ---- 基础请求 ----

func (c *kugouClient) getSearchJSON(ctx context.Context, apiURL, ua string, withCookie bool) (map[string]any, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", ua)
	if withCookie {
		if ck := c.Cookie(); ck != "" {
			req.Header.Set("Cookie", ck)
		}
	}
	if !withCookie {
		// 带 Cookie 搜索不发随机 IP 头（kugou_auth.go）。
		ip := randomChinaIP()
		req.Header.Set("X-Forwarded-For", ip)
		req.Header.Set("X-Real-IP", ip)
	}
	resp, err := searchHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, fmt.Errorf("搜索返回解析失败: %w", err)
	}
	return raw, nil
}

// signedGatewayJSON 调 gateway.kugou.com 的 Android 签名接口
// （KuGouMusicApi 的 encryptType:'android'）：默认参数
// dfid/mid/uuid/appid/clientver/clienttime（+token/userid），
// signature 用 lite 盐（与 /v5/url 同一套，signKugouAndroidParams）。
// POST 时 data 是 JSON 请求体字符串并拼进签名。
func (c *kugouClient) signedGatewayJSON(ctx context.Context, method, path string, params map[string]string, data map[string]any, router string) (map[string]any, error) {
	return c.signedGatewayJSONOpts(ctx, method, path, params, data, router, true)
}

// signedGatewayJSONRaw 是无默认参数变体：query 只带调用方给的
// params（签名照算），正文自带 appid/clientver/key 的接口
// （相似歌曲/私人 FM 一类）真机若因 query 默认参数被拒，
// 切到这个变体即可。请求头与 Cookie 与默认版一致。
func (c *kugouClient) signedGatewayJSONRaw(ctx context.Context, method, path string, params map[string]string, data map[string]any, router string) (map[string]any, error) {
	return c.signedGatewayJSONOpts(ctx, method, path, params, data, router, false)
}

func (c *kugouClient) signedGatewayJSONOpts(ctx context.Context, method, path string, params map[string]string, data map[string]any, router string, withDefaults bool) (map[string]any, error) {
	fields := parseCookieFields(c.Cookie())
	dfid := firstNonEmptyStr(fields["dfid"], "-")
	mid := firstNonEmptyStr(fields["KUGOU_API_MID"], "-")
	clienttime := strconv.FormatInt(time.Now().Unix(), 10)
	all := map[string]string{}
	if withDefaults {
		all = map[string]string{
			"dfid": dfid, "mid": mid, "uuid": "-",
			"appid": kugouLiteAppID, "clientver": kugouLiteVer,
			"clienttime": clienttime,
		}
		if token := strings.TrimSpace(fields["token"]); token != "" {
			all["token"] = token
		}
		if uid := strings.TrimSpace(fields["userid"]); uid != "" && uid != "0" {
			all["userid"] = uid
		}
	}
	for k, v := range params {
		all[k] = v
	}
	var bodyStr string
	var bodyReader io.Reader
	if data != nil {
		b, err := json.Marshal(data)
		if err != nil {
			return nil, err
		}
		bodyStr = string(b)
		bodyReader = bytes.NewReader(b)
	}
	apiURL := buildKugouAndroidURL(gatewayBase+path, all, bodyStr)
	req, err := http.NewRequestWithContext(ctx, method, apiURL, bodyReader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", gatewayUA)
	if router != "" {
		req.Header.Set("x-router", router)
	}
	req.Header.Set("dfid", dfid)
	req.Header.Set("clienttime", clienttime)
	req.Header.Set("mid", mid)
	req.Header.Set("kg-rc", "1")
	req.Header.Set("kg-thash", "5d816a0")
	req.Header.Set("kg-rec", "1")
	req.Header.Set("kg-rf", "B9EDA08A64250DEFFBCADDEE00F8F25F")
	req.Header.Set("kg-tid", "36")
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if ck := c.Cookie(); ck != "" {
		req.Header.Set("Cookie", ck)
	}
	// gateway 签名接口带 token，不发随机 IP 头（kugou_auth.go）。
	resp, err := searchHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		// 之前只看 error_code：HTTP 4xx/5xx 且正文不是标准
		// 错误 JSON 时会被当成功返回，上层拿到空列表还以为
		// 是真没数据。明确报错，调用方才能走回退/提示。
		snippet := strings.TrimSpace(string(body))
		if len(snippet) > 200 {
			snippet = snippet[:200]
		}
		return nil, fmt.Errorf("酷狗接口 %s HTTP %d: %s", path, resp.StatusCode, snippet)
	}
	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, fmt.Errorf("酷狗接口 %s 返回解析失败: %w", path, err)
	}
	if code := mapInt(raw, "error_code", "errcode"); code != 0 {
		msg := mapString(raw, "error_msg", "error", "msg", "message")
		return nil, fmt.Errorf("酷狗接口 %s 报错 error_code=%d %s", path, code, msg)
	}
	return raw, nil
}

// ---- 歌曲搜索（照 music-lib song.go，只改 page/pagesize） ----

func parseSearchSong(item map[string]any, isVip bool) (model.Song, bool) {
	trans := asMap(item["trans_param"])
	fileHash := mapString(item, "FileHash", "file_hash", "hash")
	sqHash := mapString(item, "SQFileHash", "sq_hash", "sqhash")
	hqHash := mapString(item, "HQFileHash", "hq_hash", "320hash")
	resHash := mapString(item, "ResFileHash", "res_hash")
	ogg320 := mapString(trans, "ogg_320_hash")
	ogg128 := mapString(trans, "ogg_128_hash")
	privilege := mapInt(item, "Privilege", "privilege")
	finalHash := fileHash
	if privilege != 10 && isVip && sqHash != "" {
		finalHash = sqHash
	}
	if finalHash == "" {
		finalHash = firstNonEmptyStr(sqHash, hqHash, resHash, ogg320, fileHash, ogg128)
	}
	if finalHash == "" {
		return model.Song{}, false
	}
	size := mapInt64(item, "FileSize", "filesize")
	switch finalHash {
	case sqHash:
		if n := mapInt64(item, "SQFileSize", "sqfilesize"); n > 0 {
			size = n
		}
	case hqHash:
		if n := mapInt64(item, "HQFileSize", "320filesize"); n > 0 {
			size = n
		}
	case resHash:
		if n := mapInt64(item, "ResFileSize"); n > 0 {
			size = n
		}
	case ogg320:
		if n := mapInt64(trans, "ogg_320_filesize"); n > 0 {
			size = n
		}
	case ogg128:
		if n := mapInt64(trans, "ogg_128_filesize"); n > 0 {
			size = n
		}
	}
	duration := mapInt(item, "Duration", "duration")
	bitrate := 0
	if duration > 0 && size > 0 {
		bitrate = int(size * 8 / 1000 / int64(duration))
	}
	albumID := mapString(item, "AlbumID", "album_id", "albumid")
	extra := map[string]string{
		"hash":           finalHash,
		"ogg_320_hash":   ogg320,
		"ogg_128_hash":   ogg128,
		"sq_hash":        sqHash,
		"file_hash":      fileHash,
		"res_hash":       resHash,
		"mv_hash":        mapString(item, "MvHash", "mv_hash"),
		"hq_hash":        hqHash,
		"audio_id":       mapString(item, "Audioid", "audio_id", "audioid"),
		"album_audio_id": firstNonEmptyStr(mapString(item, "MixSongID", "mixsongid"), mapString(item, "ID", "id")),
		"album_id":       albumID,
		"privilege":      strconv.Itoa(privilege),
	}
	if artistID := mapString(item, "SingerID", "SingerId", "singerid", "author_id", "AuthorID"); artistID != "" && artistID != "0" {
		extra["artist_id"] = artistID
	}
	// 原唱标识（captain 2026-12-28：搜索搜歌曲时标是原唱的）：
	// 酷狗搜索返回 IsOriginal=1 表示原唱版，透传给前端标「原唱」；
	// 翻唱/无此字段不标，不猜。
	if mapInt(item, "IsOriginal", "is_original", "isoriginal") == 1 {
		extra["is_original"] = "1"
	}
	return model.Song{
		Source:   "kugou",
		ID:       finalHash,
		Name:     cleanSearchText(mapString(item, "SongName", "songname", "name", "audio_name")),
		Artist:   cleanSearchText(mapString(item, "SingerName", "singername", "author_name", "artist")),
		Album:    cleanSearchText(mapString(item, "AlbumName", "albumname", "album_name", "album")),
		AlbumID:  albumID,
		Duration: duration,
		Size:     size,
		Bitrate:  bitrate,
		Cover:    firstCoverURL(item, "sizable_cover", "Image", "image", "imgurl", "cover"),
		Link:     fmt.Sprintf("https://www.kugou.com/song/#hash=%s", finalHash),
		Extra:    extra,
	}, true
}

func (c *kugouClient) SearchSongsPage(ctx context.Context, keyword string, page, pageSize int) (searchPage[model.Song], error) {
	page, pageSize = normalizePage(page, pageSize)
	params := url.Values{}
	params.Set("keyword", keyword)
	params.Set("platform", "WebFilter")
	params.Set("format", "json")
	params.Set("page", strconv.Itoa(page))
	params.Set("pagesize", strconv.Itoa(pageSize))
	params.Set("userid", "-1")
	params.Set("clientver", "")
	params.Set("tag", "em")
	params.Set("filter", "2")
	params.Set("iscorrection", "1")
	params.Set("privilege_filter", "0")
	params.Set("_", strconv.FormatInt(time.Now().UnixMilli(), 10))
	apiURL := songSearchBase + "?" + params.Encode()

	// 与库一致：带 Cookie 空结果时不带 Cookie 再试；共享出口偶发
	// 空列表，首页空结果重试（翻页空结果多半是真到尾，不重试）。
	var raw map[string]any
	var lastErr error
	attempts := 1
	if page == 1 {
		attempts = 3
	}
	for attempt := 0; attempt < attempts; attempt++ {
		raw, lastErr = c.getSearchJSON(ctx, apiURL, searchAndroidUA, true)
		if lastErr == nil && len(findList(raw, "lists", "list", "info")) == 0 && strings.TrimSpace(c.Cookie()) != "" {
			if retry, err := c.getSearchJSON(ctx, apiURL, searchAndroidUA, false); err == nil &&
				len(findList(retry, "lists", "list", "info")) > 0 {
				raw = retry
			}
		}
		if lastErr == nil && (len(findList(raw, "lists", "list", "info")) > 0 || page > 1) {
			break
		}
		if attempt < attempts-1 {
			time.Sleep(800 * time.Millisecond)
		}
	}
	if raw == nil {
		return searchPage[model.Song]{}, lastErr
	}
	isVip, _ := c.IsVIP()
	songs := []model.Song{}
	for _, item := range findList(raw, "lists", "list", "info") {
		if song, ok := parseSearchSong(item, isVip); ok {
			songs = append(songs, song)
		}
	}
	total := totalFrom(raw)
	return searchPage[model.Song]{
		Items: songs, Total: total, Page: page, PageSize: pageSize,
		HasMore: hasMore(page, pageSize, total, len(songs)),
	}, nil
}

// ---- 歌单 / 专辑搜索（照 music-lib，只改 page/pagesize） ----

func (c *kugouClient) SearchPlaylistsPage(ctx context.Context, keyword string, page, pageSize int) (searchPage[model.Playlist], error) {
	page, pageSize = normalizePage(page, pageSize)
	params := url.Values{}
	params.Set("keyword", keyword)
	params.Set("platform", "WebFilter")
	params.Set("format", "json")
	params.Set("page", strconv.Itoa(page))
	params.Set("pagesize", strconv.Itoa(pageSize))
	params.Set("filter", "0")
	raw, err := c.getSearchJSON(ctx, playlistSearchBase+"?"+params.Encode(), searchMobileUA, true)
	if err != nil {
		return searchPage[model.Playlist]{}, err
	}
	playlists := []model.Playlist{}
	for _, item := range findList(raw, "info", "list", "lists") {
		id := mapString(item, "specialid", "special_id", "id")
		if id == "" || id == "0" {
			continue
		}
		playlists = append(playlists, model.Playlist{
			Source:      "kugou",
			ID:          id,
			Name:        cleanSearchText(mapString(item, "specialname", "name")),
			Cover:       firstCoverURL(item, "sizable_cover", "imgurl", "image", "cover"),
			TrackCount:  mapInt(item, "songcount", "song_count", "count"),
			PlayCount:   mapInt(item, "playcount", "play_count"),
			Creator:     cleanSearchText(mapString(item, "nickname", "username", "creator")),
			Description: cleanSearchText(mapString(item, "intro", "description")),
			Link:        fmt.Sprintf("https://www.kugou.com/yy/special/single/%s.html", id),
		})
	}
	total := totalFrom(raw)
	return searchPage[model.Playlist]{
		Items: playlists, Total: total, Page: page, PageSize: pageSize,
		HasMore: hasMore(page, pageSize, total, len(playlists)),
	}, nil
}

func (c *kugouClient) SearchAlbumsPage(ctx context.Context, keyword string, page, pageSize int) (searchPage[model.Playlist], error) {
	page, pageSize = normalizePage(page, pageSize)
	params := url.Values{}
	params.Set("keyword", keyword)
	params.Set("format", "json")
	params.Set("page", strconv.Itoa(page))
	params.Set("pagesize", strconv.Itoa(pageSize))
	raw, err := c.getSearchJSON(ctx, albumSearchBase+"?"+params.Encode(), searchMobileUA, true)
	if err != nil {
		return searchPage[model.Playlist]{}, err
	}
	if code := mapInt(raw, "errcode", "error_code"); code != 0 {
		return searchPage[model.Playlist]{}, fmt.Errorf("酷狗专辑搜索报错 errcode=%d %s", code, mapString(raw, "error"))
	}
	albums := []model.Playlist{}
	for _, item := range findList(raw, "info", "list", "lists") {
		id := mapString(item, "albumid", "album_id", "id")
		if id == "" || id == "0" {
			continue
		}
		albums = append(albums, model.Playlist{
			Source:      "kugou",
			ID:          id,
			Name:        cleanSearchText(mapString(item, "albumname", "album_name", "name")),
			Cover:       firstCoverURL(item, "sizable_cover", "imgurl", "image", "cover"),
			TrackCount:  mapInt(item, "songcount", "song_count", "count"),
			Creator:     cleanSearchText(mapString(item, "singername", "author_name", "creator")),
			Description: cleanSearchText(mapString(item, "intro", "description")),
			Link:        fmt.Sprintf("https://www.kugou.com/album/%s.html", id),
			Extra: map[string]string{
				"type":         "album",
				"album_id":     id,
				"publish_time": mapString(item, "publishtime", "publish_time"),
			},
		})
	}
	total := totalFrom(raw)
	return searchPage[model.Playlist]{
		Items: albums, Total: total, Page: page, PageSize: pageSize,
		HasMore: hasMore(page, pageSize, total, len(albums)),
	}, nil
}

// ---- 歌手搜索（KuGouMusicApi search type=author） ----

func parseArtist(item map[string]any) (artistInfo, bool) {
	// 实测 /v1/search/author 返回 PascalCase：AuthorId/AuthorName/
	// Avatar/AudioCount/AlbumCount/FansNum，旧别名表没有，整表被滤空。
	id := mapString(item, "author_id", "AuthorId", "singerid", "singer_id", "AuthorID", "id")
	name := cleanSearchText(mapString(item, "author_name", "AuthorName", "singername", "singer_name", "name"))
	if id == "" || id == "0" || name == "" {
		return artistInfo{}, false
	}
	return artistInfo{
		ID:   id,
		Name: name,
		// 歌手详情（/kmr/v3/author）照片字段是 sizable_avatar
		// （singerimg.kugou.com/.../{size}/...jpg），旧别名表没有，
		// 歌手页一直只剩 ♪ 占位；搜索接口是 Avatar。
		Cover:       coverURL(mapString(item, "sizable_avatar", "imgurl", "Avatar", "avatar", "image", "cover", "author_avatar", "singerimg")),
		SongCount:   mapInt(item, "songcount", "AudioCount", "song_count", "audio_count", "count"),
		AlbumCount:  mapInt(item, "albumcount", "AlbumCount", "album_count"),
		FansCount:   mapInt64(item, "fanscount", "fansnums", "FansNum", "fans_count", "fans"),
		Description: cleanSearchText(mapString(item, "intro", "description", "desc")),
	}, true
}

func (c *kugouClient) SearchArtistsPage(ctx context.Context, keyword string, page, pageSize int) (searchPage[artistInfo], error) {
	page, pageSize = normalizePage(page, pageSize)
	raw, err := c.signedGatewayJSON(ctx, http.MethodGet, "/v1/search/author", map[string]string{
		"albumhide":    "0",
		"iscorrection": "1",
		"keyword":      keyword,
		"nocollect":    "0",
		"page":         strconv.Itoa(page),
		"pagesize":     strconv.Itoa(pageSize),
		"platform":     "AndroidFilter",
	}, nil, "complexsearch.kugou.com")
	if err != nil {
		return searchPage[artistInfo]{}, err
	}
	artists := []artistInfo{}
	for _, item := range findList(raw, "lists", "list", "info", "authors", "singers") {
		if a, ok := parseArtist(item); ok {
			artists = append(artists, a)
		}
	}
	total := totalFrom(raw)
	return searchPage[artistInfo]{
		Items: artists, Total: total, Page: page, PageSize: pageSize,
		HasMore: hasMore(page, pageSize, total, len(artists)),
	}, nil
}
