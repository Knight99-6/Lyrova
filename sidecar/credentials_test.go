package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// 假 DPAPI：可逆变换，模拟 Windows 上 protect/unprotect 往返。
func stubFakeDPAPI(t *testing.T) {
	t.Helper()
	oldP, oldU := dpapiProtectFn, dpapiUnprotectFn
	dpapiProtectFn = func(plain []byte) ([]byte, error) {
		out := make([]byte, len(plain))
		for i, b := range plain {
			out[i] = b ^ 0xA5
		}
		return append([]byte("FAKE"), out...), nil
	}
	dpapiUnprotectFn = func(blob []byte) ([]byte, error) {
		if !bytes.HasPrefix(blob, []byte("FAKE")) {
			return nil, errors.New("假 DPAPI 解不开")
		}
		out := make([]byte, len(blob)-4)
		for i, b := range blob[4:] {
			out[i] = b ^ 0xA5
		}
		return out, nil
	}
	t.Cleanup(func() { dpapiProtectFn, dpapiUnprotectFn = oldP, oldU })
}

func stubFailingDPAPI(t *testing.T) {
	t.Helper()
	oldP, oldU := dpapiProtectFn, dpapiUnprotectFn
	dpapiProtectFn = func([]byte) ([]byte, error) { return nil, errors.New("DPAPI 故障") }
	dpapiUnprotectFn = func([]byte) ([]byte, error) { return nil, errors.New("DPAPI 故障") }
	t.Cleanup(func() { dpapiProtectFn, dpapiUnprotectFn = oldP, oldU })
}

func TestCredentialsDPAPISaveLoad(t *testing.T) {
	stubFakeDPAPI(t)
	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := creds.Save("token=abc; userid=1"); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(creds.encPath)
	if !bytes.HasPrefix(data, dpapiHeader) {
		t.Fatalf("应为 DPAPI 格式，实际头 %q", data[:min(len(data), 20)])
	}
	if bytes.Contains(data, []byte("token=abc")) {
		t.Fatal("文件里不应有明文")
	}
	got, err := creds.Load()
	if err != nil || got != "token=abc; userid=1" {
		t.Fatalf("Load = %q, %v", got, err)
	}
	// 多平台同样走 DPAPI。
	if err := creds.SavePlatform("netease", "MUSIC_U=xyz"); err != nil {
		t.Fatal(err)
	}
	pdata, _ := os.ReadFile(creds.platformPath("netease"))
	if !bytes.HasPrefix(pdata, dpapiHeader) {
		t.Fatal("网易凭据应为 DPAPI 格式")
	}
	got, err = creds.LoadPlatform("netease")
	if err != nil || got != "MUSIC_U=xyz" {
		t.Fatalf("LoadPlatform = %q, %v", got, err)
	}
}

func TestCredentialsLegacyAESMigratesToDPAPI(t *testing.T) {
	stubFakeDPAPI(t)
	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	// 旧版格式：无头标记 nonce+AES 密文。
	sealed, err := creds.aesSeal([]byte("token=legacy"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(creds.encPath, sealed, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := creds.Load()
	if err != nil || got != "token=legacy" {
		t.Fatalf("旧格式 Load = %q, %v", got, err)
	}
	data, _ := os.ReadFile(creds.encPath)
	if !bytes.HasPrefix(data, dpapiHeader) {
		t.Fatal("旧 AES 应已自动迁移为 DPAPI")
	}
	got, err = creds.Load()
	if err != nil || got != "token=legacy" {
		t.Fatalf("迁移后 Load = %q, %v", got, err)
	}
}

func TestCredentialsMigrationFailureKeepsLogin(t *testing.T) {
	stubFailingDPAPI(t)
	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := creds.aesSeal([]byte("token=legacy"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(creds.encPath, sealed, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := creds.Load()
	if err != nil || got != "token=legacy" {
		t.Fatalf("DPAPI 故障时 Load 应照常返回登录，实际 %q, %v", got, err)
	}
	data, _ := os.ReadFile(creds.encPath)
	if !bytes.Equal(data, sealed) {
		t.Fatal("迁移失败原文件应原样保留")
	}
}

func TestCredentialsSaveFallsBackToAES(t *testing.T) {
	stubFailingDPAPI(t)
	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := creds.Save("token=fallback"); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(creds.encPath)
	if !bytes.HasPrefix(data, aesHeader) {
		t.Fatal("DPAPI 故障时保存应回退 AES 格式")
	}
	got, err := creds.Load()
	if err != nil || got != "token=fallback" {
		t.Fatalf("回退后 Load = %q, %v", got, err)
	}
}

// protect 成功但 unprotect 往返不一致时不能把坏文件写下去，应回退 AES。
func TestCredentialsDPAPIVerifyMismatchFallsBack(t *testing.T) {
	oldP, oldU := dpapiProtectFn, dpapiUnprotectFn
	dpapiProtectFn = func(plain []byte) ([]byte, error) { return []byte("blob"), nil }
	dpapiUnprotectFn = func([]byte) ([]byte, error) { return []byte("不是原文"), nil }
	t.Cleanup(func() { dpapiProtectFn, dpapiUnprotectFn = oldP, oldU })

	creds, err := openCredentials(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := creds.Save("token=verify"); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(creds.encPath)
	if !bytes.HasPrefix(data, aesHeader) {
		t.Fatal("往返验证不一致应回退 AES，不写 DPAPI 坏文件")
	}
	got, err := creds.Load()
	if err != nil || got != "token=verify" {
		t.Fatalf("Load = %q, %v", got, err)
	}
}

// 非 Windows（DPAPI 不支持）：AES 保存/读取正常，Load 不反复重写文件。
func TestCredentialsUnsupportedUsesAES(t *testing.T) {
	oldP, oldU := dpapiProtectFn, dpapiUnprotectFn
	dpapiProtectFn = func([]byte) ([]byte, error) { return nil, errDPAPIUnsupported }
	dpapiUnprotectFn = func([]byte) ([]byte, error) { return nil, errDPAPIUnsupported }
	t.Cleanup(func() { dpapiProtectFn, dpapiUnprotectFn = oldP, oldU })

	dir := t.TempDir()
	creds, err := openCredentials(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := creds.Save("token=aes"); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(filepath.Join(dir, "cookie.enc"))
	got, err := creds.Load()
	if err != nil || got != "token=aes" {
		t.Fatalf("Load = %q, %v", got, err)
	}
	after, _ := os.ReadFile(filepath.Join(dir, "cookie.enc"))
	if !bytes.Equal(before, after) {
		t.Fatal("DPAPI 不支持时 Load 不应重写凭据文件")
	}
	if err := creds.Clear(); err != nil {
		t.Fatal(err)
	}
	if _, err := creds.Load(); err == nil {
		t.Fatal("Clear 后 Load 应失败")
	}
}
