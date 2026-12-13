package main

// captain 追加三项：本地导入、模组系统、局域网同步。
// 本地音乐：上传文件拷进 data/local-music 按内容哈希存，索引
// local-music.json；播放走 /api/local-music/stream（Range 续播）。
// 模组：data/mods/<id>/mod.json + mod.css/mod.js，启用状态存
// mods-state.json，首次生成示例模组。模组代码只在本机运行，
// captain 自己放的才加载，默认示例模组禁用。
// 局域网同步：开关打开后在 0.0.0.0:17891 起只读状态页 +
// 远程控制（上一首/播放暂停/下一首），配对码校验；前端推送
// 当前播放状态、轮询取控制命令执行。关开关立即停监听。

import (
	"crypto/rand"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// ---------- 本地导入 ----------

var localAudioExts = map[string]bool{
	".mp3": true, ".flac": true, ".wav": true, ".ogg": true,
	".m4a": true, ".aac": true, ".opus": true, ".wma": true,
}

type localTrack struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Artist   string `json:"artist"`
	Ext      string `json:"ext"`
	Size     int64  `json:"size"`
	Duration int    `json:"duration"`
	File     string `json:"file"`
}

func (s *server) localMusicDir() string { return filepath.Join(s.dataDir, "local-music") }

func (s *server) loadLocalTracks() []localTrack {
	data, err := os.ReadFile(filepath.Join(s.localMusicDir(), "index.json"))
	if err != nil {
		return nil
	}
	var tracks []localTrack
	_ = json.Unmarshal(data, &tracks)
	return tracks
}

func (s *server) saveLocalTracks(tracks []localTrack) error {
	if err := os.MkdirAll(s.localMusicDir(), 0o755); err != nil {
		return err
	}
	data, _ := json.MarshalIndent(tracks, "", "  ")
	return os.WriteFile(filepath.Join(s.localMusicDir(), "index.json"), data, 0o644)
}

func parseLocalName(filename string) (name, artist string) {
	base := strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename))
	if i := strings.Index(base, " - "); i > 0 {
		return strings.TrimSpace(base[i+3:]), strings.TrimSpace(base[:i])
	}
	return base, "本地音乐"
}

func (t localTrack) song() model.Song {
	return model.Song{
		ID: t.ID, Name: t.Name, Artist: t.Artist, Album: "本地导入",
		Duration: t.Duration, Size: t.Size, Source: "local", Ext: strings.TrimPrefix(t.Ext, "."),
	}
}

// POST multipart files[]（可多选/文件夹），duration_<filename> 可带时长秒。
func (s *server) handleLocalMusicImport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "上传解析失败: "+err.Error())
		return
	}
	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		writeErr(w, http.StatusBadRequest, "bad_request", "没有收到文件")
		return
	}
	if err := os.MkdirAll(s.localMusicDir(), 0o755); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", err.Error())
		return
	}
	tracks := s.loadLocalTracks()
	byID := map[string]int{}
	for i, t := range tracks {
		byID[t.ID] = i
	}
	imported, skipped := 0, 0
	for _, fh := range files {
		ext := strings.ToLower(filepath.Ext(fh.Filename))
		if !localAudioExts[ext] {
			skipped++
			continue
		}
		f, err := fh.Open()
		if err != nil {
			skipped++
			continue
		}
		content, err := io.ReadAll(io.LimitReader(f, 512<<20))
		f.Close()
		if err != nil || len(content) == 0 {
			skipped++
			continue
		}
		sum := sha1.Sum(content)
		id := "local:" + hex.EncodeToString(sum[:])
		file := hex.EncodeToString(sum[:]) + ext
		if _, dup := byID[id]; !dup {
			if err := os.WriteFile(filepath.Join(s.localMusicDir(), file), content, 0o644); err != nil {
				skipped++
				continue
			}
			name, artist := parseLocalName(fh.Filename)
			dur, _ := strconv.Atoi(r.FormValue("duration_" + fh.Filename))
			tracks = append(tracks, localTrack{
				ID: id, Name: name, Artist: artist, Ext: ext,
				Size: int64(len(content)), Duration: dur, File: file,
			})
			byID[id] = len(tracks) - 1
		}
		imported++
	}
	if err := s.saveLocalTracks(tracks); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"imported": imported, "skipped": skipped, "songs": localSongs(tracks),
	})
}

