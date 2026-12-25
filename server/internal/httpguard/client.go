package httpguard

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	DefaultTimeoutSeconds = 15
	MaxTimeoutSeconds     = 30
	DefaultMaxBytes       = 64 * 1024
	MaxAllowedBytes       = 256 * 1024
	MaxRedirects          = 5
)

// Options configures a server-side guarded HTTP request.
type Options struct {
	Method          string `json:"method"`
	URL             string `json:"url"`
	TimeoutSeconds  int    `json:"timeoutSeconds,omitempty"`
	FollowRedirects bool   `json:"followRedirects,omitempty"`
	MaxBytes        int64  `json:"maxBytes,omitempty"`
	// IncludeBody returns up to MaxBytes of a text response; binary types are never returned.
	IncludeBody bool `json:"includeBody,omitempty"`
	// AllowPrivateHosts is strictly for controlled unit tests using httptest.Server.
	// It is never exposed through RPC arguments or Autolang scripts.
	AllowPrivateHosts bool `json:"-"`
}

// Response is the structured result returned to OsHttp callers.
type Response struct {
	OK            bool              `json:"ok"`
	StatusCode    int               `json:"statusCode"`
	StatusText    string            `json:"statusText"`
	DurationMs    int64             `json:"durationMs"`
	FinalURL      string            `json:"finalUrl"`
	ContentType   string            `json:"contentType,omitempty"`
	ContentLength int64             `json:"contentLength"`
	Headers       map[string]string `json:"headers,omitempty"`
	ErrorType     string            `json:"errorType"`
	Error         string            `json:"error"`
	Body          string            `json:"body,omitempty"`
	Truncated     bool              `json:"truncated,omitempty"`
}

// Client executes SSRF-guarded HTTP GET/HEAD requests on the Scheduler server.
type Client struct {
	Resolver          *net.Resolver
	AllowPrivateHosts bool
	UserAgent         string
}

// NewClient creates a default SSRF-guarded HTTP client.
func NewClient() *Client {
	return &Client{
		Resolver:  net.DefaultResolver,
		UserAgent: "WebOS-UptimeMonitor/1.0",
	}
}

