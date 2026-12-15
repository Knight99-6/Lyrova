package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// 桌面歌词开关存 sidecar 设置表，重启恢复；白名单要放行这个键，
// 默认关。
func TestSettingsDesktopLyricKey(t *testing.T) {
	srv := newTestServer(t, "")

	req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	var envelope struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["desktop_lyric"] != "0" {
		t.Fatalf("desktop_lyric 默认应为 0，得到 %q", envelope.Data["desktop_lyric"])
	}

	body, _ := json.Marshal(map[string]string{"desktop_lyric": "1"})
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存 desktop_lyric 应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["desktop_lyric"] != "1" {
		t.Fatalf("desktop_lyric 应存为 1，得到 %q", envelope.Data["desktop_lyric"])
	}
}

// 恢复播放与均衡器设置键：默认值 + 白名单放行；均衡器默认平直。
func TestSettingsRestoreAndEqKeys(t *testing.T) {
	srv := newTestServer(t, "")
	req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	var envelope struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["restore_playback"] != "1" {
		t.Fatalf("restore_playback 默认应为 1，得到 %q", envelope.Data["restore_playback"])
	}
	if envelope.Data["eq_preset"] != "flat" {
		t.Fatalf("eq_preset 默认应为 flat，得到 %q", envelope.Data["eq_preset"])
	}
	body, _ := json.Marshal(map[string]string{
		"restore_playback": "0",
		"playback_state":   `{"queue":[]}`,
		"eq_preset":        "bass",
		"eq_gains":         "[7,6,5,3,1,0,0,0,0,0]",
	})
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存恢复/均衡器设置应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
}

// 均衡器 crossOrigin 后媒体流走 CORS：白名单源要拿到 ACAO、
// Range 放行与 Content-Range 暴露头，否则 Web Audio 静音/拦请求。
func TestCORSStreamHeaders(t *testing.T) {
	srv := newTestServer(t, "")
	handler := srv.routes()
	req := httptest.NewRequest(http.MethodOptions, "/api/stream?hash=abc", nil)
	req.Header.Set("Origin", "http://tauri.localhost")
	req.Header.Set("Access-Control-Request-Method", "GET")
	req.Header.Set("Access-Control-Request-Headers", "range")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "http://tauri.localhost" {
		t.Fatalf("ACAO 不对: %q", rec.Header().Get("Access-Control-Allow-Origin"))
	}
	if got := rec.Header().Get("Access-Control-Allow-Headers"); got != "Content-Type, Range" {
		t.Fatalf("Allow-Headers 应含 Range，得到 %q", got)
	}
	if got := rec.Header().Get("Access-Control-Expose-Headers"); got == "" {
		t.Fatal("Expose-Headers 不应为空")
	}
	// 非白名单源不给 ACAO。
	req = httptest.NewRequest(http.MethodOptions, "/api/stream?hash=abc", nil)
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("非白名单源不应拿到 ACAO")
	}
}

// 歌词翻译/罗马音开关：默认开翻译、关罗马音，白名单放行可存。
func TestSettingsLyricTranslationKeys(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	settings := get()
	if settings["lyric_translation"] != "1" {
		t.Fatalf("lyric_translation 默认应为 1，得到 %q", settings["lyric_translation"])
	}
	if settings["lyric_roma"] != "0" {
		t.Fatalf("lyric_roma 默认应为 0，得到 %q", settings["lyric_roma"])
	}
	body, _ := json.Marshal(map[string]string{
		"lyric_translation": "0",
		"lyric_roma":        "1",
	})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存歌词开关应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	settings = get()
	if settings["lyric_translation"] != "0" || settings["lyric_roma"] != "1" {
		t.Fatalf("歌词开关应存下，得到 translation=%q roma=%q",
			settings["lyric_translation"], settings["lyric_roma"])
	}
}

