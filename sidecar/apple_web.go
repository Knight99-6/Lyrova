package main

// Apple Music 网页登录（captain 2026-12-23 批准非官方路，
// 自备密钥官方路并存不删）：伴侣窗口开官方 music.apple.com，
// 用户在 Apple 自己的页面登录，凭据只留在伴侣窗独立 profile
// 里，不提取 token、不带出窗口。资料/歌单/歌词/播放都经
// 伴侣窗页面内 MusicKit 完成（Rust 侧 apple_companion 命令），
// sidecar 只存登录标记与头像昵称缓存。官方路（自备开发者
// 密钥）歌单/资料走官方 API，见本文件下半。

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

type appleWebCred struct {
	Name       string `json:"name"`
	Avatar     string `json:"avatar"`
	Storefront string `json:"storefront"`
	LoggedAt   int64  `json:"logged_at"`
	Diag       string `json:"diag,omitempty"`
}

func (s *server) appleWebLoggedIn() bool {
	var cred appleWebCred
	return s.loadJSONPlatform("apple-web", &cred) && cred.LoggedAt > 0
}

// handleAppleWebSession 伴侣窗登录成功后前端回报标记与资料
// （不含任何凭据）。退出登录走 /api/platforms/logout 清标记，
// 伴侣窗 profile 由 Rust 侧清浏览数据。
func (s *server) handleAppleWebSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "请用 POST")
		return
	}
	var body appleWebCred
	if err := decodeBody(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_request", "参数不合法")
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	body.Avatar = strings.TrimSpace(body.Avatar)
	body.Storefront = strings.TrimSpace(body.Storefront)
	body.Diag = strings.TrimSpace(body.Diag)
	if body.Diag != "" {
		log.Printf("apple profile sync name=%v avatar=%v diag=%.300s",
			body.Name != "", body.Avatar != "", body.Diag)
	}
	// 空资料重同步不覆盖已有真资料/登录时刻，只记诊断。
	var old appleWebCred
	if s.loadJSONPlatform("apple-web", &old) && old.LoggedAt > 0 &&
		body.Name == "" && body.Avatar == "" {
		writeJSON(w, http.StatusOK, map[string]any{"logged_in": true,
			"message": "Apple Music 资料还没同步到，已记录诊断"})
		return
	}
	body.Diag = ""
	body.LoggedAt = time.Now().Unix()
	if err := s.saveJSONPlatform("apple-web", body); err != nil {
		writeErr(w, http.StatusInternalServerError, "save_error", "保存登录标记失败")
		return
	}
	resetProfileThrottle("apple")
	writeJSON(w, http.StatusOK, map[string]any{"logged_in": true,
		"message": "Apple Music 网页登录已记录，凭据只留在伴侣窗口本机 profile"})
}

func (s *server) fetchAppleProfile() (string, string, error) {
	if s.appleWebLoggedIn() {
		var cred appleWebCred
		_ = s.loadJSONPlatform("apple-web", &cred)
		if cred.Name != "" || cred.Avatar != "" {
			return cred.Name, cred.Avatar, nil
		}
		return "", "", fmt.Errorf("Apple 网页登录资料还没同步")
	}
	// 官方路：social-profile。
	devToken, userToken, err := s.appleOfficialTokens()
	if err != nil {
		return "", "", err
	}
	var out struct {
		Data []struct {
			Attributes struct {
				Name    string `json:"name"`
				Artwork struct {
					URL string `json:"url"`
				} `json:"artwork"`
			} `json:"attributes"`
		} `json:"data"`
	}
	if err := appleOfficialGET(devToken, userToken,
		"https://api.music.apple.com/v1/me/social-profile", &out); err != nil {
		return "", "", err
	}
	if len(out.Data) == 0 {
		return "", "", fmt.Errorf("Apple 没返回账号资料")
	}
	attr := out.Data[0].Attributes
	return attr.Name, appleArtworkURL(attr.Artwork.URL, 256), nil
}

func (s *server) appleOfficialTokens() (string, string, error) {
	var cfg appleConfig
	if !s.loadJSONPlatform("apple-config", &cfg) {
		return "", "", fmt.Errorf("还没填 Apple 开发者配置")
	}
	devToken, err := appleDeveloperToken(cfg, time.Now())
	if err != nil {
		return "", "", err
	}
	userToken := s.platformCookie("apple")
	if userToken == "" {
		return "", "", fmt.Errorf("还没用自备密钥路授权 Apple Music")
	}
	return devToken, userToken, nil
}

func appleOfficialGET(devToken, userToken, u string, out any) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+devToken)
	req.Header.Set("Music-User-Token", userToken)
	resp, err := foreignHTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("Apple 官方接口 HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(out)
}

// appleArtworkURL 官方 artwork url 带 {w}x{h} 占位，填尺寸。
func appleArtworkURL(u string, size int) string {
	if u == "" {
		return ""
	}
	u = strings.ReplaceAll(u, "{w}", fmt.Sprint(size))
	u = strings.ReplaceAll(u, "{h}", fmt.Sprint(size))
	return u
}

