package store

import (
	"testing"
	"time"
)

func setupUpgradeDeployment(st *MemoryStore, owner, project, script string, execCfg *ExecutionConfig) {
	in := CreateDeploymentInput{
		OwnerID:   owner,
		ProjectID: project,
		Schedules: []struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Manifest *ScriptManifest `json:"manifest,omitempty"`
		}{
			{
				Name:   script,
				Source: "OsTask.log(\"ok\")",
				Manifest: &ScriptManifest{
					Version:   1,
					Execution: execCfg,
				},
			},
		},
	}
	st.CreateDeployment(in)
}

func TestRecoveryPoliciesAndRetryWait(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)

	t.Run("restart moves expired run to RETRY_WAIT then QUEUED with incremented attempt", func(t *testing.T) {
		st := NewMemoryStore()
		setupUpgradeDeployment(st, "u1", "p1", "job", &ExecutionConfig{
			Recovery:          "restart",
			Retry:             2,
			RetryDelaySeconds: 10,
		})
		res, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u1", ProjectID: "p1", ScriptName: "job", Operation: "start", TaskName: "t1",
		}, now)
		if err != nil {
			t.Fatalf("execute failed: %v", err)
		}
		job := st.ClaimNextQueuedRunAt("w1", 30*time.Second, now)
		if job == nil || job.Run.ID != res.RunID {
			t.Fatalf("expected to claim run %s", res.RunID)
		}
		if job.Run.LeaseToken == "" {
			t.Fatalf("expected non-empty lease token")
		}

		// Expire lease
		recovered := st.RecoverExpiredLeases(now.Add(31 * time.Second))
		if recovered != 1 {
			t.Fatalf("expected 1 recovered run, got %d", recovered)
		}
		run, _ := st.GetRun("u1", res.RunID)
		if run.Status != StatusRetryWait {
			t.Fatalf("expected RETRY_WAIT, got %s", run.Status)
		}
		if run.Attempt != 2 {
			t.Fatalf("expected attempt 2, got %d", run.Attempt)
		}

		// Not due yet at +35s (backoff = 10s -> due at +41s)
		if p := st.PromoteRetryWaitRuns(now.Add(35 * time.Second)); p != 0 {
			t.Fatalf("expected 0 promoted before retry_at, got %d", p)
		}
		// Due at +42s
		if p := st.PromoteRetryWaitRuns(now.Add(42 * time.Second)); p != 1 {
			t.Fatalf("expected 1 promoted after retry_at, got %d", p)
		}
		run, _ = st.GetRun("u1", res.RunID)
		if run.Status != StatusQueued {
			t.Fatalf("expected QUEUED, got %s", run.Status)
		}
	})

	t.Run("resume preserves checkpoint", func(t *testing.T) {
		st := NewMemoryStore()
		setupUpgradeDeployment(st, "u1", "p1", "job", &ExecutionConfig{
			Recovery:          "resume",
			Retry:             2,
			RetryDelaySeconds: 5,
		})
		res, _ := st.ExecuteAt(ExecuteInput{
			OwnerID: "u1", ProjectID: "p1", ScriptName: "job", Operation: "start", TaskName: "t1",
		}, now)
		st.ClaimNextQueuedRunAt("w1", 10*time.Second, now)
		if !st.UpdateRunCheckpoint(res.RunID, "w1", "step-60pct") {
			t.Fatalf("expected checkpoint update to succeed")
		}
		st.RecoverExpiredLeases(now.Add(15 * time.Second))
		run, _ := st.GetRun("u1", res.RunID)
		if run.Status != StatusRetryWait || run.Checkpoint != "step-60pct" || run.RecoveryState != "resuming_from_checkpoint" {
			t.Fatalf("unexpected resume state: %+v", run)
		}
	})

	t.Run("manual and none fail immediately without retry", func(t *testing.T) {
		for _, tc := range []struct {
			policy   string
			wantMeta string
		}{
			{"manual", "awaiting_manual"},
			{"none", "failed_no_recovery"},
		} {
			st := NewMemoryStore()
			setupUpgradeDeployment(st, "u1", "p1", "job", &ExecutionConfig{
				Recovery: tc.policy,
				Retry:    3,
			})
			res, _ := st.ExecuteAt(ExecuteInput{
				OwnerID: "u1", ProjectID: "p1", ScriptName: "job", Operation: "start", TaskName: "t1",
			}, now)
			st.ClaimNextQueuedRunAt("w1", 10*time.Second, now)
			st.RecoverExpiredLeases(now.Add(15 * time.Second))
			run, _ := st.GetRun("u1", res.RunID)
			if run.Status != StatusFailed || run.RecoveryState != tc.wantMeta {
				t.Fatalf("policy %s: got status=%s state=%s", tc.policy, run.Status, run.RecoveryState)
			}
		}
	})
}

