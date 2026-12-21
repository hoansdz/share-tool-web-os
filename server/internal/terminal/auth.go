package terminal

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

var (
	ErrUnauthorized  = errors.New("unauthorized")
	ErrForbidden     = errors.New("forbidden")
	ErrInvalidOrigin = errors.New("origin not allowed")
)

// Claims represents a verified short-lived WebOS terminal session token.
type Claims struct {
	UserID      string `json:"sub"`
	DisplayUser string `json:"name,omitempty"`
	Role        string `json:"role,omitempty"`
	Exp         int64  `json:"exp"`
}

// Authenticator validates short-lived HMAC-signed WebOS terminal tokens and request origins.
type Authenticator struct {
	secret         []byte
	allowedOrigins map[string]struct{}
}

// NewAuthenticator creates an Authenticator from a signing secret and allowed origins CSV.
func NewAuthenticator(secret string, allowedOriginsCSV string) *Authenticator {
	origins := make(map[string]struct{})
	for _, raw := range strings.Split(allowedOriginsCSV, ",") {
		o := strings.TrimSpace(strings.TrimSuffix(raw, "/"))
		if o != "" {
			origins[o] = struct{}{}
		}
	}
	return &Authenticator{
		secret:         []byte(secret),
		allowedOrigins: origins,
	}
}

// SignToken creates a short-lived signed token (format: base64url(payload).base64url(sig)).
func (a *Authenticator) SignToken(claims Claims) (string, error) {
	if claims.UserID == "" {
		return "", errors.New("userId is required")
	}
	if claims.Exp == 0 {
		claims.Exp = time.Now().Add(5 * time.Minute).Unix()
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	enc := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(enc))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return enc + "." + sig, nil
}

// VerifyToken validates signature and expiry and returns the embedded Claims.
func (a *Authenticator) VerifyToken(token string) (Claims, error) {
	if len(a.secret) == 0 {
		return Claims{}, ErrUnauthorized
	}
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 2 {
		return Claims{}, ErrUnauthorized
	}
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(parts[0]))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(parts[1]), []byte(expected)) {
		return Claims{}, ErrUnauthorized
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Claims{}, ErrUnauthorized
	}
	var claims Claims
	if err := json.Unmarshal(raw, &claims); err != nil {
		return Claims{}, ErrUnauthorized
	}
	if claims.UserID == "" || time.Now().Unix() > claims.Exp {
		return Claims{}, ErrUnauthorized
	}
	return claims, nil
}

// AuthenticateRequest extracts a Bearer token or ?token= query parameter (for WebSocket).
func (a *Authenticator) AuthenticateRequest(r *http.Request) (Claims, error) {
	token := ""
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		token = strings.TrimSpace(auth[7:])
	}
	if token == "" {
		token = strings.TrimSpace(r.URL.Query().Get("token"))
	}
	if token == "" {
		return Claims{}, ErrUnauthorized
	}
	return a.VerifyToken(token)
}

// CheckOrigin validates the Origin header on WebSocket upgrades and browser requests.
func (a *Authenticator) CheckOrigin(r *http.Request) error {
	origin := strings.TrimSpace(strings.TrimSuffix(r.Header.Get("Origin"), "/"))
	if origin == "" {
		return nil
	}
	if len(a.allowedOrigins) == 0 {
		return nil
	}
	if _, ok := a.allowedOrigins["*"]; ok {
		return nil
	}
	if _, ok := a.allowedOrigins[origin]; ok {
		return nil
	}
	return ErrInvalidOrigin
}
