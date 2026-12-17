package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 检查更新走发布页不走 API（403 限流根因）：latest 重定向拿
// tag，expanded_assets 拿 exe 链接和 sha256。
func TestHandleUpdateCheck(t *testing.T) {
	sha := strings.Repeat("a", 64)
	mux := http.NewServeMux()
	mux.HandleFunc("/Knight99-6/Lyrova/releases/latest", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/Knight99-6/Lyrova/releases/tag/v0.2.0", http.StatusFound)
	})
	mux.HandleFunc("/Knight99-6/Lyrova/releases/tag/v0.2.0", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("release page"))
	})
	mux.HandleFunc("/Knight99-6/Lyrova/releases/expanded_assets/v0.2.0", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`<a href="/Knight99-6/Lyrova/releases/download/v0.2.0/Lyrova_0.2.0_x64-setup.exe">exe</a>` +
			`<span>sha256:` + sha + `</span><span>6.53 MB</span>`))
	})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	old := updateCheckBaseURL
	updateCheckBaseURL = ts.URL
	defer func() { updateCheckBaseURL = old }()

	rec := httptest.NewRecorder()
	(&server{}).handleUpdateCheck(rec, httptest.NewRequest(http.MethodGet, "/api/update-check", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var env struct {
		OK   bool `json:"ok"`
		Data struct {
			Version     string `json:"version"`
			DownloadURL string `json:"download_url"`
			AssetStamp  string `json:"asset_stamp"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatal(err)
	}
	if !env.OK || env.Data.Version != "0.2.0" {
		t.Fatalf("version=%q ok=%v", env.Data.Version, env.OK)
	}
	if !strings.HasSuffix(env.Data.DownloadURL, "/Lyrova_0.2.0_x64-setup.exe") {
		t.Fatalf("download_url=%q", env.Data.DownloadURL)
	}
	if env.Data.AssetStamp != "sha256:"+sha {
		t.Fatalf("asset_stamp=%q", env.Data.AssetStamp)
	}
}
