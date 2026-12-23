package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"errors"
	"io"
	"strings"
	"testing"
)

func TestSpotifyCTRStreamOffset(t *testing.T) {
	key := bytes.Repeat([]byte{0x42}, 16)
	plain := make([]byte, 4096)
	for i := range plain {
		plain[i] = byte(i % 251)
	}
	block, _ := aes.NewCipher(key)
	enc := make([]byte, len(plain))
	cipher.NewCTR(block, spotifyAudioIV).XORKeyStream(enc, plain)
	for _, offset := range []int64{0, 1, 15, 16, 167, 1000} {
		dec, err := newSpotifyCTRStream(bytes.NewReader(enc[offset:]), key, offset)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(dec)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, plain[offset:]) {
			t.Fatalf("offset %d 解密不对", offset)
		}
	}
}

func TestParseSpotifyHelperOutput(t *testing.T) {
	exit1 := errors.New("exit status 1")
	// 非零退出但 stdout 有真因：不能吞成 exit status 1。
	_, err := parseSpotifyHelperOutput(
		[]byte(`{"error":"audio key unavailable: denied"}`), nil, exit1)
	if err == nil || !strings.Contains(err.Error(), "拿不到音频密钥") {
		t.Fatalf("audio key 真因被吞: %v", err)
	}
	_, err = parseSpotifyHelperOutput(
		[]byte(`{"error":"Spotify 会话连接失败: Permission denied { Login failed with reason: Bad credentials }"}`),
		nil, exit1)
	if err == nil || !strings.Contains(err.Error(), "重新授权") {
		t.Fatalf("bad credentials 未分类: %v", err)
	}
	// stdout/stderr 都空才报退出码。
	_, err = parseSpotifyHelperOutput(nil, nil, exit1)
	if err == nil || !strings.Contains(err.Error(), "exit status 1") {
		t.Fatalf("空输出应报退出码: %v", err)
	}
	// stderr 有内容优先于退出码。
	_, err = parseSpotifyHelperOutput(nil, []byte("panic: boom"), exit1)
	if err == nil || !strings.Contains(err.Error(), "panic: boom") {
		t.Fatalf("stderr 未透传: %v", err)
	}
	// 免费账号形态：librespot exit(1)、stdout 空、stderr
	// 停在 connected/get-file，必须明说需 Premium，
	// 不能把阶段诊断甩给 captain（2026-12-23 真机）。
	_, err = parseSpotifyHelperOutput(nil,
		[]byte("[spotify-helper] stage=start\n[spotify-helper] stage=connected\n[spotify-helper] stage=get-file\n"),
		exit1)
	if err == nil || !strings.Contains(err.Error(), "需 Premium") ||
		strings.Contains(err.Error(), "stage=") {
		t.Fatalf("免费账号 exit 未明说 Premium: %v", err)
	}
	if cat, label := categorizeFallbackFail("Spotify免费账号原生播放不了，需Premium，转其他平台补播"); cat != "rights" || label != "需 Premium" {
		t.Fatalf("免费账号归类不对: %s %s", cat, label)
	}
	// 成功输出正常解析。
	res, err := parseSpotifyHelperOutput(
		[]byte(`{"cdn_url":"https://example.com/a","key_hex":"0123456789abcdef0123456789abcdef","format":"OGG_VORBIS_320"}`),
		nil, nil)
	if err != nil || res == nil || res.Format != "OGG_VORBIS_320" {
		t.Fatalf("成功输出解析失败: %v %+v", err, res)
	}
}
