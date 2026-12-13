package main

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/guohuiyuan/music-lib/model"
)

// 歌手页：music-lib 没有歌手接口，用 KuGouMusicApi 的三个端点
// （artist_detail / artist_audios_new / artist_albums），Android
// 签名走 signedGatewayJSON。响应嵌套层级没在真登录态实测过，
// 解析按常见字段名 + 递归找列表兜底，待真机验证后收紧。

type artistPage struct {
	Artist artistInfo
	Songs  []model.Song
	Albums []model.Playlist
	Errors []string
}

func authorIDValue(id string) any {
	if n, err := strconv.ParseInt(strings.TrimSpace(id), 10, 64); err == nil {
		return n
	}
	return id
}

// flattenItem 把嵌套的 audio_info/song_info 等子对象字段并到顶层
// （顶层已有字段优先），歌手歌曲接口常见这种包法。
func flattenItem(item map[string]any) map[string]any {
	out := map[string]any{}
	for _, key := range []string{"audio_info", "song_info", "audio", "song", "info", "base"} {
		for k, v := range asMap(item[key]) {
			out[k] = v
		}
	}
	for k, v := range item {
		out[k] = v
	}
	return out
}

// parseArtistSong 解析歌手页/推荐类接口的歌曲行。各接口字段
// 口径不一，别名表覆盖：每日推荐的 hash_320/sqhash/singerinfo/
// sizable_cover/毫秒 duration，私人 FM 的 songid，歌手页的
// trans_param 分档 hash。分档 hash 全部进 Extra，取链靠它选档。
func parseArtistSong(rawItem map[string]any, artistName string) (model.Song, bool) {
	item := flattenItem(rawItem)
	trans := asMap(item["trans_param"])
	hash := firstNonEmptyStr(
		mapString(item, "hash", "file_hash", "FileHash", "audio_hash", "hash_128"),
		mapString(trans, "ogg_320_hash"),
	)
	if !isValidHash(hash) {
		// 分档 hash 兜底：任一有效 hash 都能取链。
		for _, h := range []string{
			mapString(item, "sq_hash", "SQFileHash", "sqhash"),
			mapString(item, "hq_hash", "HQFileHash", "hash_320"),
			mapString(trans, "ogg_128_hash"),
		} {
			if isValidHash(h) {
				hash = h
				break
			}
		}
	}
	if !isValidHash(hash) {
		return model.Song{}, false
	}
	name := cleanSearchText(mapString(item, "audio_name", "songname", "SongName", "name", "song_name"))
	if name == "" {
		return model.Song{}, false
	}
	artist := cleanSearchText(mapString(item, "author_name", "singername", "SingerName", "singer_name", "artist"))
	artistID := mapString(item, "singerid", "SingerID", "author_id", "AuthorId")
	if artist == "" {
		// authors / singerinfo 数组：[{author_name|name, id}, ...]
		names := []string{}
		for _, key := range []string{"authors", "singerinfo", "singer_info"} {
			for _, a := range asList(item[key]) {
				if n := cleanSearchText(mapString(a, "author_name", "name", "singername")); n != "" {
					names = append(names, n)
				}
				if artistID == "" {
					artistID = mapString(a, "id", "author_id", "singerid")
				}
			}
			if len(names) > 0 {
				break
			}
		}
		artist = strings.Join(names, "、")
	}
	if artist == "" {
		artist = artistName
	}
	albumID := mapString(item, "album_id", "albumid", "AlbumID")
	duration := mapInt(item, "timelen", "timelength", "duration", "Duration", "time_length", "duration_ms", "length")
	if duration > 3600 { // 毫秒口径（每日推荐/FM 常见）
		duration /= 1000
	}
	songID := mapString(item, "songid", "song_id")
	extra := map[string]string{
		"hash":           hash,
		"ogg_320_hash":   mapString(trans, "ogg_320_hash"),
		"ogg_128_hash":   mapString(trans, "ogg_128_hash"),
		"sq_hash":        mapString(item, "sq_hash", "SQFileHash", "sqhash"),
		"hq_hash":        mapString(item, "hq_hash", "HQFileHash", "hash_320"),
		"file_hash":      firstNonEmptyStr(mapString(item, "file_hash", "FileHash"), mapString(item, "hash")),
		"audio_id":       mapString(item, "audio_id", "audioid", "Audioid"),
		"album_audio_id": firstNonEmptyStr(mapString(item, "album_audio_id"), mapString(item, "mixsongid", "MixSongID")),
		"album_id":       albumID,
		"privilege":      mapString(item, "privilege", "Privilege"),
		// 私人 FM 反馈（play/garbage）要回传 songid，存 Extra。
		"songid": songID,
	}
	if extra["album_audio_id"] == "" {
		extra["album_audio_id"] = firstNonEmptyStr(extra["audio_id"], songID)
	}
	if artistID != "" && artistID != "0" {
		extra["artist_id"] = artistID
	}
	// sizable_cover 完整地址优先，cover 可能是裸文件名；
	// firstCoverURL 跳过不合法字段继续找，不产出破图地址。
	cover := firstCoverURL(item, "sizable_cover", "imgurl", "image", "Image", "album_img", "cover_url", "union_cover", "cover")
	if cover == "" {
		// 歌手歌曲接口封面在 album_info.cover（完整地址带 {size}）。
		cover = firstCoverURL(asMap(item["album_info"]), "sizable_cover", "cover", "imgurl")
	}
	if cover == "" {
		cover = coverURL(mapString(trans, "union_cover"))
	}
	return model.Song{
		Source:   "kugou",
		ID:       hash,
		Name:     name,
		Artist:   artist,
		Album:    cleanSearchText(mapString(item, "album_name", "albumname", "AlbumName", "album")),
		AlbumID:  albumID,
		Duration: duration,
		Cover:    coverURL(cover),
		Link:     fmt.Sprintf("https://www.kugou.com/song/#hash=%s", hash),
		Extra:    extra,
	}, true
}

