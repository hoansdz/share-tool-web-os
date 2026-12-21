package terminal

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"unicode/utf8"

	"webos-autolang-scheduler/internal/container"
	"webos-autolang-scheduler/internal/workspace"
)

const maxWorkspaceFileBytes = 10 * 1024 * 1024 // 10 MiB

func (s *Service) resolveUserWorkspace(r *http.Request, userID, displayUser string) (string, error) {
	if s.containers == nil {
		return "", ErrSessionNotFound
	}
	info, err := s.containers.EnsureRunning(r.Context(), userID, displayUser)
	if err != nil {
		return "", err
	}
	return info.WorkspacePath, nil
}

func (s *Service) handleWorkspaceScan(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	scope := strings.TrimSpace(r.URL.Query().Get("root"))
	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	entries, err := workspace.ScanScoped(root, scope)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, workspace.ErrPathEscape) || errors.Is(err, workspace.ErrIgnored) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	if entries == nil {
		entries = []workspace.SyncEntry{}
	}
	_, ephemeral := s.containers.(*container.LocalProcess)
	writeJSON(w, http.StatusOK, map[string]any{"entries": entries, "root": scope, "ephemeral": ephemeral})
}

func (s *Service) handleWorkspaceReadFile(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	rel := strings.TrimSpace(r.URL.Query().Get("path"))
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing path parameter"})
		return
	}
	if workspace.IsExcluded(rel) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "path is excluded from sync"})
		return
	}
	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	full, err := workspace.ResolveSafe(root, rel)
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	info, err := os.Stat(full)
	if err != nil {
		if os.IsNotExist(err) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "file not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if info.Size() > maxWorkspaceFileBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file exceeds max sync size"})
		return
	}
	data, err := os.ReadFile(full)
	if err != nil {
		if os.IsNotExist(err) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "file not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	hash, size, modMs, _ := workspace.HashFile(full)
	encoding := "utf8"
	content := string(data)
	if !utf8.Valid(data) {
		encoding = "base64"
		content = base64.StdEncoding.EncodeToString(data)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path":     rel,
		"hash":     hash,
		"size":     size,
		"modTime":  modMs,
		"encoding": encoding,
		"content":  content,
	})
}

func (s *Service) handleWorkspaceWriteFile(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	var req struct {
		Path         string `json:"path"`
		Content      string `json:"content"`
		Encoding     string `json:"encoding"`
		ExpectedHash string `json:"expectedHash"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxWorkspaceFileBytes*2)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	rel := strings.TrimSpace(req.Path)
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing path"})
		return
	}
	if workspace.IsExcluded(rel) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "path is excluded from sync"})
		return
	}
	var rawBytes []byte
	if strings.EqualFold(req.Encoding, "base64") {
		decoded, err := base64.StdEncoding.DecodeString(req.Content)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid base64 content"})
			return
		}
		rawBytes = decoded
	} else {
		rawBytes = []byte(req.Content)
	}
	if len(rawBytes) > maxWorkspaceFileBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "file exceeds max sync size"})
		return
	}
	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	if req.ExpectedHash != "" {
		if full, rErr := workspace.ResolveSafe(root, rel); rErr == nil {
			if currentHash, _, _, hErr := workspace.HashFile(full); hErr == nil && currentHash != req.ExpectedHash {
				writeJSON(w, http.StatusConflict, map[string]any{
					"error":       "conflict detected",
					"currentHash": currentHash,
					"path":        rel,
				})
				return
			}
		}
	}
	if err := workspace.WriteAtomic(root, rel, rawBytes); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	full, _ := workspace.ResolveSafe(root, rel)
	hash, size, modMs, _ := workspace.HashFile(full)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"path":    rel,
		"hash":    hash,
		"size":    size,
		"modTime": modMs,
	})
}

func (s *Service) handleWorkspaceDeleteFile(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	rel := strings.TrimSpace(r.URL.Query().Get("path"))
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing path parameter"})
		return
	}
	if workspace.IsExcluded(rel) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "path is excluded from sync"})
		return
	}
	expectedHash := strings.TrimSpace(r.URL.Query().Get("expectedHash"))
	recursive := r.URL.Query().Get("recursive") == "true"

	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	full, err := workspace.ResolveSafe(root, rel)
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	if expectedHash != "" {
		if currentHash, _, _, hErr := workspace.HashFile(full); hErr == nil && currentHash != expectedHash {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":       "conflict detected",
				"currentHash": currentHash,
				"path":        rel,
			})
			return
		}
	}
	var rmErr error
	if recursive {
		rmErr = os.RemoveAll(full)
	} else {
		rmErr = os.Remove(full)
	}
	if rmErr != nil && !os.IsNotExist(rmErr) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": rmErr.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "path": rel})
}

func (s *Service) handleWorkspaceMkdir(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	var req struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	rel := strings.TrimSpace(req.Path)
	if rel == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing path"})
		return
	}
	if workspace.IsExcluded(rel) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "path is excluded from sync"})
		return
	}
	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	if err := workspace.MkdirSafe(root, rel); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": rel})
}

func (s *Service) handleWorkspaceRename(w http.ResponseWriter, r *http.Request) {
	claims, ok := s.requireAuth(w, r)
	if !ok {
		return
	}
	var req struct {
		From string `json:"from"`
		To   string `json:"to"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8192)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	fromRel := strings.TrimSpace(req.From)
	toRel := strings.TrimSpace(req.To)
	if fromRel == "" || toRel == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing from or to path"})
		return
	}
	if workspace.IsExcluded(fromRel) || workspace.IsExcluded(toRel) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "path is excluded from sync"})
		return
	}
	root, err := s.resolveUserWorkspace(r, claims.UserID, claims.DisplayUser)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	if err := workspace.RenameSafe(root, fromRel, toRel); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, workspace.ErrPathEscape) || errors.Is(err, workspace.ErrIgnored) {
			status = http.StatusForbidden
		} else if os.IsNotExist(err) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "from": fromRel, "to": toRel})
}
