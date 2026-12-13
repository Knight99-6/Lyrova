package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// bodianTestClient 起一个假波点服务，handler 按路径回 JSON。
func bodianTestClient(t *testing.T, cookie string, handler http.HandlerFunc) *bodianClient {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	c := newBodianClient(cookie)
	c.base = srv.URL
	c.now = func() time.Time { return time.UnixMilli(1700000000000) }
	return c
}

func writeBodian(w http.ResponseWriter, code int, data any) {
	_ = json.NewEncoder(w).Encode(map[string]any{"code": code, "data": data})
}

func TestBodianSignVector(t *testing.T) {
	// 与实测探针同一算法：种子排序字母数字 + 路径。
	q := url.Values{"uid": {"-1"}, "token": {""}, "timestamp": {"1700000000000"}}
	got := bodianSign("/api/ucenter/login/qrCode", q, "")
	if len(got) != 32 || got != strings.ToLower(got) {
		t.Fatalf("签名应为 32 位小写 md5: %s", got)
	}
	// 参数顺序不影响签名（Encode 排序 + 字符排序）。
	q2 := url.Values{"timestamp": {"1700000000000"}, "token": {""}, "uid": {"-1"}}
	if bodianSign("/api/ucenter/login/qrCode", q2, "") != got {
		t.Fatal("参数顺序不应影响签名")
	}
	// body 参与签名。
	if bodianSign("/api/ucenter/login/qrCode", q, `{"a":1}`) == got {
		t.Fatal("body 应参与签名")
	}
}

func TestBodianCredentialParse(t *testing.T) {
	c := newBodianClient("uid=42; token=tok; dev_id=dev-1")
	if c.uid != "42" || c.token != "tok" || c.deviceID != "dev-1" {
		t.Fatalf("凭据解析错: %+v", c)
	}
	if newBodianClient("").deviceID == "" {
		t.Fatal("未登录也应有设备号")
	}
}

func TestBodianQRLoginFlow(t *testing.T) {
	var sawSign, sawDev string
	c := bodianTestClient(t, "", func(w http.ResponseWriter, r *http.Request) {
		sawSign = r.URL.Query().Get("sign")
		sawDev = r.Header.Get("devid")
		switch r.URL.Path {
		case "/api/ucenter/login/qrCode":
			writeBodian(w, 200, map[string]any{"qrCode": "QRKEY1"})
		case "/api/ucenter/login/qrCodeStatus":
			if r.URL.Query().Get("qrCode") != "QRKEY1" {
				t.Errorf("状态轮询应带 qrCode: %s", r.URL.RawQuery)
			}
			writeBodian(w, 200, map[string]any{"status": 3})
		case "/api/ucenter/users/login":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["authType"] != float64(10) || body["qrCode"] != "QRKEY1" {
				t.Errorf("换 token body 错: %v", body)
			}
			writeBodian(w, 200, map[string]any{
				"uid": 12345, "token": "secret-token",
				"userInfo": map[string]any{"uid": 12345, "nickname": "x"},
			})
		default:
			t.Errorf("意外路径 %s", r.URL.Path)
			writeBodian(w, 404, nil)
		}
	})
	sess, err := c.CreateQRLogin()
	if err != nil {
		t.Fatal(err)
	}
	if sawSign == "" || sawDev == "" {
		t.Fatal("扫码请求应带签名与 devid 头")
	}
	if !strings.Contains(sess.URL, "pageName=login_pc") || !strings.Contains(sess.URL, "id=QRKEY1") {
		t.Fatalf("二维码内容错: %s", sess.URL)
	}
	res, err := c.CheckQRLogin(sess.Key)
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != model.QRLoginStatusSuccess {
		t.Fatalf("应登录成功: %+v", res)
	}
	if !strings.Contains(res.Cookie, "uid=12345") ||
		!strings.Contains(res.Cookie, "token=secret-token") ||
		!strings.Contains(res.Cookie, "dev_id=") {
		t.Fatalf("凭据串应含 uid/token/dev_id: %q", res.Cookie)
	}
}

