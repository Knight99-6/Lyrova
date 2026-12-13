package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// audioCache 是已播缓存：听过的歌自动下载到本地，LRU 淘汰。
// 默认上限 2GB 或 50 首（先到为准），可在设置里改。
// 缓存文件只供本机播放，不做分享和上传。
type audioCache struct {
	store   *store
	dir     string
	mu      sync.Mutex
	pending map[string]uint64      // hash -> 最新缓存下载任务序号
	locks   map[string]*sync.Mutex // 同一 hash 下载串行，防并发写同一文件
	seq     uint64
	client  *http.Client
	cookies func() string // 当前登录 Cookie（音频节点可能需要）
}

func newAudioCache(store *store, dir string, cookies func() string) *audioCache {
	return &audioCache{
		store:   store,
		dir:     dir,
		pending: map[string]uint64{},
		locks:   map[string]*sync.Mutex{},
		client:  &http.Client{Timeout: 10 * time.Minute},
		cookies: cookies,
	}
}

func (a *audioCache) maxBytes() int64 {
	v := a.store.getSetting("cache_max_bytes", "2147483648")
	var n int64
	if _, err := fmt.Sscanf(v, "%d", &n); err != nil || n <= 0 {
		return 2147483648
	}
	return n
}

func (a *audioCache) maxCount() int {
	v := a.store.getSetting("cache_max_count", "50")
	var n int
	if _, err := fmt.Sscanf(v, "%d", &n); err != nil || n <= 0 {
		return 50
	}
	return n
}

func (a *audioCache) filePath(hash, ext string) string {
	if ext == "" {
		ext = "mp3"
	}
	ext = strings.TrimPrefix(ext, ".")
	return filepath.Join(a.dir, hash+"."+ext)
}

// get 命中已下载完成的缓存时返回记录。
func (a *audioCache) get(hash string) (*cacheEntry, bool) {
	e, err := a.store.getCacheEntry(hash)
	if err != nil || !e.Complete {
		return nil, false
	}
	if _, err := os.Stat(e.Path); err != nil {
		return nil, false
	}
	return e, true
}

// cacheDownloadDelay 缓存下载延迟：以前播放一开始就整首
// 下载，与播放流抢同一条带宽双倍拉同一文件，缓冲慢
// （2026-12-13 captain 实报）。先让播放流把缓冲拉起来，
// 25 秒后再下缓存；链接 10 分钟内有效，不怕过期。
var cacheDownloadDelay = 25 * time.Second

// ensureDownload 播放开始后在后台把整首歌下载进缓存。
// force=false 时已缓存跳过；force=true 是切档重取后覆盖旧
// 缓存（降档也覆盖）。新任务取代同 hash 还没开下的旧任务：
// 缓存下载要延迟 25 秒，延迟期内切档的新档位下载若被旧任务
// 的 busy 挡掉，旧档位反而最后落盘覆盖，切换优先就破了
// （自查发现）。已在下载的旧任务跑完后，新任务再串行覆盖。
func (a *audioCache) ensureDownload(hash, url, ext, quality string, force bool) {
	if !force {
		if _, ok := a.get(hash); ok {
			return
		}
	}
	a.mu.Lock()
	a.seq++
	gen := a.seq
	a.pending[hash] = gen
	lock := a.locks[hash]
	if lock == nil {
		lock = &sync.Mutex{}
		a.locks[hash] = lock
	}
	a.mu.Unlock()

	go func() {
		if cacheDownloadDelay > 0 {
			time.Sleep(cacheDownloadDelay)
		}
		a.mu.Lock()
		superseded := a.pending[hash] != gen
		a.mu.Unlock()
		if superseded {
			return // 已有更新的档位任务，旧的不下
		}
		lock.Lock()
		defer lock.Unlock()
		a.mu.Lock()
		superseded = a.pending[hash] != gen
		a.mu.Unlock()
		if superseded {
			return
		}
		if err := a.download(hash, url, ext, quality); err != nil {
			// 缓存失败不影响播放：只记日志。
			fmt.Printf("[sidecar] 缓存下载失败 hash=%s: %v\n", hash, err)
		}
		a.mu.Lock()
		if a.pending[hash] == gen {
			delete(a.pending, hash)
		}
		a.mu.Unlock()
	}()
}

// downloadTo 把音频链接下载到 destPath：先写同目录临时文件，
// 文件头校验通过才原子 rename 到目标。校验失败只删临时文件，
// 目标处原有文件（旧缓存/占位文件）完好。缓存下载和
// 「下载到本地」共用这一条路。
func (a *audioCache) downloadTo(url, ext, destPath string) (int64, error) {
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("User-Agent", audioUA)
	setAudioReferer(req, url)
	if ck := a.cookies(); ck != "" {
		req.Header.Set("Cookie", ck)
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return 0, fmt.Errorf("音频下载 HTTP %d", resp.StatusCode)
	}
	if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
		return 0, err
	}
	tmpPath := destPath + ".tmp"
	f, err := os.Create(tmpPath)
	if err != nil {
		return 0, err
	}
	size, err := io.Copy(f, resp.Body)
	f.Close()
	if err != nil {
		os.Remove(tmpPath)
		return 0, err
	}
	// 校验文件头：酷狗偶尔返回错误页（HTML/JSON），之前只看 HTTP
	// 状态码就直接存进缓存，下次播缓存时音频元素直接 error。
	// 实测 2026-12-11 的缓存文件全部以 fLaC 开头，校验与此一致。
	// 校验放在 rename 之前对临时文件做：切档覆盖时校验失败
	// 只删临时文件，旧缓存完好可播。
	if !validAudioMagic(ext, tmpPath) {
		os.Remove(tmpPath)
		return 0, fmt.Errorf("音频文件头校验失败（ext=%s），疑似酷狗返回了错误页", ext)
	}
	if err := os.Rename(tmpPath, destPath); err != nil {
		os.Remove(tmpPath)
		return 0, err
	}
	return size, nil
}

