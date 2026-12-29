package main

// QQ音乐/网易云歌词自写取词+转换（captain 2026-12-28 定：
// 《错季》第一句丢行只修酷狗不够，QQ和网易云也照酷狗的
// 做法本地修好等下批）。两家库版 GetLyrics 取词接口本身
// 没问题，问题在最后都走 music-lib ConvertVerbatimLRC：
// 同开始时间的行全映射成第一行，推广/名单行与第一句同
// 起点时第一句被吞（酷狗实证见 kugou_lyric.go 文件头）。
// 这里接口与库相同（网易 weapi/song/lyric、QQ musicu
// GetPlayLyricInfo），解码仍用库的 ParseYRC/ParseLRC/
// DecryptQRCHex/ParseQRC，转换改走自写 convertVerbatimLRC，
// 原文逐行原样输出、同起点行一行不丢。带登录 Cookie
// 不加随机 IP 头（与自写搜索同口径，随机 IP 招风控）。

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/lyrics"
	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/netease"
	"github.com/guohuiyuan/music-lib/qq"
)

// 歌词接口地址，变量形式只为测试能指向本地 httptest 服务器；
// 生产值就是库用的地址。
var neteaseLyricURL = "https://music.163.com/weapi/song/lyric"
var qqLyricURL = "https://u.y.qq.com/cgi-bin/musicu.fcg"
var qqLyricDetailURL = "https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg"

var lyricHTTPClient = &http.Client{Timeout: 10 * time.Second}

const lyricBrowserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"

// lyricPost 发一个歌词接口 POST：整串 Cookie（有才带）、
// 不加随机 IP 头，非 200 如实报错。
func lyricPost(apiURL string, body io.Reader, cookie string, headers map[string]string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodPost, apiURL, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", lyricBrowserUA)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	resp, err := lyricHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("http post failed: status %d", resp.StatusCode)
	}
	return raw, nil
}