// ---- 歌单 ----

type applePlaylistClient struct{ s *server }

func (c *applePlaylistClient) GetUserPlaylists(page, limit int) ([]model.Playlist, error) {
	if c.s.appleWebLoggedIn() {
		// 网页登录歌单经伴侣窗读取，前端直连 Rust 命令，
		// 不经 sidecar（凭据不出伴侣窗）。
		return nil, fmt.Errorf("Apple Music 网页登录歌单经伴侣窗口读取")
	}
	return c.s.appleOfficialPlaylists(page, limit)
}

func (c *applePlaylistClient) GetPlaylistSongs(id string) ([]model.Song, error) {
	if c.s.appleWebLoggedIn() {
		return nil, fmt.Errorf("Apple Music 网页登录歌单经伴侣窗口读取")
	}
	return c.s.appleOfficialPlaylistSongs(id)
}

type appleTrackAttrs struct {
	Name         string `json:"name"`
	ArtistName   string `json:"artistName"`
	AlbumName    string `json:"albumName"`
	DurationMs   int    `json:"durationInMillis"`
	Artwork      struct {
		URL string `json:"url"`
	} `json:"artwork"`
	PlayParams struct {
		CatalogID string `json:"catalogId"`
	} `json:"playParams"`
}

func appleTrackToSong(id string, attr appleTrackAttrs) model.Song {
	catalogID := attr.PlayParams.CatalogID
	if catalogID == "" && !strings.HasPrefix(id, "i.") {
		catalogID = id
	}
	extra := map[string]string{}
	if catalogID != "" {
		extra["catalog_id"] = catalogID
	}
	return model.Song{
		ID: id, Name: attr.Name, Artist: attr.ArtistName, Album: attr.AlbumName,
		Duration: attr.DurationMs / 1000, Source: "apple",
		Cover: appleArtworkURL(attr.Artwork.URL, 512),
		Extra: extra,
	}
}

func (s *server) appleOfficialPlaylists(page, limit int) ([]model.Playlist, error) {
	devToken, userToken, err := s.appleOfficialTokens()
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	u := fmt.Sprintf("https://api.music.apple.com/v1/me/library/playlists?limit=%d&offset=%d",
		limit, (page-1)*limit)
	var out struct {
		Data []struct {
			ID         string `json:"id"`
			Attributes struct {
				Name    string `json:"name"`
				Artwork struct {
					URL string `json:"url"`
				} `json:"artwork"`
			} `json:"attributes"`
		} `json:"data"`
	}
	if err := appleOfficialGET(devToken, userToken, u, &out); err != nil {
		return nil, err
	}
	var pls []model.Playlist
	for _, it := range out.Data {
		pls = append(pls, model.Playlist{
			ID: it.ID, Name: it.Attributes.Name,
			Cover:  appleArtworkURL(it.Attributes.Artwork.URL, 512),
			Source: "apple",
		})
	}
	return pls, nil
}

func (s *server) appleOfficialPlaylistSongs(id string) ([]model.Song, error) {
	devToken, userToken, err := s.appleOfficialTokens()
	if err != nil {
		return nil, err
	}
	var songs []model.Song
	next := fmt.Sprintf("https://api.music.apple.com/v1/me/library/playlists/%s/tracks?limit=100&include=catalog",
		url.PathEscape(id))
	for next != "" && len(songs) < 2000 {
		var out struct {
			Data []struct {
				ID         string          `json:"id"`
				Attributes appleTrackAttrs `json:"attributes"`
			} `json:"data"`
			Next string `json:"next"`
		}
		if err := appleOfficialGET(devToken, userToken, next, &out); err != nil {
			return nil, err
		}
		for _, it := range out.Data {
			songs = append(songs, appleTrackToSong(it.ID, it.Attributes))
		}
		if out.Next == "" {
			break
		}
		next = "https://api.music.apple.com" + out.Next
	}
	return songs, nil
}

// appleSyllableLyrics 官方路 TTML 逐字歌词（目录 id）。
// 网页登录路经伴侣窗同名操作，不经 sidecar。
func (s *server) appleSyllableLyrics(storefront, catalogID string) (string, error) {
	devToken, userToken, err := s.appleOfficialTokens()
	if err != nil {
		return "", err
	}
	if storefront == "" {
		storefront = "cn"
	}
	u := fmt.Sprintf("https://api.music.apple.com/v1/catalog/%s/songs/%s/syllable-lyrics",
		url.PathEscape(storefront), url.PathEscape(catalogID))
	var out struct {
		Data []struct {
			Attributes struct {
				TTML string `json:"ttml"`
			} `json:"attributes"`
		} `json:"data"`
	}
	if err := appleOfficialGET(devToken, userToken, u, &out); err != nil {
		return "", err
	}
	if len(out.Data) == 0 || out.Data[0].Attributes.TTML == "" {
		return "", fmt.Errorf("Apple 没返回歌词")
	}
	return out.Data[0].Attributes.TTML, nil
}
