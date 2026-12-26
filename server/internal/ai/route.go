package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	// MainProvider is the provider configured by AI_BASE_URL, AI_API_KEY and AI_MODEL.
	MainProvider = "main"

	geminiBaseURL = "https://generativelanguage.googleapis.com/v1beta/openai"
	geminiModel   = "gemini-3.8-flash"

	rateLimitCooldown = 2 * time.Minute
	authCooldown      = 10 * time.Minute
)

// Provider is one OpenAI-compatible gateway that OsAi can route a call to.
type Provider struct {
	Name            string
	BaseURL         string
	APIKey          string
	Model           string
	ReasoningEffort string
	// Private marks a gateway trusted with the user's own content. Others only get public requests.
	Private bool
}

func (p Provider) ready() bool {
	return strings.TrimSpace(p.BaseURL) != "" && strings.TrimSpace(p.APIKey) != "" && strings.TrimSpace(p.Model) != ""
}

// providersFromEnv reads the extra gateways in AI_PROVIDERS order. Each name reads
// AI_<NAME>_BASE_URL, _API_KEY, _MODEL, _REASONING_EFFORT and _PRIVATE.
func providersFromEnv(main Provider) []Provider {
	raw := os.Getenv("AI_PROVIDERS")
	if strings.TrimSpace(raw) == "" {
		raw = "gemini," + MainProvider
	}
	out := []Provider{}
	seen := map[string]bool{}
	for _, part := range strings.Split(raw, ",") {
		name := strings.ToLower(strings.TrimSpace(part))
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		if name == MainProvider {
			out = append(out, main)
			continue
		}
		prefix := "AI_" + strings.ToUpper(strings.ReplaceAll(name, "-", "_")) + "_"
		get := func(key string) string { return strings.TrimSpace(os.Getenv(prefix + key)) }
		p := Provider{
			Name:            name,
			BaseURL:         get("BASE_URL"),
			APIKey:          get("API_KEY"),
			Model:           get("MODEL"),
			ReasoningEffort: get("REASONING_EFFORT"),
			Private:         strings.EqualFold(get("PRIVATE"), "true"),
		}
		if name == "gemini" {
			if p.BaseURL == "" {
				p.BaseURL = geminiBaseURL
			}
			if p.Model == "" {
				p.Model = geminiModel
			}
			// Thinking tokens may count against max_tokens, so keep them low by default.
			if p.ReasoningEffort == "" {
				p.ReasoningEffort = "low"
			}
		}
		out = append(out, p)
	}
	if !seen[MainProvider] {
		out = append(out, main)
	}
	return out
}

// providers lists usable gateways in routing order.
func (s *Service) providers() []Provider {
	if s == nil {
		return nil
	}
	all := s.Providers
	if len(all) == 0 {
		base := s.BaseURL
		if strings.TrimSpace(base) == "" {
			base = DefaultBaseURL
		}
		all = []Provider{{Name: MainProvider, BaseURL: base, APIKey: s.APIKey, Model: s.Model, Private: true}}
	}
	out := make([]Provider, 0, len(all))
	for _, p := range all {
		if p.ready() {
			out = append(out, p)
		}
	}
	return out
}

// ProviderNames lists usable gateways in routing order, for startup logs.
func (s *Service) ProviderNames() []string {
	names := []string{}
	for _, p := range s.providers() {
		name := p.Name
		if !p.Private {
			name += " (public only)"
		}
		names = append(names, name)
	}
	return names
}

// route returns the gateways allowed to see this request. Gateways that recently
// refused a call go last instead of being dropped, so one call is always attempted.
func (s *Service) route(public bool) []Provider {
	now := s.now()
	s.mu.Lock()
	defer s.mu.Unlock()
	ready, resting := []Provider{}, []Provider{}
	for _, p := range s.providers() {
		if !p.Private && !public {
			continue
		}
		if now.Before(s.restUntil[p.Name]) {
			resting = append(resting, p)
		} else {
			ready = append(ready, p)
		}
	}
	return append(ready, resting...)
}

func (s *Service) rest(name string, d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.restUntil == nil {
		s.restUntil = map[string]time.Time{}
	}
	s.restUntil[name] = s.now().Add(d)
}

type tokenUse struct{ prompt, completion int }

// callProvider sends one request to one gateway.
func (s *Service) callProvider(ctx context.Context, p Provider, msgs []chatMessage, maxOut int, jsonMode bool) (string, tokenUse, error) {
	var use tokenUse
	payload, err := json.Marshal(chatRequest{
		Model:           p.Model,
		Stream:          false,
		Messages:        msgs,
		MaxTokens:       maxOut,
		ReasoningEffort: p.ReasoningEffort,
	})
	if err != nil {
		return "", use, newError(CodeBadRequest, "Không thể tạo yêu cầu AI")
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(strings.TrimSpace(p.BaseURL), "/")+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return "", use, newError(CodeUnavailable, "Địa chỉ cổng AI không hợp lệ")
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+p.APIKey)

	client := http.Client{}
	if s.HTTP != nil {
		client = *s.HTTP
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return "", use, newError(CodeTimeout, "Yêu cầu AI vượt quá thời gian chờ")
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			return "", use, newError(CodeUnavailable, "Yêu cầu AI đã bị hủy")
		}
		return "", use, newError(CodeUnavailable, "Không thể kết nối tới cổng AI")
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return "", use, newError(CodeUnavailable, "Cổng AI trả về chuyển hướng không được phép")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		switch resp.StatusCode {
		case http.StatusUnauthorized, http.StatusForbidden:
			s.rest(p.Name, authCooldown)
			return "", use, newError(CodeUnavailable, "Khóa truy cập cổng AI bị từ chối")
		case http.StatusTooManyRequests:
			s.rest(p.Name, rateLimitCooldown)
			return "", use, newError(CodeUnavailable, "Cổng AI đang giới hạn tần suất hoặc hết hạn mức")
		default:
			return "", use, newError(CodeUnavailable, fmt.Sprintf("Cổng AI trả về lỗi HTTP %d", resp.StatusCode))
		}
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return "", use, newError(CodeTimeout, "Quá thời gian chờ khi đọc phản hồi từ cổng AI")
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			return "", use, newError(CodeUnavailable, "Yêu cầu AI đã bị hủy")
		}
		return "", use, newError(CodeBadResponse, "Không thể đọc phản hồi từ cổng AI")
	}
	if len(raw) > maxResponseBytes {
		return "", use, newError(CodeBadResponse, "Phản hồi từ cổng AI vượt quá giới hạn kích thước")
	}

	var parsed chatResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || len(parsed.Choices) == 0 {
		return "", use, newError(CodeBadResponse, "Phản hồi từ cổng AI không đúng định dạng")
	}
	use = tokenUse{parsed.Usage.PromptTokens, parsed.Usage.CompletionTokens}

	choice := parsed.Choices[0]
	if choice.FinishReason == "length" {
		return "", use, newError(CodeTruncated, "Câu trả lời của AI bị cắt ngắn do chạm giới hạn độ dài")
	}
	content := strings.TrimSpace(choice.Message.Content)
	if content == "" {
		return "", use, newError(CodeBadResponse, "Cổng AI trả về nội dung rỗng")
	}
	if jsonMode {
		content, err = extractJSONObject(content)
		if err != nil {
			return "", use, err
		}
	}
	return content, use, nil
}