func TestBodianQRWaitingExpiredScanned(t *testing.T) {
	status := 1
	c := bodianTestClient(t, "", func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/ucenter/login/qrCodeStatus":
			writeBodian(w, 200, map[string]any{"status": status})
		case "/api/ucenter/users/login":
			// 已扫未确认。
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 11027, "msg": "wait"})
		}
	})
	res, err := c.CheckQRLogin("K|dev")
	if err != nil || res.Status != model.QRLoginStatusWaiting {
		t.Fatalf("status=1 应等待: %+v %v", res, err)
	}
	status = 2
	res, err = c.CheckQRLogin("K|dev")
	if err != nil || res.Status != model.QRLoginStatusExpired {
		t.Fatalf("status=2 应过期: %+v %v", res, err)
	}
	status = 3
	res, err = c.CheckQRLogin("K|dev")
	if err != nil || res.Status != model.QRLoginStatusScanned {
		t.Fatalf("11027 应已扫待确认: %+v %v", res, err)
	}
}

func TestBodianSearchAndPlayback(t *testing.T) {
	c := bodianTestClient(t, "uid=42; token=tok; dev_id=dev-1",
		func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/search/music/list":
				if r.URL.Query().Get("uid") != "42" || r.URL.Query().Get("token") != "tok" {
					t.Errorf("搜索应带登录态: %s", r.URL.RawQuery)
				}
				writeBodian(w, 200, map[string]any{"total": 1, "resultList": []map[string]any{
					{"id": 228908, "name": "晴天", "artist": "周杰伦",
						"album": "叶惠美", "albumPic": "https://img/x.jpg", "duration": 269},
				}})
			case "/api/play/music/v2/checkRight":
				if r.Method != http.MethodGet {
					t.Errorf("checkRight 应 GET（POST 上游 500）: %s", r.Method)
				}
				writeBodian(w, 200, map[string]any{"status": 1})
			case "/api/play/music/v2/audioUrl":
				if r.Method != http.MethodGet {
					t.Errorf("audioUrl 应 GET（POST 上游 500）: %s", r.Method)
				}
				if r.URL.Query().Get("br") != "2000kflac" {
					t.Errorf("无损应取 2000kflac: %s", r.URL.RawQuery)
				}
				writeBodian(w, 200, map[string]any{
					"audioHttpsUrl": "https://cdn.example.com/song.flac"})
			default:
				t.Errorf("意外路径 %s", r.URL.Path)
			}
		})
	songs, err := c.Search("晴天 周杰伦")
	if err != nil || len(songs) != 1 {
		t.Fatalf("搜索失败: %v %+v", err, songs)
	}
	if songs[0].ID != "228908" || songs[0].Name != "晴天" || songs[0].Source != "bodian" {
		t.Fatalf("搜索映射错: %+v", songs[0])
	}
	u, err := c.GetDownloadURLWithQuality(&songs[0], "lossless")
	if err != nil || u != "https://cdn.example.com/song.flac" {
		t.Fatalf("取链失败: %s %v", u, err)
	}
	if songs[0].Ext != "flac" {
		t.Fatalf("无损 ext 应 flac: %s", songs[0].Ext)
	}
}

func TestBodianPreviewNotPlayable(t *testing.T) {
	// 只有试听权益时绝不把片段当整首补播。
	c := bodianTestClient(t, "uid=42; token=tok; dev_id=dev-1",
		func(w http.ResponseWriter, r *http.Request) {
			writeBodian(w, 200, map[string]any{
				"status":   3,
				"audition": map[string]any{"https": "https://cdn.example.com/preview.mp3"},
			})
		})
	song := &model.Song{ID: "228908", Name: "晴天"}
	if u, err := c.GetDownloadURLWithQuality(song, "high"); err == nil || u != "" {
		t.Fatalf("试听不应返回播放链: %s %v", u, err)
	}
}
