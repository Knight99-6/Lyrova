package main

// 酷狗歌词自写取词+转换（captain 2026-12-28 实报秋原依
// 《错季》第一句歌词不见了）。根因在 music-lib 的
// ConvertVerbatimLRC：它给每一行原文按「开始时间相同」
// 去原文表里找第一行，同起点的几行全映射成第一行。
// 《错季》KRC 里『酷狗音乐人 • 星曜计划』『推广：璀璨星河』
// 与第一句「话题结束在最炎热的天气」同为 34.65 秒开始，
// 转换后变成三行一模一样的推广行，第一句和推广行一起丢了
// （匿名实拉歌词证实）。前端拿到的文本里已经没有第一句，
// 只能在 sidecar 绕开库的转换：取词接口与库相同
// （krcs 查候选、lyrics 下载 fmt=krc），解码仍用库的
// DecodeKRCBase64/ParseKRC/ParseLRC，转换自写，原文逐行
// 按下标原样输出，同起点行一行不丢。

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/guohuiyuan/music-lib/lyrics"
	"github.com/guohuiyuan/music-lib/model"
)

// kugouLyricSearchBaseURL / kugouLyricDownloadBaseURL 是酷狗
// 歌词查候选/下载地址，变量形式只为测试能指向本地 httptest
// 服务器；生产值就是库用的地址。
var kugouLyricSearchBaseURL = "http://krcs.kugou.com/search"
var kugouLyricDownloadBaseURL = "http://lyrics.kugou.com/download"

