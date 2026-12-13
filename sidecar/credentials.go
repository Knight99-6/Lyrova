package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// credentials 把各平台 Token/Cookie 以加密文件存在本地，不存明文密码。
//
// Windows：DPAPI（CryptProtectData，绑当前 Windows 账号）加密，文件拷到
// 别的账号/电脑解不开。非 Windows 或 DPAPI 调用失败：回退 AES-256-GCM，
// 随机密钥存在同目录 key.bin（0600）。
//
// 文件格式带头标记区分：
//   - "LYROVA-DPAPI1\n" + DPAPI 密文
//   - "LYROVA-AES1\n"   + nonce + AES-GCM 密文（回退格式）
//   - 无头标记          + nonce + AES-GCM 密文（旧版格式，读到自动迁移）
//
// 迁移不丢登录：旧 AES 文件读成功后才尝试换 DPAPI，换之前先做
// protect→unprotect 往返验证，写完再读回验证，任一步失败就把原文件
// 字节写回去、继续用旧方式，登录照常返回。
type credentials struct {
	dir     string
	keyPath string
	encPath string
}

var (
	dpapiHeader = []byte("LYROVA-DPAPI1\n")
	aesHeader   = []byte("LYROVA-AES1\n")
)

// errDPAPIUnsupported 非 Windows 平台返回，调用方回退 AES。
var errDPAPIUnsupported = errors.New("DPAPI 不可用")

// 函数变量方便测试注入假 DPAPI / 失败 DPAPI，验证迁移与回退逻辑。
var (
	dpapiProtectFn   = dpapiProtect
	dpapiUnprotectFn = dpapiUnprotect
)

func openCredentials(dir string) (*credentials, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &credentials{
		dir:     dir,
		keyPath: filepath.Join(dir, "key.bin"),
		encPath: filepath.Join(dir, "cookie.enc"),
	}, nil
}

func (c *credentials) loadKey() ([]byte, error) {
	key, err := os.ReadFile(c.keyPath)
	if err == nil && len(key) == 32 {
		return key, nil
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	key = make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := os.WriteFile(c.keyPath, key, 0o600); err != nil {
		return nil, err
	}
	return key, nil
}

func (c *credentials) aesSeal(plain []byte) ([]byte, error) {
	key, err := c.loadKey()
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plain, nil), nil
}

func (c *credentials) aesOpen(sealed []byte) ([]byte, error) {
	key, err := c.loadKey()
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(sealed) < gcm.NonceSize() {
		return nil, fmt.Errorf("凭据文件损坏")
	}
	return gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], nil)
}

// writeAtomic 先写临时文件再改名替换，避免写一半断电把凭据写坏。
func writeAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// saveDPAPI 尝试 DPAPI 保存：protect 后先 unprotect 往返验证，
// 写完读回再验证；任一步失败返回错误，调用方决定回退。
func (c *credentials) saveDPAPI(path, cookie string) error {
	blob, err := dpapiProtectFn([]byte(cookie))
	if err != nil {
		return err
	}
	back, err := dpapiUnprotectFn(blob)
	if err != nil {
		return err
	}
	if string(back) != cookie {
		return errors.New("DPAPI 往返验证不一致")
	}
	if err := writeAtomic(path, append(append([]byte{}, dpapiHeader...), blob...)); err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	plain, err := c.decrypt(data)
	if err != nil {
		return err
	}
	if plain != cookie {
		return errors.New("DPAPI 写后读回验证不一致")
	}
	return nil
}

func (c *credentials) saveAES(path, cookie string) error {
	sealed, err := c.aesSeal([]byte(cookie))
	if err != nil {
		return err
	}
	return writeAtomic(path, append(append([]byte{}, aesHeader...), sealed...))
}

// saveTo 优先 DPAPI，失败回退旧 AES 方式，不因 DPAPI 出岔子丢登录。
func (c *credentials) saveTo(path, cookie string) error {
	if cookie == "" {
		return errors.New("cookie 为空")
	}
	if err := c.saveDPAPI(path, cookie); err == nil {
		return nil
	}
	return c.saveAES(path, cookie)
}

// decrypt 按头标记解密；无头标记按旧版 AES 格式解。
func (c *credentials) decrypt(data []byte) (string, error) {
	switch {
	case bytes.HasPrefix(data, dpapiHeader):
		plain, err := dpapiUnprotectFn(data[len(dpapiHeader):])
		if err != nil {
			return "", err
		}
		return string(plain), nil
	case bytes.HasPrefix(data, aesHeader):
		plain, err := c.aesOpen(data[len(aesHeader):])
		if err != nil {
			return "", err
		}
		return string(plain), nil
	default:
		plain, err := c.aesOpen(data)
		if err != nil {
			return "", err
		}
		return string(plain), nil
	}
}

func (c *credentials) loadFrom(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	cookie, err := c.decrypt(data)
	if err != nil {
		return "", err
	}
	// 旧 AES 格式（带头或无头）读成功后自动迁移 DPAPI。
	// 迁移失败把原字节写回去、继续旧方式，登录不丢、照常返回。
	if !bytes.HasPrefix(data, dpapiHeader) {
		if err := c.saveDPAPI(path, cookie); err != nil {
			if !errors.Is(err, errDPAPIUnsupported) {
				_ = writeAtomic(path, data)
			}
		}
	}
	return cookie, nil
}

func (c *credentials) Save(cookie string) error {
	return c.saveTo(c.encPath, cookie)
}

func (c *credentials) Load() (string, error) {
	return c.loadFrom(c.encPath)
}

func (c *credentials) Clear() error {
	if err := os.Remove(c.encPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// 多平台凭据：网易云/QQ 各自加密文件 cookie-<platform>.enc，
// 同样 DPAPI 优先、AES 回退，凭据不进聊天/日志。
func (c *credentials) platformPath(platform string) string {
	return filepath.Join(c.dir, "cookie-"+platform+".enc")
}

func (c *credentials) SavePlatform(platform, cookie string) error {
	return c.saveTo(c.platformPath(platform), cookie)
}

func (c *credentials) LoadPlatform(platform string) (string, error) {
	return c.loadFrom(c.platformPath(platform))
}

func (c *credentials) ClearPlatform(platform string) error {
	if err := os.Remove(c.platformPath(platform)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}