func localSongs(tracks []localTrack) []model.Song {
	songs := make([]model.Song, 0, len(tracks))
	for _, t := range tracks {
		songs = append(songs, t.song())
	}
	return songs
}

func (s *server) handleLocalMusic(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"songs": localSongs(s.loadLocalTracks())})
	case http.MethodDelete:
		id := r.URL.Query().Get("id")
		tracks := s.loadLocalTracks()
		kept := tracks[:0]
		for _, t := range tracks {
			if t.ID == id {
				_ = os.Remove(filepath.Join(s.localMusicDir(), t.File))
			} else {
				kept = append(kept, t)
			}
		}
		_ = s.saveLocalTracks(kept)
		writeJSON(w, http.StatusOK, map[string]any{"songs": localSongs(kept)})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "不支持的方法")
	}
}

func (s *server) handleLocalMusicStream(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	for _, t := range s.loadLocalTracks() {
		if t.ID == id {
			ct := map[string]string{
				".mp3": "audio/mpeg", ".flac": "audio/flac", ".wav": "audio/wav",
				".ogg": "audio/ogg", ".opus": "audio/ogg", ".m4a": "audio/mp4",
				".aac": "audio/aac", ".wma": "audio/x-ms-wma",
			}[t.Ext]
			if ct == "" {
				ct = "application/octet-stream"
			}
			w.Header().Set("Content-Type", ct)
			http.ServeFile(w, r, filepath.Join(s.localMusicDir(), t.File))
			return
		}
	}
	writeErr(w, http.StatusNotFound, "not_found", "本地歌曲不存在")
}

func isLocalSong(song *model.Song) bool {
	return song.Source == "local" || strings.HasPrefix(song.ID, "local:")
}

// ---------- 模组系统 ----------

type modInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Enabled     bool   `json:"enabled"`
	HasCSS      bool   `json:"has_css"`
	HasJS       bool   `json:"has_js"`
}

func (s *server) modsDir() string { return filepath.Join(s.dataDir, "mods") }

func (s *server) ensureExampleMod() {
	dir := filepath.Join(s.modsDir(), "example-glow")
	if _, err := os.Stat(filepath.Join(dir, "mod.json")); err == nil {
		return
	}
	_ = os.MkdirAll(dir, 0o755)
	_ = os.WriteFile(filepath.Join(dir, "mod.json"), []byte(
		`{"name":"示例模组·歌词柔光","version":"1.0.0","description":"给全屏歌词加一层柔光，并显示模组已加载角标。照这个结构在数据目录 mods/ 下放自己的模组。"}`), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "mod.css"), []byte(
		".fullscreen .fs-smooth-base{text-shadow:0 0 18px rgba(120,180,255,.55)}\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "mod.js"), []byte(
		"(()=>{const d=document.createElement('div');d.textContent='模组已加载';d.style.cssText='position:fixed;right:12px;bottom:84px;z-index:9999;background:rgba(20,24,40,.75);color:#cfe2ff;padding:4px 10px;border-radius:999px;font-size:12px;pointer-events:none';document.body.appendChild(d);setTimeout(()=>d.remove(),4000)})();\n"), 0o644)
}

func (s *server) modEnabledState() map[string]bool {
	data, err := os.ReadFile(filepath.Join(s.modsDir(), "mods-state.json"))
	if err != nil {
		return map[string]bool{}
	}
	state := map[string]bool{}
	_ = json.Unmarshal(data, &state)
	return state
}

func (s *server) listMods() []modInfo {
	s.ensureExampleMod()
	state := s.modEnabledState()
	entries, _ := os.ReadDir(s.modsDir())
	mods := []modInfo{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.modsDir(), e.Name(), "mod.json"))
		if err != nil {
			continue
		}
		var meta struct {
			Name        string `json:"name"`
			Version     string `json:"version"`
			Description string `json:"description"`
		}
		if json.Unmarshal(raw, &meta) != nil || meta.Name == "" {
			continue
		}
		_, cssErr := os.Stat(filepath.Join(s.modsDir(), e.Name(), "mod.css"))
		_, jsErr := os.Stat(filepath.Join(s.modsDir(), e.Name(), "mod.js"))
		mods = append(mods, modInfo{
			ID: e.Name(), Name: meta.Name, Version: meta.Version,
			Description: meta.Description, Enabled: state[e.Name()],
			HasCSS: cssErr == nil, HasJS: jsErr == nil,
		})
	}
	sort.Slice(mods, func(i, j int) bool { return mods[i].ID < mods[j].ID })
	return mods
}

