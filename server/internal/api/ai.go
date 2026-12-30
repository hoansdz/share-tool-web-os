package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"webos-autolang-scheduler/internal/ai"
)

const maxAIRequestBytes = 256 * 1024

func aiHTTPStatus(code string) int {
	switch code {
	case ai.CodeNotConfigured, ai.CodeUnavailable:
		return http.StatusServiceUnavailable
	case ai.CodeBadRequest:
		return http.StatusBadRequest
	case ai.CodeInputTooLarge:
		return http.StatusRequestEntityTooLarge
	case ai.CodeQuotaExceeded:
		return http.StatusTooManyRequests
	case ai.CodeTimeout:
		return http.StatusGatewayTimeout
	case ai.CodeBadResponse, ai.CodeTruncated:
		return http.StatusBadGateway
	default:
		return http.StatusServiceUnavailable
	}
}

func (s *Server) handleAIAsk(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.AI == nil {
		writeErr(w, http.StatusServiceUnavailable, ai.CodeNotConfigured+": Dịch vụ AI chưa được cấu hình trên máy chủ")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAIRequestBytes)
	var body struct {
		ProjectID string `json:"projectId"`
		Prompt    string `json:"prompt"`
		System    string `json:"system"`
		MaxTokens int    `json:"maxTokens"`
		JSON      bool   `json:"json"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeErr(w, http.StatusRequestEntityTooLarge, ai.CodeInputTooLarge+": Nội dung yêu cầu AI vượt quá 256 KB")
			return
		}
		writeErr(w, http.StatusBadRequest, ai.CodeBadRequest+": Nội dung JSON không hợp lệ")
		return
	}
	text, remaining, err := s.AI.Ask(r.Context(), ownerID, ai.Request{
		Prompt:    body.Prompt,
		System:    body.System,
		MaxTokens: body.MaxTokens,
		JSON:      body.JSON,
	})
	if err != nil {
		var aiErr *ai.Error
		if errors.As(err, &aiErr) {
			writeErr(w, aiHTTPStatus(aiErr.Code), aiErr.Error())
			return
		}
		writeErr(w, http.StatusServiceUnavailable, ai.CodeUnavailable+": Không thể gọi dịch vụ AI")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"text":      text,
		"remaining": remaining,
	})
}

func (s *Server) handleAIUsage(w http.ResponseWriter, r *http.Request, ownerID string) {
	if s.AI == nil {
		writeJSON(w, http.StatusOK, ai.Usage{})
		return
	}
	usage, err := s.AI.Usage(r.Context(), ownerID)
	if err != nil {
		var aiErr *ai.Error
		if errors.As(err, &aiErr) {
			writeErr(w, aiHTTPStatus(aiErr.Code), aiErr.Error())
			return
		}
		writeErr(w, http.StatusServiceUnavailable, ai.CodeUnavailable+": Không thể kiểm tra hạn mức AI")
		return
	}
	writeJSON(w, http.StatusOK, usage)
}
