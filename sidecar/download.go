package main

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/guohuiyuan/music-lib/model"
)

// 下载到本地：异步 job，前端 POST 拿 job_id 后轮询 status。
// 目标目录取设置 download_dir，空 = 数据目录/downloads。
// 文件名「歌手 - 歌名.ext」，清洗 Windows 非法字符，重名加
// 序号不覆盖。已缓存同档（或 auto）直接拷贝缓存文件；
// 否则取链下载，status.quality 如实报实际拿到的档位
// （请求 lossless、服务端只给 high 时报 high，不冒充）。

type downloadJob struct {
	Status  string `json:"status"` // running | done | error
	Path    string `json:"path"`
	Error   string `json:"error"`
	Quality string `json:"quality"` // 实际档位
	Ext     string `json:"ext"`

	requestedQuality string
	song             model.Song
}

func newDownloadJobID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("dl-%d", len(b))
	}
	return "dl-" + hex.EncodeToString(b)
}

func (s *server) downloadDir() string {
	if d := strings.TrimSpace(s.store.getSetting("download_dir", "")); d != "" {
		return d
	}
	return filepath.Join(s.dataDir, "downloads")
}

// sanitizeFilenamePart 清洗 Windows 文件名非法字符：
// < > : " / \ | ? * 和控制字符换成空格，折叠连续空格，
// 去掉首尾空格和尾部点（Windows 不允许以点/空格结尾）。
func sanitizeFilenamePart(v string) string {
	var b strings.Builder
	for _, r := range v {
		switch {
		case strings.ContainsRune(`<>:"/\|?*`, r) || unicode.IsControl(r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	out := strings.Join(strings.Fields(b.String()), " ")
	out = strings.TrimRight(out, ". ")
	return out
}

var windowsReservedNames = map[string]bool{
	"CON": true, "PRN": true, "AUX": true, "NUL": true,
	"COM1": true, "COM2": true, "COM3": true, "COM4": true, "COM5": true,
	"COM6": true, "COM7": true, "COM8": true, "COM9": true,
	"LPT1": true, "LPT2": true, "LPT3": true, "LPT4": true, "LPT5": true,
	"LPT6": true, "LPT7": true, "LPT8": true, "LPT9": true,
}

// downloadFilename 拼「歌手 - 歌名.ext」。歌手/歌名清洗后
// 为空时用占位，整体（不含扩展名）截到 180 字防超长路径，
// 保留名（CON 等）加下划线。
func downloadFilename(artist, name, ext string) string {
	ext = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(ext), "."))
	cleanExt := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, ext)
	if cleanExt == "" {
		cleanExt = "mp3"
	}
	artist = sanitizeFilenamePart(artist)
	name = sanitizeFilenamePart(name)
	if name == "" {
		name = "未知歌曲"
	}
	base := name
	if artist != "" {
		base = artist + " - " + name
	}
	if windowsReservedNames[strings.ToUpper(base)] {
		base += "_"
	}
	if r := []rune(base); len(r) > 180 {
		base = strings.TrimRight(string(r[:180]), ". ")
	}
	return base + "." + cleanExt
}

// claimDownloadPath 在 dir 里占一个不重名的目标路径：
// 先以 O_EXCL 建占位文件占住名字（并发下载同名歌也不会
// 撞），重名依次加 " (1)"、" (2)"。成功后 downloadTo /
// copyFileAtomic 用 rename 覆盖占位文件；失败时调用方删占位。
func claimDownloadPath(dir, filename string) (string, error) {
	ext := filepath.Ext(filename)
	base := strings.TrimSuffix(filename, ext)
	for i := 0; ; i++ {
		candidate := filename
		if i > 0 {
			candidate = fmt.Sprintf("%s (%d)%s", base, i, ext)
		}
		path := filepath.Join(dir, candidate)
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err == nil {
			f.Close()
			return path, nil
		}
		if os.IsExist(err) {
			continue
		}
		return "", err
	}
}

// copyFileAtomic 拷贝缓存文件到目标：同目录临时文件 +
// 文件头校验 + rename，半截文件不会出现在目标名下。
func copyFileAtomic(src, ext, destPath string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmpPath := destPath + ".tmp"
	out, err := os.Create(tmpPath)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	if copyErr != nil {
		os.Remove(tmpPath)
		return copyErr
	}
	if closeErr != nil {
		os.Remove(tmpPath)
		return closeErr
	}
	if !validAudioMagic(ext, tmpPath) {
		os.Remove(tmpPath)
		return fmt.Errorf("缓存文件头校验失败（ext=%s），缓存可能已损坏", ext)
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		os.Remove(tmpPath)
		return err
	}
	return nil
}

// extForResolved 定实际文件扩展名：取链结果优先，链接后缀
// 其次，最后按档位推断（酷狗链接常不带后缀，Hi-Res/无损
// 实际是 FLAC）。与 /api/song/url 共用。
func extForResolved(url, quality, ext string) string {
	if ext != "" {
		return strings.ToLower(strings.TrimPrefix(ext, "."))
	}
	lower := strings.ToLower(url)
	if strings.HasSuffix(lower, ".flac") {
		return "flac"
	}
	if strings.HasSuffix(lower, ".ogg") {
		return "ogg"
	}
	if quality == "hires" || quality == "lossless" {
		return "flac"
	}
	if quality == "higher" {
		return "ogg"
	}
	return "mp3"
}

