package terminal

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"
)

var (
	ErrSessionNotFound = errors.New("terminal session not found")
	ErrSessionLimit    = errors.New("maximum terminal sessions reached for user")
)

// SessionManager tracks active terminal sessions across users with strict ownership checks.
type SessionManager struct {
	mu               sync.RWMutex
	sessions         map[string]*Session
	maxPerUser       int
	reconnectTimeout time.Duration
}

func NewSessionManager(maxPerUser int, reconnectTimeout time.Duration) *SessionManager {
	if maxPerUser < 1 {
		maxPerUser = 5
	}
	if reconnectTimeout <= 0 {
		reconnectTimeout = 5 * time.Minute
	}
	return &SessionManager{
		sessions:         make(map[string]*Session),
		maxPerUser:       maxPerUser,
		reconnectTimeout: reconnectTimeout,
	}
}

func newSessionID() (string, error) {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return "term_" + hex.EncodeToString(b[:]), nil
}

// Create allocates a new session owned by userID if under quota.
func (m *SessionManager) Create(userID, displayUser, title, cwd string, cols, rows int) (*Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	count := 0
	for _, s := range m.sessions {
		if s.userID == userID && s.Snapshot().State != SessionClosed {
			count++
		}
	}
	if count >= m.maxPerUser {
		return nil, ErrSessionLimit
	}
	id, err := newSessionID()
	if err != nil {
		return nil, err
	}
	if title == "" {
		title = "Bash"
	}
	if cwd == "" {
		cwd = "/home/webos"
	}
	if cols <= 0 {
		cols = 120
	}
	if rows <= 0 {
		rows = 32
	}
	now := time.Now().UTC()
	sess := &Session{
		id:          id,
		userID:      userID,
		displayUser: displayUser,
		title:       title,
		cwd:         cwd,
		cols:        cols,
		rows:        rows,
		state:       SessionCreated,
		createdAt:   now,
		lastSeenAt:  now,
		replay:      NewRingBuffer(defaultReplayBytes),
	}
	m.sessions[id] = sess
	return sess, nil
}

// GetOwned returns a session only if it belongs to userID.
func (m *SessionManager) GetOwned(userID, sessionID string) (*Session, error) {
	m.mu.RLock()
	sess, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return nil, ErrSessionNotFound
	}
	if sess.userID != userID {
		return nil, ErrForbidden
	}
	return sess, nil
}

// ListOwned returns all active sessions belonging to userID.
func (m *SessionManager) ListOwned(userID string) []SessionSnapshot {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []SessionSnapshot
	for _, s := range m.sessions {
		if s.userID == userID && s.Snapshot().State != SessionClosed {
			out = append(out, s.Snapshot())
		}
	}
	return out
}

// Delete closes and removes a session owned by userID.
func (m *SessionManager) Delete(userID, sessionID string) error {
	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	if !ok {
		m.mu.Unlock()
		return ErrSessionNotFound
	}
	if sess.userID != userID {
		m.mu.Unlock()
		return ErrForbidden
	}
	delete(m.sessions, sessionID)
	m.mu.Unlock()
	return sess.Close()
}

// RevokeUserSessions terminates all sessions belonging to userID (e.g. on logout).
func (m *SessionManager) RevokeUserSessions(userID string) int {
	m.mu.Lock()
	var toClose []*Session
	for id, s := range m.sessions {
		if s.userID == userID {
			toClose = append(toClose, s)
			delete(m.sessions, id)
		}
	}
	m.mu.Unlock()
	for _, s := range toClose {
		_ = s.Close()
	}
	return len(toClose)
}

// CleanupExpired removes detached sessions that exceeded reconnectTimeout.
func (m *SessionManager) CleanupExpired(now time.Time) int {
	m.mu.Lock()
	var expired []*Session
	for id, s := range m.sessions {
		snap := s.Snapshot()
		if (snap.State == SessionCreated || snap.State == SessionDetached || snap.State == SessionExited) &&
			now.Sub(snap.LastSeenAt) > m.reconnectTimeout {
			expired = append(expired, s)
			delete(m.sessions, id)
		}
	}
	m.mu.Unlock()
	for _, s := range expired {
		_ = s.Close()
	}
	return len(expired)
}
