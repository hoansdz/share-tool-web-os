package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"
	"unicode/utf8"
)

const (
	CodeNotConfigured    = "AI_NOT_CONFIGURED"
	CodePermissionDenied = "PERMISSION_DENIED"
	CodeBadRequest       = "AI_BAD_REQUEST"
	CodeInputTooLarge    = "AI_INPUT_TOO_LARGE"
	CodeQuotaExceeded    = "AI_QUOTA_EXCEEDED"
	CodeTimeout          = "AI_TIMEOUT"
	CodeUnavailable      = "AI_UNAVAILABLE"
	CodeBadResponse      = "AI_BAD_RESPONSE"
	CodeTruncated        = "AI_TRUNCATED"

	DefaultBaseURL        = "https://api.vilao.ai/v1"
	DefaultDailyLimit     = 50
	DefaultMaxPromptChars = 24000
	DefaultMaxTokens      = 4000
	DefaultOutputTokens   = 2000
	// DefaultTimeout covers a full 4000-token answer; the web proxy (95 s) and the app (100 s) wait a little longer.
	DefaultTimeout        = 90 * time.Second
	// ScheduleTimeout applies to background schedules, where no proxy or person is waiting.
	ScheduleTimeout      = 120 * time.Second
	DefaultTimezone      = "Asia/Ho_Chi_Minh"
	DefaultFakeText      = "[chạy thử] Câu trả lời AI mẫu"
	DefaultFakeRemaining = 50

	maxResponseBytes = 1 * 1024 * 1024
	jsonSystemHint   = "Chỉ trả lời bằng đúng một đối tượng JSON hợp lệ ({...}), không kèm văn bản nào khác hay khối mã markdown."
)

// Error is a structured OsAi failure formatted as "CODE: message".
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string {
	return e.Code + ": " + e.Message
}

func newError(code, msg string) *Error {
	return &Error{Code: code, Message: msg}
}

// Counter tracks per-owner daily AI call counts.
type Counter interface {
	ReserveAICall(ctx context.Context, ownerID, day string, limit int) (used int, ok bool, err error)
	AICallsUsed(ctx context.Context, ownerID, day string) (int, error)
}

// Request describes a single OsAi completion call.
type Request struct {
	Prompt    string
	System    string
	MaxTokens int
	JSON      bool
	Timeout   time.Duration // overrides Service.Timeout when positive
	Public    bool          // holds no private user content, so any gateway may receive it
}

// Usage reports an owner's daily AI quota status.
type Usage struct {
	Configured bool `json:"configured"`
	Limit      int  `json:"limit"`
	Used       int  `json:"used"`
	Remaining  int  `json:"remaining"`
}

// Service routes calls to OpenAI-compatible chat completions gateways with a daily quota.
// Without Providers it uses BaseURL, APIKey and Model as the only gateway.
type Service struct {
	BaseURL        string
	APIKey         string
	Model          string
	DailyLimit     int
	MaxPromptChars int
	MaxTokens      int
	Location       *time.Location
	Timeout        time.Duration
	HTTP           *http.Client
	Counter        Counter
	Now            func() time.Time
	Providers      []Provider

	mu        sync.Mutex
	restUntil map[string]time.Time
}

// FromEnv builds a Service from environment variables.
func FromEnv(counter Counter) *Service {
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("AI_BASE_URL")), "/")
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	dailyLimit := DefaultDailyLimit
	if raw := strings.TrimSpace(os.Getenv("AI_DAILY_LIMIT")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 0 {
			dailyLimit = v
		}
	}
	maxPrompt := DefaultMaxPromptChars
	if raw := strings.TrimSpace(os.Getenv("AI_MAX_PROMPT_CHARS")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			maxPrompt = v
		}
	}
	maxTokens := DefaultMaxTokens
	if raw := strings.TrimSpace(os.Getenv("AI_MAX_TOKENS")); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			maxTokens = v
		}
	}
	tzName := strings.TrimSpace(os.Getenv("AI_DAY_TIMEZONE"))
	if tzName == "" {
		tzName = DefaultTimezone
	}
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		loc = time.FixedZone(DefaultTimezone, 7*3600)
	}
	apiKey := strings.TrimSpace(os.Getenv("AI_API_KEY"))
	model := strings.TrimSpace(os.Getenv("AI_MODEL"))
	return &Service{
		BaseURL:        baseURL,
		APIKey:         apiKey,
		Model:          model,
		DailyLimit:     dailyLimit,
		MaxPromptChars: maxPrompt,
		MaxTokens:      maxTokens,
		Location:       loc,
		Timeout:        DefaultTimeout,
		Counter:        counter,
		Now:            time.Now,
		Providers: providersFromEnv(Provider{
			Name: MainProvider, BaseURL: baseURL, APIKey: apiKey, Model: model, Private: true,
		}),
	}
}

// Configured reports whether OsAi can serve requests.
func (s *Service) Configured() bool {
	return s != nil &&
		len(s.providers()) > 0 &&
		s.Counter != nil &&
		s.DailyLimit > 0
}