func (s *server) runDownloadJob(id string, job *downloadJob) {
	finish := func(status, path, quality, ext string, err error) {
		s.downloadMu.Lock()
		defer s.downloadMu.Unlock()
		job.Status = status
		job.Path = path
		job.Quality = quality
		job.Ext = ext
		if err != nil {
			job.Error = err.Error()
		}
	}
	song := job.song
	requested := job.requestedQuality
	dir := s.downloadDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		finish("error", "", "", "", fmt.Errorf("创建下载目录失败: %w", err))
		return
	}
	// 已缓存同档（或 auto 不挑档）直接拷贝，不重新取链。
	// 缓存只有酷狗的：其他平台歌不查缓存（同 ID 可能撞错歌）。
	if e, ok := s.cache.get(song.ID); ok && (song.Source == "" || song.Source == "kugou") {
		cachedQuality := e.Quality
		if cachedQuality == "" {
			cachedQuality = "auto"
		}
		if requested == "auto" || cachedQuality == requested {
			ext := extForResolved("", cachedQuality, e.Ext)
			dest, err := claimDownloadPath(dir, downloadFilename(song.Artist, song.Name, ext))
			if err != nil {
				finish("error", "", "", "", err)
				return
			}
			if err := copyFileAtomic(e.Path, ext, dest); err != nil {
				os.Remove(dest)
				finish("error", "", "", "", err)
				return
			}
			finish("done", dest, cachedQuality, ext, nil)
			return
		}
	}
	if isLocalSong(&song) {
		finish("error", "", "", "", fmt.Errorf("本地歌曲已在本机，无需下载"))
		return
	}
	// 没缓存或档位不对：全平台竞速取链下载（与播放同逻辑：
	// 哪个平台有 VIP 且有版权哪个优先，音质次之），实际档位
	// 以胜出结果为准。不拿平台 ID 当酷狗 hash。
	res, failSummary, _ := s.resolveAcrossPlatformsReport(&song, requested, false) // 下载不覆盖播放失败面板记录
	if !res.ok {
		finish("error", "", "", "", fmt.Errorf("取下载链接失败：%s", failSummary))
		return
	}
	ext := extForResolved(res.url, res.quality, res.ext)
	dest, err := claimDownloadPath(dir, downloadFilename(song.Artist, song.Name, ext))
	if err != nil {
		finish("error", "", "", "", err)
		return
	}
	if _, err := s.cache.downloadTo(res.url, ext, dest); err != nil {
		os.Remove(dest)
		finish("error", "", "", "", err)
		return
	}
	finish("done", dest, res.quality, ext, nil)
}

func (s *server) handleDownload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body struct {
		Song    *model.Song `json:"song"`
		Quality string      `json:"quality"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败: "+err.Error())
		return
	}
	if body.Song == nil || strings.TrimSpace(body.Song.ID) == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "需要 song（含 id/hash）")
		return
	}
	song := *body.Song
	if song.Source == "" {
		song.Source = "kugou"
	}
	job := &downloadJob{
		Status:           "running",
		requestedQuality: normalizeQuality(body.Quality),
		song:             song,
	}
	id := newDownloadJobID()
	s.downloadMu.Lock()
	if s.downloads == nil {
		s.downloads = map[string]*downloadJob{}
	}
	s.downloads[id] = job
	s.downloadMu.Unlock()
	go s.runDownloadJob(id, job)
	writeJSON(w, http.StatusOK, map[string]any{"job_id": id})
}

func (s *server) handleDownloadStatus(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 id 参数")
		return
	}
	s.downloadMu.Lock()
	job, ok := s.downloads[id]
	var snapshot downloadJob
	if ok {
		snapshot = *job
	}
	s.downloadMu.Unlock()
	if !ok {
		writeErr(w, http.StatusNotFound, "not_found", "下载任务不存在（sidecar 重启后任务记录会清空）")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":            snapshot.Status,
		"path":              snapshot.Path,
		"error":             snapshot.Error,
		"quality":           snapshot.Quality,
		"ext":               snapshot.Ext,
		"requested_quality": snapshot.requestedQuality,
	})
}

// 导出文件落盘：前端录好的歌词视频（webm/mp4）或画好的
// 歌词海报（png）原始字节 POST 过来，存下载目录（沿用
// download_dir 设置），文件名清洗+重名加序号，临时文件
// 写完 rename，不留半截。
func (s *server) handleExportVideo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	name := strings.TrimSpace(r.URL.Query().Get("filename"))
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	if ext != "webm" && ext != "mp4" && ext != "png" {
		writeErr(w, http.StatusBadRequest, "bad_request", "只支持 webm/mp4 视频或 png 海报")
		return
	}
	base := sanitizeFilenamePart(strings.TrimSuffix(name, filepath.Ext(name)))
	if base == "" {
		base = "Lyrova 歌词视频"
		if ext == "png" {
			base = "Lyrova 歌词海报"
		}
	}
	if r2 := []rune(base); len(r2) > 180 {
		base = strings.TrimRight(string(r2[:180]), ". ")
	}
	dir := s.downloadDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		writeErr(w, http.StatusInternalServerError, "io_error", "创建下载目录失败: "+err.Error())
		return
	}
	dest, err := claimDownloadPath(dir, base+"."+ext)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
		return
	}
	tmpPath := dest + ".tmp"
	out, err := os.Create(tmpPath)
	if err != nil {
		os.Remove(dest)
		writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
		return
	}
	// 30 秒 8Mbps 约 30MB，上限 200MB 防异常请求塞爆磁盘。
	written, copyErr := io.Copy(out, io.LimitReader(r.Body, 200<<20))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil || written == 0 {
		os.Remove(tmpPath)
		os.Remove(dest)
		writeErr(w, http.StatusBadRequest, "bad_request", "导出数据为空或写入失败")
		return
	}
	if err := os.Rename(tmpPath, dest); err != nil {
		os.Remove(tmpPath)
		os.Remove(dest)
		writeErr(w, http.StatusInternalServerError, "io_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": dest})
}
