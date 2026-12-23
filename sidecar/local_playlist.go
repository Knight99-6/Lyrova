package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 本地歌单：用户在 Lyrova 里自建的歌单，只存本机 SQLite，
// 不同步酷狗云歌单。歌曲行存 Song 的展示字段 + Extra JSON
// （分档 hash、album_audio_id、artist_id 等取链要用的都在 Extra 里）。

var errLocalPlaylistNotFound = errors.New("本地歌单不存在")

type localPlaylist struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Count     int    `json:"count"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
}

func (s *store) createLocalPlaylist(name string) (int64, error) {
	now := time.Now().Unix()
	res, err := s.db.Exec(
		`INSERT INTO local_playlists(name,created_at,updated_at) VALUES(?,?,?)`,
		name, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *store) listLocalPlaylists() ([]localPlaylist, error) {
	rows, err := s.db.Query(`
		SELECT p.id, p.name, p.created_at, p.updated_at, COUNT(i.hash)
		FROM local_playlists p
		LEFT JOIN local_playlist_items i ON i.playlist_id = p.id
		GROUP BY p.id
		ORDER BY p.updated_at DESC, p.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []localPlaylist{}
	for rows.Next() {
		var p localPlaylist
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt, &p.Count); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *store) renameLocalPlaylist(id int64, name string) error {
	res, err := s.db.Exec(
		`UPDATE local_playlists SET name=?, updated_at=? WHERE id=?`,
		name, time.Now().Unix(), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return errLocalPlaylistNotFound
	}
	return nil
}

