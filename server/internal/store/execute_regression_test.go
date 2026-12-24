package store

import (
	"errors"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

func seedScriptForRegression(st *MemoryStore, owner, project, scriptName string, manifest *ScriptManifest) {
	st.CreateDeployment(CreateDeploymentInput{
		OwnerID:   owner,
		ProjectID: project,
		Schedules: []struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Manifest *ScriptManifest `json:"manifest,omitempty"`
		}{
			{
				Name:     scriptName,
				Source:   "setOutput(data = \"{}\")",
				Manifest: manifest,
			},
		},
	})
}

func TestDelayAtIntervalCronDoNotEnqueueImmediately(t *testing.T) {
	st := NewMemoryStore()
	seedScriptForRegression(st, "owner-1", "proj-1", "sync", &ScriptManifest{Version: 1})
	base := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)

	// 1. delay(3600) must NOT enqueue immediately
	res, err := st.ExecuteAt(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "sync",
		TaskName:   "delayed-1h",
		Operation:  "start",
		Trigger:    &cron.TriggerSpec{Type: "delay", DelaySeconds: 3600},
	}, base)
	if err != nil {
		t.Fatalf("ExecuteAt delay failed: %v", err)
	}
	if res.RunID != "" {
		t.Fatalf("delay(3600) must not create a queued run immediately, got runId=%s", res.RunID)
	}
	if claimed := st.ClaimNextQueuedRunAt("w1", time.Minute, base); claimed != nil {
		t.Fatalf("delay(3600) must not be claimable before due time")
	}
	if n := st.EnqueueDueTasks(base.Add(3599 * time.Second)); n != 0 {
		t.Fatalf("expected 0 due tasks at +3599s, got %d", n)
	}
	if n := st.EnqueueDueTasks(base.Add(3600 * time.Second)); n != 1 {
		t.Fatalf("expected 1 due task at +3600s, got %d", n)
	}
	// Calling again while queued must NOT duplicate enqueue
	if n := st.EnqueueDueTasks(base.Add(3601 * time.Second)); n != 0 {
		t.Fatalf("expected 0 duplicate enqueues, got %d", n)
	}

	// 2. at trigger waits until target time
	runAt := base.Add(10 * time.Minute).Format(time.RFC3339)
	resAt, err := st.ExecuteAt(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "sync",
		TaskName:   "at-job",
		Operation:  "start",
		Trigger:    &cron.TriggerSpec{Type: "at", RunAt: runAt},
	}, base)
	if err != nil {
		t.Fatalf("ExecuteAt at failed: %v", err)
	}
	if resAt.RunID != "" {
		t.Fatalf("at trigger must not enqueue immediately")
	}
	if n := st.EnqueueDueTasks(base.Add(9 * time.Minute)); n != 0 {
		t.Fatalf("at job should not enqueue early")
	}
	if n := st.EnqueueDueTasks(base.Add(10 * time.Minute)); n != 1 {
		t.Fatalf("at job should enqueue at exact runAt")
	}

	// 3. Disabled task must never be enqueued or claimed
	st.SetTaskEnabled("owner-1", resAt.TaskID, false)
	if claimed := st.ClaimNextQueuedRunAt("w1", time.Minute, base.Add(10*time.Minute)); claimed != nil && claimed.Task.ID == resAt.TaskID {
		t.Fatalf("disabled task must not be claimed")
	}

	// 4. Cron trigger respects timezone
	_, err = st.ExecuteAt(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "sync",
		TaskName:   "cron-job",
		Operation:  "start",
		Trigger:    &cron.TriggerSpec{Type: "cron", Cron: "0 18 * * *", Timezone: "Asia/Ho_Chi_Minh"},
	}, base)
	if err != nil {
		t.Fatalf("ExecuteAt cron failed: %v", err)
	}
	// 18:00 ICT == 11:00 UTC
	if n := st.EnqueueDueTasks(time.Date(2026, 5, 1, 10, 59, 0, 0, time.UTC)); n != 0 {
		t.Fatalf("cron job must not enqueue before 11:00 UTC")
	}
	if n := st.EnqueueDueTasks(time.Date(2026, 5, 1, 11, 0, 0, 0, time.UTC)); n != 1 {
		t.Fatalf("cron job must enqueue at 11:00 UTC (18:00 ICT)")
	}
}

func TestInputValidationAndLeaseFencing(t *testing.T) {
	st := NewMemoryStore()
	seedScriptForRegression(st, "owner-1", "proj-1", "calc", &ScriptManifest{
		Version: 1,
		Input: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"count": map[string]any{"type": "integer"},
				"city":  map[string]any{"type": "string"},
			},
			"required": []any{"count"},
		},
	})

	// Missing required field rejected
	_, err := st.Execute(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "calc",
		Operation:  "start",
		Input:      map[string]any{"city": "HCM"},
	})
	if !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for missing required field, got %v", err)
	}

	// Wrong type rejected
	_, err = st.Execute(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "calc",
		Operation:  "start",
		Input:      map[string]any{"count": "not-an-int"},
	})
	if !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for wrong field type, got %v", err)
	}

	// Valid input succeeds and tests lease fencing
	res, err := st.Execute(ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "calc",
		Operation:  "start",
		Input:      map[string]any{"count": float64(5)},
	})
	if err != nil {
		t.Fatalf("valid execute failed: %v", err)
	}

	job := st.ClaimNextQueuedRun("worker-a", 10*time.Second)
	if job == nil || job.Run.ID != res.RunID {
		t.Fatalf("expected worker-a to claim run")
	}

	// Stale worker cannot update progress or complete
	if st.UpdateRunProgress(res.RunID, "worker-b", 50, "hijack") {
		t.Fatalf("worker-b must not update progress for worker-a lease")
	}
	if _, err := st.CompleteRunByWorker(res.RunID, "worker-b", map[string]any{"ok": true}, time.Now().UTC()); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict when stale worker tries to complete, got %v", err)
	}
	if st.RenewLease(res.RunID, "worker-b", 10*time.Second, time.Now().UTC()) {
		t.Fatalf("stale worker must not renew lease")
	}
	if !st.RenewLease(res.RunID, "worker-a", 10*time.Second, time.Now().UTC()) {
		t.Fatalf("owning worker must renew lease")
	}
	if _, err := st.CompleteRunByWorker(res.RunID, "worker-a", map[string]any{"ok": true}, time.Now().UTC()); err != nil {
		t.Fatalf("owning worker complete failed: %v", err)
	}
}

func TestResumeSkipsMissedOccurrence(t *testing.T) {
	now := time.Date(2026, 5, 4, 3, 0, 0, 0, time.UTC)
	daily := &cron.TriggerSpec{Type: "cron", Cron: "0 7 * * 1,3,5", Timezone: "Asia/Ho_Chi_Minh"}
	missed := now.Add(-48 * time.Hour)

	next := nextRunAfterResume(daily, missed, now)
	if want := time.Date(2026, 5, 6, 0, 0, 0, 0, time.UTC); next == nil || !next.Equal(want) {
		t.Fatalf("resume should wait for Wednesday 07:00 ICT, got %v", next)
	}
	if nextRunAfterResume(daily, now.Add(time.Hour), now) != nil {
		t.Fatal("a due time still ahead must stay")
	}
	once := &cron.TriggerSpec{Type: "at", RunAt: missed.Format(time.RFC3339)}
	if nextRunAfterResume(once, missed, now) != nil {
		t.Fatal("a one-time task has no next occurrence")
	}
}
