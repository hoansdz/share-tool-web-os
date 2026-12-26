package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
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
	DefaultTimeout        = 45 * time.Second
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
}

// Usage reports an owner's daily AI quota status.
type Usage struct {
	Configured bool `json:"configured"`
	Limit      int  `json:"limit"`
	Used       int  `json:"used"`
	Remaining  int  `json:"remaining"`
}

// Service calls an OpenAI-compatible chat completions endpoint with daily quotas.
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
	return &Service{
		BaseURL:        baseURL,
		APIKey:         strings.TrimSpace(os.Getenv("AI_API_KEY")),
		Model:          strings.TrimSpace(os.Getenv("AI_MODEL")),
		DailyLimit:     dailyLimit,
		MaxPromptChars: maxPrompt,
		MaxTokens:      maxTokens,
		Location:       loc,
		Timeout:        DefaultTimeout,
		Counter:        counter,
		Now:            time.Now,
	}
}

// Configured reports whether OsAi can serve requests.
func (s *Service) Configured() bool {
	return s != nil &&
		strings.TrimSpace(s.APIKey) != "" &&
		strings.TrimSpace(s.Model) != "" &&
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
	case strings.TrimSpace(s.APIKey) == "":
		return "AI_API_KEY not set"
	case strings.TrimSpace(s.Model) == "":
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

// Ask validates, reserves quota before sending, and calls the configured gateway once.
func (s *Service) Ask(ctx context.Context, ownerID string, req Request) (string, int, error) {
	started := time.Now()
	status := "ok"
	promptTokens := 0
	completionTokens := 0
	defer func() {
		log.Printf("[ai] status=%s duration_ms=%d prompt_tokens=%d completion_tokens=%d",
			status, time.Since(started).Milliseconds(), promptTokens, completionTokens)
	}()

	if !s.Configured() {
		status = CodeNotConfigured
		return "", 0, newError(CodeNotConfigured, "Dịch vụ AI chưa được cấu hình trên máy chủ")
	}
	maxOut, err := validateRequest(req, s.maxPromptChars(), s.maxTokens())
	if err != nil {
		var aiErr *Error
		if errors.As(err, &aiErr) {
			status = aiErr.Code
		}
		return "", 0, err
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
		mapped := counterErr(ctx, callCtx, err)
		var aiErr *Error
		if errors.As(mapped, &aiErr) {
			status = aiErr.Code
		}
		return "", 0, mapped
	}
	if !ok {
		status = CodeQuotaExceeded
		return "", 0, newError(CodeQuotaExceeded, fmt.Sprintf("Đã vượt quá giới hạn %d lượt gọi AI mỗi ngày", s.DailyLimit))
	}
	remaining := s.DailyLimit - used
	if remaining < 0 {
		remaining = 0
	}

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

	payload, err := json.Marshal(chatRequest{
		Model:     s.Model,
		Stream:    false,
		Messages:  msgs,
		MaxTokens: maxOut,
	})
	if err != nil {
		status = CodeBadRequest
		return "", remaining, newError(CodeBadRequest, "Không thể tạo yêu cầu AI")
	}

	baseURL := strings.TrimRight(strings.TrimSpace(s.BaseURL), "/")
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	httpReq, err := http.NewRequestWithContext(callCtx, http.MethodPost, baseURL+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		status = CodeUnavailable
		return "", remaining, newError(CodeUnavailable, "Địa chỉ cổng AI không hợp lệ")
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+s.APIKey)

	client := http.Client{}
	if s.HTTP != nil {
		client = *s.HTTP
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		if errors.Is(callCtx.Err(), context.DeadlineExceeded) {
			status = CodeTimeout
			return "", remaining, newError(CodeTimeout, "Yêu cầu AI vượt quá thời gian chờ")
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			status = CodeUnavailable
			return "", remaining, newError(CodeUnavailable, "Yêu cầu AI đã bị hủy")
		}
		status = CodeUnavailable
		return "", remaining, newError(CodeUnavailable, "Không thể kết nối tới cổng AI")
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		status = CodeUnavailable
		return "", remaining, newError(CodeUnavailable, "Cổng AI trả về chuyển hướng không được phép")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		status = CodeUnavailable
		switch resp.StatusCode {
		case http.StatusUnauthorized, http.StatusForbidden:
			return "", remaining, newError(CodeUnavailable, "Khóa truy cập cổng AI bị từ chối")
		case http.StatusTooManyRequests:
			return "", remaining, newError(CodeUnavailable, "Cổng AI đang giới hạn tần suất hoặc hết hạn mức")
		default:
			return "", remaining, newError(CodeUnavailable, fmt.Sprintf("Cổng AI trả về lỗi HTTP %d", resp.StatusCode))
		}
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		if errors.Is(callCtx.Err(), context.DeadlineExceeded) {
			status = CodeTimeout
			return "", remaining, newError(CodeTimeout, "Quá thời gian chờ khi đọc phản hồi từ cổng AI")
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			status = CodeUnavailable
			return "", remaining, newError(CodeUnavailable, "Yêu cầu AI đã bị hủy")
		}
		status = CodeBadResponse
		return "", remaining, newError(CodeBadResponse, "Không thể đọc phản hồi từ cổng AI")
	}
	if len(raw) > maxResponseBytes {
		status = CodeBadResponse
		return "", remaining, newError(CodeBadResponse, "Phản hồi từ cổng AI vượt quá giới hạn kích thước")
	}

	var parsed chatResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || len(parsed.Choices) == 0 {
		status = CodeBadResponse
		return "", remaining, newError(CodeBadResponse, "Phản hồi từ cổng AI không đúng định dạng")
	}
	promptTokens = parsed.Usage.PromptTokens
	completionTokens = parsed.Usage.CompletionTokens

	choice := parsed.Choices[0]
	if choice.FinishReason == "length" {
		status = CodeTruncated
		return "", remaining, newError(CodeTruncated, "Câu trả lời của AI bị cắt ngắn do chạm giới hạn độ dài")
	}
	content := strings.TrimSpace(choice.Message.Content)
	if content == "" {
		status = CodeBadResponse
		return "", remaining, newError(CodeBadResponse, "Cổng AI trả về nội dung rỗng")
	}
	if req.JSON {
		content, err = extractJSONObject(content)
		if err != nil {
			status = CodeBadResponse
			return "", remaining, err
		}
	}
	return content, remaining, nil
}

// extractJSONObject accepts at most one surrounding markdown fence and requires
// exactly one JSON object with no trailing data.
func extractJSONObject(s string) (string, error) {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "```") {
		rest := s[3:]
		if idx := strings.IndexByte(rest, '\n'); idx >= 0 {
			header := strings.TrimSpace(strings.ToLower(rest[:idx]))
			if header == "" || header == "json" {
				body := rest[idx+1:]
				if end := strings.LastIndex(body, "```"); end >= 0 {
					after := strings.TrimSpace(body[end+3:])
					if after == "" {
						s = strings.TrimSpace(body[:end])
					}
				}
			}
		}
	}
	dec := json.NewDecoder(strings.NewReader(s))
	var raw json.RawMessage
	if err := dec.Decode(&raw); err != nil {
		return "", newError(CodeBadResponse, "Phản hồi JSON từ AI không hợp lệ")
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return "", newError(CodeBadResponse, "Phản hồi từ AI không phải một đối tượng JSON")
	}
	var trailing any
	if err := dec.Decode(&trailing); err != io.EOF {
		return "", newError(CodeBadResponse, "Phản hồi JSON từ AI có dữ liệu thừa phía sau")
	}
	return string(trimmed), nil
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
