package main

import (
	"errors"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// 刷新歌单封面全坏回归：分页接口封面在 c1.kgimg.com，
// 代理白名单必须放行 kgimg，同时仍拦其它域名防开放代理。
// 其他平台歌单封面全坏回归（2026-12-13 captain 截图）：
// 网易云/QQ 等平台图床不在白名单被 403 成破图。
func TestAllowedCoverHost(t *testing.T) {
	for _, h := range []string{
		"imge.kugou.com", "imgessl.kugou.com", "kugou.com", "c1.kgimg.com", "kgimg.com", "C1.KGIMG.COM",
		"p1.music.126.net", "p2.music.126.net", // 网易云
		"y.gtimg.cn", "p.qpic.cn", "qpic.y.qq.com", // QQ音乐
		"music-file6.y.qq.com", "y.qq.com", "thirdwx.qlogo.cn", "q1.qlogo.cn", // QQ/微信头像（2026-12-22 captain 实报 QQ 头像代理 403）
		"p3-luna.douyinpic.com", "p6-luna.douyinpic.com", // 汽水
		"i0.hdslb.com", "i1.hdslb.com", // B站
		"img1.kuwo.cn", "zimg.kuwo.cn", // 酷我
		"i.scdn.co", "is1-ssl.mzstatic.com", // Spotify/Apple
	} {
		if !allowedCoverHost(h) {
			t.Errorf("应放行 %s", h)
		}
	}
	for _, h := range []string{
		"evil.com", "kugou.com.evil.com", "kgimg.com.evil.com", "notkugou.com", "",
		"music.126.net.evil.com", "126.net", "gtimg.cn.evil.com", "qq.com", "y.qq.com.evil.com", "qlogo.cn.evil.com", "notqlogo.cn",
		"douyinpic.com.evil.com", "hdslb.com.evil.com", "kuwo.cn.evil.com",
	} {
		if allowedCoverHost(h) {
			t.Errorf("应拦截 %s", h)
		}
	}
}

// 酷狗默认收藏/我喜欢接口封面为空：拿歌单第一首有封面的
// 歌补上；已有封面不覆盖；拉歌失败留空不报错。
func TestFillEmptyPlaylistCovers(t *testing.T) {
	playlists := []model.Playlist{
		{ID: "1", Name: "默认收藏"},
		{ID: "2", Name: "已有封面", Cover: "http://imge.kugou.com/a.jpg"},
		{ID: "3", Name: "拉歌失败"},
		{ID: "4", Name: "歌也没封面"},
	}
	fillEmptyPlaylistCovers(playlists, func(id string) ([]model.Song, error) {
		switch id {
		case "1":
			return []model.Song{{Cover: ""}, {Cover: "http://imge.kugou.com/first.jpg"}}, nil
		case "3":
			return nil, errors.New("boom")
		default:
			return []model.Song{{Cover: ""}}, nil
		}
	})
	if playlists[0].Cover != "http://imge.kugou.com/first.jpg" {
		t.Errorf("空封面应补第一首有封面的歌: %q", playlists[0].Cover)
	}
	if playlists[1].Cover != "http://imge.kugou.com/a.jpg" {
		t.Errorf("已有封面不应被覆盖: %q", playlists[1].Cover)
	}
	if playlists[2].Cover != "" || playlists[3].Cover != "" {
		t.Errorf("拉不到应留空: %q %q", playlists[2].Cover, playlists[3].Cover)
	}
}

// 播放栏封面破图回归（2026-12-13 captain 截图《夏夜最后的
// 烟火》）：cover 裸文件名不能当封面 URL，sizable_cover
// 完整地址优先；协议相对地址补 https。
func TestCoverURLValidation(t *testing.T) {
	if got := coverURL("20231222141351751427.jpg"); got != "" {
		t.Errorf("裸文件名应返回空: %q", got)
	}
	if got := coverURL("//imge.kugou.com/stdmusic/{size}/a.jpg"); got != "https://imge.kugou.com/stdmusic/240/a.jpg" {
		t.Errorf("协议相对地址应补 https 并替换尺寸: %q", got)
	}
	item := map[string]any{
		"cover":         "20231222141351751427.jpg",
		"sizable_cover": "http://imge.kugou.com/stdmusic/{size}/20231222/a.jpg",
	}
	if got := firstCoverURL(item, "sizable_cover", "cover"); got != "http://imge.kugou.com/stdmusic/240/20231222/a.jpg" {
		t.Errorf("应取 sizable_cover 完整地址: %q", got)
	}
	if got := firstCoverURL(item, "cover", "sizable_cover"); got != "http://imge.kugou.com/stdmusic/240/20231222/a.jpg" {
		t.Errorf("cover 裸文件名应跳过继续找: %q", got)
	}
}

func TestParseArtistSongBareCover(t *testing.T) {
	song, ok := parseArtistSong(map[string]any{
		"hash":          "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
		"audio_name":    "夏夜最后的烟火",
		"author_name":   "颜人中",
		"cover":         "20231222141351751427.jpg",
		"sizable_cover": "http://imge.kugou.com/stdmusic/{size}/20231222/20231222141351751427.jpg",
	}, "")
	if !ok {
		t.Fatal("应解析出歌曲")
	}
	if song.Cover != "http://imge.kugou.com/stdmusic/240/20231222/20231222141351751427.jpg" {
		t.Errorf("封面应是完整地址: %q", song.Cover)
	}
}
