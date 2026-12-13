// Command sidecar 是 Lyrova 的本地 Go 音源服务。
//
// 它只监听 127.0.0.1，由 Tauri 主进程拉起、退出时关闭。
// 前端只调本服务，不直连酷狗。
// 酷狗能力来自 github.com/guohuiyuan/music-lib（酷狗私有接口的
// 第三方封装，非官方开放 API，随时可能因官方改接口而失效）。
package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const (
	appName    = "Lyrova"
	appVersion = "0.1.0-mvp"
	// 音频流 / 探测请求用的 UA（与 go-music-api 的流代理一致：普通 UA + Cookie 透传）。
	audioUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

func defaultDataDir() string {
	if d := os.Getenv("LYROVA_DATA_DIR"); d != "" {
		return d
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(".", "lyrova-data")
	}
	// Windows: %APPDATA%\Lyrova；Linux: ~/.local/share/lyrova
	if appdata := os.Getenv("APPDATA"); appdata != "" {
		return filepath.Join(appdata, appName)
	}
	if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
		return filepath.Join(xdg, "lyrova")
	}
	return filepath.Join(home, ".local", "share", "lyrova")
}

func main() {
	log.SetFlags(log.LstdFlags | log.Lmsgprefix)
	log.SetPrefix("[sidecar] ")

	port := flag.Int("port", 0, "监听端口，0 表示随机端口")
	dataDir := flag.String("data-dir", defaultDataDir(), "数据目录（SQLite、凭据、缓存）")
	portFile := flag.String("port-file", "", "把实际监听端口写到这个文件（供 Tauri 读取）")
	flag.Parse()

	if err := os.MkdirAll(*dataDir, 0o700); err != nil {
		log.Fatalf("创建数据目录失败: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(*dataDir, "cache"), 0o700); err != nil {
		log.Fatalf("创建缓存目录失败: %v", err)
	}

	store, err := openStore(filepath.Join(*dataDir, "lyrova.db"))
	if err != nil {
		log.Fatalf("打开 SQLite 失败: %v", err)
	}
	defer store.Close()

	creds, err := openCredentials(filepath.Join(*dataDir, "credentials"))
	if err != nil {
		log.Fatalf("打开凭据存储失败: %v", err)
	}
	cookie, _ := creds.Load()

	srv := newServer(store, creds, *dataDir, cookie)
	srv.startChannelHealthLoop() // 搜索通道定时探活、死了自动换备用
	srv.startPlatformRenewLoop() // 各平台登录续期（platform_renew.go）

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatalf("监听失败: %v", err)
	}
	addr := ln.Addr().(*net.TCPAddr)
	log.Printf("%s sidecar v%s listening on 127.0.0.1:%d (data dir: %s)", appName, appVersion, addr.Port, *dataDir)
	if *portFile != "" {
		if err := os.WriteFile(*portFile, []byte(fmt.Sprintf("%d", addr.Port)), 0o600); err != nil {
			log.Fatalf("写端口文件失败: %v", err)
		}
	}
	// 也打印一行机器可读的端口，方便脚本解析。
	fmt.Printf("SIDECAR_PORT=%d\n", addr.Port)

	httpSrv := &http.Server{
		Handler:      srv.routes(),
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 0, // 流式音频不设写超时
	}
	if err := httpSrv.Serve(ln); err != nil {
		log.Fatalf("服务退出: %v", err)
	}
}
