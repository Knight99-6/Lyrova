package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func uploadFont(t *testing.T, s *server, name string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", name)
	_, _ = fw.Write(data)
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/fonts", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	s.handleFonts(rec, req)
	return rec
}

func TestCustomFontsImportListServeDelete(t *testing.T) {
	s := &server{dataDir: t.TempDir()}
	ttf := append([]byte{0x00, 0x01, 0x00, 0x00}, make([]byte, 64)...)
	rec := uploadFont(t, s, "我的字体.ttf", ttf)
	if rec.Code != http.StatusOK {
		t.Fatalf("import status=%d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data struct {
			Font  customFont   `json:"font"`
			Fonts []customFont `json:"fonts"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Data.Font.Name != "我的字体" || len(resp.Data.Fonts) != 1 {
		t.Fatalf("font=%+v", resp.Data)
	}
	id := resp.Data.Font.ID
	if _, err := os.Stat(filepath.Join(s.fontsDir(), resp.Data.Font.File)); err != nil {
		t.Fatal(err)
	}
	// 伪造字体（扩展名对、魔数不对）拒绝。
	if rec := uploadFont(t, s, "evil.ttf", []byte("not a font at all")); rec.Code != http.StatusBadRequest {
		t.Fatalf("fake font status=%d", rec.Code)
	}
	if rec := uploadFont(t, s, "x.exe", ttf); rec.Code != http.StatusBadRequest {
		t.Fatalf("exe status=%d", rec.Code)
	}
	// 读文件。
	req := httptest.NewRequest(http.MethodGet, "/api/fonts/file?id="+id, nil)
	rec2 := httptest.NewRecorder()
	s.handleFontFile(rec2, req)
	if rec2.Code != http.StatusOK || rec2.Header().Get("Content-Type") != "font/ttf" {
		t.Fatalf("serve status=%d ct=%s", rec2.Code, rec2.Header().Get("Content-Type"))
	}
	// 删除后列表空、文件没了。
	req = httptest.NewRequest(http.MethodDelete, "/api/fonts?id="+id, nil)
	rec3 := httptest.NewRecorder()
	s.handleFonts(rec3, req)
	if rec3.Code != http.StatusOK || len(s.loadFonts()) != 0 {
		t.Fatalf("delete status=%d fonts=%v", rec3.Code, s.loadFonts())
	}
}
