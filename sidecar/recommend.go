package main

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 每日推荐 / 相似歌曲 / 私人 FM：music-lib 没有这三个接口，
// 按 KuGouMusicApi 的 everyday_recommend / ai_recommend /
// personal_fm 模块照抄端点、正文和 x-router，签名走
// signedGatewayJSON（encryptType:'android' 同款默认参数）。
// 本地没有登录 Cookie，这三个接口没法离线实测：解析层有
// 样本测试兜底，端点/正文是否被服务端接受待部署后真机验。

// signParamsKey 是 KuGouMusicApi util 的同名函数：
// MD5(appid + lite 盐 + clientver + clienttime)，
// clienttime 为毫秒（与正文里的 clienttime 同值）。
func signParamsKey(clienttimeMillis int64) string {
	return md5Hex(kugouLiteAppID + kugouLiteSign + kugouLiteVer +
		strconv.FormatInt(clienttimeMillis, 10))
}

// parseRecommendSongs 从推荐类响应里抽歌曲列表：
// findList 找列表（song_list/songs/list/... 优先，递归兜底），
// parseArtistSong 解析（含 hash_320/sqhash/singerinfo/
// sizable_cover/毫秒时长/songid 别名），按 hash 去重保序。
func parseRecommendSongs(raw map[string]any) []model.Song {
	songs := []model.Song{}
	seen := map[string]bool{}
	for _, item := range findList(raw, "song_list", "songlist", "songs", "list", "lists", "info", "audios", "items") {
		song, ok := parseArtistSong(item, "")
		if !ok || seen[song.ID] {
			continue
		}
		seen[song.ID] = true
		songs = append(songs, song)
	}
	return songs
}

// ---------- 每日推荐 ----------

// DailyRecommend 先试 everydayrec.service/v3 的 GET，
// 失败（报错或解析不出歌）再试 POST /everyday_song_recommend
// （x-router: everydayrec.service.kugou.com）。两路都失败
// 把两路错误一起报出来，真机排查时能分清是哪路挂的。
func (c *kugouClient) DailyRecommend(ctx context.Context) ([]model.Song, error) {
	raw, err := c.signedGatewayJSON(ctx, http.MethodGet,
		"/everydayrec.service/v3/everyday_song_recommend",
		map[string]string{"platform": "ios"}, nil, "")
	if err == nil {
		if songs := parseRecommendSongs(raw); len(songs) > 0 {
			return songs, nil
		}
		err = fmt.Errorf("接口返回了但解析不出歌曲（字段可能对不上）")
	}
	firstErr := err
	raw, err = c.signedGatewayJSON(ctx, http.MethodPost,
		"/everyday_song_recommend",
		map[string]string{"platform": "ios"}, nil,
		"everydayrec.service.kugou.com")
	if err == nil {
		if songs := parseRecommendSongs(raw); len(songs) > 0 {
			return songs, nil
		}
		err = fmt.Errorf("接口返回了但解析不出歌曲（字段可能对不上）")
	}
	return nil, fmt.Errorf("每日推荐两路都失败：v3 GET: %v；POST 回退: %v", firstErr, err)
}

func (s *server) handleDailyRecommend(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 GET")
		return
	}
	ctx := r.Context()
	songs, err := withTimeout(45*time.Second, func() ([]model.Song, error) {
		return s.kg.DailyRecommend(ctx)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs})
}

// ---------- 相似歌曲 ----------

// buildSimilarBody 拼 ai_recommend 正文（KuGouMusicApi 同款）：
// recommend_source 里放种子歌的 album_audio_id。
func buildSimilarBody(albumAudioID string, clienttimeMillis int64) map[string]any {
	var idValue any = albumAudioID
	if n, err := strconv.ParseInt(strings.TrimSpace(albumAudioID), 10, 64); err == nil {
		idValue = n
	}
	return map[string]any{
		"platform":         "ios",
		"appid":            3116,
		"clientver":        11440,
		"client_playlist":  []any{},
		"source_type":      2,
		"playlist_ver":     2,
		"area_code":        1,
		"clienttime":       clienttimeMillis,
		"key":              signParamsKey(clienttimeMillis),
		"recommend_source": []map[string]any{{"ID": idValue}},
	}
}

func (c *kugouClient) SimilarSongs(ctx context.Context, albumAudioID string) ([]model.Song, error) {
	body := buildSimilarBody(albumAudioID, time.Now().UnixMilli())
	fields := parseCookieFields(c.Cookie())
	if uid := fields["userid"]; uid != "" {
		if n, err := strconv.ParseInt(uid, 10, 64); err == nil {
			body["userid"] = n
		}
	}
	body["mid"] = firstNonEmptyStr(fields["KUGOU_API_MID"], "-")
	// 上游 ai_recommend 是 clearDefaultParams（query 只有
	// signature）；真机带默认参数报 200101，先无默认参数，
	// 失败再带默认参数回退。
	raw, err := c.signedGatewayJSONRaw(ctx, http.MethodPost, "/recommend",
		nil, body, "songlistairec.kugou.com")
	if err != nil {
		raw, err = c.signedGatewayJSON(ctx, http.MethodPost, "/recommend",
			nil, body, "songlistairec.kugou.com")
	}
	if err != nil {
		return nil, err
	}
	songs := parseRecommendSongs(raw)
	if len(songs) == 0 {
		return nil, fmt.Errorf("相似歌曲接口返回了但解析不出歌曲（字段可能对不上，待真机核对）")
	}
	return songs, nil
}

