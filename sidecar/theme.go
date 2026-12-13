package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// 自定义主题背景（captain 定）：上传图片/视频存数据目录
// （D:\Lyrova\data\theme-background.<ext>），界面半透明叠上，
// 视频前端循环静音播。只收常见图片/视频扩展名，上限 200MB。

var themeBgExts = map[string]string{ // ext -> type
	".jpg": "image", ".jpeg": "image", ".png": "image", ".webp": "image", ".gif": "image",
	".mp4": "video", ".webm": "video", ".mov": "video",
}

func (s *server) themeBgPath() (string, string, bool) {
	return s.bgPath("theme-background")
}

func (s *server) bgPath(prefix string) (string, string, bool) {
	for ext, typ := range themeBgExts {
		p := filepath.Join(s.dataDir, prefix+ext)
		if st, err := os.Stat(p); err == nil && st.Size() > 0 {
			return p, typ, true
		}
	}
	return "", "", false
}

func (s *server) handleThemeBackground(w http.ResponseWriter, r *http.Request) {
	s.handleBackground(w, r, "theme-background", "app_theme_bg", true)
}

// 全屏歌词自定义背景：独立文件/设置，不动主界面主题背景。
// 歌曲记忆：带 ?hash= 时存这首歌专属文件
// fullscreen-background-<hash>.<ext>，不碰全局设置，
// 选择由前端记进歌曲记忆；GET ?file= 按前缀读。
var bgHashRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
var bgFileRe = regexp.MustCompile(`^fullscreen-background(-[A-Za-z0-9_-]+)?$`)

func (s *server) handleFullscreenBackground(w http.ResponseWriter, r *http.Request) {
	hash := r.URL.Query().Get("hash")
	if hash != "" && !bgHashRe.MatchString(hash) {
		writeErr(w, http.StatusBadRequest, "bad_request", "hash 不合法")
		return
	}
	prefix := "fullscreen-background"
	if hash != "" {
		prefix += "-" + hash
	}
	if r.Method == http.MethodGet {
		if f := r.URL.Query().Get("file"); f != "" {
			if !bgFileRe.MatchString(f) {
				writeErr(w, http.StatusBadRequest, "bad_request", "file 不合法")
				return
			}
			prefix = f
		}
	}
	s.handleBackground(w, r, prefix, "fullscreen_bg", false)
}

func (s *server) handleBackground(w http.ResponseWriter, r *http.Request, prefix, settingPrefix string, isTheme bool) {
	switch r.Method {
	case http.MethodGet:
		p, _, ok := s.bgPath(prefix)
		if !ok {
			writeErr(w, http.StatusNotFound, "not_found", "还没有自定义背景")
			return
		}
		http.ServeFile(w, r, p)
	case http.MethodPost:
		r.Body = http.MaxBytesReader(w, r.Body, 200<<20)
		if err := r.ParseMultipartForm(32 << 20); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "上传解析失败（文件上限 200MB）")
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "缺 file 字段")
			return
		}
		defer file.Close()
		ext := strings.ToLower(filepath.Ext(header.Filename))
		typ, ok := themeBgExts[ext]
		if !ok {
			writeErr(w, http.StatusBadRequest, "bad_request", "只支持图片 jpg/png/webp/gif 或视频 mp4/webm/mov")
			return
		}
		if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		// 旧背景先删，避免多扩展名并存读到旧的。
		for e := range themeBgExts {
			_ = os.Remove(filepath.Join(s.dataDir, prefix+e))
		}
		dst := filepath.Join(s.dataDir, prefix+ext)
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		if _, err := io.Copy(out, file); err != nil {
			out.Close()
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		out.Close()
		perSong := !isTheme && prefix != "fullscreen-background"
		if !perSong {
			if isTheme {
				_ = s.store.setSetting("app_theme", "custom")
			} else {
				_ = s.store.setSetting("fullscreen_bg_enabled", "1")
			}
			_ = s.store.setSetting(settingPrefix+"_type", typ)
			_ = s.store.setSetting(settingPrefix+"_name", header.Filename)
		}
		fileID := ""
		if perSong {
			fileID = prefix
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "type": typ, "name": header.Filename, "file": fileID})
	case http.MethodDelete:
		for e := range themeBgExts {
			_ = os.Remove(filepath.Join(s.dataDir, prefix+e))
		}
		perSong := !isTheme && prefix != "fullscreen-background"
		if !perSong {
			if !isTheme {
				_ = s.store.setSetting("fullscreen_bg_enabled", "0")
			}
			_ = s.store.setSetting(settingPrefix+"_type", "")
			_ = s.store.setSetting(settingPrefix+"_name", "")
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}