// deleteLocalPlaylist 级联删 items。歌单不存在也算成功
// （与收藏/缓存删除一致，前端连点不报错）。
func (s *store) deleteLocalPlaylist(id int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM local_playlist_items WHERE playlist_id=?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM local_playlists WHERE id=?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *store) localPlaylistExists(id int64) bool {
	var n int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM local_playlists WHERE id=?`, id).Scan(&n)
	return n > 0
}

// localPlaylistName 查歌单名（导入合并时回显目标歌单名、
// 不改名）；不存在回 ok=false。
func (s *store) localPlaylistName(id int64) (string, bool) {
	var name string
	err := s.db.QueryRow(`SELECT name FROM local_playlists WHERE id=?`, id).Scan(&name)
	return name, err == nil
}

// addLocalPlaylistItem 往歌单加歌：同 hash 重复添加忽略
// （不改位置、不报错），新歌排到末尾。返回是否真插入，
// 导入去重提示靠它把重复与无标识分开计数。
func (s *store) addLocalPlaylistItem(playlistID int64, song model.Song) (bool, error) {
	if !s.localPlaylistExists(playlistID) {
		return false, errLocalPlaylistNotFound
	}
	hash := strings.TrimSpace(song.ID)
	if hash == "" && song.Extra != nil {
		hash = strings.TrimSpace(song.Extra["hash"])
	}
	if hash == "" {
		return false, fmt.Errorf("歌曲缺少 hash")
	}
	extra := map[string]string{}
	for k, v := range song.Extra {
		extra[k] = v
	}
	if extra["hash"] == "" {
		extra["hash"] = hash
	}
	// AlbumID 没有独立列，塞进 extra 保住，读出时还原。
	if song.AlbumID != "" && extra["album_id"] == "" {
		extra["album_id"] = song.AlbumID
	}
	if song.Source != "" && extra["source"] == "" {
		extra["source"] = song.Source
	}
	extraJSON, err := json.Marshal(extra)
	if err != nil {
		return false, err
	}
	var pos int
	_ = s.db.QueryRow(
		`SELECT COALESCE(MAX(position),-1)+1 FROM local_playlist_items WHERE playlist_id=?`,
		playlistID).Scan(&pos)
	res, err := s.db.Exec(
		`INSERT OR IGNORE INTO local_playlist_items
		 (playlist_id,hash,name,artist,album,cover,duration,extra,position,added_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?)`,
		playlistID, hash, song.Name, song.Artist, song.Album, song.Cover,
		song.Duration, string(extraJSON), pos, time.Now().Unix())
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		_, _ = s.db.Exec(`UPDATE local_playlists SET updated_at=? WHERE id=?`,
			time.Now().Unix(), playlistID)
	}
	return n > 0, nil
}

func (s *store) listLocalPlaylistItems(playlistID int64) ([]model.Song, error) {
	if !s.localPlaylistExists(playlistID) {
		return nil, errLocalPlaylistNotFound
	}
	rows, err := s.db.Query(
		`SELECT hash,name,artist,album,cover,duration,extra
		 FROM local_playlist_items WHERE playlist_id=?
		 ORDER BY position ASC, added_at ASC`, playlistID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Song{}
	for rows.Next() {
		var hash, name, artist, album, cover, extraJSON sql.NullString
		var duration sql.NullInt64
		if err := rows.Scan(&hash, &name, &artist, &album, &cover, &duration, &extraJSON); err != nil {
			return nil, err
		}
		extra := map[string]string{}
		if extraJSON.Valid && extraJSON.String != "" {
			_ = json.Unmarshal([]byte(extraJSON.String), &extra)
		}
		if extra["hash"] == "" {
			extra["hash"] = hash.String
		}
		source := extra["source"]
		if source == "" {
			source = "kugou"
		}
		out = append(out, model.Song{
			Source:   source,
			ID:       hash.String,
			Name:     name.String,
			Artist:   artist.String,
			Album:    album.String,
			AlbumID:  extra["album_id"],
			Cover:    cover.String,
			Duration: int(duration.Int64),
			Link:     fmt.Sprintf("https://www.kugou.com/song/#hash=%s", hash.String),
			Extra:    extra,
		})
	}
	return out, rows.Err()
}

// removeLocalPlaylistItem 删歌单里的一首；不存在也算成功。
// 返回是否真删掉一行。签名与函数体对齐（此前声明只回
// error、函数体回 (bool,error)，Go 编译不过）。
func (s *store) removeLocalPlaylistItem(playlistID int64, hash string) (bool, error) {
	res, err := s.db.Exec(
		`DELETE FROM local_playlist_items WHERE playlist_id=? AND hash=?`,
		playlistID, hash)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		_, _ = s.db.Exec(`UPDATE local_playlists SET updated_at=? WHERE id=?`,
			time.Now().Unix(), playlistID)
	}
	return n > 0, nil
}

// ---------- HTTP ----------

// flexInt64 接受 JSON 数字或数字字符串（前端 id 可能是 string）。
type flexInt64 int64

func (f *flexInt64) UnmarshalJSON(b []byte) error {
	s := strings.Trim(strings.TrimSpace(string(b)), `"`)
	if s == "" || s == "null" {
		*f = 0
		return nil
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return fmt.Errorf("不是整数: %s", s)
	}
	*f = flexInt64(n)
	return nil
}

func parseLocalPlaylistID(r *http.Request) (int64, error) {
	// 前端拉歌单歌曲传 playlist_id（与加/删歌一致），
	// 改名/删歌单传 id；两种都认，别再报缺少 id
	// （captain 实报点开本地歌单报错）。
	raw := strings.TrimSpace(r.URL.Query().Get("id"))
	if raw == "" {
		raw = strings.TrimSpace(r.URL.Query().Get("playlist_id"))
	}
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("缺少合法的 id 参数")
	}
	return id, nil
}

func validLocalPlaylistName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("歌单名不能为空")
	}
	if len([]rune(name)) > 100 {
		return "", fmt.Errorf("歌单名太长（最多 100 字）")
	}
	return name, nil
}