// neteaseGetLyrics 取网易云歌词。接口与 music-lib 相同：
// weapi/song/lyric 要 yrc 逐字（优先）/lrc/tlyric/romalrc，
// 转换走自写 convertVerbatimLRC 不丢同起点行。
func neteaseGetLyrics(cookie string, s *model.Song) (string, error) {
	if s.Source != "netease" {
		return "", errors.New("source mismatch")
	}
	songID := s.ID
	if s.Extra != nil && s.Extra["song_id"] != "" {
		songID = s.Extra["song_id"]
	}
	reqJSON, _ := json.Marshal(map[string]interface{}{
		"csrf_token": "",
		"id":         songID,
		"lv":         -1,
		"tv":         -1,
		"rv":         -1,
		"yv":         -1,
	})
	params, encSecKey := netease.EncryptWeApi(string(reqJSON))
	form := url.Values{}
	form.Set("params", params)
	form.Set("encSecKey", encSecKey)
	body, err := lyricPost(neteaseLyricURL, strings.NewReader(form.Encode()), cookie, map[string]string{
		"Referer":      netease.Referer,
		"Content-Type": "application/x-www-form-urlencoded",
	})
	if err != nil {
		return "", err
	}
	var resp struct {
		Code int `json:"code"`
		Lrc  struct {
			Lyric string `json:"lyric"`
		} `json:"lrc"`
		Yrc struct {
			Lyric string `json:"lyric"`
		} `json:"yrc"`
		TLyric struct {
			Lyric string `json:"lyric"`
		} `json:"tlyric"`
		RomaLrc struct {
			Lyric string `json:"lyric"`
		} `json:"romalrc"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return "", fmt.Errorf("json parse error: %w", err)
	}
	if resp.Code != 200 {
		return "", fmt.Errorf("netease api error code: %d", resp.Code)
	}
	tags := map[string]string{"ti": s.Name, "ar": s.Artist, "al": s.Album}
	data := lyrics.MultiData{}
	if strings.TrimSpace(resp.Yrc.Lyric) != "" {
		data["orig"] = lyrics.ParseYRC(resp.Yrc.Lyric)
	} else if strings.TrimSpace(resp.Lrc.Lyric) != "" {
		lrcTags, lrcData := lyrics.ParseLRC(resp.Lrc.Lyric)
		for k, v := range lrcTags {
			if strings.TrimSpace(tags[k]) == "" {
				tags[k] = v
			}
		}
		data["orig"] = lrcData
	}
	if strings.TrimSpace(resp.TLyric.Lyric) != "" {
		_, data["ts"] = lyrics.ParseLRC(resp.TLyric.Lyric)
	}
	if strings.TrimSpace(resp.RomaLrc.Lyric) != "" {
		_, data["roma"] = lyrics.ParseLRC(resp.RomaLrc.Lyric)
	}
	if len(data["orig"]) == 0 {
		return "", errors.New("lyric is empty or not found")
	}
	return convertVerbatimLRC(tags, data), nil
}

// qqLyricSongDetail 按 songmid 查数字 song_id 与元信息
// （接口与库 fetchSongDetail 相同），QQ 歌词接口只要数字 id，
// 搜索/歌单来的歌 Extra 里不一定带。
func qqLyricSongDetail(cookie, songMID string) (*model.Song, error) {
	params := url.Values{}
	params.Set("songmid", songMID)
	params.Set("format", "json")
	req, err := http.NewRequest(http.MethodGet, qqLyricDetailURL+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", qq.UserAgent)
	req.Header.Set("Referer", qq.SearchReferer)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	resp, err := lyricHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("http request failed: status %d", resp.StatusCode)
	}
	var detail struct {
		Data []struct {
			ID    int64  `json:"id"`
			Name  string `json:"name"`
			Mid   string `json:"mid"`
			Album struct {
				Name string `json:"name"`
			} `json:"album"`
			Singer []struct {
				Name string `json:"name"`
			} `json:"singer"`
			Interval int `json:"interval"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &detail); err != nil {
		return nil, fmt.Errorf("qq detail json parse error: %w", err)
	}
	if len(detail.Data) == 0 {
		return nil, errors.New("song detail not found")
	}
	item := detail.Data[0]
	var artistNames []string
	for _, singer := range item.Singer {
		artistNames = append(artistNames, singer.Name)
	}
	return &model.Song{
		Source:   "qq",
		ID:       item.Mid,
		Name:     item.Name,
		Artist:   strings.Join(artistNames, "、"),
		Album:    item.Album.Name,
		Duration: item.Interval,
		Extra: map[string]string{
			"songmid": item.Mid,
			"song_id": strconv.FormatInt(item.ID, 10),
		},
	}, nil
}

