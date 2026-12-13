package main

// 自定义导入字体（captain 定）：字体文件存数据目录 fonts/，
// 元数据 fonts.json。只收 ttf/otf/woff/woff2/ttc 且校验
// 文件头魔数，上限 50MB。前端 FontFace 注册后桌面/全屏
// 歌词都能选；删除只删文件与元数据，设置里若还选着它
// 前端回退雅黑不报错。

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

type customFont struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	File string `json:"file"`
}

var fontIDRe = regexp.MustCompile(`^[a-z0-9]{8,32}$`)

var fontExtTypes = map[string]string{
	".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff",
	".woff2": "font/woff2", ".ttc": "font/collection",
}

func fontMagicOK(ext string, head []byte) bool {
	if len(head) < 4 {
		return false
	}
	sig := string(head[:4])
	switch ext {
	case ".ttf":
		return sig == "\x00\x01\x00\x00" || sig == "true" || sig == "typ1"
	case ".otf":
		return sig == "OTTO"
	case ".woff":
		return sig == "wOFF"
	case ".woff2":
		return sig == "wOF2"
	case ".ttc":
		return sig == "ttcf"
	}
	return false
}

func (s *server) fontsDir() string { return filepath.Join(s.dataDir, "fonts") }

func (s *server) loadFonts() []customFont {
	raw, err := os.ReadFile(filepath.Join(s.fontsDir(), "fonts.json"))
	if err != nil {
		return []customFont{}
	}
	var fonts []customFont
	if json.Unmarshal(raw, &fonts) != nil || fonts == nil {
		return []customFont{}
	}
	return fonts
}

func (s *server) saveFonts(fonts []customFont) error {
	if err := os.MkdirAll(s.fontsDir(), 0o700); err != nil {
		return err
	}
	raw, err := json.Marshal(fonts)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.fontsDir(), "fonts.json"), raw, 0o600)
}

func (s *server) handleFonts(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"fonts": s.loadFonts()})
	case http.MethodPost:
		r.Body = http.MaxBytesReader(w, r.Body, 50<<20)
		if err := r.ParseMultipartForm(16 << 20); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "上传解析失败（字体文件上限 50MB）")
			return
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "缺 file 字段")
			return
		}
		defer file.Close()
		ext := strings.ToLower(filepath.Ext(header.Filename))
		if _, ok := fontExtTypes[ext]; !ok {
			writeErr(w, http.StatusBadRequest, "bad_request", "只支持字体文件 ttf/otf/woff/woff2/ttc")
			return
		}
		head := make([]byte, 4)
		if _, err := io.ReadFull(file, head); err != nil || !fontMagicOK(ext, head) {
			writeErr(w, http.StatusBadRequest, "bad_request", "文件头不是有效字体，拒绝导入")
			return
		}
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		buf := make([]byte, 8)
		if _, err := rand.Read(buf); err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		id := hex.EncodeToString(buf)
		name := strings.TrimSuffix(filepath.Base(header.Filename), filepath.Ext(header.Filename))
		if name == "" {
			name = "自定义字体"
		}
		if err := os.MkdirAll(s.fontsDir(), 0o700); err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		dst := filepath.Join(s.fontsDir(), id+ext)
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		if _, err := io.Copy(out, file); err != nil {
			out.Close()
			_ = os.Remove(dst)
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		out.Close()
		font := customFont{ID: id, Name: name, File: id + ext}
		fonts := append(s.loadFonts(), font)
		if err := s.saveFonts(fonts); err != nil {
			_ = os.Remove(dst)
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"font": font, "fonts": fonts})
	case http.MethodDelete:
		id := r.URL.Query().Get("id")
		if !fontIDRe.MatchString(id) {
			writeErr(w, http.StatusBadRequest, "bad_request", "id 不合法")
			return
		}
		fonts := s.loadFonts()
		kept := fonts[:0]
		for _, f := range fonts {
			if f.ID == id {
				_ = os.Remove(filepath.Join(s.fontsDir(), filepath.Base(f.File)))
			} else {
				kept = append(kept, f)
			}
		}
		if err := s.saveFonts(kept); err != nil {
			writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"fonts": kept})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

func (s *server) handleFontFile(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if !fontIDRe.MatchString(id) {
		writeErr(w, http.StatusBadRequest, "bad_request", "id 不合法")
		return
	}
	for _, f := range s.loadFonts() {
		if f.ID == id {
			ext := strings.ToLower(filepath.Ext(f.File))
			w.Header().Set("Content-Type", fontExtTypes[ext])
			http.ServeFile(w, r, filepath.Join(s.fontsDir(), filepath.Base(f.File)))
			return
		}
	}
	writeErr(w, http.StatusNotFound, "not_found", "字体不存在")
}