// 已删假档位设置迁移：旧设置 low→standard、higher→high，
// 读设置时映射并落盘，写设置时也映射，不丢数据。
func TestSettingsQualityMigration(t *testing.T) {
	srv := newTestServer(t, "")
	getQuality := func() string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data["quality"]
	}
	for legacy, want := range map[string]string{"low": "standard", "higher": "high"} {
		// 模拟旧版本存下的假档位：直写 store，绕过写时映射。
		if err := srv.store.setSetting("quality", legacy); err != nil {
			t.Fatal(err)
		}
		if got := getQuality(); got != want {
			t.Fatalf("旧设置 %s 读出应迁移为 %s，得到 %q", legacy, want, got)
		}
		if persisted := srv.store.getSetting("quality", ""); persisted != want {
			t.Fatalf("旧设置 %s 应落盘迁移为 %s，库里是 %q", legacy, want, persisted)
		}
		// 写时映射：POST 假档位也存成真实档位。
		body, _ := json.Marshal(map[string]string{"quality": legacy})
		req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("保存 quality=%s 应返回 200，得到 %d: %s", legacy, rec.Code, rec.Body.String())
		}
		if got := srv.store.getSetting("quality", ""); got != want {
			t.Fatalf("写 quality=%s 应存为 %s，库里是 %q", legacy, want, got)
		}
	}
	// 取链入口同样映射旧值，不让假档位进取链。
	req := httptest.NewRequest(http.MethodPost, "/api/song/url?quality=higher", nil)
	if got := qualityForPlay(req, "", "auto", srv); got != "high" {
		t.Fatalf("URL quality=higher 应映射 high，得到 %q", got)
	}
	req = httptest.NewRequest(http.MethodPost, "/api/song/url", nil)
	if got := qualityForPlay(req, "low", "auto", srv); got != "standard" {
		t.Fatalf("body quality=low 应映射 standard，得到 %q", got)
	}
}

// 桌面歌词自定义（字号/颜色/透明度）：默认值与写死外观一致，
// 白名单放行可存，重启恢复靠设置表。
func TestSettingsDesktopLyricStyleKeys(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	settings := get()
	if settings["desktop_lyric_color_custom"] != "0" ||
		settings["desktop_lyric_highlight_custom"] != "0" {
		t.Fatalf("双色自定义标记默认应为 0/0，得到 %q/%q",
			settings["desktop_lyric_color_custom"], settings["desktop_lyric_highlight_custom"])
	}
	if settings["desktop_lyric_style"] != "minimal" ||
		settings["desktop_lyric_letter_spacing"] != "0" ||
		settings["desktop_lyric_font"] != "dengxian" ||
		settings["desktop_lyric_font_size"] != "34" ||
		settings["desktop_lyric_color"] != "#ffffff" ||
		settings["desktop_lyric_highlight_color"] != "#4da3ff" ||
		settings["desktop_lyric_opacity"] != "0" {
		t.Fatalf("桌面歌词样式默认应为 dengxian/34/#ffffff/#4da3ff/0，得到 %q/%q/%q/%q/%q",
			settings["desktop_lyric_font"],
			settings["desktop_lyric_font_size"],
			settings["desktop_lyric_color"],
			settings["desktop_lyric_highlight_color"],
			settings["desktop_lyric_opacity"])
	}
	// 已删除的逐字跳动老值 flow 读设置时迁移极简细字并落盘。
	if err := srv.store.setSetting("desktop_lyric_style", "flow"); err != nil {
		t.Fatal(err)
	}
	if got := get()["desktop_lyric_style"]; got != "minimal" {
		t.Fatalf("老值 flow 应迁移 minimal，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{
		"desktop_lyric_style":            "neon",
		"desktop_lyric_font":             "kaiti",
		"desktop_lyric_font_size":        "40",
		"desktop_lyric_color":            "#ffffff",
		"desktop_lyric_highlight_color":  "#4da3ff",
		"desktop_lyric_color_custom":     "1",
		"desktop_lyric_highlight_custom": "1",
		"desktop_lyric_opacity":          "35",
		"desktop_lyric_letter_spacing":   "25",
	})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存桌面歌词样式应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	settings = get()
	if settings["desktop_lyric_style"] != "neon" ||
		settings["desktop_lyric_font"] != "kaiti" ||
		settings["desktop_lyric_font_size"] != "40" ||
		settings["desktop_lyric_color"] != "#ffffff" ||
		settings["desktop_lyric_highlight_color"] != "#4da3ff" ||
		settings["desktop_lyric_color_custom"] != "1" ||
		settings["desktop_lyric_highlight_custom"] != "1" ||
		settings["desktop_lyric_opacity"] != "35" ||
		settings["desktop_lyric_letter_spacing"] != "25" {
		t.Fatalf("桌面歌词样式应存下，得到 %q/%q/%q/%q/%q",
			settings["desktop_lyric_font"],
			settings["desktop_lyric_font_size"],
			settings["desktop_lyric_color"],
			settings["desktop_lyric_highlight_color"],
			settings["desktop_lyric_opacity"])
	}
}

