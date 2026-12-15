package main

import (
	"database/sql"
	"encoding/json"
	"time"

	_ "modernc.org/sqlite"
)

// store 是本地 SQLite：只存播放历史、收藏、搜索历史、歌词缓存、
// 音频缓存索引和设置。不存曲库索引（captain 本地没音乐）。
type store struct {
	db *sql.DB
}

func openStore(path string) (*store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	s := &store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *store) Close() error { return s.db.Close() }

func (s *store) migrate() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS history (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			hash TEXT NOT NULL, name TEXT, artist TEXT, album TEXT,
			cover TEXT, duration INTEGER, played_at INTEGER NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_history_played ON history(played_at DESC)`,
		`CREATE TABLE IF NOT EXISTS favorites (
			hash TEXT PRIMARY KEY, name TEXT, artist TEXT, album TEXT,
			cover TEXT, duration INTEGER, added_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS search_history (
			q TEXT PRIMARY KEY, searched_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS lyric_cache (
			hash TEXT PRIMARY KEY, text TEXT NOT NULL, fetched_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS audio_cache (
			hash TEXT PRIMARY KEY, path TEXT NOT NULL, size INTEGER NOT NULL,
			ext TEXT, quality TEXT, complete INTEGER NOT NULL DEFAULT 0,
			downloaded_at INTEGER NOT NULL, last_played_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS settings (
			key TEXT PRIMARY KEY, value TEXT NOT NULL
		)`,
		// 歌曲记忆：每首歌一套配置 JSON，按 hash 存。
		`CREATE TABLE IF NOT EXISTS song_memory (
			hash TEXT PRIMARY KEY, config TEXT NOT NULL, updated_at INTEGER NOT NULL
		)`,
		// 本地歌单：用户自建歌单，与酷狗云歌单无关，只存本机。
		// items 的 extra 是 Song.Extra 的 JSON（分档 hash、
		// album_audio_id 等），点播取链靠它，不能丢。
		`CREATE TABLE IF NOT EXISTS local_playlists (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS local_playlist_items (
			playlist_id INTEGER NOT NULL, hash TEXT NOT NULL,
			name TEXT, artist TEXT, album TEXT, cover TEXT,
			duration INTEGER, extra TEXT,
			position INTEGER NOT NULL, added_at INTEGER NOT NULL,
			PRIMARY KEY (playlist_id, hash)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_local_playlist_items_pos
			ON local_playlist_items(playlist_id, position)`,
		// 酷狗云歌单缓存：App token 与手机互踢被拒时回退上次
		// 成功结果，歌单不消失（网页 Cookie 拿不到云歌单）。
		`CREATE TABLE IF NOT EXISTS playlist_cache (
			key TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL
		)`,
	}
	for _, st := range stmts {
		if _, err := s.db.Exec(st); err != nil {
			return err
		}
	}
	// 历史/收藏补 extra 列（Source+Extra JSON）：旧表没有，
	// 非酷狗歌只存 hash 会被当酷狗取链播不了（captain 实报
	// 网易云歌单能播、播放历史播不了）。
	for _, table := range []string{"history", "favorites"} {
		if err := s.addColumnIfMissing(table, "extra", "TEXT"); err != nil {
			return err
		}
	}
	return nil
}

func (s *store) addColumnIfMissing(table, column, decl string) error {
	rows, err := s.db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if name == column {
			return rows.Err()
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()
	_, err = s.db.Exec(`ALTER TABLE ` + table + ` ADD COLUMN ` + column + ` ` + decl)
	return err
}

type songMeta struct {
	Hash     string            `json:"hash"`
	Name     string            `json:"name"`
	Artist   string            `json:"artist"`
	Album    string            `json:"album"`
	Cover    string            `json:"cover"`
	Duration int               `json:"duration"`
	Source   string            `json:"source,omitempty"`
	Extra    map[string]string `json:"extra,omitempty"`
}

// metaExtraJSON 把 Source 并进 Extra 存一列，读出还原；
// 与本地歌单 items 同一套存法。
func metaExtraJSON(m songMeta) string {
	extra := map[string]string{}
	for k, v := range m.Extra {
		extra[k] = v
	}
	if m.Source != "" && extra["source"] == "" {
		extra["source"] = m.Source
	}
	if len(extra) == 0 {
		return ""
	}
	b, _ := json.Marshal(extra)
	return string(b)
}

func metaSourceExtra(extraJSON string) (string, map[string]string) {
	extra := map[string]string{}
	if extraJSON != "" {
		_ = json.Unmarshal([]byte(extraJSON), &extra)
	}
	source := extra["source"]
	if source == "" {
		source = "kugou"
	}
	return source, extra
}

func (s *store) addHistory(m songMeta) error {
	_, err := s.db.Exec(
		`INSERT INTO history(hash,name,artist,album,cover,duration,extra,played_at) VALUES(?,?,?,?,?,?,?,?)`,
		m.Hash, m.Name, m.Artist, m.Album, m.Cover, m.Duration, metaExtraJSON(m), time.Now().Unix(),
	)
	return err
}

func (s *store) listHistory(limit int) ([]map[string]any, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(
		`SELECT hash,COALESCE(name,''),COALESCE(artist,''),COALESCE(album,''),COALESCE(cover,''),COALESCE(duration,0),COALESCE(extra,''),MAX(played_at) AS t FROM history GROUP BY hash ORDER BY t DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var m songMeta
		var extraJSON string
		var t int64
		if err := rows.Scan(&m.Hash, &m.Name, &m.Artist, &m.Album, &m.Cover, &m.Duration, &extraJSON, &t); err != nil {
			return nil, err
		}
		source, extra := metaSourceExtra(extraJSON)
		out = append(out, map[string]any{
			"hash": m.Hash, "name": m.Name, "artist": m.Artist, "album": m.Album,
			"cover": m.Cover, "duration": m.Duration, "played_at": t,
			"source": source, "extra": extra,
		})
	}
	return out, rows.Err()
}

// weeklyStats 听歌周报聚合（captain 批准队列第 1 批）：
// history 每次播放落一行，按 since 起聚合真实播放次数。
// 实际收听时长没记录，estimated_seconds 是按每次播放的
// 歌曲全长累计的估算，前端界面明说口径，不冒充真实时长。
func (s *store) weeklyStats(since int64, days int) (map[string]any, error) {
	var totalPlays, distinctSongs, distinctArtists, estimatedSeconds int64
	err := s.db.QueryRow(
		`SELECT COUNT(*), COUNT(DISTINCT hash),
			COUNT(DISTINCT NULLIF(TRIM(COALESCE(artist,'')),'')),
			COALESCE(SUM(COALESCE(duration,0)),0)
		 FROM history WHERE played_at >= ?`, since,
	).Scan(&totalPlays, &distinctSongs, &distinctArtists, &estimatedSeconds)
	if err != nil {
		return nil, err
	}

	topSongs := []map[string]any{}
	rows, err := s.db.Query(
		`SELECT hash, COALESCE(MAX(name),''), COALESCE(MAX(artist),''),
			COALESCE(MAX(album),''), COALESCE(MAX(cover),''),
			COALESCE(MAX(duration),0), COALESCE(MAX(extra),''),
			COUNT(*) AS plays, MAX(played_at) AS last_played
		 FROM history WHERE played_at >= ?
		 GROUP BY hash ORDER BY plays DESC, last_played DESC LIMIT 10`, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var m songMeta
		var extraJSON string
		var plays, lastPlayed int64
		if err := rows.Scan(&m.Hash, &m.Name, &m.Artist, &m.Album, &m.Cover,
			&m.Duration, &extraJSON, &plays, &lastPlayed); err != nil {
			rows.Close()
			return nil, err
		}
		source, extra := metaSourceExtra(extraJSON)
		topSongs = append(topSongs, map[string]any{
			"id": m.Hash, "hash": m.Hash, "name": m.Name, "artist": m.Artist,
			"album": m.Album, "cover": m.Cover, "duration": m.Duration,
			"source": source, "extra": extra,
			"plays": plays, "last_played_at": lastPlayed,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	topArtists := []map[string]any{}
	rows, err = s.db.Query(
		`SELECT TRIM(artist) AS a, COUNT(*) AS plays, COUNT(DISTINCT hash) AS songs
		 FROM history
		 WHERE played_at >= ? AND TRIM(COALESCE(artist,'')) <> ''
		 GROUP BY a ORDER BY plays DESC, songs DESC LIMIT 10`, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var artist string
		var plays, songs int64
		if err := rows.Scan(&artist, &plays, &songs); err != nil {
			rows.Close()
			return nil, err
		}
		topArtists = append(topArtists, map[string]any{
			"artist": artist, "plays": plays, "songs": songs,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	daily := []map[string]any{}
	rows, err = s.db.Query(
		`SELECT date(played_at, 'unixepoch', 'localtime') AS d, COUNT(*) AS plays
		 FROM history WHERE played_at >= ?
		 GROUP BY d ORDER BY d ASC`, since)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var date string
		var plays int64
		if err := rows.Scan(&date, &plays); err != nil {
			rows.Close()
			return nil, err
		}
		daily = append(daily, map[string]any{"date": date, "plays": plays})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	return map[string]any{
		"days":              days,
		"since":             since,
		"total_plays":       totalPlays,
		"distinct_songs":    distinctSongs,
		"distinct_artists":  distinctArtists,
		"estimated_seconds": estimatedSeconds,
		"top_songs":         topSongs,
		"top_artists":       topArtists,
		"daily":             daily,
	}, nil
}

func (s *store) addFavorite(m songMeta) error {
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO favorites(hash,name,artist,album,cover,duration,extra,added_at) VALUES(?,?,?,?,?,?,?,?)`,
		m.Hash, m.Name, m.Artist, m.Album, m.Cover, m.Duration, metaExtraJSON(m), time.Now().Unix(),
	)
	return err
}

func (s *store) removeFavorite(hash string) error {
	_, err := s.db.Exec(`DELETE FROM favorites WHERE hash=?`, hash)
	return err
}

func (s *store) listFavorites() ([]map[string]any, error) {
	rows, err := s.db.Query(
		`SELECT hash,COALESCE(name,''),COALESCE(artist,''),COALESCE(album,''),COALESCE(cover,''),COALESCE(duration,0),COALESCE(extra,''),added_at FROM favorites ORDER BY added_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var m songMeta
		var extraJSON string
		var t int64
		if err := rows.Scan(&m.Hash, &m.Name, &m.Artist, &m.Album, &m.Cover, &m.Duration, &extraJSON, &t); err != nil {
			return nil, err
		}
		source, extra := metaSourceExtra(extraJSON)
		out = append(out, map[string]any{
			"hash": m.Hash, "name": m.Name, "artist": m.Artist, "album": m.Album,
			"cover": m.Cover, "duration": m.Duration, "added_at": t,
			"source": source, "extra": extra,
		})
	}
	return out, rows.Err()
}

func (s *store) isFavorite(hash string) bool {
	var n int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM favorites WHERE hash=?`, hash).Scan(&n)
	return n > 0
}

func (s *store) addSearchHistory(q string) error {
	if _, err := s.db.Exec(
		`INSERT OR REPLACE INTO search_history(q,searched_at) VALUES(?,?)`, q, time.Now().Unix()); err != nil {
		return err
	}
	// 只留最近 50 条，表不无限涨。
	_, err := s.db.Exec(`DELETE FROM search_history WHERE q NOT IN
		(SELECT q FROM search_history ORDER BY searched_at DESC LIMIT 50)`)
	return err
}

func (s *store) removeSearchHistory(q string) error {
	_, err := s.db.Exec(`DELETE FROM search_history WHERE q=?`, q)
	return err
}

func (s *store) clearSearchHistory() error {
	_, err := s.db.Exec(`DELETE FROM search_history`)
	return err
}

func (s *store) clearHistory() error {
	_, err := s.db.Exec(`DELETE FROM history`)
	return err
}

func (s *store) listSearchHistory(limit int) ([]string, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	rows, err := s.db.Query(`SELECT q FROM search_history ORDER BY searched_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var q string
		if err := rows.Scan(&q); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func (s *store) getLyric(hash string) (string, bool) {
	var text string
	err := s.db.QueryRow(`SELECT text FROM lyric_cache WHERE hash=?`, hash).Scan(&text)
	return text, err == nil
}

func (s *store) putLyric(hash, text string) error {
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO lyric_cache(hash,text,fetched_at) VALUES(?,?,?)`,
		hash, text, time.Now().Unix())
	return err
}

func (s *store) getSetting(key string, def string) string {
	var v string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&v); err != nil {
		return def
	}
	return v
}

func (s *store) setSetting(key, value string) error {
	_, err := s.db.Exec(`INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)`, key, value)
	return err
}

func (s *store) getSettings() (map[string]string, error) {
	rows, err := s.db.Query(`SELECT key,value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// cacheEntry 是音频缓存的一条索引记录。
type cacheEntry struct {
	Hash         string `json:"hash"`
	Path         string `json:"-"`
	Size         int64  `json:"size"`
	Ext          string `json:"ext"`
	Quality      string `json:"quality"`
	Complete     bool   `json:"complete"`
	DownloadedAt int64  `json:"downloaded_at"`
	LastPlayedAt int64  `json:"last_played_at"`
}

func (s *store) getCacheEntry(hash string) (*cacheEntry, error) {
	var e cacheEntry
	var complete int
	err := s.db.QueryRow(
		`SELECT hash,path,size,ext,quality,complete,downloaded_at,last_played_at FROM audio_cache WHERE hash=?`,
		hash).Scan(&e.Hash, &e.Path, &e.Size, &e.Ext, &e.Quality, &complete, &e.DownloadedAt, &e.LastPlayedAt)
	if err != nil {
		return nil, err
	}
	e.Complete = complete == 1
	return &e, nil
}

func (s *store) putCacheEntry(e *cacheEntry) error {
	complete := 0
	if e.Complete {
		complete = 1
	}
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO audio_cache(hash,path,size,ext,quality,complete,downloaded_at,last_played_at) VALUES(?,?,?,?,?,?,?,?)`,
		e.Hash, e.Path, e.Size, e.Ext, e.Quality, complete, e.DownloadedAt, e.LastPlayedAt)
	return err
}

func (s *store) touchCache(hash string) {
	_, _ = s.db.Exec(`UPDATE audio_cache SET last_played_at=? WHERE hash=?`, time.Now().Unix(), hash)
}

func (s *store) deleteCacheEntry(hash string) error {
	_, err := s.db.Exec(`DELETE FROM audio_cache WHERE hash=?`, hash)
	return err
}

func (s *store) listCacheEntries() ([]*cacheEntry, error) {
	rows, err := s.db.Query(
		`SELECT hash,path,size,ext,quality,complete,downloaded_at,last_played_at FROM audio_cache ORDER BY last_played_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*cacheEntry
	for rows.Next() {
		var e cacheEntry
		var complete int
		if err := rows.Scan(&e.Hash, &e.Path, &e.Size, &e.Ext, &e.Quality, &complete, &e.DownloadedAt, &e.LastPlayedAt); err != nil {
			return nil, err
		}
		e.Complete = complete == 1
		out = append(out, &e)
	}
	return out, rows.Err()
}

func (s *store) cacheTotals() (count int, bytes int64) {
	_ = s.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(size),0) FROM audio_cache WHERE complete=1`).Scan(&count, &bytes)
	return count, bytes
}

// cachedSong 是已缓存列表的一行：audio_cache 本身只存 hash 和文件
// 信息，歌名/歌手/封面从播放历史（优先）或收藏里按 hash 补，
// 两边都没有的（例如历史被清过）名字留空，前端用 hash 占位。
type cachedSong struct {
	Hash         string `json:"hash"`
	Name         string `json:"name"`
	Artist       string `json:"artist"`
	Album        string `json:"album"`
	Cover        string `json:"cover"`
	Duration     int    `json:"duration"`
	Quality      string `json:"quality"`
	Ext          string `json:"ext"`
	Size         int64  `json:"size"`
	Path         string `json:"-"`
	DownloadedAt int64  `json:"downloaded_at"`
	LastPlayedAt int64  `json:"last_played_at"`
}

func (s *store) listCachedSongs() ([]*cachedSong, error) {
	rows, err := s.db.Query(`
		SELECT c.hash, c.path, c.size, c.ext, c.quality,
		       c.downloaded_at, c.last_played_at,
		       COALESCE(h.name, f.name, ''), COALESCE(h.artist, f.artist, ''),
		       COALESCE(h.album, f.album, ''), COALESCE(h.cover, f.cover, ''),
		       COALESCE(h.duration, f.duration, 0)
		FROM audio_cache c
		LEFT JOIN (
			SELECT hash, name, artist, album, cover, duration, MAX(played_at)
			FROM history GROUP BY hash
		) h ON h.hash = c.hash
		LEFT JOIN favorites f ON f.hash = c.hash
		WHERE c.complete = 1
		ORDER BY c.last_played_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*cachedSong{}
	for rows.Next() {
		var c cachedSong
		if err := rows.Scan(&c.Hash, &c.Path, &c.Size, &c.Ext, &c.Quality,
			&c.DownloadedAt, &c.LastPlayedAt,
			&c.Name, &c.Artist, &c.Album, &c.Cover, &c.Duration); err != nil {
			return nil, err
		}
		out = append(out, &c)
	}
	return out, rows.Err()
}

func toJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// 歌曲记忆配置：前端拼好的 JSON 原样存取，字段归一化在前端。
func (s *store) getSongMemory(hash string) (string, bool) {
	var cfg string
	err := s.db.QueryRow(`SELECT config FROM song_memory WHERE hash=?`, hash).Scan(&cfg)
	return cfg, err == nil
}

func (s *store) listSongMemory() ([]map[string]any, error) {
	rows, err := s.db.Query(`SELECT hash,config FROM song_memory ORDER BY updated_at DESC`)
	if err != nil { return nil, err }
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var hash, cfg string
		if err := rows.Scan(&hash, &cfg); err != nil { return nil, err }
		var parsed map[string]any
		if json.Unmarshal([]byte(cfg), &parsed) == nil {
			out = append(out, map[string]any{"hash": hash, "config": parsed})
		}
	}
	return out, rows.Err()
}
func (s *store) clearSongMemory() (int64, error) {
	res, err := s.db.Exec(`DELETE FROM song_memory`)
	if err != nil { return 0, err }
	return res.RowsAffected()
}
func (s *store) putSongMemory(hash, config string) error {
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO song_memory(hash,config,updated_at) VALUES(?,?,?)`,
		hash, config, time.Now().Unix())
	return err
}

// 云歌单缓存（歌单列表/歌单歌曲 JSON 原样存取）。
func (s *store) putPlaylistCache(key, jsonText string) error {
	_, err := s.db.Exec(
		`INSERT OR REPLACE INTO playlist_cache(key,json,updated_at) VALUES(?,?,?)`,
		key, jsonText, time.Now().Unix())
	return err
}

func (s *store) getPlaylistCache(key string) (string, int64, bool) {
	var j string
	var at int64
	err := s.db.QueryRow(`SELECT json,updated_at FROM playlist_cache WHERE key=?`, key).Scan(&j, &at)
	return j, at, err == nil
}