func (s *server) handleLocalPlaylists(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		items, err := s.store.listLocalPlaylists()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var body struct {
			Name string `json:"name"`
		}
		if err := decodeBody(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败")
			return
		}
		name, err := validLocalPlaylistName(body.Name)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		id, err := s.store.createLocalPlaylist(name)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": id, "name": name})
	case http.MethodPut:
		id, err := parseLocalPlaylistID(r)
		var body struct {
			// 前端请求体也带 id；严格解析没这字段会整单拒收
			// unknown field "id"，改名一直失败。收下作兜底。
			ID   flexInt64 `json:"id"`
			Name string    `json:"name"`
		}
		if err := decodeBody(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败")
			return
		}
		if err != nil || id <= 0 {
			id = int64(body.ID)
		}
		if id <= 0 {
			writeErr(w, http.StatusBadRequest, "bad_request", "缺少合法的 id 参数")
			return
		}
		name, err := validLocalPlaylistName(body.Name)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		if err := s.store.renameLocalPlaylist(id, name); err != nil {
			if errors.Is(err, errLocalPlaylistNotFound) {
				writeErr(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id, "name": name})
	case http.MethodDelete:
		id, err := parseLocalPlaylistID(r)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		if err := s.store.deleteLocalPlaylist(id); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/PUT/DELETE")
	}
}

