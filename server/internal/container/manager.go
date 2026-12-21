package container

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"regexp"
	"strings"
	"time"
)

// State describes the lifecycle state of a user's isolated Linux container.
type State string

const (
	StateMissing   State = "missing"
	StateCreated   State = "created"
	StateRunning   State = "running"
	StateStopped   State = "stopped"
	StateSuspended State = "suspended"
	StateDestroyed State = "destroyed"
)

var (
	ErrNotFound     = errors.New("container not found")
	ErrDisabled     = errors.New("terminal container service is disabled")
	ErrInvalidOwner = errors.New("invalid owner identifier")
	safeDisplayRe   = regexp.MustCompile(`[^a-z0-9._-]+`)
)

// Info describes a user container managed by ContainerManager.
type Info struct {
	ID            string    `json:"id"`
	UserID        string    `json:"userId"`
	Name          string    `json:"name"`
	Image         string    `json:"image"`
	State         State     `json:"state"`
	WorkspacePath string    `json:"workspacePath"`
	CreatedAt     time.Time `json:"createdAt"`
	LastActiveAt  time.Time `json:"lastActiveAt"`
}

// ExecSpec describes a PTY-capable interactive execution request inside a container.
type ExecSpec struct {
	UserID      string
	DisplayUser string
	SessionID   string
	Cwd         string
	Cols        int
	Rows        int
	Cmd         []string
	Env         []string
}

// Process represents a running interactive command attached to a terminal session.
type Process interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
	Wait() (int, error)
}

// Manager manages the full lifecycle of isolated per-user Linux containers.
type Manager interface {
	EnsureRunning(ctx context.Context, userID string, displayUser string) (Info, error)
	Inspect(ctx context.Context, userID string) (Info, error)
	Start(ctx context.Context, userID string) (Info, error)
	Stop(ctx context.Context, userID string) (Info, error)
	Restart(ctx context.Context, userID string) (Info, error)
	Destroy(ctx context.Context, userID string, deleteWorkspace bool) error
	ExecTTY(ctx context.Context, spec ExecSpec) (Process, error)
	List(ctx context.Context) ([]Info, error)
}

// SanitizeUserID returns a deterministic, filesystem-safe container suffix for a user ID.
func SanitizeUserID(userID string) (string, error) {
	trimmed := strings.TrimSpace(userID)
	if trimmed == "" || len(trimmed) > 128 {
		return "", ErrInvalidOwner
	}
	sum := sha256.Sum256([]byte(trimmed))
	return "u-" + hex.EncodeToString(sum[:8]), nil
}

// SanitizeDisplayUser normalizes a WebOS display name for use inside the Linux prompt,
// transliterating Vietnamese diacritics before filtering to safe ASCII characters.
func SanitizeDisplayUser(displayUser string) string {
	lower := strings.ToLower(strings.TrimSpace(displayUser))
	lower = stripVietnameseAccents(lower)
	clean := safeDisplayRe.ReplaceAllString(lower, "")
	clean = strings.Trim(clean, "._-")
	if clean == "" {
		return "webos"
	}
	if len(clean) > 24 {
		clean = clean[:24]
	}
	return clean
}

func stripVietnameseAccents(s string) string {
	replacer := strings.NewReplacer(
		"à", "a", "á", "a", "ạ", "a", "ả", "a", "ã", "a",
		"â", "a", "ầ", "a", "ấ", "a", "ậ", "a", "ẩ", "a", "ẫ", "a",
		"ă", "a", "ằ", "a", "ắ", "a", "ặ", "a", "ẳ", "a", "ẵ", "a",
		"è", "e", "é", "e", "ẹ", "e", "ẻ", "e", "ẽ", "e",
		"ê", "e", "ề", "e", "ế", "e", "ệ", "e", "ể", "e", "ễ", "e",
		"ì", "i", "í", "i", "ị", "i", "ỉ", "i", "ĩ", "i",
		"ò", "o", "ó", "o", "ọ", "o", "ỏ", "o", "õ", "o",
		"ô", "o", "ồ", "o", "ố", "o", "ộ", "o", "ổ", "o", "ỗ", "o",
		"ơ", "o", "ờ", "o", "ớ", "o", "ợ", "o", "ở", "o", "ỡ", "o",
		"ù", "u", "ú", "u", "ụ", "u", "ủ", "u", "ũ", "u",
		"ư", "u", "ừ", "u", "ứ", "u", "ự", "u", "ử", "u", "ữ", "u",
		"ỳ", "y", "ý", "y", "ỵ", "y", "ỷ", "y", "ỹ", "y",
		"đ", "d",
	)
	return replacer.Replace(s)
}

// ContainerName returns the canonical Docker container name for a user.
func ContainerName(userID string) (string, error) {
	slug, err := SanitizeUserID(userID)
	if err != nil {
		return "", err
	}
	return "webos-term-" + slug, nil
}
