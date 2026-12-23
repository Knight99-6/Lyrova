package main

// 其他平台我的歌单（captain 定一起查修）：此前只有酷狗有
// 我的歌单入口，网易云/QQ/汽水明明已登录却看不到自己歌单。
// 库里这三家有真实用户歌单接口（按账号 ID 拉创建+收藏）；
// B站/酷我库里明确不支持（ErrUserPlaylistsUnsupported）、
// 波点自写客户端没有歌单接口，如实报不支持，绝不拿推荐
// 歌单冒充（酷狗网页态就是这么坑的，见 kugou.go）。

import (
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/bilibili"
	"github.com/guohuiyuan/music-lib/kuwo"
	"github.com/guohuiyuan/music-lib/model"
	"github.com/guohuiyuan/music-lib/netease"
	"github.com/guohuiyuan/music-lib/qq"
	"github.com/guohuiyuan/music-lib/soda"
)

// platformPlaylistClient 能拉我的歌单与歌单歌曲的平台客户端。
type platformPlaylistClient interface {
	GetUserPlaylists(page, limit int) ([]model.Playlist, error)
	GetPlaylistSongs(id string) ([]model.Song, error)
}

// platformPlaylistNames 平台中文名，报错/提示用。
var platformPlaylistNames = map[string]string{
	"netease": "网易云", "qq": "QQ音乐", "soda": "汽水",
	"bilibili": "B站", "kuwo": "酷我", "bodian": "波点",
	"spotify": "Spotify", "apple": "Apple Music",
}

func newPlatformPlaylistClient(platform, cookie string) (platformPlaylistClient, bool) {
	switch platform {
	case "netease":
		return netease.New(cookie), true
	case "qq":
		return qq.New(cookie), true
	case "soda":
		// 我的歌单自写 web 参数链（user_playlists.go）：库版
		// PC App 假设备参数+抖音 session 实测 FORBIDDEN；
		// 歌单歌曲仍走库 detail 链。
		lib := soda.New(cookie)
		return &sodaPlaylistClient{cookie: cookie, songs: lib.GetPlaylistSongs}, true
	case "bilibili":
		return bilibili.New(cookie), true
	case "kuwo":
		return kuwo.New(cookie), true
	}
	return nil, false
}

// platformPlaylistsSupported 该平台有没有真实我的歌单接口。
func platformPlaylistsSupported(platform string) bool {
	switch platform {
	case "netease", "qq", "soda", "spotify", "apple":
		return true
	}
	return false
}

