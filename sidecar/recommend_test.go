package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 每日推荐样本：hash_320/sqhash/singerinfo/sizable_cover/毫秒时长。
func TestParseRecommendDailySample(t *testing.T) {
	raw := map[string]any{
		"status": 1,
		"data": map[string]any{
			"song_list": []any{
				map[string]any{
					"hash":           "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
					"hash_320":       "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
					"sqhash":         "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
					"songname":       "晴天",
					"singerinfo":     []any{map[string]any{"id": float64(3520), "name": "周杰伦"}},
					"album_name":     "叶惠美",
					"album_id":       float64(12345),
					"album_audio_id": float64(987654),
					"sizable_cover":  "http://imge.kugou.com/stdmusic/{size}/cover.jpg",
					"duration":       float64(269000),
				},
				// 重复 hash 去重；无 hash 的行丢弃。
				map[string]any{
					"hash": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "songname": "晴天（重复）",
				},
				map[string]any{"songname": "没 hash 的歌"},
			},
		},
	}
	songs := parseRecommendSongs(raw)
	if len(songs) != 1 {
		t.Fatalf("应解析出 1 首，得到 %d: %+v", len(songs), songs)
	}
	s := songs[0]
	if s.Name != "晴天" || s.Artist != "周杰伦" || s.Duration != 269 {
		t.Fatalf("歌名/歌手/毫秒时长不对: %+v", s)
	}
	if s.Cover != "http://imge.kugou.com/stdmusic/240/cover.jpg" {
		t.Fatalf("sizable_cover 应替换 {size}: %s", s.Cover)
	}
	if s.Extra["hq_hash"] != "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" ||
		s.Extra["sq_hash"] != "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC" ||
		s.Extra["album_audio_id"] != "987654" || s.Extra["artist_id"] != "3520" {
		t.Fatalf("分档 hash/ID 没进 Extra: %v", s.Extra)
	}
}

// 私人 FM 样本：songid 进 Extra（反馈要回传），嵌套 list。
func TestParseRecommendFMSample(t *testing.T) {
	raw := map[string]any{
		"data": map[string]any{
			"list": []any{
				map[string]any{
					"hash":           "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
					"songname":       "我不难过",
					"singername":     "李荣浩",
					"songid":         float64(555001),
					"album_audio_id": float64(555001),
					"timelen":        float64(298000),
					"imgurl":         "http://imge.kugou.com/stdmusic/{size}/x.jpg",
				},
			},
		},
	}
	songs := parseRecommendSongs(raw)
	if len(songs) != 1 || songs[0].Extra["songid"] != "555001" || songs[0].Duration != 298 {
		t.Fatalf("FM 解析不对: %+v", songs)
	}
}

func TestBuildSimilarAndFMBody(t *testing.T) {
	const ts = int64(1760000000000)
	body := buildSimilarBody("987654", ts)
	if body["platform"] != "ios" || body["source_type"] != 2 ||
		body["playlist_ver"] != 2 || body["area_code"] != 1 ||
		body["clienttime"] != ts {
		t.Fatalf("相似歌曲正文不对: %v", body)
	}
	if body["key"] != md5Hex("3116"+kugouLiteSign+"11440"+"1760000000000") {
		t.Fatalf("key 应为 MD5(appid+lite盐+clientver+毫秒): %v", body["key"])
	}
	src := body["recommend_source"].([]map[string]any)
	if len(src) != 1 || src[0]["ID"] != int64(987654) {
		t.Fatalf("recommend_source 不对: %v", src)
	}

	fields := map[string]string{
		"userid": "123456", "token": "tok", "KUGOU_API_MID": "mid-1",
	}
	fm := buildFMBody(fields, fmRequest{
		Action: "garbage", Remain: 3, Hash: "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
		SongID: "555001", Playtime: 42, Mode: "small",
	}, ts)
	if fm["appid"] != 3116 || fm["clientver"] != 11440 || fm["platform"] != "ios" ||
		fm["action"] != "garbage" || fm["mode"] != "small" ||
		fm["remain_songcnt"] != int64(3) || fm["playtime"] != int64(42) ||
		fm["songid"] != int64(555001) || fm["userid"] != int64(123456) ||
		fm["token"] != "tok" || fm["mid"] != "mid-1" ||
		fm["fakem"] == "" || fm["key"] != signParamsKey(ts) {
		t.Fatalf("FM 正文不对: %v", fm)
	}
	// 空 action：无 hash 是 login，有 hash 是 play；mode 默认 normal。
	if got := buildFMBody(nil, fmRequest{}, ts)["action"]; got != "login" {
		t.Fatalf("空 action 无 hash 应 login，得到 %v", got)
	}
	def := buildFMBody(nil, fmRequest{Hash: "AAAA"}, ts)
	if def["action"] != "play" || def["mode"] != "normal" {
		t.Fatalf("默认 action/mode 不对: %v", def)
	}
	if _, ok := def["userid"]; ok {
		t.Fatalf("无登录字段不应带 userid: %v", def)
	}
}