// qqGetLyrics 取 QQ 音乐歌词。接口与 music-lib 相同：musicu
// GetPlayLyricInfo 要 qrc 逐字原文/翻译/罗马音，逐轨解密
// 解析，转换走自写 convertVerbatimLRC 不丢同起点行。
func qqGetLyrics(cookie string, s *model.Song) (string, error) {
	if s.Source != "qq" {
		return "", errors.New("source mismatch")
	}
	cp := *s
	songMID := cp.ID
	if cp.Extra != nil && cp.Extra["songmid"] != "" {
		songMID = cp.Extra["songmid"]
	}
	songID, _ := strconv.Atoi(cp.ID)
	if cp.Extra != nil && cp.Extra["song_id"] != "" {
		songID, _ = strconv.Atoi(cp.Extra["song_id"])
	}
	if songID == 0 {
		if parsed, err := qqLyricSongDetail(cookie, songMID); err == nil && parsed != nil {
			if parsed.Extra != nil && parsed.Extra["song_id"] != "" {
				songID, _ = strconv.Atoi(parsed.Extra["song_id"])
			}
			if cp.Name == "" {
				cp.Name = parsed.Name
			}
			if cp.Artist == "" {
				cp.Artist = parsed.Artist
			}
			if cp.Album == "" {
				cp.Album = parsed.Album
			}
			if cp.Duration == 0 {
				cp.Duration = parsed.Duration
			}
		}
	}
	if songID == 0 {
		return "", errors.New("qq song id not found")
	}
	reqData := map[string]interface{}{
		"comm": map[string]interface{}{
			"ct":          11,
			"cv":          "1003006",
			"v":           "1003006",
			"os_ver":      "15",
			"phonetype":   "24122RKC7C",
			"rom":         "Redmi/miro/miro:15/AE3A.240806.005/OS2.0.105.0.VOMCNXM:user/release-keys",
			"tmeAppID":    "qqmusiclight",
			"nettype":     "NETWORK_WIFI",
			"udid":        "0",
			"uid":         "0",
			"sid":         "",
			"loginUin":    "0",
			"platform":    "yqq.json",
			"needNewCode": 0,
		},
		"request": map[string]interface{}{
			"method": "GetPlayLyricInfo",
			"module": "music.musichallSong.PlayLyricInfo",
			"param": map[string]interface{}{
				"albumName":  base64.StdEncoding.EncodeToString([]byte(cp.Album)),
				"crypt":      1,
				"ct":         19,
				"cv":         2111,
				"interval":   cp.Duration,
				"lrc_t":      0,
				"qrc":        1,
				"qrc_t":      0,
				"roma":       1,
				"roma_t":     0,
				"singerName": base64.StdEncoding.EncodeToString([]byte(cp.Artist)),
				"songID":     songID,
				"songName":   base64.StdEncoding.EncodeToString([]byte(cp.Name)),
				"trans":      1,
				"trans_t":    0,
				"type":       0,
			},
		},
	}
	jsonData, _ := json.Marshal(reqData)
	body, err := lyricPost(qqLyricURL, bytes.NewReader(jsonData), cookie, map[string]string{
		"User-Agent":   qq.UserAgent,
		"Referer":      qq.LyricReferer,
		"Content-Type": "application/json",
	})
	if err != nil {
		return "", err
	}
	var resp struct {
		Code    int `json:"code"`
		Request struct {
			Code int `json:"code"`
			Data struct {
				Lyric string `json:"lyric"`
				Trans string `json:"trans"`
				Roma  string `json:"roma"`
			} `json:"data"`
		} `json:"request"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return "", fmt.Errorf("qq lyric json parse error: %w", err)
	}
	if resp.Code != 0 || resp.Request.Code != 0 {
		return "", fmt.Errorf("qq lyric api error code: %d/%d", resp.Code, resp.Request.Code)
	}
	if resp.Request.Data.Lyric == "" {
		return "", errors.New("lyric is empty or not found")
	}
	tags := map[string]string{"ti": cp.Name, "ar": cp.Artist, "al": cp.Album}
	return qqLyricTracksToText(tags, resp.Request.Data.Lyric, resp.Request.Data.Trans, resp.Request.Data.Roma)
}

// qqLyricTracksToText 解密 QQ 三轨 QRC 后转 verbatim LRC。
func qqLyricTracksToText(tags map[string]string, lyric, trans, roma string) (string, error) {
	decrypt := func(raw string) string {
		if strings.TrimSpace(raw) == "" {
			return ""
		}
		decrypted, err := lyrics.DecryptQRCHex(raw)
		if err != nil {
			return ""
		}
		return decrypted
	}
	return qqQrcTracksToText(tags, decrypt(lyric), decrypt(trans), decrypt(roma))
}

// qqQrcTracksToText 明文 QRC 三轨解析+自写转换（同起点行
// 不丢）；与解密分开只为离线能测同起点口径，解密走库
// DecryptQRCHex 不变。
func qqQrcTracksToText(tags map[string]string, origQRC, transQRC, romaQRC string) (string, error) {
	data := lyrics.MultiData{}
	for _, item := range []struct {
		key string
		raw string
	}{
		{"orig", origQRC},
		{"ts", transQRC},
		{"roma", romaQRC},
	} {
		if strings.TrimSpace(item.raw) == "" {
			continue
		}
		qrcTags, qrcData := lyrics.ParseQRC(item.raw)
		if item.key == "orig" {
			for k, v := range qrcTags {
				if strings.TrimSpace(tags[k]) == "" {
					tags[k] = v
				}
			}
		}
		data[item.key] = qrcData
	}
	if len(data["orig"]) == 0 {
		return "", errors.New("lyric is empty or qrc decrypt failed")
	}
	return convertVerbatimLRC(tags, data), nil
}
