package store

import (
	"errors"
	"sync"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

func setupTestDeployment(s *MemoryStore, owner, project, script string, maxTasks int) *Deployment {
	if maxTasks <= 0 {
		maxTasks = 100
	}
	dep, _ := s.CreateDeployment(CreateDeploymentInput{
		OwnerID:   owner,
		ProjectID: project,
		Schedules: []struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Manifest *ScriptManifest `json:"manifest,omitempty"`
		}{
			{
				Name:   script,
				Source: `setOutput(title = "ok")`,
				Manifest: &ScriptManifest{
					Version: 1,
					Execution: &ExecutionConfig{
						MaxTasks:      maxTasks,
						MaxConcurrent: 10,
					},
				},
			},
		},
	})
	return dep
}

func TestAutoNamingSequentialAndNoReuse(t *testing.T) {
	s := NewMemoryStore()
	setupTestDeployment(s, "u1", "p1", "abc", 50)

	r1, err := s.Execute(ExecuteInput{OwnerID: "u1", ProjectID: "p1", ScriptName: "abc", Operation: "start"})
	if err != nil || r1.TaskName != "none1" || !r1.AutoDelete || !r1.IsAutoNamed {
		t.Fatalf("expected none1 autoDelete=true, got %+v err=%v", r1, err)
	}
	r2, err := s.Execute(ExecuteInput{OwnerID: "u1", ProjectID: "p1", ScriptName: "abc", Operation: "start", TaskName: "none"})
	if err != nil || r2.TaskName != "none2" || !r2.AutoDelete {
		t.Fatalf("expected none2 autoDelete=true, got %+v err=%v", r2, err)
	}

	// Delete none2 and ensure next is none3 (no reuse)
	if !s.DeleteTask("u1", r2.TaskID) {
		t.Fatal("failed to delete none2")
	}
	r3, err := s.Execute(ExecuteInput{OwnerID: "u1", ProjectID: "p1", ScriptName: "abc", Operation: "start"})
	if err != nil || r3.TaskName != "none3" {
		t.Fatalf("expected none3, got %+v err=%v", r3, err)
	}

	// Explicit reserved name must fail
	if _, err := s.Execute(ExecuteInput{OwnerID: "u1", ProjectID: "p1", ScriptName: "abc", Operation: "start", TaskName: "none99"}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for reserved name none99, got %v", err)
	}

	// .last() without taskName must fail
	if _, err := s.Execute(ExecuteInput{OwnerID: "u1", ProjectID: "p1", ScriptName: "abc", Operation: "last"}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for last() without taskName, got %v", err)
	}
}

func TestAutoNamingConcurrentNoDuplicates(t *testing.T) {
	s := NewMemoryStore()
	setupTestDeployment(s, "u1", "p1", "abc", 100)

	const n = 25
	var wg sync.WaitGroup
	names := make(map[string]bool)
	var mu sync.Mutex

	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res, err := s.Execute(ExecuteInput{
				OwnerID:    "u1",
				ProjectID:  "p1",
				ScriptName: "abc",
				Operation:  "start",
			})
			if err != nil {
				t.Errorf("concurrent execute failed: %v", err)
				return
			}
			mu.Lock()
			if names[res.TaskName] {
				t.Errorf("duplicate auto-generated name: %s", res.TaskName)
			}
			names[res.TaskName] = true
			mu.Unlock()
		}()
	}
	wg.Wait()
	if len(names) != n {
		t.Fatalf("expected %d unique names, got %d", n, len(names))
	}
}