// 桌面歌词锁定（鼠标穿透）：默认关，白名单放行可存，重启恢复。
func TestSettingsDesktopLyricLockedKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["desktop_lyric_locked"]; got != "0" {
		t.Fatalf("desktop_lyric_locked 默认应为 0，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"desktop_lyric_locked": "1"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存 desktop_lyric_locked 应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if got := get()["desktop_lyric_locked"]; got != "1" {
		t.Fatalf("desktop_lyric_locked 应存为 1，得到 %q", got)
	}
}

// 全屏律动条开关：默认开（1），白名单放行存 0 后读回 0。
func TestSettingsFullscreenSpectrumKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["fullscreen_spectrum"]; got != "1" {
		t.Fatalf("fullscreen_spectrum 默认应为 1，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"fullscreen_spectrum": "0"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存 fullscreen_spectrum 应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if got := get()["fullscreen_spectrum"]; got != "0" {
		t.Fatalf("fullscreen_spectrum 应存为 0，得到 %q", got)
	}
}

// 全屏背景透明度：默认 100，白名单放行存 60 后读回 60。
func TestSettingsFullscreenOpacityKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["fullscreen_opacity"]; got != "100" {
		t.Fatalf("fullscreen_opacity 默认应为 100，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"fullscreen_opacity": "60"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存 fullscreen_opacity 应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if got := get()["fullscreen_opacity"]; got != "60" {
		t.Fatalf("fullscreen_opacity 应存为 60，得到 %q", got)
	}
}

func TestSettingsFullscreenAutoHideKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["fullscreen_autohide"]; got != "0" {
		t.Fatalf("fullscreen_autohide 默认应为 0（不主动隐藏），得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"fullscreen_autohide": "1"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存 fullscreen_autohide 应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if got := get()["fullscreen_autohide"]; got != "1" {
		t.Fatalf("fullscreen_autohide 应存为 1，得到 %q", got)
	}
}