// DisabledReason explains why Configured is false without leaking secrets.
func (s *Service) DisabledReason() string {
	switch {
	case s == nil:
		return "service not initialized"
	case s.DailyLimit <= 0:
		return "AI_DAILY_LIMIT is 0"
	case len(s.providers()) == 0 && strings.TrimSpace(s.APIKey) == "":
		return "AI_API_KEY not set"
	case len(s.providers()) == 0:
		return "AI_MODEL not set"
	case s.Counter == nil:
		return "usage counter not configured"
	default:
		return ""
	}
}

func (s *Service) maxPromptChars() int {
	if s != nil && s.MaxPromptChars > 0 {
		return s.MaxPromptChars
	}
	return DefaultMaxPromptChars
}

func (s *Service) maxTokens() int {
	if s != nil && s.MaxTokens > 0 {
		return s.MaxTokens
	}
	return DefaultMaxTokens
}

func (s *Service) now() time.Time {
	if s != nil && s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) day(t time.Time) string {
	loc := s.Location
	if loc == nil {
		loc = time.FixedZone(DefaultTimezone, 7*3600)
	}
	return t.In(loc).Format("2006-01-02")
}

func validateRequest(req Request, maxPromptChars, maxTokens int) (int, error) {
	if strings.TrimSpace(req.Prompt) == "" {
		return 0, newError(CodeBadRequest, "Nội dung yêu cầu không được để trống")
	}
	if req.MaxTokens < 0 || req.MaxTokens > maxTokens {
		return 0, newError(CodeBadRequest, fmt.Sprintf("maxTokens phải nằm trong khoảng 0..%d", maxTokens))
	}
	if utf8.RuneCountInString(req.Prompt)+utf8.RuneCountInString(req.System) > maxPromptChars {
		return 0, newError(CodeInputTooLarge, fmt.Sprintf("Nội dung gửi AI vượt quá giới hạn %d ký tự", maxPromptChars))
	}
	if req.MaxTokens == 0 {
		return min(DefaultOutputTokens, maxTokens), nil
	}
	return req.MaxTokens, nil
}

func counterErr(ctx context.Context, callCtx context.Context, err error) error {
	if errors.Is(callCtx.Err(), context.DeadlineExceeded) {
		return newError(CodeTimeout, "Quá thời gian chờ khi kiểm tra hạn mức AI")
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return newError(CodeUnavailable, "Yêu cầu AI đã bị hủy")
	}
	var sqlErr interface{ SQLState() string }
	if errors.As(err, &sqlErr) && sqlErr.SQLState() == "42P01" {
		return newError(CodeUnavailable, "Thiếu bảng theo dõi hạn mức AI. Hãy chạy server/migrations/006_scheduler_ai_usage.sql rồi thử lại")
	}
	return newError(CodeUnavailable, "Không thể kiểm tra hạn mức AI lúc này")
}

