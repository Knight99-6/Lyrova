package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/guohuiyuan/music-lib/model"
)

// 补播失败原因面板（第 6 项）：全平台竞速的各平台失败原因
// 此前只汇总成一句字符串塞进取链错误，前端 player 只存
// 错误字符串，结构化原因到不了界面。这里把最近一次竞速
// 的逐平台尝试（直取/搜同版/未登录未参与）结构化记录，
// /api/fallback/last 暴露，ErrorBanner 报错时拉取展示；
// 取链错误响应同时带 fallback_attempts，api 层保留在
// 抛出的 Error 上供将来直接消费。

type fallbackAttemptReport struct {
	Platform     string `json:"platform"`
	PlatformName string `json:"platform_name"`
	// Kind: direct=来源平台直取、search=搜同版补播、
	// not_logged_in=未登录未参与。
	Kind string `json:"kind"`
	OK   bool   `json:"ok"`
	// Category: ok / no_copyright / rights /
	// no_copyright_or_rights / version_mismatch /
	// not_logged_in / interface / timeout / unsupported /
	// skipped / failed。无版权与权益不足在平台错误里常
	// 分不开（如「无版权或账号权益不足」），分不开时如实
	// 合并一类，不硬拆误导 captain。
	Category      string `json:"category"`
	CategoryLabel string `json:"category_label"`
	Reason        string `json:"reason"`
}

type fallbackReport struct {
	SongID   string                  `json:"song_id"`
	SongName string                  `json:"song_name"`
	Artist   string                  `json:"artist"`
	Source   string                  `json:"source"`
	Quality  string                  `json:"quality"`
	OK       bool                    `json:"ok"`
	Winner   string                  `json:"winner,omitempty"`
	Summary  string                  `json:"summary,omitempty"`
	Attempts []fallbackAttemptReport `json:"attempts"`
	At       int64                   `json:"at"` // unix 秒，前端判新鲜度
}

// categorizeFallbackFail 把已有的人话失败文案归类，口径与
// classifyPlatformFail / kugouFailText 的文案对齐。
func categorizeFallbackFail(fail string) (category, label string) {
	switch {
	case strings.Contains(fail, "没找到同版"):
		return "version_mismatch", "版本不符（没找到同版）"
	case strings.Contains(fail, "未登录"), strings.Contains(fail, "重登录"),
		strings.Contains(fail, "登录可能已失效"), strings.Contains(fail, "尚未登录"),
		strings.Contains(fail, "已被顶掉"), strings.Contains(fail, "扫码"):
		return "not_logged_in", "未登录/登录失效"
	case strings.Contains(fail, "无版权或账号权益不足"):
		return "no_copyright_or_rights", "无版权/权益不足"
	case strings.Contains(fail, "无版权或取链失败"):
		return "no_copyright_or_rights", "无版权或取链失败"
	case strings.Contains(fail, "无版权"):
		return "no_copyright", "无版权"
	case strings.Contains(fail, "免费账号"), strings.Contains(fail, "Premium"):
		return "rights", "需 Premium"
	case strings.Contains(fail, "权益不足"), strings.Contains(fail, "试听"),
		strings.Contains(fail, "付费"), strings.Contains(fail, "VIP"):
		return "rights", "权益不足"
	case strings.Contains(fail, "不支持直取"):
		return "unsupported", "不支持直取"
	case strings.Contains(fail, "接口无响应"):
		return "interface", "接口无响应"
	case strings.Contains(fail, "超时"):
		return "timeout", "超时"
	default:
		return "failed", "取链失败"
	}
}

// buildFallbackReport 按尝试顺序拼逐平台报告。attemptMeta
// 与竞速 attempts 同序（platform/kind）；竞速结果里没回来
// 的尝试（全失败时是超时未返回、成功时是已有胜出没等它）
// 如实标 timeout/skipped，不假装它失败了具体原因。
// notLogged 是未登录没参与竞速的平台，单独列出——此前
// 它们被静默跳过，captain 看不到「其实是没登录」。
func buildFallbackReport(
	song *model.Song, source, quality string,
	attemptMeta []fallbackAttemptMeta,
	res fallbackResult, summary string,
	notLogged []string,
) *fallbackReport {
	rep := &fallbackReport{
		SongID: song.ID, SongName: song.Name, Artist: song.Artist,
		Source: source, Quality: quality, OK: res.ok,
		Summary: summary, At: time.Now().Unix(),
		Attempts: []fallbackAttemptReport{},
	}
	if res.ok {
		rep.Winner = res.platform
	}
	failByOrder := map[int]fallbackResult{}
	for _, f := range res.fails {
		failByOrder[f.order] = f
	}
	for i, meta := range attemptMeta {
		att := fallbackAttemptReport{
			Platform: meta.platform, PlatformName: platformDisplayName(meta.platform),
			Kind: meta.kind,
		}
		switch {
		case res.ok && res.order == i:
			att.OK = true
			att.Category, att.CategoryLabel = "ok", "已取到可播链接"
			att.Reason = att.PlatformName + "取链成功（" + res.quality + "）"
		default:
			if f, done := failByOrder[i]; done && f.fail != "" {
				att.Reason = f.fail
				att.Category, att.CategoryLabel = categorizeFallbackFail(f.fail)
			} else if res.ok {
				att.Category, att.CategoryLabel = "skipped", "未等结果"
				att.Reason = att.PlatformName + "未等结果（已有平台胜出）"
			} else {
				att.Category, att.CategoryLabel = "timeout", "超时"
				att.Reason = att.PlatformName + "竞速超时未返回"
			}
		}
		rep.Attempts = append(rep.Attempts, att)
	}
	for _, platform := range notLogged {
		rep.Attempts = append(rep.Attempts, fallbackAttemptReport{
			Platform: platform, PlatformName: platformDisplayName(platform),
			Kind: "not_logged_in", Category: "not_logged_in",
			CategoryLabel: "未登录",
			Reason:        platformDisplayName(platform) + "未登录，未参与补播",
		})
	}
	return rep
}

type fallbackAttemptMeta struct {
	platform string
	kind     string // direct / search
}

func (s *server) recordFallbackReport(rep *fallbackReport) {
	if rep == nil {
		return
	}
	s.fallbackReportMu.Lock()
	s.lastFallback = rep
	s.fallbackReportMu.Unlock()
}

func (s *server) lastFallbackReport() *fallbackReport {
	s.fallbackReportMu.Lock()
	defer s.fallbackReportMu.Unlock()
	return s.lastFallback
}

// handleLastFallbackReport 最近一次补播/取链竞速报告。
// 没记录过回 found=false，前端不展示面板。
func (s *server) handleLastFallbackReport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method_not_allowed", "只支持 GET")
		return
	}
	rep := s.lastFallbackReport()
	if rep == nil {
		writeJSON(w, http.StatusOK, map[string]any{"found": false, "report": nil})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"found": true, "report": rep})
}

// writeFallbackErr 取链失败响应：message 保持原汇总文案
// （player/自动跳歌靠它），error 里另带结构化逐平台原因。
func writeFallbackErr(w http.ResponseWriter, summary string, rep *fallbackReport) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusBadGateway)
	errBody := apiError{Message: "取播放链接失败：" + summary, Code: "no_playable_quality"}
	if rep != nil {
		errBody.FallbackAttempts = rep.Attempts
		errBody.FallbackReport = rep
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": errBody})
}