// 透明装饰+歌词位置：默认纯素 plain / 偏移 0,0，白名单存读回。
func TestSettingsFullscreenDecorOffsetKeys(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["fullscreen_decor"]; got != "plain" {
		t.Fatalf("fullscreen_decor 默认应为 plain 纯素，得到 %q", got)
	}
	if get()["fullscreen_lyric_x"] != "0" || get()["fullscreen_lyric_y"] != "0" {
		t.Fatalf("歌词偏移默认应为 0,0，得到 %q,%q", get()["fullscreen_lyric_x"], get()["fullscreen_lyric_y"])
	}
	body, _ := json.Marshal(map[string]string{"fullscreen_decor": "firefly", "fullscreen_lyric_x": "40", "fullscreen_lyric_y": "-20"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存装饰/偏移应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	got := get()
	if got["fullscreen_decor"] != "firefly" || got["fullscreen_lyric_x"] != "40" || got["fullscreen_lyric_y"] != "-20" {
		t.Fatalf("装饰/偏移读回不符: %q %q %q", got["fullscreen_decor"], got["fullscreen_lyric_x"], got["fullscreen_lyric_y"])
	}
}

// 歌曲记忆：开关默认开可存；按 hash 存取配置，没记过 found=false。
func TestSongMemory(t *testing.T) {
	srv := newTestServer(t, "")
	get := func(path string) map[string]any {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		if path == "/api/settings" {
			srv.handleSettings(rec, req)
		} else {
			srv.handleSongMemory(rec, req)
		}
		var env struct {
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatal(err)
		}
		return env.Data
	}
	if get("/api/settings")["song_memory"] != "1" {
		t.Fatal("song_memory 默认应为 1")
	}
	if get("/api/song-memory?hash=abc")["found"] != false {
		t.Fatal("没记过应 found=false")
	}
	body, _ := json.Marshal(map[string]any{
		"hash":   "abc",
		"config": map[string]any{"layout": "vertical", "quality": "high", "volume": 0.5},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/song-memory", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSongMemory(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("存歌曲记忆应 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	got := get("/api/song-memory?hash=abc")
	if got["found"] != true {
		t.Fatal("存后应 found=true")
	}
	cfg, _ := got["config"].(map[string]any)
	if cfg["layout"] != "vertical" || cfg["quality"] != "high" {
		t.Fatalf("配置往返不对: %v", cfg)
	}
	// 覆盖更新 + 开关可存 0。
	body, _ = json.Marshal(map[string]string{"song_memory": "0"})
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK || get("/api/settings")["song_memory"] != "0" {
		t.Fatal("song_memory 应可存 0")
	}
}

// 桌面/全屏设置分开 + 月亮随机/极光幕删除迁移：旧共享值打底。
func TestSettingsSplitAndRemovedMigrations(t *testing.T) {
	srv := newTestServer(t, "")
	for k, v := range map[string]string{
		"desktop_lyric_color": "#ffc9c9", "desktop_lyric_letter_spacing": "20",
		"lyric_translation": "0", "desktop_lyric_style": "v-moon-random",
		"fullscreen_decor": "aurora",
	} {
		if err := srv.store.setSetting(k, v); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	var envelope struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	d := envelope.Data
	if d["fullscreen_lyric_color"] != "#ffc9c9" || d["fullscreen_lyric_letter_spacing"] != "20" {
		t.Fatalf("全屏双色/字距应迁移旧共享值: %v", d)
	}
	if d["desktop_lyric_translation"] != "0" || d["fullscreen_lyric_translation"] != "0" {
		t.Fatalf("翻译开关应迁移旧共享值: %v", d)
	}
	if d["desktop_lyric_style"] != "v-moon" || d["fullscreen_decor"] != "plain" {
		t.Fatalf("月亮随机/极光幕应迁移: %v", d)
	}
	// 装饰多选逗号串：存读保留，串内 aurora 剔除其余保留。
	if err := srv.store.setSetting("fullscreen_decor", "snow,aurora,firefly"); err != nil {
		t.Fatal(err)
	}
	req = httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["fullscreen_decor"] != "snow,firefly" {
		t.Fatalf("装饰多选串应剔 aurora 保其余: %q", envelope.Data["fullscreen_decor"])
	}
	// 新键可存且互不影响
	body, _ := json.Marshal(map[string]string{"fullscreen_lyric_color": "#69db7c"})
	req = httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("存全屏颜色应 200: %d %s", rec.Code, rec.Body.String())
	}
}

// 全局音量持久化：默认 0.8，白名单放行 volume/volume_before_mute，
// 静音（0）+ 静音前音量往返不丢，重启恢复靠这两键。
func TestSettingsVolumeKeys(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get(); got["volume"] != "0.8" || got["volume_before_mute"] != "0.8" {
		t.Fatalf("音量默认应为 0.8/0.8，得到 %q/%q", got["volume"], got["volume_before_mute"])
	}
	body, _ := json.Marshal(map[string]string{"volume": "0", "volume_before_mute": "0.35"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存音量应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	if got := get(); got["volume"] != "0" || got["volume_before_mute"] != "0.35" {
		t.Fatalf("静音状态应往返为 0/0.35，得到 %q/%q", got["volume"], got["volume_before_mute"])
	}
}

// 全屏歌词字号缩放：默认 100，白名单放行，可存 130。
func TestSettingsFullscreenFontScaleKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["fullscreen_lyric_font_scale"]; got != "100" {
		t.Fatalf("字号缩放默认应为 100，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"fullscreen_lyric_font_scale": "130"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK || get()["fullscreen_lyric_font_scale"] != "130" {
		t.Fatalf("字号缩放应可存 130，code=%d", rec.Code)
	}
}

// 不感兴趣本地黑名单：白名单放行 disliked_songs（JSON 串往返）。
func TestSettingsDislikedSongsKey(t *testing.T) {
	srv := newTestServer(t, "")
	body, _ := json.Marshal(map[string]string{"disliked_songs": `{"songs":["abc"],"artists":{"某歌手":2}}`})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存黑名单应返回 200，得到 %d: %s", rec.Code, rec.Body.String())
	}
	req = httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	rec = httptest.NewRecorder()
	srv.handleSettings(rec, req)
	var envelope struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["disliked_songs"] != `{"songs":["abc"],"artists":{"某歌手":2}}` {
		t.Fatalf("黑名单应往返，得到 %q", envelope.Data["disliked_songs"])
	}
}

// 免责声明同意版本：默认空（未同意），白名单放行，存当前版后往返。
func TestSettingsDisclaimerAcceptedVersionKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	if got := get()["disclaimer_accepted_version"]; got != "" {
		t.Fatalf("未同意时同意版本应为空，得到 %q", got)
	}
	body, _ := json.Marshal(map[string]string{"disclaimer_accepted_version": "1"})
	req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	srv.handleSettings(rec, req)
	if rec.Code != http.StatusOK || get()["disclaimer_accepted_version"] != "1" {
		t.Fatalf("同意版本应可存 1，code=%d", rec.Code)
	}
}

// 新手引导标记：全新用户默认空（首次弹）；存 1 后往返不再弹；
// 老用户（已有免责同意）无此键时读设置直接标完成并落盘；
// 设置页重新看清成空串后不被自动标回。
func TestSettingsOnboardingDoneKey(t *testing.T) {
	srv := newTestServer(t, "")
	get := func() map[string]string {
		req := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		var envelope struct {
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Data
	}
	post := func(kv map[string]string) {
		body, _ := json.Marshal(kv)
		req := httptest.NewRequest(http.MethodPost, "/api/settings", bytes.NewReader(body))
		rec := httptest.NewRecorder()
		srv.handleSettings(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("保存 %v 应返回 200，得到 %d: %s", kv, rec.Code, rec.Body.String())
		}
	}
	if got := get()["onboarding_done"]; got != "" {
		t.Fatalf("全新用户 onboarding_done 应为空，得到 %q", got)
	}
	post(map[string]string{"onboarding_done": "1"})
	if got := get()["onboarding_done"]; got != "1" {
		t.Fatalf("跳过/完成后应存 1，得到 %q", got)
	}
	post(map[string]string{"onboarding_done": ""})
	if got := get()["onboarding_done"]; got != "" {
		t.Fatalf("重新看清标记后应保持空，得到 %q", got)
	}
	// 老用户：直写免责同意、删引导键模拟升级上来。
	if err := srv.store.setSetting("disclaimer_accepted_version", "3"); err != nil {
		t.Fatal(err)
	}
	if _, err := srv.store.db.Exec(`DELETE FROM settings WHERE key='onboarding_done'`); err != nil {
		t.Fatal(err)
	}
	if got := get()["onboarding_done"]; got != "1" {
		t.Fatalf("老用户应直接标完成，得到 %q", got)
	}
	if persisted := srv.store.getSetting("onboarding_done", ""); persisted != "1" {
		t.Fatalf("老用户标记应落盘，库里是 %q", persisted)
	}
}
