package scheduler

import (
	"context"
	"log"
	"time"

	"webos-autolang-scheduler/internal/store"
)

// RunCleanup executes one immediate cleanup pass for expired results and
// temporary autoDelete tasks whose grace TTL has elapsed.
func RunCleanup(st store.Store, now time.Time) (expiredResults, expiredTasks int) {
	expiredResults = st.CleanupExpiredResults(now)
	expiredTasks = st.CleanupExpiredAutoDeleteTasks(now)
	return expiredResults, expiredTasks
}

// StartCleanupLoop runs RunCleanup periodically until ctx is cancelled.
func StartCleanupLoop(ctx context.Context, st store.Store, interval time.Duration) {
	if interval <= 0 {
		interval = time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			res, tasks := RunCleanup(st, now.UTC())
			if res > 0 || tasks > 0 {
				log.Printf("[scheduler-cleanup] removed %d expired results, %d auto-delete tasks", res, tasks)
			}
		}
	}
}