// Do performs a guarded HTTP request and classifies network/TLS/DNS/policy errors.
func (c *Client) Do(ctx context.Context, opts Options) Response {
	started := time.Now()
	allowPrivate := opts.AllowPrivateHosts || c.AllowPrivateHosts

	method := strings.ToUpper(strings.TrimSpace(opts.Method))
	if method == "" {
		method = http.MethodGet
	}
	if method != http.MethodGet && method != http.MethodHead {
		return Response{
			OK:         false,
			DurationMs: time.Since(started).Milliseconds(),
			ErrorType:  "INVALID_REQUEST",
			Error:      "Chỉ hỗ trợ phương thức GET hoặc HEAD",
		}
	}

	rawURL := strings.TrimSpace(opts.URL)
	parsedURL, err := validateURL(rawURL)
	if err != nil {
		return Response{
			OK:         false,
			DurationMs: time.Since(started).Milliseconds(),
			ErrorType:  "INVALID_URL",
			Error:      err.Error(),
		}
	}

	timeoutSec := opts.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = DefaultTimeoutSeconds
	}
	if timeoutSec > MaxTimeoutSeconds {
		timeoutSec = MaxTimeoutSeconds
	}

	maxBytes := opts.MaxBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBytes
	}
	if maxBytes > MaxAllowedBytes {
		maxBytes = MaxAllowedBytes
	}

	reqCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	resolver := c.Resolver
	if resolver == nil {
		resolver = net.DefaultResolver
	}

	dialer := &net.Dialer{
		Timeout:   time.Duration(timeoutSec) * time.Second,
		KeepAlive: 0,
	}

	transport := &http.Transport{
		DisableKeepAlives: true,
		Proxy:             nil, // Never route through unexpected host proxies
		DialContext: func(dialCtx context.Context, network, addr string) (net.Conn, error) {
			host, port, splitErr := net.SplitHostPort(addr)
			if splitErr != nil {
				return nil, fmt.Errorf("địa chỉ không hợp lệ: %w", splitErr)
			}
			targetIP, ipErr := c.resolveAndValidateHost(dialCtx, resolver, host, allowPrivate)
			if ipErr != nil {
				return nil, ipErr
			}
			return dialer.DialContext(dialCtx, network, net.JoinHostPort(targetIP.String(), port))
		},
		TLSHandshakeTimeout:   time.Duration(timeoutSec) * time.Second,
		ResponseHeaderTimeout: time.Duration(timeoutSec) * time.Second,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
	}

	httpClient := &http.Client{
		Transport: transport,
		Timeout:   time.Duration(timeoutSec) * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if !opts.FollowRedirects {
				return http.ErrUseLastResponse
			}
			if len(via) >= MaxRedirects {
				return errors.New("vượt quá số lần chuyển hướng cho phép")
			}
			if _, vErr := validateURL(req.URL.String()); vErr != nil {
				return vErr
			}
			return nil
		},
	}

	req, err := http.NewRequestWithContext(reqCtx, method, parsedURL.String(), nil)
	if err != nil {
		return Response{
			OK:         false,
			DurationMs: time.Since(started).Milliseconds(),
			ErrorType:  "INVALID_URL",
			Error:      "Không thể tạo yêu cầu HTTP",
		}
	}
	ua := c.UserAgent
	if ua == "" {
		ua = "WebOS-UptimeMonitor/1.0"
	}
	req.Header.Set("User-Agent", ua)
	req.Header.Set("Accept", "*/*")

	resp, err := httpClient.Do(req)
	durationMs := time.Since(started).Milliseconds()
	if durationMs < 0 {
		durationMs = 0
	}

	if err != nil {
		errType, errMsg := classifyError(reqCtx, err)
		return Response{
			OK:         false,
			DurationMs: durationMs,
			FinalURL:   sanitizeURLForResponse(parsedURL),
			ErrorType:  errType,
			Error:      errMsg,
		}
	}
	defer func() { _ = resp.Body.Close() }()

	var body string
	var truncated bool
	var readBytes int64
	if opts.IncludeBody {
		if !isTextContentType(resp.Header.Get("Content-Type")) {
			return Response{
				StatusCode: resp.StatusCode,
				StatusText: resp.Status,
				DurationMs: durationMs,
				ErrorType:  "UNSUPPORTED_CONTENT",
				Error:      "Nội dung trả về không phải văn bản",
			}
		}
		// One extra byte tells a body that ends exactly at the limit from one that was cut.
		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
		if readErr != nil {
			errType, errMsg := classifyError(reqCtx, readErr)
			return Response{StatusCode: resp.StatusCode, DurationMs: durationMs, ErrorType: errType, Error: errMsg}
		}
		if int64(len(raw)) > maxBytes {
			raw = raw[:maxBytes]
			truncated = true
		}
		body = strings.ToValidUTF8(string(raw), "")
		readBytes = int64(len(raw))
	} else {
		// Drain up to maxBytes so body size is bounded and never stored in memory.
		readBytes, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxBytes))
	}
	contentLen := resp.ContentLength
	if contentLen < 0 {
		contentLen = readBytes
	}

	selectedHeaders := map[string]string{}
	for _, key := range []string{"Content-Type", "Server", "Cache-Control", "Location"} {
		if val := strings.TrimSpace(resp.Header.Get(key)); val != "" {
			if key == "Location" {
				if locURL, locErr := url.Parse(val); locErr == nil {
					val = sanitizeURLForResponse(locURL)
				}
			}
			selectedHeaders[strings.ToLower(key)] = val
		}
	}

	finalURL := parsedURL
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL
	}

	return Response{
		OK:            resp.StatusCode >= 200 && resp.StatusCode <= 299,
		StatusCode:    resp.StatusCode,
		StatusText:    resp.Status,
		DurationMs:    durationMs,
		FinalURL:      sanitizeURLForResponse(finalURL),
		ContentType:   resp.Header.Get("Content-Type"),
		ContentLength: contentLen,
		Headers:       selectedHeaders,
		ErrorType:     "",
		Error:         "",
		Body:          body,
		Truncated:     truncated,
	}
}

func isTextContentType(contentType string) bool {
	kind, _, _ := strings.Cut(strings.ToLower(contentType), ";")
	kind = strings.TrimSpace(kind)
	return strings.HasPrefix(kind, "text/") || strings.HasSuffix(kind, "json") || strings.HasSuffix(kind, "xml")
}

// MarshalResponse serializes a Response to compact JSON string.
func MarshalResponse(r Response) string {
	b, err := json.Marshal(r)
	if err != nil {
		return `{"ok":false,"statusCode":0,"durationMs":0,"errorType":"UNKNOWN","error":"Không thể mã hóa phản hồi HTTP"}`
	}
	return string(b)
}

func validateURL(rawURL string) (*url.URL, error) {
	if rawURL == "" {
		return nil, errors.New("URL không được để trống")
	}
	if len(rawURL) > 2048 {
		return nil, errors.New("URL vượt quá độ dài tối đa 2048 ký tự")
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, errors.New("URL không hợp lệ")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, errors.New("Chỉ cho phép giao thức HTTP hoặc HTTPS")
	}
	if u.User != nil {
		return nil, errors.New("Không cho phép thông tin đăng nhập trong URL")
	}
	host := strings.TrimSpace(u.Hostname())
	if host == "" {
		return nil, errors.New("URL thiếu tên miền hoặc địa chỉ đích")
	}
	return u, nil
}