// kugouLyricGet 发一个酷狗歌词接口请求：Mobile UA/Referer、
// 整串 Cookie；带登录凭据不发随机 IP 头（每请求换 IP 招
// 风控顶 token，与 getSongInfo.php 同口径），匿名才发。
func (c *kugouClient) kugouLyricGet(apiURL string) ([]byte, error) {
	req, err := http.NewRequest("GET", apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", mobileUA)
	req.Header.Set("Referer", mobileReferer)
	if ck := c.Cookie(); ck != "" {
		req.Header.Set("Cookie", ck)
	} else {
		ip := randomChinaIP()
		req.Header.Set("X-Forwarded-For", ip)
		req.Header.Set("X-Real-IP", ip)
	}
	resp, err := songInfoClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return io.ReadAll(io.LimitReader(resp.Body, 8<<20))
}

// GetLyrics 取酷狗歌词。接口与 music-lib 相同：先到
// krcs.kugou.com 按 hash+时长查候选，再下载 fmt=krc 内容，
// KRC 解码后转 verbatim LRC；拿不到 KRC 时退 LRC。转换走
// 自写 convertVerbatimLRC，不用库的同起点映射（见文件头）。
func (c *kugouClient) GetLyrics(s *model.Song) (string, error) {
	if s.Source != "kugou" {
		return "", errors.New("source mismatch")
	}
	hash := s.ID
	if s.Extra != nil && s.Extra["hash"] != "" {
		hash = s.Extra["hash"]
	}
	searchParams := url.Values{}
	searchParams.Set("ver", "1")
	searchParams.Set("client", "mobi")
	searchParams.Set("duration", strconv.Itoa(s.Duration*1000))
	searchParams.Set("hash", hash)
	searchParams.Set("album_audio_id", "")
	body, err := c.kugouLyricGet(kugouLyricSearchBaseURL + "?" + searchParams.Encode())
	if err != nil {
		return "", err
	}
	var searchResp struct {
		Status     int `json:"status"`
		Candidates []struct {
			ID        interface{} `json:"id"`
			AccessKey string      `json:"accesskey"`
			Song      string      `json:"song"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(body, &searchResp); err != nil {
		return "", fmt.Errorf("search lyrics json parse error: %w", err)
	}
	if len(searchResp.Candidates) == 0 {
		return "", errors.New("lyrics not found")
	}
	candidate := searchResp.Candidates[0]
	downloadParams := url.Values{}
	downloadParams.Set("ver", "1")
	downloadParams.Set("client", "pc")
	downloadParams.Set("id", fmt.Sprintf("%v", candidate.ID))
	downloadParams.Set("accesskey", candidate.AccessKey)
	downloadParams.Set("fmt", "krc")
	downloadParams.Set("charset", "utf8")
	lrcBody, err := c.kugouLyricGet(kugouLyricDownloadBaseURL + "?" + downloadParams.Encode())
	if err != nil {
		return "", err
	}
	var downloadResp struct {
		Status      int    `json:"status"`
		Content     string `json:"content"`
		Fmt         string `json:"fmt"`
		ContentType int    `json:"contenttype"`
	}
	if err := json.Unmarshal(lrcBody, &downloadResp); err != nil {
		return "", fmt.Errorf("download lyrics json parse error: %w", err)
	}
	if downloadResp.Content == "" {
		return "", errors.New("lyrics content is empty")
	}
	tags := map[string]string{
		"ti": s.Name,
		"ar": s.Artist,
		"al": s.Album,
	}
	var data lyrics.MultiData
	if downloadResp.ContentType == 2 || downloadResp.Fmt == "lrc" {
		decodedBytes, err := base64.StdEncoding.DecodeString(downloadResp.Content)
		if err != nil {
			return "", fmt.Errorf("base64 decode error: %w", err)
		}
		lrcTags, lrcData := lyrics.ParseLRC(string(decodedBytes))
		for k, v := range lrcTags {
			if strings.TrimSpace(tags[k]) == "" {
				tags[k] = v
			}
		}
		data = lyrics.MultiData{"orig": lrcData}
	} else {
		krc, err := lyrics.DecodeKRCBase64(downloadResp.Content)
		if err != nil {
			return "", fmt.Errorf("krc decode error: %w", err)
		}
		krcTags, krcData := lyrics.ParseKRC(krc)
		for k, v := range krcTags {
			if strings.TrimSpace(tags[k]) == "" {
				tags[k] = v
			}
		}
		data = krcData
	}
	if len(data["orig"]) == 0 {
		return "", errors.New("lyrics content is empty")
	}
	return convertVerbatimLRC(tags, data), nil
}

// convertVerbatimLRC 把解析后的多轨歌词转成 verbatim LRC
// （原文→罗马音→翻译交错，与库 ConvertVerbatimLRC 输出
// 形态一致，前端解析口径不变）。与库的差别只有行映射：
// 原文逐行按下标原样输出，同开始时间的行不互相顶替
// （《错季》第一句就是这么丢的，见文件头）；罗马音/翻译
// 轨与原文同序，按顺序消费同起点的附属行，连续同起点
// 原文依次拿连续附属行，不全挤到第一行。
func convertVerbatimLRC(tags map[string]string, data lyrics.MultiData) string {
	var b strings.Builder
	for _, k := range []string{"ti", "ar", "al", "by", "offset"} {
		if v := strings.TrimSpace(tags[k]); v != "" {
			b.WriteString("[")
			b.WriteString(k)
			b.WriteString(":")
			b.WriteString(v)
			b.WriteString("]\n")
		}
	}
	if len(tags) > 0 {
		b.WriteByte('\n')
	}
	orig := data["orig"]
	// 附属轨消费指针：附属行与原文同序（库 addKrcLanguage
	// 按原文顺序生成），指针只往前走。
	langAt := map[string]int{"roma": 0, "ts": 0}
	for _, origLine := range orig {
		start := lyricLineStart(origLine)
		end := lyricLineEnd(origLine)
		// 附属轨按行起点对齐（QQ 翻译/罗马音 QRC、酷狗语言轨
		// 的行起点都等于原文行起点，首词起点可能晚于行起点，
		// 按首词比会把附属行当过期跳过）；网易云翻译/罗马音是
		// LRC 百分秒、原文 yrc 是毫秒，容忍 100ms 取整差，
		// 输出时间戳仍强制用原文起止，前端同戳合并口径不变。
		key := origLine.Start
		if !key.OK {
			key = start
		}
		hasText := lyricLineHasText(origLine)
		if hasText {
			b.WriteString(lyricLineToVerbatim(origLine, start, end))
			b.WriteByte('\n')
		}
		for _, lang := range []string{"roma", "ts"} {
			lines := data[lang]
			at := langAt[lang]
			// 罗马音轨生成时跳过无文本原文行，这类原文不消费
			// 罗马音，免得把下一行的罗马音抢走；翻译轨按下标
			// 生成，无文本原文也占一位，照常消费。
			if lang == "roma" && !hasText {
				continue
			}
			for at < len(lines) && key.OK && lyricLineKey(lines[at]).OK && lyricLineKey(lines[at]).MS < key.MS-100 {
				at++
			}
			if at < len(lines) && key.OK && lyricLineKey(lines[at]).OK && lyricLineKey(lines[at]).MS <= key.MS+100 {
				if hasText && lyricLineHasText(lines[at]) {
					b.WriteString(lyricLineToVerbatim(lines[at], start, end))
					b.WriteByte('\n')
				}
				at++
			}
			langAt[lang] = at
		}
	}
	return strings.TrimRight(b.String(), "\n")
}

func lyricLineStart(line lyrics.Line) lyrics.Time {
	if len(line.Words) > 0 && line.Words[0].Start.OK {
		return line.Words[0].Start
	}
	return line.Start
}

// lyricLineKey 附属轨对齐键：行起点优先，缺失才用首词起点。
func lyricLineKey(line lyrics.Line) lyrics.Time {
	if line.Start.OK {
		return line.Start
	}
	return lyricLineStart(line)
}

func lyricLineEnd(line lyrics.Line) lyrics.Time {
	if len(line.Words) > 0 && line.Words[len(line.Words)-1].End.OK {
		return line.Words[len(line.Words)-1].End
	}
	return line.End
}

func lyricLineHasText(line lyrics.Line) bool {
	for _, w := range line.Words {
		if strings.TrimSpace(w.Text) != "" {
			return true
		}
	}
	return false
}

// lyricLineToVerbatim 一行转 verbatim LRC，格式与库一致：
// 行首起止时间戳强制用原文行起止，逐词时间戳夹在词前后。
func lyricLineToVerbatim(line lyrics.Line, forcedStart, forcedEnd lyrics.Time) string {
	start := forcedStart
	if !start.OK {
		start = lyricLineStart(line)
	}
	end := forcedEnd
	if !end.OK {
		end = lyricLineEnd(line)
	}
	var b strings.Builder
	if start.OK {
		b.WriteByte('[')
		b.WriteString(formatLyricTime(start.MS))
		b.WriteByte(']')
	}
	lastEnd := start
	for _, word := range line.Words {
		if word.Text == "" {
			continue
		}
		if word.Start.OK && (!lastEnd.OK || word.Start.MS != lastEnd.MS) {
			b.WriteByte('[')
			b.WriteString(formatLyricTime(word.Start.MS))
			b.WriteByte(']')
		}
		b.WriteString(word.Text)
		if word.End.OK {
			b.WriteByte('[')
			b.WriteString(formatLyricTime(word.End.MS))
			b.WriteByte(']')
			lastEnd = word.End
		}
	}
	if end.OK && !strings.HasSuffix(b.String(), "]") {
		b.WriteByte('[')
		b.WriteString(formatLyricTime(end.MS))
		b.WriteByte(']')
	}
	return b.String()
}

func formatLyricTime(ms int) string {
	if ms < 0 {
		ms = 0
	}
	return fmt.Sprintf("%02d:%02d.%02d", ms/60000, (ms%60000)/1000, (ms%1000)/10)
}