func (s *server) handleMods(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, map[string]any{"mods": s.listMods(), "dir": s.modsDir()})
		return
	}
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "不支持的方法")
		return
	}
	var body struct {
		ID      string `json:"id"`
		Enabled bool   `json:"enabled"`
	}
	if err := decodeBody(r, &body); err != nil || body.ID == "" ||
		strings.ContainsAny(body.ID, `/\`) {
		writeErr(w, http.StatusBadRequest, "bad_request", "模组 id 不合法")
		return
	}
	state := s.modEnabledState()
	state[body.ID] = body.Enabled
	data, _ := json.MarshalIndent(state, "", "  ")
	_ = os.MkdirAll(s.modsDir(), 0o755)
	if err := os.WriteFile(filepath.Join(s.modsDir(), "mods-state.json"), data, 0o644); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"mods": s.listMods()})
}

// GET /api/mods/file?id=&kind=css|js 只发已启用模组的文件。
func (s *server) handleModFile(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	kind := r.URL.Query().Get("kind")
	if strings.ContainsAny(id, `/\`) || (kind != "css" && kind != "js") ||
		!s.modEnabledState()[id] {
		writeErr(w, http.StatusNotFound, "not_found", "模组未启用或不存在")
		return
	}
	data, err := os.ReadFile(filepath.Join(s.modsDir(), id, "mod."+kind))
	if err != nil {
		writeErr(w, http.StatusNotFound, "not_found", "模组文件不存在")
		return
	}
	if kind == "css" {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	} else {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	}
	_, _ = w.Write(data)
}

// ---------- 局域网同步 ----------

const lanPort = 17891

type lanState struct {
	mu       sync.Mutex
	enabled  bool
	code     string
	listener net.Listener
	snapshot map[string]any
	commands []string
}

var lan = &lanState{}

func lanCode() string {
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return strings.ToUpper(hex.EncodeToString(b))
}

// lanLocalIP 选局域网地址。captain 2026-12-13 实测网址打不开：
// 旧逻辑取第一个非回环 IPv4，knight 上取到未连以太网的
// 169.254 链路本地地址，手机同 Wi-Fi 路由不到。改法：优先默认
// 路由出口 IP（UDP dial 只选路不发包），排除链路本地、
// Tailscale CGNAT、Clash TUN 基准段；出口不可用时枚举网卡，
// 虚拟网卡降权、私有段优先。
func lanLocalIP() string {
	if conn, err := net.Dial("udp", "8.8.8.8:80"); err == nil {
		defer conn.Close()
		if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok {
			if ip4 := addr.IP.To4(); ip4 != nil && lanIPUsable(ip4) {
				return ip4.String()
			}
		}
	}
	var cands []lanCandidate
	ifaces, _ := net.Interfaces()
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if ipnet, ok := a.(*net.IPNet); ok {
				if ip4 := ipnet.IP.To4(); ip4 != nil {
					cands = append(cands, lanCandidate{ifc.Name, ip4})
				}
			}
		}
	}
	if ip := pickLanIP(cands); ip != nil {
		return ip.String()
	}
	return "127.0.0.1"
}

type lanCandidate struct {
	iface string
	ip    net.IP
}

// lanIPUsable 排除手机路由不到的地址：回环、169.254 链路本地、
// 100.64/10（Tailscale CGNAT）、198.18/15（Clash TUN 基准段）。
func lanIPUsable(ip net.IP) bool {
	ip4 := ip.To4()
	if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
		return false
	}
	if ip4[0] == 100 && ip4[1]&0xc0 == 64 {
		return false
	}
	if ip4[0] == 198 && ip4[1]&0xfe == 18 {
		return false
	}
	return true
}

func lanIfaceVirtual(name string) bool {
	n := strings.ToLower(name)
	for _, kw := range []string{"vmware", "virtual", "tailscale", "tun", "tap", "hyper-v", "docker", "wsl", "clash", "vethernet", "loopback"} {
		if strings.Contains(n, kw) {
			return true
		}
	}
	return false
}

// pickLanIP 从网卡候选里选局域网 IP：不可用地址剔除，
// 物理网卡优先于虚拟网卡，私有段优先于公网地址。
func pickLanIP(cands []lanCandidate) net.IP {
	best, bestScore := net.IP(nil), -1
	for _, c := range cands {
		if !lanIPUsable(c.ip) {
			continue
		}
		score := 0
		if !lanIfaceVirtual(c.iface) {
			score += 2
		}
		if c.ip.IsPrivate() {
			score++
		}
		if score > bestScore {
			best, bestScore = c.ip, score
		}
	}
	return best
}

const lanPage = `<!doctype html><meta charset="utf-8"><title>Lyrova 局域网同步</title>
<body style="font-family:sans-serif;background:#10131f;color:#e8ecf8;text-align:center;padding:40px">
<h2>Lyrova</h2><div id="now">加载中…</div>
<div style="margin-top:24px">
<button onclick="ctl('prev')" style="font-size:22px;padding:10px 22px">⏮</button>
<button onclick="ctl('toggle')" style="font-size:22px;padding:10px 22px">⏯</button>
<button onclick="ctl('next')" style="font-size:22px;padding:10px 22px">⏭</button></div>
<script>
const code=new URLSearchParams(location.search).get('code')||'';
async function tick(){try{const r=await fetch('/state?code='+code);const d=await r.json();
document.getElementById('now').textContent=d.song?((d.playing?'▶ ':'⏸ ')+d.song+' · '+d.artist):'未在播放';}catch(e){}}
async function ctl(a){await fetch('/control?code='+code,{method:'POST',body:a});setTimeout(tick,600)}
tick();setInterval(tick,3000);
</script></body>`

func (s *server) lanHandler() http.Handler {
	mux := http.NewServeMux()
	check := func(r *http.Request) bool {
		lan.mu.Lock()
		defer lan.mu.Unlock()
		return lan.enabled && lan.code != "" && r.URL.Query().Get("code") == lan.code
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if !check(r) {
			http.Error(w, "配对码不对", http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(lanPage))
	})
	mux.HandleFunc("/state", func(w http.ResponseWriter, r *http.Request) {
		if !check(r) {
			http.Error(w, "配对码不对", http.StatusForbidden)
			return
		}
		lan.mu.Lock()
		snap := lan.snapshot
		lan.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(snap)
	})
	mux.HandleFunc("/control", func(w http.ResponseWriter, r *http.Request) {
		if !check(r) || r.Method != http.MethodPost {
			http.Error(w, "配对码不对", http.StatusForbidden)
			return
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 64))
		action := strings.TrimSpace(string(body))
		if action != "prev" && action != "toggle" && action != "next" {
			http.Error(w, "动作不合法", http.StatusBadRequest)
			return
		}
		lan.mu.Lock()
		lan.commands = append(lan.commands, action)
		lan.mu.Unlock()
		_, _ = w.Write([]byte("ok"))
	})
	return mux
}

func (s *server) setLanEnabled(on bool) error {
	lan.mu.Lock()
	defer lan.mu.Unlock()
	if on == lan.enabled {
		return nil
	}
	if !on {
		lan.enabled = false
		lan.code = ""
		lan.commands = nil
		if lan.listener != nil {
			_ = lan.listener.Close()
			lan.listener = nil
		}
		return nil
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", lanPort))
	if err != nil {
		return err
	}
	lan.listener = ln
	lan.enabled = true
	lan.code = lanCode()
	go func() { _ = http.Serve(ln, s.lanHandler()) }()
	return nil
}

// GET 状态 / POST {enabled} 开关。返回局域网地址+配对码。
func (s *server) handleLan(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body struct {
			Enabled bool `json:"enabled"`
		}
		if err := decodeBody(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
			return
		}
		if err := s.setLanEnabled(body.Enabled); err != nil {
			writeErr(w, http.StatusInternalServerError, "lan_error", "局域网监听失败: "+err.Error())
			return
		}
	}
	lan.mu.Lock()
	defer lan.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": lan.enabled, "code": lan.code,
		"url": fmt.Sprintf("http://%s:%d/?code=%s", lanLocalIP(), lanPort, lan.code),
	})
}

// 前端推送当前播放状态（本机接口，不对外）。
func (s *server) handleLanState(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var snap map[string]any
	if err := decodeBody(r, &snap); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
		return
	}
	snap["updated_at"] = time.Now().Unix()
	lan.mu.Lock()
	lan.snapshot = snap
	lan.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// 前端轮询取远程控制命令（取走即清）。
func (s *server) handleLanCommands(w http.ResponseWriter, r *http.Request) {
	lan.mu.Lock()
	cmds := lan.commands
	lan.commands = nil
	enabled := lan.enabled
	lan.mu.Unlock()
	if cmds == nil {
		cmds = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"commands": cmds, "enabled": enabled})
}