func TestLastOrStartLifecycleAndRaceSafety(t *testing.T) {
	s := NewMemoryStore()
	dep1 := setupTestDeployment(s, "u1", "p1", "abc", 50)
	baseTime := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	// 1. Concurrent lastOrStart calls create only ONE run
	const n = 10
	var wg sync.WaitGroup
	runIDs := make(map[string]int)
	var mu sync.Mutex
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res, err := s.ExecuteAt(ExecuteInput{
				OwnerID:      "u1",
				ProjectID:    "p1",
				DeploymentID: dep1.ID,
				ScriptName:   "abc",
				Operation:    "lastOrStart",
				TaskName:     "news",
				Input:        map[string]any{"url": "https://example.com", "limit": 10},
			}, baseTime)
			if err != nil {
				t.Errorf("lastOrStart failed: %v", err)
				return
			}
			mu.Lock()
			runIDs[res.RunID]++
			mu.Unlock()
		}()
	}
	wg.Wait()
	if len(runIDs) != 1 {
		t.Fatalf("expected 1 run for concurrent lastOrStart, got %d: %v", len(runIDs), runIDs)
	}
	var firstRunID string
	for id := range runIDs {
		firstRunID = id
	}

	// 2. Complete run -> next lastOrStart returns cached output
	if _, err := s.CompleteRun(firstRunID, map[string]any{"title": "Hello"}, baseTime); err != nil {
		t.Fatalf("CompleteRun failed: %v", err)
	}
	cached, err := s.ExecuteAt(ExecuteInput{
		OwnerID:      "u1",
		ProjectID:    "p1",
		DeploymentID: dep1.ID,
		ScriptName:   "abc",
		Operation:    "lastOrStart",
		TaskName:     "news",
		MaxAgeSeconds: 3600,
		Input:        map[string]any{"limit": 10, "url": "https://example.com"}, // key order reversed
	}, baseTime.Add(30*time.Second))
	if err != nil || !cached.Cached || !cached.Reused || cached.RunID != firstRunID {
		t.Fatalf("expected cached hit, got %+v err=%v", cached, err)
	}

	// 3. MaxAge expired -> starts new run
	expiredRes, err := s.ExecuteAt(ExecuteInput{
		OwnerID:       "u1",
		ProjectID:     "p1",
		DeploymentID:  dep1.ID,
		ScriptName:    "abc",
		Operation:     "lastOrStart",
		TaskName:      "news",
		MaxAgeSeconds: 60,
		Input:         map[string]any{"url": "https://example.com", "limit": 10},
	}, baseTime.Add(2*time.Minute))
	if err != nil || expiredRes.Cached || expiredRes.RunID == firstRunID {
		t.Fatalf("expected new run after maxAge expiry, got %+v err=%v", expiredRes, err)
	}
	if _, err := s.CompleteRun(expiredRes.RunID, map[string]any{"title": "Fresh"}, baseTime.Add(2*time.Minute)); err != nil {
		t.Fatalf("CompleteRun failed: %v", err)
	}

	// 4. Input changed -> starts new run
	changedInput, err := s.ExecuteAt(ExecuteInput{
		OwnerID:      "u1",
		ProjectID:    "p1",
		DeploymentID: dep1.ID,
		ScriptName:   "abc",
		Operation:    "lastOrStart",
		TaskName:     "news",
		Input:        map[string]any{"url": "https://other.com", "limit": 10},
	}, baseTime.Add(3*time.Minute))
	if err != nil || changedInput.Cached || changedInput.RunID == expiredRes.RunID {
		t.Fatalf("expected new run when input changed, got %+v err=%v", changedInput, err)
	}
	if err := s.FailRun(changedInput.RunID, StatusFailed, "boom", baseTime.Add(3*time.Minute)); err != nil {
		t.Fatalf("FailRun failed: %v", err)
	}

	// 5. Failed run -> starts new run
	afterFail, err := s.ExecuteAt(ExecuteInput{
		OwnerID:      "u1",
		ProjectID:    "p1",
		DeploymentID: dep1.ID,
		ScriptName:   "abc",
		Operation:    "lastOrStart",
		TaskName:     "news",
		Input:        map[string]any{"url": "https://other.com", "limit": 10},
	}, baseTime.Add(4*time.Minute))
	if err != nil || afterFail.Cached || afterFail.RunID == changedInput.RunID {
		t.Fatalf("expected new run after failure, got %+v err=%v", afterFail, err)
	}
	if _, err := s.CompleteRun(afterFail.RunID, map[string]any{"title": "Recovered"}, baseTime.Add(4*time.Minute)); err != nil {
		t.Fatalf("CompleteRun failed: %v", err)
	}

	// 6. Deployment changed -> starts new run
	dep2 := setupTestDeployment(s, "u1", "p1", "abc", 50)
	afterDep, err := s.ExecuteAt(ExecuteInput{
		OwnerID:      "u1",
		ProjectID:    "p1",
		DeploymentID: dep2.ID,
		ScriptName:   "abc",
		Operation:    "lastOrStart",
		TaskName:     "news",
		Input:        map[string]any{"url": "https://other.com", "limit": 10},
	}, baseTime.Add(5*time.Minute))
	if err != nil || afterDep.Cached || afterDep.RunID == afterFail.RunID {
		t.Fatalf("expected new run after deployment change, got %+v err=%v", afterDep, err)
	}
}

