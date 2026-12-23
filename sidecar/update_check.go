package main

import (
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// 检查更新（captain 2026-12-17 实报 GitHub 返回 403）：
// api.github.com 未登录限流 60 次/小时/IP，共享出口 IP 很容易
// 被限，前端直连 API 就会 403。改由 sidecar 抓 github.com
// 发布页：releases/latest 重定向拿最新 tag，expanded_assets
// 拿安装包下载链接和 sha256（同版覆盖发布靠 sha256 变没变
// 判断）。网页端点不吃 API 限流；前端拿不到这里的结果时
// 才回退 GitHub API。
const updateRepoPath = "/Knight99-6/Lyrova"

// updateCheckBaseURL 测试注入点：指向本地 httptest 假 GitHub。
var updateCheckBaseURL = "https://github.com"

var (
	updateExeHrefRe = regexp.MustCompile(`href="(` + regexp.QuoteMeta(updateRepoPath) + `/releases/download/[^"]+\.exe)"`)
	updateShaRe     = regexp.MustCompile(`sha256:([a-f0-9]{64})`)
)

func (s *server) handleUpdateCheck(w http.ResponseWriter, r *http.Request) {
	client := &http.Client{Timeout: 15 * time.Second, Transport: foreignProxyTransport()}
	get := func(url string) (*http.Response, error) {
		req, err := http.NewRequest(http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", appName+"/"+appVersion)
		return client.Do(req)
	}

	resp, err := get(updateCheckBaseURL + updateRepoPath + "/releases/latest")
	if err != nil {
		writeErr(w, http.StatusBadGateway, "update_check_failed", "连不上 GitHub 发布页")
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		writeErr(w, http.StatusBadGateway, "update_check_failed",
			fmt.Sprintf("GitHub 发布页返回 %d", resp.StatusCode))
		return
	}
	// releases/latest 重定向到 releases/tag/<tag>，tag 就在最终 URL 里。
	finalPath := resp.Request.URL.Path
	idx := strings.LastIndex(finalPath, "/releases/tag/")
	tag := ""
	if idx >= 0 {
		tag = strings.Trim(finalPath[idx+len("/releases/tag/"):], "/")
	}
	if tag == "" {
		writeErr(w, http.StatusBadGateway, "update_check_failed", "没读到最新版本号")
		return
	}
	pageURL := updateCheckBaseURL + updateRepoPath + "/releases/tag/" + tag
	downloadURL := pageURL
	assetStamp := ""
	// 安装包链接和 sha256 在 expanded_assets 片段里；拿不到不致命，
	// 版本号已经有了，下载先给发布页。
	if aresp, aerr := get(updateCheckBaseURL + updateRepoPath + "/releases/expanded_assets/" + tag); aerr == nil {
		body, _ := io.ReadAll(io.LimitReader(aresp.Body, 2<<20))
		aresp.Body.Close()
		if aresp.StatusCode == http.StatusOK {
			if m := updateExeHrefRe.FindSubmatchIndex(body); m != nil {
				downloadURL = updateCheckBaseURL + string(body[m[2]:m[3]])
				// sha256 取 exe 链接之后第一个，就是这个安装包的摘要。
				if sm := updateShaRe.FindSubmatch(body[m[1]:]); sm != nil {
					assetStamp = "sha256:" + string(sm[1])
				}
			}
		}
	}
	version := strings.TrimPrefix(strings.TrimPrefix(tag, "v"), "V")
	writeJSON(w, http.StatusOK, map[string]any{
		"version":      version,
		"page_url":     pageURL,
		"download_url": downloadURL,
		"asset_stamp":  assetStamp,
	})
}