func (s *server) handleLocalPlaylistItems(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		id, err := parseLocalPlaylistID(r)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		items, err := s.store.listLocalPlaylistItems(id)
		if err != nil {
			if errors.Is(err, errLocalPlaylistNotFound) {
				writeErr(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		var body struct {
			PlaylistID flexInt64 `json:"playlist_id"`
			// 前端一直带 hash（=song.id）；decodeBody 严格解析，
			// 结构体没这字段就整单拒收 unknown field "hash"
			// （captain 实报加本地歌单报错）。收下并作 id 兜底。
			Hash string      `json:"hash"`
			Song *model.Song `json:"song"`
		}
		if err := decodeBody(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败: "+err.Error())
			return
		}
		if body.PlaylistID <= 0 || body.Song == nil {
			writeErr(w, http.StatusBadRequest, "bad_request", "需要 playlist_id 和 song")
			return
		}
		if strings.TrimSpace(body.Song.ID) == "" {
			body.Song.ID = strings.TrimSpace(body.Hash)
		}
		if _, err := s.store.addLocalPlaylistItem(int64(body.PlaylistID), *body.Song); err != nil {
			if errors.Is(err, errLocalPlaylistNotFound) {
				writeErr(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeErr(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete:
		pid, err := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("playlist_id")), 10, 64)
		hash := strings.TrimSpace(r.URL.Query().Get("hash"))
		if err != nil || pid <= 0 || hash == "" {
			writeErr(w, http.StatusBadRequest, "bad_request", "需要 playlist_id 和 hash 参数")
			return
		}
		if _, err := s.store.removeLocalPlaylistItem(pid, hash); err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET/POST/DELETE")
	}
}

// ---------- 从其他平台导入歌单为本地歌单 ----------
// captain 要求导入按钮：已登录平台（酷狗/网易云/QQ/汽水）的
// 歌单整单导入本地，歌曲名/歌手/时长/来源/Extra 保存，
// 播放走来源直取或严格补播（现有取链链路按 Source 分流）。
// importSongsForTest 测试注入点，生产为 nil。
var importSongsForTest func(platform, playlistID string) ([]model.Song, error)

func (s *server) handleLocalPlaylistImport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 POST")
		return
	}
	var body struct {
		Platform   string `json:"platform"`
		PlaylistID string `json:"playlist_id"`
		ID         string `json:"id"`
		Name       string `json:"name"`
		// TargetID 合并进已有本地歌单（第 2 项）：>0 时不新建，
		// 歌曲并入该歌单、同标识去重计数，歌单名不改；
		// target_playlist_id 为同义别名，target_id 优先。
		TargetID         flexInt64 `json:"target_id"`
		// Songs 前端已取好的歌曲（Apple 网页登录歌单经伴侣窗
		// 读取，sidecar 无凭据直取，歌曲随导入请求进来）。
		Songs []model.Song `json:"songs,omitempty"`
		TargetPlaylistID flexInt64 `json:"target_playlist_id"`
	}
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "请求体解析失败")
		return
	}
	platform := strings.TrimSpace(body.Platform)
	playlistID := strings.TrimSpace(body.PlaylistID)
	if playlistID == "" {
		playlistID = strings.TrimSpace(body.ID)
	}
	if playlistID == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 playlist_id")
		return
	}
	targetID := int64(body.TargetID)
	if targetID <= 0 {
		targetID = int64(body.TargetPlaylistID)
	}
	// 合并目标先验存在再去平台取歌：目标不存在直接 404，
	// 不白取一趟歌单、更不悄悄新建一个顶替。
	targetName := ""
	if targetID > 0 {
		name, ok := s.store.localPlaylistName(targetID)
		if !ok {
			writeErr(w, http.StatusNotFound, "not_found", errLocalPlaylistNotFound.Error())
			return
		}
		targetName = name
	}
	var songs []model.Song
	var err error
	if len(body.Songs) > 0 {
		songs = body.Songs
	} else if importSongsForTest != nil {
		songs, err = importSongsForTest(platform, playlistID)
	} else {
		switch platform {
		case "kugou", kugouLitePlatform:
			client := s.kg
			label := "酷狗"
			if platform == kugouLitePlatform {
				client = s.kgLite
				label = "酷狗概念版"
			}
			if client == nil || !client.LoggedIn() {
				writeErr(w, http.StatusUnauthorized, "not_logged_in", "还没登录"+label)
				return
			}
			songs, err = withTimeout(60*time.Second, func() ([]model.Song, error) {
				return client.GetPlaylistSongs(playlistID)
			})
		case "netease", "qq", "soda", "spotify", "apple":
			name := platformPlaylistNames[platform]
			cookie := s.platformCookie(platform)
			if cookie == "" && !s.officialPlatformLoggedIn(platform) {
				writeErr(w, http.StatusUnauthorized, "not_logged_in", "还没登录"+name)
				return
			}
			client := s.playlistClientFor(platform, cookie)
			songs, err = withTimeout(60*time.Second, func() ([]model.Song, error) {
				return client.GetPlaylistSongs(playlistID)
			})
		default:
			writeErr(w, http.StatusBadRequest, "bad_request", "平台不合法（支持酷狗/酷狗概念版/网易云/QQ音乐/汽水/Spotify/Apple Music）")
			return
		}
	}
	if err != nil {
		writeErr(w, http.StatusBadGateway, "platform_error", "取歌单歌曲失败: "+err.Error())
		return
	}
	if len(songs) == 0 {
		writeErr(w, http.StatusBadGateway, "platform_error", "这个歌单没有歌曲，未导入")
		return
	}
	merged := targetID > 0
	name := targetName
	id := targetID
	if !merged {
		var nameErr error
		name, nameErr = validLocalPlaylistName(body.Name)
		if nameErr != nil {
			name = "导入歌单"
		}
		id, err = s.store.createLocalPlaylist(name)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
			return
		}
	}
	added, skipped, duplicates := 0, 0, 0
	for _, song := range songs {
		if strings.TrimSpace(song.Source) == "" {
			song.Source = platform
		}
		inserted, err := s.store.addLocalPlaylistItem(id, song)
		if err != nil {
			skipped++
			continue
		}
		if !inserted {
			duplicates++
			continue
		}
		added++
	}
	if added == 0 && duplicates == 0 {
		// 全是无标识歌曲：新建的空歌单删掉不留垃圾；合并时
		// 目标歌单原样不动，只报错。
		if !merged {
			_ = s.store.deleteLocalPlaylist(id)
		}
		writeErr(w, http.StatusBadGateway, "platform_error", "歌单歌曲都缺少标识，未导入")
		return
	}
	// 合并时 added=0 但 duplicates>0 是成功（歌都已在目标
	// 歌单里），照常回计数让前端提示「已全部在歌单中」。
	resp := map[string]any{
		"ok": true, "id": id, "name": name, "platform": platform,
		"added": added, "skipped": skipped, "duplicates": duplicates, "total": len(songs),
		"merged": merged,
	}
	if merged {
		resp["target_id"] = targetID
	}
	writeJSON(w, http.StatusOK, resp)
}
