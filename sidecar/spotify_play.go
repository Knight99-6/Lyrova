package main

// Spotify 原生播放（阶段二）：helper 程序（librespot）用账号
// 令牌定位加密音频文件并拿 AES 密钥，sidecar 按 Range 拉 CDN
// 加密字节边拉边 AES-128-CTR 解密喂前端 audio。需 Premium；
// 一部分新 Premium 账号平台不发音频密钥，helper 会如实报错，
// 前端回退全平台竞速搜同版。密钥不落盘，缓存不存解密音频。

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// spotifyAudioIV 加密文件固定 IV，任意偏移计数器 =
// IV + floor(offset/16)（大端进位），seek 不用从头解。
var spotifyAudioIV = []byte{
	0x72, 0xe0, 0x67, 0xfb, 0xdd, 0xcb, 0xcf, 0x77,
	0xeb, 0xe8, 0xbc, 0x64, 0x3f, 0x63, 0x0d, 0x93,
}

type spotifyResolvedFile struct {
	CDNURL string `json:"cdn_url"`
	KeyHex string `json:"key_hex"`
	Format string `json:"format"`
}

// spotifyHelperPath helper 位置：环境变量优先，其次 sidecar
// 同目录 lyrova-spotify-helper(.exe)。没有 helper 原生播放
// 不可用，如实报，不假装能播。
func spotifyHelperPath() string {
	if p := strings.TrimSpace(os.Getenv("LYROVA_SPOTIFY_HELPER")); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
		return ""
	}
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	dir := filepath.Dir(exe)
	for _, name := range []string{"lyrova-spotify-helper.exe", "lyrova-spotify-helper"} {
		p := filepath.Join(dir, name)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// spotifyResolveFile 调 helper：stdin JSON {access_token,
// client_id, track_id, bitrate}，stdout JSON {cdn_url,
// key_hex, format} 或 {error}。令牌只经 stdin，不进 argv/日志。
func (s *server) spotifyResolveFile(trackID string, bitrate int) (*spotifyResolvedFile, error) {
	helper := spotifyHelperPath()
	if helper == "" {
		return nil, fmt.Errorf("Spotify 原生播放组件未安装")
	}
	token, err := s.spotifyWebAccessToken()
	if err != nil {
		return nil, err
	}
	payloadMap := map[string]any{
		"access_token": token,
		"client_id":    spotifyWebClientID,
		"track_id":     trackID,
		"bitrate":      bitrate,
	}
	// helper 直连 Spotify AP，knight 走 Clash 系统代理时
	// 大概率不通（YT 头像同根因）；把系统代理传给 helper
	// 走 HTTP CONNECT 隧道。环境变量代理优先。
	if u := spotifyHelperProxy(); u != "" {
		payloadMap["proxy_url"] = u
	}
	payload, _ := json.Marshal(payloadMap)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, helper)
	cmd.Stdin = bytes.NewReader(payload)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	resolved, err := parseSpotifyHelperOutput(stdout.Bytes(), stderr.Bytes(), runErr)
	if err != nil {
		// 真机教训：helper 非零退出时 stdout 里可能已有
		// {error} 真因，旧代码先看退出码把真因吞成
		// 「exit status 1」；后来又出现非零退出零输出。
		// 日志留真因 + helper 阶段诊断 stderr（不含令牌）。
		log.Printf("spotify helper fail track=%s err=%v diag=%s",
			trackID, err, truncateStr(strings.TrimSpace(stderr.String()), 500))
		return nil, err
	}
	return resolved, nil
}

// spotifyHelperProxy helper 用的代理：环境变量优先，其次
// Windows 系统代理；都没有返回空（直连）。
func spotifyHelperProxy() string {
	if req, err := http.NewRequest(http.MethodGet, "https://ap.spotify.com/", nil); err == nil {
		if u, err := http.ProxyFromEnvironment(req); err == nil && u != nil {
			return u.String()
		}
	}
	if u := windowsSystemProxy(); u != nil {
		return u.String()
	}
	return ""
}

