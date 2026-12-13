package main

import (
	"path/filepath"
	"strings"
	"testing"
)

// 仅网页 Cookie 时我的歌单必须如实报错，绝不能调库的公开
// plist 接口拿推荐歌单冒充（2026-12-13 captain 实报）。
func TestGetUserPlaylistsWebOnlyBlocked(t *testing.T) {
	c := newKugouClient(testWebCookie)
	pl, err := c.GetUserPlaylists(1, 20)
	if err == nil {
		t.Fatalf("仅网页登录应报错，不能返回假歌单: %+v", pl)
	}
	if !strings.Contains(err.Error(), "扫码") || !strings.Contains(err.Error(), "推荐歌单") {
		t.Fatalf("报错应写明扫码补 App 字段、公开接口是推荐歌单，得到: %v", err)
	}
	if len(pl) != 0 {
		t.Fatalf("报错时不应带歌单: %+v", pl)
	}
}

// 存量串有 token、缺 userid/MID 时 normalize 补齐三件套，
// 我的歌单走 gateway 真接口（这里只验补齐，不打真网络）。
func TestNormalizeRestoresAppCookieForPlaylists(t *testing.T) {
	c := newKugouClient("token=APPTOKEN; t=WEBTOKEN; KugooID=1000000001")
	if !hasAppCookie(c.Cookie()) {
		t.Fatalf("有 token 时应补齐 userid/MID 恢复 App 三件套: %s", c.Cookie())
	}
}

// gateway status=0 是拒绝不是空歌单，必须如实报错，
// 不能再静默暂无歌单（2026-12-13 captain 实报）。
func TestParseKugouAllListStatusZeroIsError(t *testing.T) {
	pl, err := parseKugouAllList([]byte(`{"status":0,"errcode":20018,"data":{"info":[]}}`), "1000000002")
	if err == nil || !strings.Contains(err.Error(), "重新扫码") {
		t.Fatalf("status=0 应报错提示重扫码: pl=%+v err=%v", pl, err)
	}
}

func TestParseKugouAllListOK(t *testing.T) {
	body := []byte(`{"status":1,"data":{"info":[
		{"listid":123,"name":"我喜欢","pic":"http://x/{size}.jpg","count":42},
		{"specialid":456,"specialname":"默认收藏","songcount":7}
	]}}`)
	pl, err := parseKugouAllList(body, "1000000002")
	if err != nil || len(pl) != 2 {
		t.Fatalf("应解析 2 个歌单: %+v err=%v", pl, err)
	}
	if pl[0].ID != "cloudlist:123" || pl[0].TrackCount != 42 || pl[1].ID != "456" {
		t.Fatalf("歌单字段不对: %+v", pl)
	}
}

// 汽水 FORBIDDEN 要翻成人话，不甩原始英文错误。
func TestSodaAPIErrorForbiddenWording(t *testing.T) {
	err := sodaAPIError("账号接口", 1000006, "ERR_REQUEST_FORBIDDEN")
	if !strings.Contains(err.Error(), "抖音") || strings.Contains(err.Error(), "ERR_REQUEST_FORBIDDEN") {
		t.Fatalf("FORBIDDEN 文案不对: %v", err)
	}
	if p := sodaWebParams(); p.Get("device_platform") != "web" || p.Get("channel") != "pc_web" {
		t.Fatalf("汽水应走 web 参数: %v", p)
	}
}

// 云歌单缓存往返：token 被手机顶掉时靠它回退，歌单不消失。
func TestPlaylistCacheRoundTrip(t *testing.T) {
	st, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, _, ok := st.getPlaylistCache("user:1:1:50"); ok {
		t.Fatal("空缓存不应命中")
	}
	if err := st.putPlaylistCache("user:1:1:50", `[{"id":"cloudlist:9","name":"我的"}]`); err != nil {
		t.Fatal(err)
	}
	j, at, ok := st.getPlaylistCache("user:1:1:50")
	if !ok || at == 0 || j == "" {
		t.Fatalf("缓存应命中 j=%q at=%d ok=%v", j, at, ok)
	}
	if _, _, ok := st.getPlaylistCache("user:2:1:50"); ok {
		t.Fatal("异号缓存不应串")
	}
}
