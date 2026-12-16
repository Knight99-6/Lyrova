package main

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestThemeBackgroundUploadAndSettings(t *testing.T) {
	srv := newTestServer(t, "")
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "bg.png")
	fw.Write([]byte{0x89, 'P', 'N', 'G'})
	mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/theme/background", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	srv.handleThemeBackground(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("上传背景应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if _, typ, ok := srv.themeBgPath(); !ok || typ != "image" {
		t.Fatalf("背景文件应落盘 image，typ=%s ok=%v", typ, ok)
	}
	settings, _ := srv.store.getSettings()
	if settings["app_theme"] != "custom" || settings["app_theme_bg_type"] != "image" {
		t.Fatalf("主题设置应切 custom/image: %v", settings)
	}
	req = httptest.NewRequest(http.MethodGet, "/api/theme/background", nil)
	rec = httptest.NewRecorder()
	srv.handleThemeBackground(rec, req)
	if rec.Code != http.StatusOK || rec.Body.Len() != 4 {
		t.Fatalf("读背景应 200/4字节，得到 %d/%d", rec.Code, rec.Body.Len())
	}
}

func TestFullscreenBackgroundSeparate(t *testing.T) {
	s := newTestServer(t, "")
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", "bg.mp4")
	_, _ = fw.Write([]byte("fake-video"))
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/fullscreen/background", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	s.handleFullscreenBackground(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("upload fs bg: %d %s", rec.Code, rec.Body.String())
	}
	if got := s.store.getSetting("fullscreen_bg_enabled", ""); got != "1" {
		t.Fatalf("fullscreen_bg_enabled=%q want 1", got)
	}
	if got := s.store.getSetting("fullscreen_bg_type", ""); got != "video" {
		t.Fatalf("fullscreen_bg_type=%q want video", got)
	}
	// 不动主界面主题
	if got := s.store.getSetting("app_theme", ""); got == "custom" {
		t.Fatalf("fs bg upload should not set app_theme custom")
	}
	req = httptest.NewRequest(http.MethodGet, "/api/fullscreen/background", nil)
	rec = httptest.NewRecorder()
	s.handleFullscreenBackground(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "fake-video" {
		t.Fatalf("get fs bg: %d %q", rec.Code, rec.Body.String())
	}
}

func TestFullscreenBackgroundPerSongMemory(t *testing.T) {
	s := newTestServer(t, "")
	upload := func(url, name, body string) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		fw, _ := mw.CreateFormFile("file", name)
		_, _ = fw.Write([]byte(body))
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, url, &buf)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		s.handleFullscreenBackground(rec, req)
		return rec
	}
	if rec := upload("/api/fullscreen/background?hash=ABC123", "a.png", "song-bg"); rec.Code != http.StatusOK {
		t.Fatalf("per-song upload: %d %s", rec.Code, rec.Body.String())
	}
	// 按歌上传不碰全局设置
	if got := s.store.getSetting("fullscreen_bg_enabled", ""); got == "1" {
		t.Fatalf("per-song upload should not enable global bg")
	}
	req := httptest.NewRequest(http.MethodGet, "/api/fullscreen/background?file=fullscreen-background-ABC123", nil)
	rec := httptest.NewRecorder()
	s.handleFullscreenBackground(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "song-bg" {
		t.Fatalf("get per-song bg: %d %q", rec.Code, rec.Body.String())
	}
	// 第二首歌传不同图片存独立文件，不覆盖第一首、也不落共用文件。
	if rec := upload("/api/fullscreen/background?hash=DEF456", "b.png", "other-bg"); rec.Code != http.StatusOK {
		t.Fatalf("second per-song upload: %d %s", rec.Code, rec.Body.String())
	}
	for file, want := range map[string]string{
		"fullscreen-background-ABC123": "song-bg",
		"fullscreen-background-DEF456": "other-bg",
	} {
		req = httptest.NewRequest(http.MethodGet, "/api/fullscreen/background?file="+file, nil)
		rec = httptest.NewRecorder()
		s.handleFullscreenBackground(rec, req)
		if rec.Code != http.StatusOK || rec.Body.String() != want {
			t.Fatalf("get %s: %d %q want %q", file, rec.Code, rec.Body.String(), want)
		}
	}
	if _, _, ok := s.bgPath("fullscreen-background"); ok {
		t.Fatalf("per-song image uploads should not create shared fullscreen-background file")
	}
	// 非法 file 拒绝
	req = httptest.NewRequest(http.MethodGet, "/api/fullscreen/background?file=../secret", nil)
	rec = httptest.NewRecorder()
	s.handleFullscreenBackground(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad file should 400, got %d", rec.Code)
	}
}