func (s *server) handlePlatformPlaylists(w http.ResponseWriter, r *http.Request) {
	platform := strings.TrimSpace(r.URL.Query().Get("platform"))
	name, known := platformPlaylistNames[platform]
	if !known {
		writeErr(w, http.StatusBadRequest, "bad_request", "平台不合法")
		return
	}
	if !platformPlaylistsSupported(platform) {
		writeErr(w, http.StatusNotImplemented, "unsupported",
			name+"暂不支持导入我的歌单（没有可用的用户歌单接口），只能补播")
		return
	}
	cookie := s.platformCookie(platform)
	if cookie == "" && !s.officialPlatformLoggedIn(platform) {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", "还没登录"+name+"，登录后才能看我的歌单")
		return
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if page <= 0 {
		page = 1
	}
	if limit <= 0 || limit > 50 {
		limit = 50
	}
	client := s.playlistClientFor(platform, cookie)
	pl, err := withTimeout(25*time.Second, func() ([]model.Playlist, error) {
		return client.GetUserPlaylists(page, limit)
	})
	if err != nil {
		log.Printf("platform playlists platform=%s page=%d err=%v", platform, page, err)
		writeErr(w, http.StatusBadGateway, "platform_error",
			"取"+name+"我的歌单失败（可能登录已失效，请重登录）: "+err.Error())
		return
	}
	if pl == nil {
		pl = []model.Playlist{}
	}
	fillEmptyPlaylistCovers(pl, client.GetPlaylistSongs)
	writeJSON(w, http.StatusOK, map[string]any{"platform": platform, "playlists": pl, "page": page})
}

func (s *server) handlePlatformPlaylistSongs(w http.ResponseWriter, r *http.Request) {
	platform := strings.TrimSpace(r.URL.Query().Get("platform"))
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	name, known := platformPlaylistNames[platform]
	if !known || id == "" {
		writeErr(w, http.StatusBadRequest, "bad_request", "缺少 platform/id 参数")
		return
	}
	if !platformPlaylistsSupported(platform) {
		writeErr(w, http.StatusNotImplemented, "unsupported", name+"暂不支持导入我的歌单")
		return
	}
	cookie := s.platformCookie(platform)
	if cookie == "" && !s.officialPlatformLoggedIn(platform) {
		writeErr(w, http.StatusUnauthorized, "not_logged_in", "还没登录"+name)
		return
	}
	client := s.playlistClientFor(platform, cookie)
	songs, err := withTimeout(25*time.Second, func() ([]model.Song, error) {
		return client.GetPlaylistSongs(id)
	})
	if err != nil {
		log.Printf("platform playlist songs platform=%s err=%v", platform, err)
		writeErr(w, http.StatusBadGateway, "platform_error", "取"+name+"歌单歌曲失败: "+err.Error())
		return
	}
	if songs == nil {
		songs = []model.Song{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"platform": platform, "id": id, "songs": songs})
}

// resolvePlatformSong 平台歌单里的歌直接用该平台账号取链，
// 作为全平台竞速的精确候选（不优先，音质低照样输给其他
// 平台）。返回实际档位（可能降级）。未登录/不支持 ok=false。
func (s *server) resolvePlatformSong(song *model.Song, quality string) (url, ext, gotQuality, fail string, ok bool) {
	platform := strings.TrimSpace(song.Source)
	if _, known := platformPlaylistNames[platform]; !known {
		return "", "", "", platformDisplayName(platform) + "不支持直取", false
	}
	cookie := s.platformCookie(platform)
	if cookie == "" {
		// Spotify/Apple 免密钥/网页登录令牌存独立凭据，不在
		// platformCookie：已登录却报未登录误导 captain
		// （2026-12-23 实测登录页昵称头像通、点歌报未登录）。
		// 直取走不通是原生播放不可用（Premium/组件/密钥），
		// 如实说已登录、转其他平台补播。
		if s.officialPlatformLoggedIn(platform) {
			// Spotify 免费账号原生播放走不通是套餐问题，
			// 明说需 Premium，别笼统说直取不可用。
			if platform == "spotify" {
				if premium, known := s.spotifyPremium(); known && !premium {
					return "", "", "", "Spotify免费账号原生播放不了，需Premium，转其他平台补播", false
				}
			}
			return "", "", "", platformDisplayName(platform) + "已登录但直取不可用，转其他平台补播", false
		}
		return "", "", "", platformDisplayName(platform) + "未登录，请在登录页登录" + platformDisplayName(platform), false
	}
	client, supported := s.fallbackClient(platform, cookie)
	if !supported {
		return "", "", "", platformDisplayName(platform) + "不支持直取", false
	}
	fail = platformDisplayName(platform) + "取链失败"
	for _, q := range fallbackQualities(quality) {
		u, err := withTimeout(15*time.Second, func() (string, error) {
			return client.GetDownloadURLWithQuality(song, q)
		})
		if err == nil && strings.TrimSpace(u) != "" {
			ext, actualQ, valid := validateFallbackURL(u, q, song.Duration)
			if !valid {
				log.Printf("[sidecar] 平台直取链接探活失败 platform=%s quality=%s，继续降级", platform, q)
				continue
			}
			return u, ext, actualQ, "", true
		}
		log.Printf("[sidecar] 平台直取链失败 platform=%s quality=%s: %v", platform, q, err)
		if c := classifyPlatformFail(platform, err); !strings.HasSuffix(c, "取链失败") {
			fail = c
		}
	}
	return "", "", "", fail, false
}

// officialPlatformLoggedIn Spotify/Apple 两种登录任一在即算
// 已登录（免密钥令牌/网页会话存独立凭据，不在 platformCookie）。
func (s *server) officialPlatformLoggedIn(platform string) bool {
	switch platform {
	case "spotify":
		return s.spotifyWebLoggedIn() || s.platformCookie("spotify") != ""
	case "apple":
		return s.appleWebLoggedIn() || s.platformCookie("apple") != ""
	}
	return false
}

func (s *server) playlistClientFor(platform, cookie string) platformPlaylistClient {
	switch platform {
	case "spotify":
		return &spotifyPlaylistClient{s: s}
	case "apple":
		return &applePlaylistClient{s: s}
	}
	client, _ := newPlatformPlaylistClient(platform, cookie)
	return client
}