func TestQuotaExpirationCleanupAndPeriodicAutoDelete(t *testing.T) {
	s := NewMemoryStore()
	s.SetQuotaBytes(100) // small quota for unit test
	setupTestDeployment(s, "u1", "p1", "abc", 50)
	baseTime := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

	// Periodic task with autoDelete=true must NOT enqueue early and must NOT delete after run finishes
	autoDel := true
	periodic, err := s.ExecuteAt(ExecuteInput{
		OwnerID:    "u1",
		ProjectID:  "p1",
		ScriptName: "abc",
		Operation:  "start",
		TaskName:   "daily",
		AutoDelete: &autoDel,
		Trigger:    &cron.TriggerSpec{Type: "interval", IntervalSeconds: 3600},
	}, baseTime)
	if err != nil {
		t.Fatalf("periodic execute failed: %v", err)
	}
	if periodic.RunID != "" {
		t.Fatalf("periodic interval task must not enqueue immediately, got runId=%s", periodic.RunID)
	}
	if n := s.EnqueueDueTasks(baseTime.Add(3600 * time.Second)); n != 1 {
		t.Fatalf("expected 1 due periodic task at +3600s, got %d", n)
	}
	runs, ok := s.GetTaskRuns("u1", periodic.TaskID)
	if !ok || len(runs) != 1 {
		t.Fatalf("expected 1 queued run for periodic task, got %+v", runs)
	}
	periodicRunID := runs[0].ID
	if _, err := s.CompleteRun(periodicRunID, map[string]any{"v": "1234567890"}, baseTime); err != nil {
		t.Fatalf("CompleteRun failed: %v", err)
	}
	removedTasks := s.CleanupExpiredAutoDeleteTasks(baseTime.Add(24 * time.Hour))
	if removedTasks != 0 {
		t.Fatalf("periodic task must not auto-delete, removed=%d", removedTasks)
	}

	// Exceeding quota must fail atomically
	over, err := s.ExecuteAt(ExecuteInput{
		OwnerID:    "u1",
		ProjectID:  "p1",
		ScriptName: "abc",
		Operation:  "start",
		TaskName:   "big",
	}, baseTime)
	if err != nil {
		t.Fatalf("execute big failed: %v", err)
	}
	bigPayload := map[string]any{"data": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}
	if _, err := s.CompleteRun(over.RunID, bigPayload, baseTime); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded, got %v", err)
	}

	// Cross-account isolation
	if _, exists, _ := s.GetRunValidOutput("u2", periodicRunID, baseTime); exists {
		t.Fatal("other account must not access result")
	}

	// Result expiration after 7 days: never returned even before cleanup
	_, exists, expired := s.GetRunValidOutput("u1", periodicRunID, baseTime.Add(8*24*time.Hour))
	if !exists || !expired {
		t.Fatalf("expected expired=true after 8 days, got exists=%v expired=%v", exists, expired)
	}

	// CleanupExpiredResults frees quota bytes
	if removed := s.CleanupExpiredResults(baseTime.Add(8 * 24 * time.Hour)); removed != 1 {
		t.Fatalf("expected 1 expired result cleaned up, got %d", removed)
	}
	if usage := s.GetStorageUsage("u1"); usage.UsedBytes != 0 {
		t.Fatalf("expected 0 bytes used after cleanup, got %d", usage.UsedBytes)
	}
}
