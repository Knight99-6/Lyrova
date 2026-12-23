package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"math/big"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestPKCEChallengeVector(t *testing.T) {
	// RFC 7636 附录 B 向量。
	got := pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
	if got != "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" {
		t.Fatalf("challenge=%s", got)
	}
}

func TestSpotifyAuthURL(t *testing.T) {
	u, err := url.Parse(spotifyAuthURL("client123", "verifier", "state1"))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if q.Get("client_id") != "client123" || q.Get("response_type") != "code" ||
		q.Get("redirect_uri") != spotifyRedirectURI ||
		q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" ||
		q.Get("state") != "state1" ||
		!strings.Contains(q.Get("scope"), "streaming") {
		t.Fatalf("auth url params wrong: %s", u)
	}
}

func TestAppleDeveloperTokenSigns(t *testing.T) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	p8 := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	token, err := appleDeveloperToken(appleConfig{TeamID: "TEAM123", KeyID: "KEY123", PrivateKeyP8: p8}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("jwt parts=%d", len(parts))
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		t.Fatalf("sig len=%d err=%v", len(sig), err)
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	r := new(big.Int).SetBytes(sig[:32])
	s := new(big.Int).SetBytes(sig[32:])
	if !ecdsa.Verify(&key.PublicKey, sum[:], r, s) {
		t.Fatal("jwt signature verify failed")
	}
	header, _ := base64.RawURLEncoding.DecodeString(parts[0])
	if !strings.Contains(string(header), `"kid":"KEY123"`) {
		t.Fatalf("header=%s", header)
	}
}

func TestAppleDeveloperTokenValidation(t *testing.T) {
	if _, err := appleDeveloperToken(appleConfig{}, time.Now()); err == nil {
		t.Fatal("empty config should fail")
	}
	if _, err := appleDeveloperToken(appleConfig{TeamID: "T", KeyID: "K", PrivateKeyP8: "junk"}, time.Now()); err == nil {
		t.Fatal("junk p8 should fail")
	}
	tok, err := appleDeveloperToken(appleConfig{DeveloperToken: "ready-made"}, time.Now())
	if err != nil || tok != "ready-made" {
		t.Fatalf("passthrough tok=%s err=%v", tok, err)
	}
}
