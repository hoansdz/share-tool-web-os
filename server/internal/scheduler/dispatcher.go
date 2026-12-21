package scheduler

import "sync"

// Event represents a realtime update broadcast to SSE subscribers for an owner.
type Event struct {
	Type    string `json:"type"` // "task" | "run" | "log" | "progress" | "output" | "error"
	OwnerID string `json:"-"`
	TaskID  string `json:"taskId,omitempty"`
	RunID   string `json:"runId,omitempty"`
	Payload any    `json:"payload,omitempty"`
}

// Dispatcher provides an in-memory fan-out hub for realtime SSE clients,
// strictly partitioned by ownerID so accounts never observe one another's events.
type Dispatcher struct {
	mu          sync.RWMutex
	subscribers map[string]map[chan Event]struct{}
}

func NewDispatcher() *Dispatcher {
	return &Dispatcher{
		subscribers: make(map[string]map[chan Event]struct{}),
	}
}

// Subscribe registers a buffered channel receiving events scoped to ownerID.
// The caller must invoke the returned unsubscribe function when disconnecting.
func (d *Dispatcher) Subscribe(ownerID string) (<-chan Event, func()) {
	ch := make(chan Event, 32)
	d.mu.Lock()
	if d.subscribers[ownerID] == nil {
		d.subscribers[ownerID] = make(map[chan Event]struct{})
	}
	d.subscribers[ownerID][ch] = struct{}{}
	d.mu.Unlock()

	unsub := func() {
		d.mu.Lock()
		if subs := d.subscribers[ownerID]; subs != nil {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(d.subscribers, ownerID)
			}
		}
		d.mu.Unlock()
		close(ch)
	}
	return ch, unsub
}

// Publish sends an event to all subscribers belonging to ev.OwnerID without blocking.
func (d *Dispatcher) Publish(ev Event) {
	if ev.OwnerID == "" {
		return
	}
	d.mu.RLock()
	subs := d.subscribers[ev.OwnerID]
	for ch := range subs {
		select {
		case ch <- ev:
		default:
			// Drop slow consumer event rather than stalling workers
		}
	}
	d.mu.RUnlock()
}