// parseSpotifyHelperOutput 解析 helper 输出：退出码非零也先
// 解析 stdout 的 {error}，stderr 次之，最后才报退出码。
func parseSpotifyHelperOutput(stdout, stderr []byte, runErr error) (*spotifyResolvedFile, error) {
	var out struct {
		spotifyResolvedFile
		Error string `json:"error"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(stdout), &out); err == nil {
		if out.Error != "" {
			if strings.Contains(out.Error, "audio key") || strings.Contains(out.Error, "AesKey") {
				return nil, fmt.Errorf("这个 Spotify 账号拿不到音频密钥（新 Premium 账号常见），原生播放不了")
			}
			if strings.Contains(out.Error, "Bad credentials") ||
				strings.Contains(out.Error, "Permission denied") {
				return nil, fmt.Errorf("Spotify 会话被拒（令牌或账号权限问题），请在登录页重新授权 Spotify")
			}
			return nil, fmt.Errorf("Spotify 取音频失败：%s", truncateStr(out.Error, 200))
		}
		if out.CDNURL != "" && len(out.KeyHex) == 32 {
			return &out.spotifyResolvedFile, nil
		}
		if runErr == nil {
			return nil, fmt.Errorf("Spotify 没返回音频地址/密钥")
		}
	}
	// librespot 对非 Premium 账号在会话属性到达时直接
	// process::exit(1)（check_catalogue），stdout 无 JSON、
	// stderr 停在 connected/get-file。真机实证 2026-12-23：
	// 免费账号点歌就是这个形态，不能把阶段诊断当报错甩给
	// captain，要明说需 Premium。
	if msg := strings.TrimSpace(string(stderr)); msg != "" {
		if runErr != nil && len(bytes.TrimSpace(stdout)) == 0 &&
			strings.Contains(msg, "stage=connected") &&
			!strings.Contains(msg, "stage=files=") {
			return nil, fmt.Errorf("Spotify 免费账号原生播放不了，需 Premium；已转其他平台补播")
		}
		return nil, fmt.Errorf("Spotify 取音频失败：%s", truncateStr(msg, 200))
	}
	if runErr != nil {
		return nil, fmt.Errorf("Spotify 取音频失败：%s", runErr.Error())
	}
	return nil, fmt.Errorf("Spotify 播放组件响应不合法")
}

// spotifyCTRStream AES-128-CTR 解密读取器：从任意偏移开始。
type spotifyCTRStream struct {
	r      io.Reader
	stream cipher.Stream
	skip   int // 块内偏移丢弃字节
}

func newSpotifyCTRStream(r io.Reader, key []byte, offset int64) (*spotifyCTRStream, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	counter := make([]byte, 16)
	copy(counter, spotifyAudioIV)
	// counter += offset/16（大端）
	add := uint64(offset / 16)
	for i := 15; i >= 0 && add > 0; i-- {
		sum := uint64(counter[i]) + (add & 0xff)
		counter[i] = byte(sum)
		add = (add >> 8) + (sum >> 8)
	}
	return &spotifyCTRStream{
		r:      r,
		stream: cipher.NewCTR(block, counter),
		skip:   int(offset % 16),
	}, nil
}

func (d *spotifyCTRStream) Read(p []byte) (int, error) {
	if d.skip > 0 {
		// 输入已从 offset 处开始，只推进密钥流块内偏移，
		// 不消费输入字节。
		zeros := make([]byte, d.skip)
		d.stream.XORKeyStream(zeros, zeros)
		d.skip = 0
	}
	n, err := d.r.Read(p)
	if n > 0 {
		d.stream.XORKeyStream(p[:n], p[:n])
	}
	return n, err
}

// handleSpotifyStream GET /api/spotify/stream?id=&quality=
// Range 代理解密流。Ogg 跳过开头 167 字节 Spotify 页。
func (s *server) handleSpotifyStream(w http.ResponseWriter, r *http.Request) {
	trackID := strings.TrimSpace(r.URL.Query().Get("id"))
	if trackID == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 Spotify 歌曲 id")
		return
	}
	// 明确免费就别调 helper：librespot 会 exit(1) 静默死，
	// 只剩阶段诊断。直接明说需 Premium，前端回退补播。
	if premium, known := s.spotifyPremium(); known && !premium {
		writeErr(w, http.StatusBadGateway, "spotify_play_error",
			"Spotify 免费账号原生播放不了，需 Premium；已转其他平台补播")
		return
	}
	bitrate := 160
	if q := r.URL.Query().Get("quality"); q == "high" || q == "lossless" || q == "hires" {
		bitrate = 320
	}
	resolved, err := s.spotifyResolveFile(trackID, bitrate)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_play_error", err.Error())
		return
	}
	key, err := hex.DecodeString(resolved.KeyHex)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_play_error", "Spotify 音频密钥不合法")
		return
	}
	skip := int64(0)
	contentType := "audio/ogg"
	if strings.Contains(strings.ToLower(resolved.Format), "mp3") {
		contentType = "audio/mpeg"
	} else {
		skip = 167
	}
	// 解析前端 Range（解密后偏移），换算成加密文件偏移。
	start, end := int64(0), int64(-1)
	if rng := r.Header.Get("Range"); strings.HasPrefix(rng, "bytes=") {
		parts := strings.SplitN(strings.TrimPrefix(rng, "bytes="), "-", 2)
		if v, err := strconv.ParseInt(parts[0], 10, 64); err == nil {
			start = v
		}
		if len(parts) == 2 && parts[1] != "" {
			if v, err := strconv.ParseInt(parts[1], 10, 64); err == nil {
				end = v
			}
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resolved.CDNURL, nil)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_play_error", "Spotify 音频地址不合法")
		return
	}
	encStart := start + skip
	if end >= 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", encStart, end+skip))
	} else if encStart > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", encStart))
	}
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "spotify_play_error", "拉 Spotify 音频失败")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		writeErr(w, http.StatusBadGateway, "spotify_play_error",
			fmt.Sprintf("Spotify 音频 CDN HTTP %d", resp.StatusCode))
		return
	}
	// CDN 没认 Range 回 200 全量时，加密流从 0 解、丢掉
	// 前 start+skip 字节明文；认 Range 回 206 时按偏移解。
	fullBody := resp.StatusCode == http.StatusOK && encStart > 0
	decOffset := encStart
	if fullBody {
		decOffset = 0
	}
	dec, err := newSpotifyCTRStream(resp.Body, key, decOffset)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "spotify_play_error", "解密初始化失败")
		return
	}
	if fullBody {
		if _, err := io.CopyN(io.Discard, dec, encStart); err != nil {
			return
		}
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Accept-Ranges", "bytes")
	if cr := resp.Header.Get("Content-Range"); cr != "" && !fullBody {
		// 加密偏移换回解密偏移报给前端。
		var cs, ce, total int64
		if _, err := fmt.Sscanf(cr, "bytes %d-%d/%d", &cs, &ce, &total); err == nil && total > skip {
			w.Header().Set("Content-Range",
				fmt.Sprintf("bytes %d-%d/%d", cs-skip, ce-skip, total-skip))
			w.Header().Set("Content-Length", strconv.FormatInt(ce-cs+1, 10))
		}
		w.WriteHeader(http.StatusPartialContent)
	} else if resp.ContentLength > skip {
		w.Header().Set("Content-Length", strconv.FormatInt(resp.ContentLength-skip, 10))
		// 无 Range 响应时加密流从 0 开始，要先丢 skip 字节解密。
		if _, err := io.CopyN(io.Discard, dec, skip); err != nil {
			return
		}
	}
	if fullBody && end >= start {
		_, _ = io.CopyN(w, dec, end-start+1)
		return
	}
	_, _ = io.Copy(w, dec)
}
