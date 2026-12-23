package main

// Apple TTML 逐字歌词 → verbatim LRC（前端 parseLyric 形态：
// [mm:ss.xx]词[mm:ss.xx]词…[行尾时间戳]）。TTML 逐词在
// <span begin end>，逐行只有 <p begin end> 整行文本。

import (
	"encoding/xml"
	"fmt"
	"strconv"
	"strings"
)

type ttmlSpan struct {
	Begin string `xml:"begin,attr"`
	End   string `xml:"end,attr"`
	Text  string `xml:",chardata"`
	Spans []ttmlSpan `xml:"span"`
}

type ttmlP struct {
	Begin string     `xml:"begin,attr"`
	End   string     `xml:"end,attr"`
	Text  string     `xml:",chardata"`
	Spans []ttmlSpan `xml:"span"`
}

type ttmlDoc struct {
	Body struct {
		Divs []struct {
			Ps []ttmlP `xml:"p"`
		} `xml:"div"`
	} `xml:"body"`
}

// ttmlTimeMs 解析 TTML 时间：1:02.345 / 62.345s / 1:02:03.4。
func ttmlTimeMs(v string) int64 {
	v = strings.TrimSpace(strings.TrimSuffix(v, "s"))
	if v == "" {
		return 0
	}
	parts := strings.Split(v, ":")
	var sec float64
	for _, p := range parts {
		f, err := strconv.ParseFloat(p, 64)
		if err != nil {
			return 0
		}
		sec = sec*60 + f
	}
	return int64(sec * 1000)
}

func lrcStamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	return fmt.Sprintf("[%02d:%02d.%02d]", ms/60000, (ms/1000)%60, (ms%1000)/10)
}

func flattenSpans(spans []ttmlSpan, out *[]ttmlSpan) {
	for _, sp := range spans {
		if len(sp.Spans) > 0 {
			flattenSpans(sp.Spans, out)
			continue
		}
		if strings.TrimSpace(sp.Text) != "" {
			*out = append(*out, sp)
		}
	}
}

func convertTTMLToVerbatimLRC(ttml string) (string, error) {
	var doc ttmlDoc
	if err := xml.Unmarshal([]byte(ttml), &doc); err != nil {
		return "", fmt.Errorf("TTML 解析失败: %w", err)
	}
	var b strings.Builder
	for _, div := range doc.Body.Divs {
		for _, p := range div.Ps {
			var spans []ttmlSpan
			flattenSpans(p.Spans, &spans)
			lineEnd := ttmlTimeMs(p.End)
			if len(spans) == 0 {
				text := strings.TrimSpace(p.Text)
				if text == "" {
					continue
				}
				b.WriteString(lrcStamp(ttmlTimeMs(p.Begin)) + text + "\n")
				continue
			}
			for _, sp := range spans {
				b.WriteString(lrcStamp(ttmlTimeMs(sp.Begin)))
				b.WriteString(sp.Text)
				if end := ttmlTimeMs(sp.End); end > lineEnd {
					lineEnd = end
				}
			}
			if lineEnd > 0 {
				b.WriteString(lrcStamp(lineEnd))
			}
			b.WriteString("\n")
		}
	}
	if b.Len() == 0 {
		return "", fmt.Errorf("TTML 里没有歌词行")
	}
	return b.String(), nil
}