func TestParentChildConcurrencyAndWaiting(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	st := NewMemoryStore()
	st.SetLimits(SchedulerLimits{
		MaxChildConcurrency: 3,
		MaxChildrenPerRun:   50,
		MaxDepth:            3,
		MaxTasksPerTree:     100,
		MaxUserConcurrency:  10, // allow testing child limit independently
		MaxRetry:            3,
	})
	setupUpgradeDeployment(st, "u1", "p1", "parent", &ExecutionConfig{MaxConcurrent: 5})
	st.CreateDeployment(CreateDeploymentInput{
		OwnerID:   "u1",
		ProjectID: "p1",
		Schedules: []struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Manifest *ScriptManifest `json:"manifest,omitempty"`
		}{
			{Name: "parent", Source: "OsTask.log(\"p\")", Manifest: &ScriptManifest{Version: 1, Execution: &ExecutionConfig{MaxConcurrent: 5}}},
			{Name: "child", Source: "OsTask.log(\"c\")", Manifest: &ScriptManifest{Version: 1, Execution: &ExecutionConfig{MaxConcurrent: 10}}},
		},
	})

	parentRes, err := st.ExecuteAt(ExecuteInput{
		OwnerID: "u1", ProjectID: "p1", ScriptName: "parent", Operation: "start", TaskName: "root",
	}, now)
	if err != nil {
		t.Fatalf("parent execute failed: %v", err)
	}
	parentJob := st.ClaimNextQueuedRunAt("w-parent", 60*time.Second, now)
	if parentJob == nil {
		t.Fatalf("expected to claim parent")
	}

	// Spawn 5 children; verify duplicate childKey returns same child
	var childIDs []string
	for i := 1; i <= 5; i++ {
		c, dup, err := st.SpawnChildRun(SpawnChildInput{
			ParentRunID: parentRes.RunID,
			ScriptName:  "child",
			ChildKey:    "batch-" + string(rune('0'+i)),
			Input:       map[string]any{"idx": i},
		})
		if err != nil || dup {
			t.Fatalf("spawn child %d failed: dup=%v err=%v", i, dup, err)
		}
		childIDs = append(childIDs, c.ID)
	}
	dupChild, dup, err := st.SpawnChildRun(SpawnChildInput{
		ParentRunID: parentRes.RunID,
		ScriptName:  "child",
		ChildKey:    "batch-1",
		Input:       map[string]any{"idx": 1},
	})
	if err != nil || !dup || dupChild.ID != childIDs[0] {
		t.Fatalf("expected deduplicated child %s, got dup=%v id=%s err=%v", childIDs[0], dup, dupChild.ID, err)
	}

	// Parent enters WAITING_CHILDREN and releases worker
	requeued, err := st.EnterWaitChildren(parentRes.RunID, "w-parent", "all", "", "waiting", now)
	if err != nil || requeued {
		t.Fatalf("expected WAITING_CHILDREN, got requeued=%v err=%v", requeued, err)
	}

	// Claim up to 3 concurrent children; 4th claim must return nil!
	claimed := make([]*ClaimedJob, 0)
	for i := 0; i < 4; i++ {
		if j := st.ClaimNextQueuedRunAt("w-child", 60*time.Second, now); j != nil {
			claimed = append(claimed, j)
		}
	}
	if len(claimed) != 3 {
		t.Fatalf("expected max 3 concurrent children, claimed %d", len(claimed))
	}

	// Finish first 3 children -> next 2 should become claimable
	for _, j := range claimed {
		if _, err := st.CompleteRunByWorker(j.Run.ID, "w-child", map[string]any{"ok": true}, now); err != nil {
			t.Fatalf("complete child failed: %v", err)
		}
	}
	if woken := st.ResolveWaitingParents(now); woken != 0 {
		t.Fatalf("parent must still wait while 2 children remain, woken=%d", woken)
	}

	for i := 0; i < 2; i++ {
		j := st.ClaimNextQueuedRunAt("w-child", 60*time.Second, now)
		if j == nil {
			t.Fatalf("expected remaining child %d", i)
		}
		_, _ = st.CompleteRunByWorker(j.Run.ID, "w-child", map[string]any{"ok": true}, now)
	}

	// Now all children done -> parent wakes up to QUEUED
	if woken := st.ResolveWaitingParents(now); woken != 1 {
		t.Fatalf("expected 1 woken parent, got %d", woken)
	}
	parentAfter, _ := st.GetRun("u1", parentRes.RunID)
	if parentAfter.Status != StatusQueued {
		t.Fatalf("expected parent QUEUED, got %s", parentAfter.Status)
	}
}

func TestMetricSummaryPercentiles(t *testing.T) {
	st := NewMemoryStore()
	for _, d := range []int64{100, 200, 300, 400, 500} {
		st.RecordExecutionMetric(ExecutionMetric{
			OwnerID: "u1", ScriptName: "report", DeploymentID: "dep-1", ExecutionTarget: "server",
			TotalDurationMs: d, PeakMemoryBytes: 50 * 1024 * 1024, Status: string(StatusCompleted),
		})
	}
	st.RecordExecutionMetric(ExecutionMetric{
		OwnerID: "u1", ScriptName: "report", DeploymentID: "dep-1", ExecutionTarget: "server",
		TotalDurationMs: 1000, PeakMemoryBytes: 80 * 1024 * 1024, Status: string(StatusTimeout),
	})

	summaries := st.GetMetricSummary("u1", "report")
	if len(summaries) != 1 {
		t.Fatalf("expected 1 summary, got %d", len(summaries))
	}
	s := summaries[0]
	if s.Count != 6 || s.P50DurationMs != 300 || s.P95DurationMs != 1000 {
		t.Fatalf("unexpected percentiles: %+v", s)
	}
	if s.TimeoutRate <= 0 {
		t.Fatalf("expected positive timeout rate, got %f", s.TimeoutRate)
	}
}
