package main

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
)

// GitHub Actions 日志需登录才能看，失败原因无法从公开 API 拿到。
// CI 环境下捕获测试输出，失败时把 FAIL 行以 ::error:: annotation
// 发出（公开 annotations API 可查）；本地运行不做任何事。
func TestMain(m *testing.M) {
	if os.Getenv("GITHUB_ACTIONS") != "true" {
		os.Exit(m.Run())
	}
	realStdout := os.Stdout
	r, w, err := os.Pipe()
	if err != nil {
		os.Exit(m.Run())
	}
	os.Stdout = w
	var buf bytes.Buffer
	done := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.MultiWriter(realStdout, &buf), r)
		close(done)
	}()
	code := m.Run()
	_ = w.Close()
	<-done
	os.Stdout = realStdout
	if code != 0 {
		var lines []string
		for _, line := range strings.Split(buf.String(), "\n") {
			if strings.Contains(line, "FAIL") || strings.Contains(line, "_test.go:") || strings.Contains(line, "panic") {
				lines = append(lines, strings.TrimSpace(line))
			}
		}
		if len(lines) > 20 {
			lines = lines[:20]
		}
		msg := strings.Join(lines, " | ")
		if msg == "" {
			msg = "go test failed without FAIL lines"
		}
		msg = strings.ReplaceAll(msg, "%", "%25")
		msg = strings.ReplaceAll(msg, "\r", "%0D")
		msg = strings.ReplaceAll(msg, "\n", "%0A")
		fmt.Fprintf(realStdout, "::error title=go test failure::%s\n", msg)
	}
	os.Exit(code)
}
