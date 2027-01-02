package api

import (
	"context"
	"errors"
	"time"

	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

var errRunWaitTimeout = errors.New("run did not finish in time")

// runWatch waits for a run to finish. It listens to the workers' events, and also asks the
// store now and then because events can be dropped or come from another server.
type runWatch struct {
	store   store.Store
	ownerID string
	events  <-chan scheduler.Event
	poll    time.Duration
	stop    func()
}

// watchRuns must be called before the run is queued so that no event is missed.
func (s *Server) watchRuns(ownerID string) *runWatch {
	w := &runWatch{store: s.Store, ownerID: ownerID, poll: 100 * time.Millisecond, stop: func() {}}
	if s.Dispatcher != nil {
		w.events, w.stop = s.Dispatcher.Subscribe(ownerID)
		w.poll = time.Second
	}
	return w
}

// wait returns the finished run, errRunWaitTimeout, or the error of ctx. A completed run may
// carry only its ID and status.
func (w *runWatch) wait(ctx context.Context, runID string, timeout time.Duration) (*store.Run, error) {
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	ticker := time.NewTicker(w.poll)
	defer ticker.Stop()
	for {
		select {
		case <-deadline.C:
			return nil, errRunWaitTimeout
		case <-ctx.Done():
			return nil, ctx.Err()
		case ev := <-w.events:
			if ev.RunID != runID {
				continue
			}
			if ev.Type == "output" {
				return &store.Run{ID: runID, Status: store.StatusCompleted}, nil
			}
			if ev.Type != "error" {
				continue
			}
		case <-ticker.C:
		}
		run, ok := w.store.GetRun(w.ownerID, runID)
		if !ok {
			continue
		}
		switch run.Status {
		case store.StatusCompleted, store.StatusFailed, store.StatusCancelled, store.StatusTimeout:
			return run, nil
		}
	}
}
