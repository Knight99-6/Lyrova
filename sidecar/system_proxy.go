package main

// 系统代理（captain 2026-12-23 实报 YT Music 没头像）：
// knight 开着 Clash 系统代理（WinINET 127.0.0.1:7890），
// 环境变量 HTTPS_PROXY 为空，Go 的 http 客户端不读 Windows
// 系统代理，yt3.ggpht.com 直连不通，封面代理回 502，头像
// 被拦成首字（昵称后端其实在）。浏览器/PowerShell 走系统
// 代理所以看着正常。修法：境外平台图床/API 请求走系统
// 代理（环境变量优先，其次读 WinINET 注册表），国内平台
// 保持直连，不把酷狗等流量塞进代理。

import (
	"net/http"
	"os"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"
)

// foreignProxySuffixes 需要走系统代理的境外域名后缀：
// YT/Google、Spotify、Apple、GitHub（检查更新抓发布页
// 此前 502 同根因）。
var foreignProxySuffixes = []string{
	"ggpht.com", "googleusercontent.com", "ytimg.com",
	"youtube.com", "googleapis.com", "google.com",
	"scdn.co", "spotify.com",
	"mzstatic.com", "apple.com",
	"github.com", "githubusercontent.com",
}

func needsSystemProxy(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	for _, suffix := range foreignProxySuffixes {
		if h == suffix || strings.HasSuffix(h, "."+suffix) {
			return true
		}
	}
	return false
}

// parseWinInetProxyServer 解析注册表 ProxyServer 值：
// 可能是 "127.0.0.1:7890"，也可能是
// "http=127.0.0.1:7890;https=127.0.0.1:7890" 分协议形态。
func parseWinInetProxyServer(v string) *url.URL {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil
	}
	if strings.Contains(v, "=") {
		pick := ""
		for _, part := range strings.Split(v, ";") {
			k, val, ok := strings.Cut(part, "=")
			if !ok {
				continue
			}
			if strings.TrimSpace(k) == "https" {
				pick = strings.TrimSpace(val)
				break
			}
			if strings.TrimSpace(k) == "http" && pick == "" {
				pick = strings.TrimSpace(val)
			}
		}
		v = pick
	}
	if v == "" {
		return nil
	}
	if !strings.Contains(v, "://") {
		v = "http://" + v
	}
	u, err := url.Parse(v)
	if err != nil || u.Host == "" {
		return nil
	}
	return u
}

var (
	systemProxyMu     sync.Mutex
	systemProxyCached *url.URL
	systemProxyAt     time.Time
)

// windowsSystemProxy 读 WinINET 系统代理（HKCU Internet
// Settings），缓存 1 分钟，Clash 开关切换后自动跟上。
// 非 Windows 或没开系统代理返回 nil。
func windowsSystemProxy() *url.URL {
	if runtime.GOOS != "windows" {
		return nil
	}
	systemProxyMu.Lock()
	defer systemProxyMu.Unlock()
	if time.Since(systemProxyAt) < time.Minute {
		return systemProxyCached
	}
	systemProxyAt = time.Now()
	systemProxyCached = nil
	key := `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`
	enable := regQueryValue(key, "ProxyEnable")
	if !strings.Contains(enable, "0x1") {
		return nil
	}
	systemProxyCached = parseWinInetProxyServer(regQueryValue(key, "ProxyServer"))
	return systemProxyCached
}

func regQueryValue(key, name string) string {
	out, err := exec.Command("reg", "query", key, "/v", name).Output()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 3 && fields[0] == name {
			return strings.Join(fields[2:], " ")
		}
	}
	return ""
}

// proxyForRequest 环境变量代理优先（用户显式配置）；没有
// 环境变量时境外域名走 Windows 系统代理，国内直连。
// envProxy 手动读环境变量代理：http.ProxyFromEnvironment
// 只读一次就缓存，进程启动后改环境变量不生效（CI 测试
// 实证），手动读每次都跟当前环境。
func envProxy(req *http.Request) (*url.URL, error) {
	if req.URL == nil {
		return nil, nil
	}
	for _, k := range []string{"NO_PROXY", "no_proxy"} {
		for _, pat := range strings.Split(os.Getenv(k), ",") {
			pat = strings.TrimSpace(strings.ToLower(pat))
			if pat == "*" || (pat != "" && (req.URL.Hostname() == strings.TrimPrefix(pat, ".") || strings.HasSuffix(req.URL.Hostname(), pat))) {
				return nil, nil
			}
		}
	}
	keys := []string{"HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"}
	if req.URL.Scheme == "http" {
		keys = []string{"HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"}
	}
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			if !strings.Contains(v, "://") {
				v = "http://" + v
			}
			return url.Parse(v)
		}
	}
	return nil, nil
}

func proxyForRequest(req *http.Request) (*url.URL, error) {
	if u, err := envProxy(req); u != nil || err != nil {
		return u, err
	}
	if req.URL != nil && needsSystemProxy(req.URL.Hostname()) {
		if u := windowsSystemProxy(); u != nil {
			return u, nil
		}
	}
	return nil, nil
}

// foreignProxyTransport 带系统代理的 Transport（克隆默认
// 连接池参数，只换 Proxy 决策）。
func foreignProxyTransport() *http.Transport {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = proxyForRequest
	return tr
}

// foreignHTTPClient 境外平台（YT/Spotify/Apple/GitHub）
// 请求共用客户端：走系统代理，超时由调用方 context 控制
// 的地方保持无总超时，与原 http.DefaultClient 行为一致。
var foreignHTTPClient = &http.Client{Transport: foreignProxyTransport()}
