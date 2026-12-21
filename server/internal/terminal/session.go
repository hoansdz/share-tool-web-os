package terminal

import (
	"bytes"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/container"
)

const defaultReplayBytes = 64 * 1024 // 64 KiB bounded replay buffer for reconnect restore

// SessionState tracks lifecycle of a terminal session.
type SessionState string

const (
	SessionCreated  SessionState = "created"
	SessionAttached SessionState = "attached"
	SessionDetached SessionState = "detached"
	SessionExited   SessionState = "exited"
	SessionClosed   SessionState = "closed"
)

// SessionSnapshot is the JSON representation returned by REST APIs.
type SessionSnapshot struct {
	ID          string       `json:"id"`
	UserID      string       `json:"userId"`
	DisplayUser string       `json:"displayUser"`
	Title       string       `json:"title"`
	Cwd         string       `json:"cwd"`
	Cols        int          `json:"cols"`
	Rows        int          `json:"rows"`
	State       SessionState `json:"state"`
	ExitCode    *int         `json:"exitCode,omitempty"`
	CreatedAt   time.Time    `json:"createdAt"`
	LastSeenAt  time.Time    `json:"lastSeenAt"`
}

// RingBuffer stores the most recent terminal output bytes for fast state restoration
// on reconnect without persisting raw terminal logs to disk or application logs.
type RingBuffer struct {
	mu   sync.Mutex
	buf  []byte
	max  int
	full bool
	pos  int
}

func NewRingBuffer(maxBytes int) *RingBuffer {
	if maxBytes <= 0 {
		maxBytes = defaultReplayBytes
	}
	return &RingBuffer{buf: make([]byte, maxBytes), max: maxBytes}
}

func (r *RingBuffer) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, b := range p {
		r.buf[r.pos] = b
		r.pos++
		if r.pos >= r.max {
			r.pos = 0
			r.full = true
		}
	}
	return len(p), nil
}

func (r *RingBuffer) Snapshot() []byte {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.full {
		out := make([]byte, r.pos)
		copy(out, r.buf[:r.pos])
		return out
	}
	var out bytes.Buffer
	out.Grow(r.max)
	out.Write(r.buf[r.pos:])
	out.Write(r.buf[:r.pos])
	return out.Bytes()
}

// Session holds the state and optional live PTY process for a single terminal tab.
type Session struct {
	streamMu    sync.Mutex
	viewer      *WSConn
	mu          sync.Mutex
	id          string
	userID      string
	displayUser string
	title       string
	cwd         string
	cols        int
	rows        int
	state       SessionState
	exitCode    *int
	createdAt   time.Time
	lastSeenAt  time.Time
	proc        container.Process
	replay      *RingBuffer
}

func (s *Session) Snapshot() SessionSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return SessionSnapshot{
		ID:          s.id,
		UserID:      s.userID,
		DisplayUser: s.displayUser,
		Title:       s.title,
		Cwd:         s.cwd,
		Cols:        s.cols,
		Rows:        s.rows,
		State:       s.state,
		ExitCode:    s.exitCode,
		CreatedAt:   s.createdAt,
		LastSeenAt:  s.lastSeenAt,
	}
}

func (s *Session) SetProcess(proc container.Process) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.proc = proc
	s.state = SessionAttached
	s.lastSeenAt = time.Now().UTC()
}

func (s *Session) Detach() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state == SessionAttached {
		s.state = SessionDetached
	}
	s.lastSeenAt = time.Now().UTC()
}

func (s *Session) Resize(cols, rows int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cols < 10 {
		cols = 10
	}
	if rows < 2 {
		rows = 2
	}
	if cols > 500 {
		cols = 500
	}
	if rows > 200 {
		rows = 200
	}
	s.cols = cols
	s.rows = rows
	s.lastSeenAt = time.Now().UTC()
	if s.proc != nil {
		return s.proc.Resize(cols, rows)
	}
	return nil
}

func (s *Session) MarkExited(code int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state == SessionClosed {
		return
	}
	s.state = SessionExited
	c := code
	s.exitCode = &c
	s.lastSeenAt = time.Now().UTC()
}

func (s *Session) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state = SessionClosed
	s.lastSeenAt = time.Now().UTC()
	if s.proc != nil {
		err := s.proc.Close()
		s.proc = nil
		return err
	}
	return nil
}
