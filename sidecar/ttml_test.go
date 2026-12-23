package main

import (
	"strings"
	"testing"
)

func TestConvertTTML(t *testing.T) {
	ttml := `<tt xmlns="http://www.w3.org/ns/ttml"><body><div>` +
		`<p begin="0:01.000" end="0:03.000"><span begin="0:01.000" end="0:02.000">晴</span><span begin="0:02.000" end="0:03.000">天</span></p>` +
		`<p begin="0:04.500" end="0:06.000">整行歌词</p>` +
		`</div></body></tt>`
	out, err := convertTTMLToVerbatimLRC(ttml)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "[00:01.00]晴[00:02.00]天[00:03.00]") {
		t.Fatalf("逐字行不对: %q", out)
	}
	if !strings.Contains(out, "[00:04.50]整行歌词") {
		t.Fatalf("逐行不对: %q", out)
	}
}