func (s *server) handleSimilarSongs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 GET")
		return
	}
	albumAudioID := strings.TrimSpace(r.URL.Query().Get("album_audio_id"))
	if albumAudioID == "" {
		writeErr(w, http.StatusBadRequest, "bad_request",
			"缺少 album_audio_id 参数（种子歌 Extra 里的 album_audio_id）")
		return
	}
	ctx := r.Context()
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return s.kg.SimilarSongs(ctx, albumAudioID)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", "取相似歌曲失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs})
}

// ---------- 私人 FM ----------

type fmRequest struct {
	Action   string    `json:"action"`   // login | play | garbage | cancel_garbage ...
	Remain   flexInt64 `json:"remain"`   // 队列里还剩几首
	Hash     string    `json:"hash"`     // 当前歌 hash（反馈时带）
	SongID   flexStr   `json:"songid"`   // 当前歌 songid（Extra.songid）
	Playtime flexInt64 `json:"playtime"` // 当前歌已播秒数
	Mode     string    `json:"mode"`     // normal | small | peak
}

// flexStr 接受 JSON 字符串或数字（songid 前端可能传数字）。
type flexStr string

func (f *flexStr) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	if s == "null" {
		*f = ""
		return nil
	}
	*f = flexStr(strings.Trim(s, `"`))
	return nil
}

// buildFMBody 拼 personal_recommend 全量正文
// （KuGouMusicApi personal_fm 同款）：appid/clientver 是
// lite 身份，platform ios，fakem 是该模块写死的设备指纹，
// key 是 signParamsKey(毫秒)。userid/token/mid 从登录
// Cookie 取，没有就不带（未登录时服务端大概率拒绝，
// 错误会如实透传给前端）。
func buildFMBody(fields map[string]string, req fmRequest, clienttimeMillis int64) map[string]any {
	action := strings.TrimSpace(req.Action)
	if action == "" {
		if strings.TrimSpace(req.Hash) == "" {
			action = "login"
		} else {
			action = "play"
		}
	}
	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = "normal"
	}
	var songIDValue any = 0
	if sid := strings.TrimSpace(string(req.SongID)); sid != "" {
		if n, err := strconv.ParseInt(sid, 10, 64); err == nil {
			songIDValue = n
		} else {
			songIDValue = sid
		}
	}
	body := map[string]any{
		"appid":                   3116,
		"clientver":               11440,
		"clienttime":              clienttimeMillis,
		"platform":                "ios",
		"area_code":               1,
		"action":                  action,
		"mode":                    mode,
		"remain_songcnt":          int64(req.Remain),
		"song_pool_id":            0,
		"playlist_ver":            2,
		"is_overplay":             0,
		"recommend_source_locked": 0,
		"callerid":                0,
		"m_type":                  1,
		"fakem":                   "ca981cfc583a4c37f28d2d49000013c16a0a",
		"key":                     signParamsKey(clienttimeMillis),
		"mid":                     firstNonEmptyStr(fields["KUGOU_API_MID"], "-"),
		"songid":                  songIDValue,
		"playtime":                int64(req.Playtime),
	}
	if hash := strings.TrimSpace(req.Hash); hash != "" {
		body["hash"] = hash
	}
	if uid := strings.TrimSpace(fields["userid"]); uid != "" && uid != "0" {
		if n, err := strconv.ParseInt(uid, 10, 64); err == nil {
			body["userid"] = n
		} else {
			body["userid"] = uid
		}
	}
	if token := strings.TrimSpace(fields["token"]); token != "" {
		body["token"] = token
	}
	return body
}

func (c *kugouClient) PersonalFM(ctx context.Context, req fmRequest) ([]model.Song, error) {
	body := buildFMBody(parseCookieFields(c.Cookie()), req, time.Now().UnixMilli())
	raw, err := c.signedGatewayJSON(ctx, http.MethodPost, "/v2/personal_recommend",
		nil, body, "persnfm.service.kugou.com")
	if err != nil {
		return nil, err
	}
	songs := parseRecommendSongs(raw)
	if len(songs) == 0 {
		return nil, fmt.Errorf("私人 FM 接口返回了但解析不出歌曲（字段可能对不上，待真机核对）")
	}
	return songs, nil
}

func (s *server) handlePersonalFM(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var req fmRequest
	if err := decodeBody(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败: "+err.Error())
		return
	}
	ctx := r.Context()
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return s.kg.PersonalFM(ctx, req)
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, "kugou_error", "私人 FM 取歌失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs})
}