func parseArtistAlbum(rawItem map[string]any, artistName string) (model.Playlist, bool) {
	item := flattenItem(rawItem)
	id := mapString(item, "album_id", "albumid", "id")
	name := cleanSearchText(mapString(item, "album_name", "albumname", "name"))
	if id == "" || id == "0" || name == "" {
		return model.Playlist{}, false
	}
	creator := cleanSearchText(mapString(item, "author_name", "singername", "creator"))
	if creator == "" {
		creator = artistName
	}
	return model.Playlist{
		Source: "kugou",
		ID:     id,
		Name:   name,
		// 歌手专辑接口 cover 是裸文件名（20250630....jpg），
		// sizable_cover 才是完整地址，必须排在 cover 前面，
		// 否则专辑卡全是破图/占位。
		Cover:       coverURL(mapString(item, "sizable_cover", "imgurl", "image", "album_img", "cover")),
		TrackCount:  mapInt(item, "songcount", "song_count", "audio_count", "count"),
		Creator:     creator,
		Description: cleanSearchText(mapString(item, "intro", "description")),
		Link:        fmt.Sprintf("https://www.kugou.com/album/%s.html", id),
		Extra: map[string]string{
			"type":         "album",
			"album_id":     id,
			"publish_time": mapString(item, "publishtime", "publish_time", "publish_date"),
		},
	}, true
}

// findArtistDetail 在详情响应里递归找带歌手名的对象。
func findArtistDetail(raw map[string]any, fallbackID, fallbackName string) artistInfo {
	best := artistInfo{ID: fallbackID, Name: fallbackName}
	var walk func(v any)
	walk = func(v any) {
		switch t := v.(type) {
		case map[string]any:
			if a, ok := parseArtist(t); ok && (best.Cover == "" || a.ID == fallbackID) {
				if a.ID == fallbackID || best.Name == fallbackName {
					best = a
				}
			}
			// 只有名字没有 id 的对象也收（详情常把 id 放在外层）。
			if name := cleanSearchText(mapString(t, "author_name", "singername", "name")); name != "" && best.Cover == "" {
				if cover := coverURL(mapString(t, "sizable_avatar", "imgurl", "avatar", "image", "cover", "author_avatar")); cover != "" {
					best.Name = name
					best.Cover = cover
					best.Description = cleanSearchText(mapString(t, "intro", "description", "desc"))
					best.SongCount = mapInt(t, "songcount", "song_count", "audio_count")
					best.AlbumCount = mapInt(t, "albumcount", "album_count")
					best.FansCount = mapInt64(t, "fanscount", "fansnums", "fans_count", "fans")
				}
			}
			for _, item := range t {
				walk(item)
			}
		case []any:
			for _, item := range t {
				walk(item)
			}
		}
	}
	walk(raw)
	if best.ID == "" {
		best.ID = fallbackID
	}
	if best.Name == "" {
		best.Name = fallbackName
	}
	return best
}