// Usage returns the owner's AI usage for today.
func (s *Service) Usage(ctx context.Context, ownerID string) (Usage, error) {
	if !s.Configured() {
		return Usage{}, nil
	}
	used, err := s.Counter.AICallsUsed(ctx, ownerID, s.day(s.now()))
	if err != nil {
		return Usage{}, counterErr(ctx, ctx, err)
	}
	rem := s.DailyLimit - used
	if rem < 0 {
		rem = 0
	}
	return Usage{
		Configured: true,
		Limit:      s.DailyLimit,
		Used:       used,
		Remaining:  rem,
	}, nil
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatRequest struct {
	Model     string        `json:"model"`
	Stream    bool          `json:"stream"`
	Messages  []chatMessage `json:"messages"`
	MaxTokens int           `json:"max_tokens"`

	ReasoningEffort string `json:"reasoning_effort,omitempty"`
}

type chatResponse struct {
	Choices []struct {
		FinishReason string `json:"finish_reason"`
		Message      struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage struct {
		PromptTokens     int `json:"prompt_tokens"`
		CompletionTokens int `json:"completion_tokens"`
	} `json:"usage"`
}

// Ask validates, reserves quota once, then tries each allowed gateway in order until one answers.
func (s *Service) Ask(ctx context.Context, ownerID string, req Request) (string, int, error) {
	if !s.Configured() {
		return "", 0, s.logged(newError(CodeNotConfigured, "Dịch vụ AI chưa được cấu hình trên máy chủ"))
	}
	maxOut, err := validateRequest(req, s.maxPromptChars(), s.maxTokens())
	if err != nil {
		return "", 0, s.logged(err)
	}
	route := s.route(req.Public)
	if len(route) == 0 {
		return "", 0, s.logged(newError(CodeNotConfigured, "Chưa có nhà cung cấp AI nào được phép nhận nội dung riêng tư"))
	}

	timeout := req.Timeout
	if timeout <= 0 {
		timeout = s.Timeout
	}
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	used, ok, err := s.Counter.ReserveAICall(callCtx, ownerID, s.day(s.now()), s.DailyLimit)
	if err != nil {
		return "", 0, s.logged(counterErr(ctx, callCtx, err))
	}
	if !ok {
		return "", 0, s.logged(newError(CodeQuotaExceeded, fmt.Sprintf("Đã vượt quá giới hạn %d lượt gọi AI mỗi ngày", s.DailyLimit)))
	}
	remaining := max(s.DailyLimit-used, 0)

	system := strings.TrimSpace(req.System)
	if req.JSON {
		if system != "" {
			system += "\n\n" + jsonSystemHint
		} else {
			system = jsonSystemHint
		}
	}
	msgs := make([]chatMessage, 0, 2)
	if system != "" {
		msgs = append(msgs, chatMessage{Role: "system", Content: system})
	}
	msgs = append(msgs, chatMessage{Role: "user", Content: req.Prompt})

	var lastErr error
	for i, p := range route {
		// Leave the gateways after this one an equal share of the time left.
		attemptCtx, cancelAttempt := callCtx, context.CancelFunc(func() {})
		if deadline, has := callCtx.Deadline(); has && i < len(route)-1 {
			attemptCtx, cancelAttempt = context.WithTimeout(callCtx, time.Until(deadline)/time.Duration(len(route)-i))
		}
		started := time.Now()
		content, use, err := s.callProvider(attemptCtx, p, msgs, maxOut, req.JSON)
		cancelAttempt()
		log.Printf("[ai] provider=%s status=%s duration_ms=%d prompt_tokens=%d completion_tokens=%d",
			p.Name, errorCode(err), time.Since(started).Milliseconds(), use.prompt, use.completion)
		if err == nil {
			return content, remaining, nil
		}
		lastErr = err
		if callCtx.Err() != nil {
			break
		}
	}
	return "", remaining, lastErr
}

func errorCode(err error) string {
	if err == nil {
		return "ok"
	}
	var aiErr *Error
	if errors.As(err, &aiErr) {
		return aiErr.Code
	}
	return CodeUnavailable
}

// logged records a call that never reached a gateway.
func (s *Service) logged(err error) error {
	log.Printf("[ai] provider=none status=%s", errorCode(err))
	return err
}

// extractJSONObject returns the single JSON object in a model reply. Models wrap it in a
// markdown fence, add a sentence around it, or leave raw line breaks inside strings; those are
// accepted. Arrays, unfinished objects and replies with a second object are rejected.
func extractJSONObject(s string) (string, error) {
	invalid := newError(CodeBadResponse, "Phản hồi JSON từ AI không hợp lệ")
	s = strings.TrimPrefix(strings.TrimSpace(s), "\ufeff")
	start := strings.IndexByte(s, '{')
	if start < 0 {
		return "", invalid
	}
	if strings.ContainsRune(s[:start], '[') {
		return "", newError(CodeBadResponse, "Phản hồi từ AI không phải một đối tượng JSON")
	}
	body := escapeControlsInStrings(s[start:])
	dec := json.NewDecoder(strings.NewReader(body))
	var raw json.RawMessage
	if err := dec.Decode(&raw); err != nil {
		return "", invalid
	}
	if strings.ContainsAny(body[dec.InputOffset():], "{}[]") {
		return "", newError(CodeBadResponse, "Phản hồi JSON từ AI có dữ liệu thừa phía sau")
	}
	return string(bytes.TrimSpace(raw)), nil
}

// escapeControlsInStrings escapes raw control characters inside JSON strings, which strict JSON forbids.
func escapeControlsInStrings(s string) string {
	var out strings.Builder
	out.Grow(len(s))
	inString, escaped := false, false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if inString && c < 0x20 {
			if escaped {
				// A backslash before a raw line break: complete it as an escaped backslash.
				out.WriteByte('\\')
				escaped = false
			}
			fmt.Fprintf(&out, "\\u%04x", c)
			continue
		}
		out.WriteByte(c)
		switch {
		case escaped:
			escaped = false
		case inString && c == '\\':
			escaped = true
		case c == '"':
			inString = !inString
		}
	}
	return out.String()
}

// Fake serves deterministic OsAi responses for deployment trials without network or quota calls.
type Fake struct {
	MaxPromptChars int
	MaxTokens      int
	JSON           func(scriptName string) string
}

func (f Fake) Ask(scriptName string, req Request) (string, error) {
	maxPrompt := f.MaxPromptChars
	if maxPrompt <= 0 {
		maxPrompt = DefaultMaxPromptChars
	}
	maxTok := f.MaxTokens
	if maxTok <= 0 {
		maxTok = DefaultMaxTokens
	}
	if _, err := validateRequest(req, maxPrompt, maxTok); err != nil {
		return "", err
	}
	if req.JSON {
		if f.JSON != nil {
			if out := strings.TrimSpace(f.JSON(scriptName)); out != "" {
				return out, nil
			}
		}
		return "{}", nil
	}
	return DefaultFakeText, nil
}

func (f Fake) Remaining() int {
	return DefaultFakeRemaining
}
