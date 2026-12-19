package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-18 定：酷狗与酷狗概念版分开——左列两个
// 独立项，凭据分开存互不覆盖，取链正式版优先、失败概念
// 版补，来源标注分清，换号只覆盖同项。

func TestKugouLiteSaveDoesNotOverwriteFormal(t *testing.T) {
	srv := newTestServer(t, "token=formal; userid=111")
	if _, err := srv.saveQRLoginCookieFor("lite", "token=lite; userid=222"); err != nil {
		t.Fatal(err)
	}
	if got := cookieUserID(srv.kg.Cookie()); got != "111" {
		t.Fatalf("概念版保存不应覆盖正式版，正式版 userid=%s", got)
	}
	if got := cookieUserID(srv.kgLite.Cookie()); got != "222" {
		t.Fatalf("概念版 userid 应为 222，得到 %s", got)
	}
	// 正式版换号只覆盖正式版，概念版原样保留。
	if _, err := srv.saveQRLoginCookieFor("app", "token=formal2; userid=333"); err != nil {
		t.Fatal(err)
	}
	if got := cookieUserID(srv.kg.Cookie()); got != "333" {
		t.Fatalf("正式版换号 userid 应为 333，得到 %s", got)
	}
	if got := cookieUserID(srv.kgLite.Cookie()); got != "222" {
		t.Fatalf("正式版换号不应动概念版，概念版 userid=%s", got)
	}
	// 磁盘两份分开：正式版主文件、概念版 cookie-kugou-lite.enc。
	disk, _ := srv.creds.Load()
	if cookieUserID(disk) != "333" {
		t.Fatalf("正式版磁盘凭据应为 333，得到 %s", cookieUserID(disk))
	}
	liteDisk, _ := srv.creds.LoadPlatform(kugouLitePlatform)
	if cookieUserID(liteDisk) != "222" {
		t.Fatalf("概念版磁盘凭据应为 222，得到 %s", cookieUserID(liteDisk))
	}
}

func TestKugouLiteLogoutOnlyLite(t *testing.T) {
	srv := newTestServer(t, "token=formal; userid=111")
	if _, err := srv.saveQRLoginCookieFor("lite", "token=lite; userid=222"); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]string{"variant": "lite"})
	req := httptest.NewRequest(http.MethodPost, "/api/auth/logout", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleAuthLogout(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("退概念版应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if srv.kgLite.LoggedIn() {
		t.Fatal("概念版应已退出")
	}
	if !srv.kg.LoggedIn() || cookieUserID(srv.kg.Cookie()) != "111" {
		t.Fatal("退概念版不应动正式版登录")
	}
}

func TestResolveKugouDirectFormalFirstLiteFallback(t *testing.T) {
	song := &model.Song{ID: "HASH1", Name: "歌", Artist: "歌手", Source: "kugou"}

	// 两边都登录、正式版成功：用正式版，不问概念版。
	srv := newTestServer(t, "token=formal; userid=111")
	srv.kgLite.setCookie("token=lite; userid=222")
	liteCalled := false
	srv.resolveFn = func(s *model.Song, q string) (string, string, string, error) {
		return "https://example.invalid/formal.mp3", "standard", "mp3", nil
	}
	srv.resolveLiteFn = func(s *model.Song, q string) (string, string, string, error) {
		liteCalled = true
		return "https://example.invalid/lite.flac", "hires", "flac", nil
	}
	res, plat, err := srv.resolveKugouDirect(song, "hires")
	if err != nil || plat != "kugou" || !strings.Contains(res.url, "formal") || liteCalled {
		t.Fatalf("正式版优先且成功不应问概念版: plat=%s res=%+v err=%v liteCalled=%v", plat, res, err, liteCalled)
	}

	// 正式版无版权失败：概念版补，来源标 kugou-lite。
	srv.resolveFn = func(s *model.Song, q string) (string, string, string, error) {
		return "", "", "", fmt.Errorf("errcode=20018 无版权")
	}
	res, plat, err = srv.resolveKugouDirect(song, "hires")
	if err != nil || plat != kugouLitePlatform || !strings.Contains(res.url, "lite") {
		t.Fatalf("正式版失败应概念版补并标来源: plat=%s res=%+v err=%v", plat, res, err)
	}

	// 只登录概念版：直接用概念版。
	srv2 := newTestServer(t, "")
	srv2.kgLite.setCookie("token=lite; userid=222")
	srv2.resolveLiteFn = srv.resolveLiteFn
	res, plat, err = srv2.resolveKugouDirect(song, "high")
	if err != nil || plat != kugouLitePlatform {
		t.Fatalf("只登录概念版应用概念版: plat=%s err=%v", plat, err)
	}
}

func TestPlatformsIncludesKugouLite(t *testing.T) {
	srv := newTestServer(t, "token=formal; userid=111")
	srv.kgLite.setCookie("token=lite; userid=222")
	req := httptest.NewRequest(http.MethodGet, "/api/platforms", nil)
	rec := httptest.NewRecorder()
	srv.handlePlatforms(rec, req)
	var env struct {
		Data map[string]map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatal(err)
	}
	lite := env.Data[kugouLitePlatform]
	if lite["logged_in"] != true || lite["id"] != "222" {
		t.Fatalf("platforms 应含概念版独立状态: %v", env.Data)
	}
	if platformDisplayName(kugouLitePlatform) != "酷狗概念版" {
		t.Fatal("概念版来源标注应为酷狗概念版")
	}
}
