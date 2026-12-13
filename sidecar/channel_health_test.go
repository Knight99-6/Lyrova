package main

import (
	"errors"
	"testing"

	"github.com/guohuiyuan/music-lib/model"
)

func resetChannelStates() {
	channelMu.Lock()
	channelStates = map[string]*channelHealthState{}
	channelMu.Unlock()
	breakerMu.Lock()
	breakerStates = map[string]*platformBreakerState{}
	breakerMu.Unlock()
}

type fakeHealthInner struct{ urlCalls int }

func (f *fakeHealthInner) Search(string) ([]model.Song, error) { return nil, nil }
func (f *fakeHealthInner) GetDownloadURLWithQuality(*model.Song, string) (string, error) {
	f.urlCalls++
	return "https://example.com/a.mp3", nil
}

// 主通道死（500）自动换备用，成功后记住切换：下次直接走备用，
// 不再先撞死通道。
func TestHealthClientSwitchesAndSticks(t *testing.T) {
	resetChannelStates()
	primaryCalls, backupCalls := 0, 0
	c := &healthClient{
		platform: "netease",
		inner:    &fakeHealthInner{},
		channels: []searchChannel{
			{"cloudsearch", func(string) ([]model.Song, error) {
				primaryCalls++
				return nil, errors.New("netease search status 500")
			}},
			{"library", func(string) ([]model.Song, error) {
				backupCalls++
				return []model.Song{{ID: "1", Name: "晴天"}}, nil
			}},
		},
	}
	songs, err := c.Search("晴天")
	if err != nil || len(songs) != 1 {
		t.Fatalf("主通道死应换备用成功: songs=%v err=%v", songs, err)
	}
	if primaryCalls != 1 || backupCalls != 1 {
		t.Fatalf("应主备各打一次: primary=%d backup=%d", primaryCalls, backupCalls)
	}
	if _, err := c.Search("晴天"); err != nil {
		t.Fatal(err)
	}
	if primaryCalls != 1 {
		t.Fatalf("切换后应直接走备用，不再撞主通道: primary=%d", primaryCalls)
	}
	if backupCalls != 2 {
		t.Fatalf("备用应被打第二次: backup=%d", backupCalls)
	}
}

// 403 通道拒绝也换备用（网易旧端点教训）；登录类错误不换、
// 原样返回，不掩盖真问题。
func TestHealthClient403SwitchesLoginDoesNot(t *testing.T) {
	resetChannelStates()
	mk := func(primaryErr error) *healthClient {
		return &healthClient{
			platform: "qq",
			inner:    &fakeHealthInner{},
			channels: []searchChannel{
				{"musicu", func(string) ([]model.Song, error) { return nil, primaryErr }},
				{"legacy", func(string) ([]model.Song, error) {
					return []model.Song{{ID: "2"}}, nil
				}},
			},
		}
	}
	if songs, err := mk(errors.New("status 403 forbidden")).Search("x"); err != nil || len(songs) != 1 {
		t.Fatalf("403 应换备用: songs=%v err=%v", songs, err)
	}
	resetChannelStates()
	loginErr := errors.New("1000006 ERR_REQUEST_FORBIDDEN 登录失效")
	if _, err := mk(loginErr).Search("x"); !errors.Is(err, loginErr) {
		t.Fatalf("登录类错误不应换通道掩盖: err=%v", err)
	}
}

// 探活：主通道死切备用并记当前通道；主通道恢复后探活切回。
func TestProbeChannelsSwitchAndRecover(t *testing.T) {
	resetChannelStates()
	primaryDead := true
	channels := []searchChannel{
		{"musicu", func(string) ([]model.Song, error) {
			if primaryDead {
				return nil, errors.New("status 500")
			}
			return []model.Song{{ID: "1"}}, nil
		}},
		{"legacy", func(string) ([]model.Song, error) {
			return []model.Song{{ID: "1"}}, nil
		}},
	}
	if got := probeChannels("qq", channels); got != "legacy" {
		t.Fatalf("主通道死探活应切备用: got=%q", got)
	}
	if activeChannel("qq", 2) != 1 {
		t.Fatal("当前通道应记为备用")
	}
	primaryDead = false
	if got := probeChannels("qq", channels); got != "musicu" {
		t.Fatalf("主通道恢复探活应切回: got=%q", got)
	}
	if activeChannel("qq", 2) != 0 {
		t.Fatal("当前通道应切回主通道")
	}
}

// probePlatform 全死：返回空并记熔断分数；成功清熔断。
func TestProbePlatformAllDeadRecordsBreaker(t *testing.T) {
	resetChannelStates()
	dead := &deadSearchClient{}
	if got := probePlatform("soda", dead); got != "" {
		t.Fatalf("全死应返回空: got=%q", got)
	}
	breakerMu.Lock()
	st := breakerStates["soda"]
	breakerMu.Unlock()
	if st == nil || st.score == 0 {
		t.Fatal("探活全死应记熔断分数")
	}
	ok := &okSearchClient{}
	if got := probePlatform("soda", ok); got != "main" {
		t.Fatalf("探活成功应返回通道名: got=%q", got)
	}
	breakerMu.Lock()
	st = breakerStates["soda"]
	breakerMu.Unlock()
	if st.score != 0 {
		t.Fatalf("探活成功应清熔断: score=%d", st.score)
	}
}

type deadSearchClient struct{}

func (d *deadSearchClient) Search(string) ([]model.Song, error) {
	return nil, errors.New("empty response")
}
func (d *deadSearchClient) GetDownloadURLWithQuality(*model.Song, string) (string, error) {
	return "", errors.New("empty response")
}

type okSearchClient struct{}

func (o *okSearchClient) Search(string) ([]model.Song, error) {
	return []model.Song{{ID: "1", Name: "晴天"}}, nil
}
func (o *okSearchClient) GetDownloadURLWithQuality(*model.Song, string) (string, error) {
	return "https://example.com/a.mp3", nil
}

// channelsFor 登记：每平台至少两条（酷狗/波点双通道，
// QQ/网易/B站/酷我/汽水三通道）；健康包装不重复套娃。
func TestChannelsForRegistry(t *testing.T) {
	resetChannelStates()
	for platform, want := range map[string]int{
		"qq": 3, "netease": 3, "bilibili": 3, "kuwo": 3, "soda": 3, "bodian": 2,
	} {
		client, ok := newFallbackClient(platform, "cookie=1")
		if !ok {
			t.Fatalf("%s 应有客户端", platform)
		}
		hc, ok := client.(*healthClient)
		if !ok {
			t.Fatalf("%s 应带健康包装", platform)
		}
		if len(hc.channels) != want {
			t.Fatalf("%s 通道数=%d want=%d", platform, len(hc.channels), want)
		}
		if wrapHealthClient(platform, client) != client {
			t.Fatalf("%s 不应重复包装", platform)
		}
	}
}