func sanitizeURLForResponse(u *url.URL) string {
	if u == nil {
		return ""
	}
	clone := *u
	clone.User = nil
	clone.RawQuery = ""
	clone.Fragment = ""
	return clone.String()
}

type restrictedDestError struct {
	msg string
}

func (e *restrictedDestError) Error() string { return e.msg }

func (c *Client) resolveAndValidateHost(
	ctx context.Context,
	resolver *net.Resolver,
	host string,
	allowPrivate bool,
) (net.IP, error) {
	lowerHost := strings.ToLower(strings.TrimSuffix(host, "."))
	if !allowPrivate {
		if lowerHost == "localhost" || strings.HasSuffix(lowerHost, ".localhost") || strings.HasSuffix(lowerHost, ".local") || strings.HasSuffix(lowerHost, ".internal") {
			return nil, &restrictedDestError{msg: "Địa chỉ nội bộ hoặc metadata endpoint bị chặn"}
		}
	}

	if ip := net.ParseIP(host); ip != nil {
		if !allowPrivate && isRestrictedIP(ip) {
			return nil, &restrictedDestError{msg: "Địa chỉ IP đích nằm trong dải bị chặn"}
		}
		return ip, nil
	}

	addrs, err := resolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	if len(addrs) == 0 {
		return nil, &net.DNSError{Err: "không tìm thấy địa chỉ IP", Name: host}
	}

	for _, addr := range addrs {
		if !allowPrivate && isRestrictedIP(addr.IP) {
			return nil, &restrictedDestError{msg: "Tên miền phân giải tới địa chỉ IP bị chặn"}
		}
	}
	return addrs[0].IP, nil
}

// NewPublicDialContext returns a DialContext that resolves hosts and refuses
// loopback, private, link-local, multicast, unspecified, and CGNAT addresses.
func NewPublicDialContext(timeout time.Duration, resolver *net.Resolver) func(context.Context, string, string) (net.Conn, error) {
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	dialer := &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 0,
	}
	client := &Client{Resolver: resolver}
	return func(dialCtx context.Context, network, addr string) (net.Conn, error) {
		host, port, splitErr := net.SplitHostPort(addr)
		if splitErr != nil {
			return nil, fmt.Errorf("địa chỉ không hợp lệ: %w", splitErr)
		}
		targetIP, ipErr := client.resolveAndValidateHost(dialCtx, resolver, host, false)
		if ipErr != nil {
			return nil, ipErr
		}
		return dialer.DialContext(dialCtx, network, net.JoinHostPort(targetIP.String(), port))
	}
}

// IsRestrictedIP reports whether ip belongs to a non-public range blocked by SSRF guards.
func IsRestrictedIP(ip net.IP) bool {
	return isRestrictedIP(ip)
}

func isRestrictedIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return true
	}
	if ip4 := ip.To4(); ip4 != nil {
		// 0.0.0.0/8 (unspecified network)
		if ip4[0] == 0 {
			return true
		}
		// 100.64.0.0/10 (CGNAT)
		if ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127 {
			return true
		}
		// 169.254.0.0/16 (link-local & cloud metadata)
		if ip4[0] == 169 && ip4[1] == 254 {
			return true
		}
		// 198.18.0.0/15 (benchmarking)
		if ip4[0] == 198 && (ip4[1] == 18 || ip4[1] == 19) {
			return true
		}
	}
	return false
}

func classifyError(ctx context.Context, err error) (string, string) {
	var restrictedErr *restrictedDestError
	if errors.As(err, &restrictedErr) {
		return "RESTRICTED_DESTINATION", restrictedErr.Error()
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return "TIMEOUT", "Kết nối vượt quá thời gian chờ"
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "TIMEOUT", "Kết nối vượt quá thời gian chờ"
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return "DNS_ERROR", "Không thể phân giải tên miền"
	}
	var tlsErr tls.RecordHeaderError
	if errors.As(err, &tlsErr) {
		return "TLS_ERROR", "Lỗi chứng chỉ hoặc giao thức TLS"
	}
	errLower := strings.ToLower(err.Error())
	if strings.Contains(errLower, "x509:") || strings.Contains(errLower, "tls:") || strings.Contains(errLower, "certificate") {
		return "TLS_ERROR", "Lỗi chứng chỉ hoặc giao thức TLS"
	}
	if strings.Contains(errLower, "connection refused") || strings.Contains(errLower, "no route") || strings.Contains(errLower, "dial tcp") || strings.Contains(errLower, "eof") {
		return "CONNECTION_ERROR", "Không thể kết nối tới máy chủ đích"
	}
	return "CONNECTION_ERROR", "Lỗi kết nối mạng"
}
