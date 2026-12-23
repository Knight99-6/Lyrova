package main

import (
	"strings"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

// captain 2026-12-23 抽样 Live/Remix 补抽 0/4：写法不同整首误拒。
func TestVersionClassFallback(t *testing.T) {
	cases := []struct {
		name string
		song model.Song
		cand model.Song
		want bool
	}{
		{"dash live 对 paren live", model.Song{Name: "Fix You - Live", Artist: "Coldplay", Duration: 300},
			model.Song{ID: "1", Name: "Fix You (Live)", Artist: "Coldplay", Duration: 301, Album: "Live 2012"}, true},
		{"dash live 对现场版", model.Song{Name: "Fix You - Live", Artist: "Coldplay", Duration: 300},
			model.Song{ID: "2", Name: "Fix You (现场版)", Artist: "Coldplay", Duration: 299}, true},
		{"live 候选在 live 专辑歌名干净", model.Song{Name: "Fix You - Live", Artist: "Coldplay", Duration: 300, Album: "Fix You - Single"},
			model.Song{ID: "3", Name: "Fix You", Artist: "Coldplay", Duration: 302, Album: "Live in Buenos Aires"}, true},
		{"限定词相同", model.Song{Name: "Bohemian Rhapsody - Live Aid", Artist: "Queen", Duration: 353},
			model.Song{ID: "4", Name: "Bohemian Rhapsody (Live Aid)", Artist: "Queen", Duration: 355}, true},
		{"限定词不同拒", model.Song{Name: "Bohemian Rhapsody - Live Aid", Artist: "Queen", Duration: 353},
			model.Song{ID: "5", Name: "Bohemian Rhapsody (Live On MTV 1994)", Artist: "Queen", Duration: 354}, false},
		{"一方缺限定词时长差大拒", model.Song{Name: "Hotel California - Live On MTV 1994", Artist: "Eagles", Duration: 432},
			model.Song{ID: "6", Name: "Hotel California (Live)", Artist: "Eagles", Duration: 440}, false},
		{"录音室版不冒充 live", model.Song{Name: "Fix You - Live", Artist: "Coldplay", Duration: 300},
			model.Song{ID: "7", Name: "Fix You", Artist: "Coldplay", Duration: 300, Album: "X&Y"}, false},
		{"live 不冒充录音室版", model.Song{Name: "Fix You", Artist: "Coldplay", Duration: 294},
			model.Song{ID: "8", Name: "Fix You (Live)", Artist: "Coldplay", Duration: 294}, false},
		{"remix 限定人名进歌手", model.Song{Name: "Shape of You - Stormzy Remix", Artist: "Ed Sheeran", Duration: 233},
			model.Song{ID: "9", Name: "Shape of You (Stormzy Remix)", Artist: "Ed Sheeran & Stormzy", Duration: 234}, true},
		{"remix 不同人拒", model.Song{Name: "Shape of You - Stormzy Remix", Artist: "Ed Sheeran", Duration: 233},
			model.Song{ID: "10", Name: "Shape of You (Major Lazer Remix)", Artist: "Ed Sheeran", Duration: 233}, false},
		{"with 人名 remix", model.Song{Name: "Blinding Lights (with ROSALÍA) - Remix", Artist: "The Weeknd", Duration: 200},
			model.Song{ID: "11", Name: "Blinding Lights (ROSALÍA Remix)", Artist: "The Weeknd", Duration: 201}, true},
		{"时长未知类别归一不放行", model.Song{Name: "Fix You - Live", Artist: "Coldplay", Duration: 0},
			model.Song{ID: "12", Name: "Fix You (Live)", Artist: "Coldplay", Duration: 300}, false},
	}
	for _, tc := range cases {
		hit := pickFallbackSong([]model.Song{tc.cand}, &tc.song)
		if (hit != nil) != tc.want {
			t.Errorf("%s: hit=%v want %v", tc.name, hit != nil, tc.want)
		}
	}
}

func TestVersionSearchKeywords(t *testing.T) {
	song := &model.Song{Name: "Fix You - Live", Artist: "Coldplay"}
	kws := fallbackKeywords(song)
	joined := strings.Join(kws, "|")
	for _, want := range []string{"Fix You Live Coldplay", "Fix You 现场版 Coldplay", "Fix You Coldplay"} {
		if !strings.Contains(joined, want) {
			t.Errorf("搜索词缺 %q: %v", want, kws)
		}
	}
	plain := &model.Song{Name: "Fix You", Artist: "Coldplay"}
	if got := versionSearchKeywords(plain); got != nil {
		t.Errorf("非版本歌不应加搜索词: %v", got)
	}
}