func (c *kugouClient) ArtistPage(ctx context.Context, id, name string) (artistPage, error) {
	page := artistPage{
		Artist: artistInfo{ID: id, Name: name},
		Songs:  []model.Song{},
		Albums: []model.Playlist{},
	}
	var wg sync.WaitGroup
	var detailRaw, songsRaw, albumsRaw map[string]any
	var detailErr, songsErr, albumsErr error
	wg.Add(3)
	go func() {
		defer wg.Done()
		detailRaw, detailErr = c.signedGatewayJSON(ctx, http.MethodPost, "/kmr/v3/author",
			nil, map[string]any{"author_id": authorIDValue(id)}, "openapi.kugou.com")
	}()
	go func() {
		defer wg.Done()
		songsRaw, songsErr = c.signedGatewayJSON(ctx, http.MethodGet, "/openapi/kmr/v2/audio_group/author",
			map[string]string{
				"author_id": id, "area_code": "all", "sort": "1",
				"page": "1", "pagesize": "50", "replace_api_version": "1",
				"mvdata_need": "1", "show_audio_honor": "1",
				"show_audio_tag": "1", "replace_need": "1",
			}, nil, "")
	}()
	go func() {
		defer wg.Done()
		albumsRaw, albumsErr = c.signedGatewayJSON(ctx, http.MethodPost, "/kmr/v1/author/albums",
			nil, map[string]any{
				"author_id": authorIDValue(id), "pagesize": 30, "page": 1,
				"sort": 3, "category": 1, "area_code": "all",
			}, "openapi.kugou.com")
	}()
	wg.Wait()

	if detailErr != nil {
		page.Errors = append(page.Errors, "歌手详情: "+detailErr.Error())
	} else {
		page.Artist = findArtistDetail(detailRaw, id, name)
	}
	if songsErr != nil {
		page.Errors = append(page.Errors, "歌手歌曲: "+songsErr.Error())
	} else {
		for _, item := range findList(songsRaw, "list", "lists", "info", "audios", "songs") {
			if song, ok := parseArtistSong(item, page.Artist.Name); ok {
				page.Songs = append(page.Songs, song)
			}
		}
		if len(page.Songs) == 0 {
			page.Errors = append(page.Errors, "歌手歌曲: 接口没返回可播放的歌曲（字段可能对不上，待真机核对）")
		}
	}
	if albumsErr != nil {
		page.Errors = append(page.Errors, "歌手专辑: "+albumsErr.Error())
	} else {
		for _, item := range findList(albumsRaw, "list", "lists", "info", "albums") {
			if album, ok := parseArtistAlbum(item, page.Artist.Name); ok {
				page.Albums = append(page.Albums, album)
			}
		}
	}
	// 歌手照片兜底：详情没给 sizable_avatar 时，先看歌曲行
	// authors 里的头像，再按名字搜歌手（搜索接口 Avatar 可靠，
	// 实测 G.E.M.邓紫棋 singerimg 完整地址）。只补照片/粉丝，
	// 不覆盖详情已拿到的简介等字段；兜底失败不报错、留占位。
	if page.Artist.Cover == "" && songsErr == nil {
		for _, item := range findList(songsRaw, "list", "lists", "info", "audios", "songs") {
			for _, a := range asList(flattenItem(item)["authors"]) {
				if cover := coverURL(mapString(a, "sizable_avatar", "avatar", "imgurl", "image")); cover != "" {
					page.Artist.Cover = cover
					break
				}
			}
			if page.Artist.Cover != "" {
				break
			}
		}
	}
	if page.Artist.Cover == "" && page.Artist.Name != "" {
		if res, err := c.SearchArtistsPage(ctx, page.Artist.Name, 1, 20); err == nil {
			for _, a := range res.Items {
				if a.Cover != "" && (a.ID == page.Artist.ID || a.Name == page.Artist.Name) {
					page.Artist.Cover = a.Cover
					if page.Artist.FansCount == 0 {
						page.Artist.FansCount = a.FansCount
					}
					break
				}
			}
		}
	}
	if detailErr != nil && songsErr != nil && albumsErr != nil {
		return page, fmt.Errorf("歌手页三路接口都失败: %s", strings.Join(page.Errors, "；"))
	}
	return page, nil
}