func (a *audioCache) download(hash, url, ext, quality string) error {
	finalPath := a.filePath(hash, ext)
	// 覆盖时记下旧文件路径：新旧扩展名不同（mp3→flac）时
	// rename 不会动旧文件，元数据更新后要删掉它防磁盘泄漏；
	// LRU 总量按索引行算，覆盖只更新同一行，不会算重。
	oldEntry, _ := a.store.getCacheEntry(hash)
	size, err := a.downloadTo(url, ext, finalPath)
	if err != nil {
		return err
	}
	now := time.Now().Unix()
	_ = a.store.putCacheEntry(&cacheEntry{
		Hash: hash, Path: finalPath, Size: size, Ext: ext, Quality: quality,
		Complete: true, DownloadedAt: now, LastPlayedAt: now,
	})
	if oldEntry != nil && oldEntry.Path != "" && oldEntry.Path != finalPath {
		_ = os.Remove(oldEntry.Path)
	}
	a.enforce()
	return nil
}

// enforce 按 LRU 淘汰：先淘汰最久没播的，直到数量和体积都回到上限内。
func (a *audioCache) enforce() {
	maxBytes, maxCount := a.maxBytes(), a.maxCount()
	entries, err := a.store.listCacheEntries()
	if err != nil {
		return
	}
	count, total := a.store.cacheTotals()
	// entries 已按 last_played_at 升序排列，最久没播的在前。
	for _, e := range entries {
		if count <= maxCount && total <= maxBytes {
			break
		}
		if !e.Complete {
			continue
		}
		_ = os.Remove(e.Path)
		_ = a.store.deleteCacheEntry(e.Hash)
		count--
		total -= e.Size
	}
}

func (a *audioCache) status() map[string]any {
	count, total := a.store.cacheTotals()
	return map[string]any{
		"count": count, "bytes": total,
		"max_bytes": a.maxBytes(), "max_count": a.maxCount(),
		"dir": a.dir,
	}
}

func (a *audioCache) clear() error {
	entries, err := a.store.listCacheEntries()
	if err != nil {
		return err
	}
	for _, e := range entries {
		_ = os.Remove(e.Path)
		_ = a.store.deleteCacheEntry(e.Hash)
	}
	return nil
}

// list 列出已缓存歌曲（最近播的在前）。文件已被手动删掉的
// 记录不列出来——列了也播不了；索引行留着，LRU 淘汰时会清。
func (a *audioCache) list() ([]*cachedSong, error) {
	songs, err := a.store.listCachedSongs()
	if err != nil {
		return nil, err
	}
	out := songs[:0]
	for _, s := range songs {
		if _, err := os.Stat(s.Path); err == nil {
			out = append(out, s)
		}
	}
	return out, nil
}

// remove 删除单首缓存（文件 + 索引）。不存在也算成功，
// 前端连点删除不报错。
func (a *audioCache) remove(hash string) error {
	if e, err := a.store.getCacheEntry(hash); err == nil {
		_ = os.Remove(e.Path)
	}
	return a.store.deleteCacheEntry(hash)
}

// validAudioMagic 按扩展名校验文件头：flac 必须是 fLaC，
// ogg 必须是 OggS，mp3 必须是 ID3 或帧同步头（0xFF 0xE0..）。
func validAudioMagic(ext, path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	buf := make([]byte, 8)
	n, _ := io.ReadFull(f, buf)
	if n < 2 {
		return false
	}
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "flac":
		return n >= 4 && string(buf[:4]) == "fLaC"
	case "ogg":
		return n >= 4 && string(buf[:4]) == "OggS"
	case "m4a", "mp4", "m4s", "aac":
		// MP4 盒：前 4 字节长度、4-8 字节 ftyp（B站音频段）。
		return n >= 8 && string(buf[4:8]) == "ftyp"
	default: // mp3
		return (n >= 3 && string(buf[:3]) == "ID3") ||
			(buf[0] == 0xFF && buf[1]&0xE0 == 0xE0)
	}
}

// probeURL 对播放链接做 Range 探测：不断开、不下载整首，
// 只确认链接有效、支持断点续传、拿到体积和类型。
func probeURL(url, cookie string) (map[string]any, error) {
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", audioUA)
	req.Header.Set("Range", "bytes=0-1023")
	setAudioReferer(req, url)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	// 只读一小段就关掉，验证能出数据即可。
	buf := make([]byte, 16)
	n, _ := io.ReadFull(resp.Body, buf)
	ct := resp.Header.Get("Content-Type")
	cl := resp.Header.Get("Content-Length")
	cr := resp.Header.Get("Content-Range")
	return map[string]any{
		"status": resp.StatusCode, "content_type": ct,
		"content_length": cl, "content_range": cr,
		"accept_ranges": resp.Header.Get("Accept-Ranges"),
		"probe_bytes":   n,
		"url_host":      resp.Request.URL.Host,
	}, nil
}
