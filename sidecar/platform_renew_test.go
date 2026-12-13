package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestQQRenewDue(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	if !qqRenewDue("musickey=x", now) {
		t.Fatal("无时间戳应立即试")
	}
	fresh := withRenewStamp("musickey=x", now.Add(-time.Hour))
	if qqRenewDue(fresh, now) {
		t.Fatal("刚登录不该续")
	}
	old := withRenewStamp("musickey=x", now.Add(-67*time.Hour))
	if !qqRenewDue(old, now) {
		t.Fatal("到期前6h窗口应续")
	}
}

func TestRenewQQAdoptsNewKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Req1 struct {
				Param map[string]any `json:"param"`
			} `json:"req_1"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Req1.Param["refresh_key"] != "rk" || body.Req1.Param["loginMode"] != float64(2) {
			t.Errorf("param wrong: %v", body.Req1.Param)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"req_1": map[string]any{
			"code": 0, "data": map[string]any{"musickey": "newkey", "refresh_key": "rk2"}}})
	}))
	defer srv.Close()
	old := qqRenewURL
	qqRenewURL = srv.URL
	defer func() { qqRenewURL = old }()
	out, err := renewQQ("uin=o123; musickey=old; refresh_key=rk; refresh_token=rt")
	if err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(out)
	if f["musickey"] != "newkey" || f["qm_keyst"] != "newkey" || f["refresh_key"] != "rk2" {
		t.Fatalf("未采纳新凭据: %v", f)
	}
	if _, err := renewQQ("musickey=old"); err == nil {
		t.Fatal("无 refresh 凭据应报错不清会话")
	}
}

func TestRenewNeteaseSetCookieMerge(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "MUSIC_U", Value: "newu"})
		_, _ = w.Write([]byte(`{"code":200}`))
	}))
	defer srv.Close()
	old := neteaseRenewURL
	neteaseRenewURL = srv.URL
	defer func() { neteaseRenewURL = old }()
	out, err := renewNetease("MUSIC_U=oldu; __csrf=c")
	if err != nil || parseCookieFields(out)["MUSIC_U"] != "newu" {
		t.Fatalf("out=%s err=%v", out, err)
	}
}

func TestRenewBilibiliFlow(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/info", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"code":0,"data":{"refresh":true,"timestamp":123}}`))
	})
	mux.HandleFunc("/correspond/", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`<div id="1-name">csrf123</div>`))
	})
	mux.HandleFunc("/refresh", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.Form.Get("refresh_csrf") != "csrf123" || r.Form.Get("refresh_token") != "oldrt" {
			t.Errorf("form wrong: %v", r.Form)
		}
		http.SetCookie(w, &http.Cookie{Name: "SESSDATA", Value: "newsess"})
		_, _ = w.Write([]byte(`{"code":0,"data":{"refresh_token":"newrt"}}`))
	})
	mux.HandleFunc("/confirm", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.Form.Get("refresh_token") != "oldrt" {
			t.Errorf("confirm 应用旧 token: %v", r.Form)
		}
		_, _ = w.Write([]byte(`{"code":0}`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	oldInfo, oldCorr, oldRef, oldConf := biliInfoURL, biliCorrespond, biliRefreshURL, biliConfirmURL
	biliInfoURL, biliCorrespond = srv.URL+"/info", srv.URL+"/correspond/"
	biliRefreshURL, biliConfirmURL = srv.URL+"/refresh", srv.URL+"/confirm"
	defer func() {
		biliInfoURL, biliCorrespond, biliRefreshURL, biliConfirmURL = oldInfo, oldCorr, oldRef, oldConf
	}()
	out, err := renewBilibili("SESSDATA=old; bili_jct=j; ac_time_value=oldrt")
	if err != nil {
		t.Fatal(err)
	}
	f := parseCookieFields(out)
	if f["SESSDATA"] != "newsess" || f["ac_time_value"] != "newrt" {
		t.Fatalf("未采纳: %v", f)
	}
	if _, err := renewBilibili("SESSDATA=old"); err == nil ||
		!strings.Contains(err.Error(), "重扫") {
		t.Fatalf("无 refresh_token 应明说重扫: %v", err)
	}
}

func TestBiliCorrespondPath(t *testing.T) {
	p, err := biliCorrespondPath(1234567890000)
	if err != nil || len(p) != 256 {
		t.Fatalf("path len=%d err=%v", len(p), err)
	}
}

func TestProbeSetCookieMerge(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "sessionid", Value: "new"})
		http.SetCookie(w, &http.Cookie{Name: "empty", Value: ""})
	}))
	defer srv.Close()
	old := platformProbeURL["soda"]
	platformProbeURL["soda"] = srv.URL
	defer func() { platformProbeURL["soda"] = old }()
	out, err := probeSetCookie("soda", "sessionid=old; uid=1")
	if err != nil || parseCookieFields(out)["sessionid"] != "new" ||
		parseCookieFields(out)["uid"] != "1" {
		t.Fatalf("out=%s err=%v", out, err)
	}
}