// 假 gateway：每日推荐 v3 GET 失败后走 POST 回退；
// 相似/FM 的 x-router 和正文对得上。
func TestRecommendGatewayPaths(t *testing.T) {
	type seen struct {
		method, path, router string
		body                 map[string]any
		query                string
	}
	var requests []seen
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bodyBytes, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(bodyBytes, &body)
		requests = append(requests, seen{r.Method, r.URL.Path, r.Header.Get("x-router"), body, r.URL.RawQuery})
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/everydayrec.service/v3/everyday_song_recommend":
			// 第一路失败，逼走回退。
			_, _ = w.Write([]byte(`{"error_code":20001,"error_msg":"v3 不可用"}`))
		case "/everyday_song_recommend", "/recommend", "/v2/personal_recommend":
			_, _ = w.Write([]byte(`{"data":{"song_list":[{
				"hash":"EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE",
				"songname":"测试歌","singername":"测试歌手",
				"songid":777,"duration":200000}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error_code":404}`))
		}
	}))
	defer gw.Close()
	oldBase := gatewayBase
	gatewayBase = gw.URL
	defer func() { gatewayBase = oldBase }()

	kg := newKugouClient("userid=123456; token=tok; KUGOU_API_MID=mid-1; dfid=dfid-1")
	ctx := context.Background()

	songs, err := kg.DailyRecommend(ctx)
	if err != nil || len(songs) != 1 || songs[0].Name != "测试歌" {
		t.Fatalf("每日推荐回退应拿到歌: %v %+v", err, songs)
	}
	if len(requests) != 2 || requests[0].method != http.MethodGet ||
		requests[1].method != http.MethodPost ||
		requests[1].router != "everydayrec.service.kugou.com" {
		t.Fatalf("每日推荐两路请求不对: %+v", requests)
	}
	if !strings.Contains(requests[0].query, "platform=ios") ||
		!strings.Contains(requests[0].query, "signature=") {
		t.Fatalf("v3 GET 应带 platform=ios 和签名: %s", requests[0].query)
	}

	requests = nil
	songs, err = kg.SimilarSongs(ctx, "987654")
	if err != nil || len(songs) != 1 {
		t.Fatalf("相似歌曲应拿到歌: %v %+v", err, songs)
	}
	if len(requests) != 1 || requests[0].path != "/recommend" ||
		requests[0].router != "songlistairec.kugou.com" {
		t.Fatalf("相似歌曲请求不对: %+v", requests)
	}
	src, _ := requests[0].body["recommend_source"].([]any)
	if len(src) != 1 || src[0].(map[string]any)["ID"].(float64) != 987654 {
		t.Fatalf("相似歌曲正文 recommend_source 不对: %v", requests[0].body)
	}

	requests = nil
	songs, err = kg.PersonalFM(ctx, fmRequest{Action: "login"})
	if err != nil || len(songs) != 1 || songs[0].Extra["songid"] != "777" {
		t.Fatalf("私人 FM 应拿到歌且 songid 进 Extra: %v %+v", err, songs)
	}
	if len(requests) != 1 || requests[0].path != "/v2/personal_recommend" ||
		requests[0].router != "persnfm.service.kugou.com" ||
		requests[0].body["appid"].(float64) != 3116 ||
		requests[0].body["platform"] != "ios" {
		t.Fatalf("FM 请求不对: %+v", requests)
	}
}

// 无默认参数变体：query 不带 appid/dfid 等默认参数，签名照算。
func TestSignedGatewayRawVariant(t *testing.T) {
	var query string
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query = r.URL.RawQuery
		_, _ = w.Write([]byte(`{"data":{}}`))
	}))
	defer gw.Close()
	oldBase := gatewayBase
	gatewayBase = gw.URL
	defer func() { gatewayBase = oldBase }()

	kg := newKugouClient("userid=1; token=tok")
	if _, err := kg.signedGatewayJSONRaw(context.Background(), http.MethodPost,
		"/recommend", nil, map[string]any{"platform": "ios"}, "songlistairec.kugou.com"); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(query, "appid=") || strings.Contains(query, "dfid=") ||
		!strings.Contains(query, "signature=") {
		t.Fatalf("raw 变体 query 不应带默认参数但要有签名: %s", query)
	}
}
