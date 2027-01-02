package store

import (
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"

	"webos-autolang-scheduler/internal/cron"
)

func runSharedBehaviorSuite(t *testing.T, st Store, label string) {
	now := time.Now().UTC().Truncate(time.Second)

	t.Run(label+"/finishing_a_run_keeps_usage_and_quota", func(t *testing.T) {
		const owner = "u-fin"
		// Other tests may have left runs in a shared queue.
		for job := st.ClaimNextQueuedRunAt("w-drain", time.Minute, now); job != nil; job = st.ClaimNextQueuedRunAt("w-drain", time.Minute, now) {
			_ = st.FailRunByWorkerFenced(job.Run.ID, "w-drain", job.Run.LeaseToken, StatusCancelled, "", now)
		}
		off := false
		in := CreateDeploymentInput{OwnerID: owner, ProjectID: "p-fin"}
		for name, result := range map[string]*ResultConfig{"kept": nil, "dropped": {Enabled: &off}} {
			in.Schedules = append(in.Schedules, struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{name, "OsTask.log(\"x\")", &ScriptManifest{Version: 1, Result: result}})
		}
		st.CreateDeployment(in)
		autoDelete := true
		claim := func(script string) *ClaimedJob {
			t.Helper()
			res, err := st.ExecuteAt(ExecuteInput{
				OwnerID: owner, ProjectID: "p-fin", ScriptName: script, Operation: "start", TaskName: "none",
				AutoDelete: &autoDelete, Input: map[string]any{"name": "Ánh"},
			}, now)
			if err != nil {
				t.Fatal(err)
			}
			job := st.ClaimNextQueuedRunAt("w-fin", time.Minute, now)
			if job == nil || job.Run.ID != res.RunID || job.Task.ID != res.TaskID || job.Task.OwnerID != owner ||
				job.Script.Name != script || job.Run.InputSnapshot["name"] != "Ánh" {
				t.Fatalf("claimed the wrong job: want %+v, got %+v %+v", res, job.Run, job.Task)
			}
			return job
		}

		job := claim("kept")
		if _, err := st.CompleteRunByWorkerFenced(job.Run.ID, "w-fin", "stale", map[string]any{"a": 1}, now); !errors.Is(err, ErrConflict) {
			t.Fatalf("stale token: %v", err)
		}
		rec, err := st.CompleteRunByWorkerFenced(job.Run.ID, "w-fin", job.Run.LeaseToken, map[string]any{"a": 1}, now)
		if err != nil || rec == nil {
			t.Fatalf("rec=%+v err=%v", rec, err)
		}
		used := st.GetStorageUsage(owner).UsedBytes
		if used != rec.SizeBytes || used == 0 {
			t.Fatalf("used=%d size=%d", used, rec.SizeBytes)
		}
		if _, err := st.CompleteRunByWorkerFenced(job.Run.ID, "w-fin", job.Run.LeaseToken, map[string]any{"a": 2}, now); !errors.Is(err, ErrConflict) {
			t.Fatalf("finished twice: %v", err)
		}

		dropped := claim("dropped")
		if rec, err := st.CompleteRunByWorkerFenced(dropped.Run.ID, "w-fin", dropped.Run.LeaseToken, map[string]any{"a": 1}, now); err != nil || rec != nil {
			t.Fatalf("rec=%+v err=%v", rec, err)
		}
		if run, ok := st.GetRun(owner, dropped.Run.ID); !ok || run.Status != StatusCompleted || run.HasOutput {
			t.Fatalf("run=%+v", run)
		}

		big := claim("kept")
		tooBig := map[string]any{"a": strings.Repeat("x", int(st.GetStorageUsage(owner).QuotaBytes))}
		if _, err := st.CompleteRunByWorkerFenced(big.Run.ID, "w-fin", big.Run.LeaseToken, tooBig, now); !errors.Is(err, ErrQuotaExceeded) {
			t.Fatalf("quota: %v", err)
		}
		if run, _ := st.GetRun(owner, big.Run.ID); run.Status != StatusRunning || st.GetStorageUsage(owner).UsedBytes != used {
			t.Fatalf("a refused result changed something: %+v", run)
		}
		if err := st.FailRunByWorkerFenced(big.Run.ID, "w-fin", big.Run.LeaseToken, StatusFailed, "x", now); err != nil {
			t.Fatal(err)
		}

		// Both finished tasks delete themselves, which gives their storage back.
		st.CleanupExpiredAutoDeleteTasks(now.Add(DefaultTempTaskTTL + time.Second))
		if _, ok := st.GetTask(owner, job.Task.ID); ok {
			t.Fatal("finished task was not cleaned up")
		}
		if left := st.GetStorageUsage(owner).UsedBytes; left != 0 {
			t.Fatalf("left=%d", left)
		}
	})

	t.Run(label+"/list_returns_input_and_resume_waits", func(t *testing.T) {
		st.SetLimits(DefaultSchedulerLimits())
		st.CreateDeployment(CreateDeploymentInput{
			OwnerID:   "u-resume",
			ProjectID: "p-resume",
			Schedules: []struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{{Name: "remind", Source: "OsTask.log(\"ok\")"}},
		})
		created := now.Add(-72 * time.Hour)
		res, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-resume", ProjectID: "p-resume", ScriptName: "remind", Operation: "start", TaskName: "t1",
			Input:   map[string]any{"title": "Đọc sách"},
			Trigger: &cron.TriggerSpec{Type: "cron", Cron: "0 7 * * *", Timezone: "Asia/Ho_Chi_Minh"},
		}, created)
		if err != nil {
			t.Fatalf("execute failed: %v", err)
		}
		sum, ok := st.GetTask("u-resume", res.TaskID)
		if !ok || sum.Input["title"] != "Đọc sách" || sum.TriggerConfig == nil || sum.TriggerConfig.Cron != "0 7 * * *" {
			t.Fatalf("summary must carry input and trigger: %+v", sum)
		}
		st.SetTaskEnabled("u-resume", res.TaskID, false)
		sum, ok = st.SetTaskEnabled("u-resume", res.TaskID, true)
		if !ok || !sum.Enabled || sum.NextRunAt == nil {
			t.Fatalf("resume failed: %+v", sum)
		}
		if next, err := time.Parse(time.RFC3339, *sum.NextRunAt); err != nil || !next.After(now) {
			t.Fatalf("resume must move to a future run, got %v", *sum.NextRunAt)
		}
	})

	t.Run(label+"/lease_token_fencing", func(t *testing.T) {
		st.SetLimits(DefaultSchedulerLimits())
		st.CreateDeployment(CreateDeploymentInput{
			OwnerID:   "u-fence",
			ProjectID: "p-fence",
			Schedules: []struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{
				{
					Name:   "fenced",
					Source: "OsTask.log(\"ok\")",
					Manifest: &ScriptManifest{
						Version: 1,
						Execution: &ExecutionConfig{
							MaxTasks:          1,
							Recovery:          "resume",
							Retry:             3,
							RetryDelaySeconds: 1,
						},
					},
				},
			},
		})
		res, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-fence", ProjectID: "p-fence", ScriptName: "fenced", Operation: "start", TaskName: "t1",
		}, now)
		if err != nil {
			t.Fatalf("execute failed: %v", err)
		}

		if _, _, err := st.CreateTask(CreateTaskInput{
			OwnerID: "u-fence", ProjectID: "p-fence", ScriptName: "fenced", TaskName: "second",
		}); !errors.Is(err, ErrConflict) {
			t.Fatalf("CreateTask ignored maxTasks after ExecuteAt: %v", err)
		}

		// Worker 1 claims
		j1 := st.ClaimNextQueuedRunAt("instA:worker-1", 10*time.Second, now)
		if j1 == nil || j1.Run.ID != res.RunID || j1.Run.LeaseToken == "" {
			t.Fatalf("worker 1 failed to claim with lease token: %+v", j1)
		}
		oldToken := j1.Run.LeaseToken

		// Save checkpoint under valid lease
		if !st.UpdateRunCheckpointFenced(j1.Run.ID, "instA:worker-1", oldToken, "step-40") {
			t.Fatalf("expected checkpoint update with valid token to succeed")
		}

		// Lease expires -> recovery -> promote -> Worker 2 claims with NEW token
		if n := st.RecoverExpiredLeases(now.Add(15 * time.Second)); n < 1 {
			t.Fatalf("expected lease recovery")
		}
		st.PromoteRetryWaitRuns(now.Add(30 * time.Second))
		j2 := st.ClaimNextQueuedRunAt("instB:worker-1", 60*time.Second, now.Add(31*time.Second))
		if j2 == nil || j2.Run.ID != res.RunID {
			t.Fatalf("worker 2 failed to re-claim run")
		}
		if j2.Run.LeaseToken == oldToken {
			t.Fatalf("expected new lease token after reclaim")
		}
		if j2.Run.Checkpoint != "step-40" {
			t.Fatalf("expected checkpoint step-40 restored, got %q", j2.Run.Checkpoint)
		}
		if j2.Run.Attempt != 2 {
			t.Fatalf("expected attempt=2, got %d", j2.Run.Attempt)
		}

		// Stale Worker 1 (even with same ID or old token) MUST be rejected on every fenced call!
		if st.RenewLeaseFenced(j1.Run.ID, "instA:worker-1", oldToken, 60*time.Second, now.Add(32*time.Second)) {
			t.Fatalf("stale worker must not renew lease")
		}
		if st.UpdateRunProgressFenced(j1.Run.ID, "instA:worker-1", oldToken, 99, "stale") {
			t.Fatalf("stale worker must not update progress")
		}
		if st.UpdateRunCheckpointFenced(j1.Run.ID, "instA:worker-1", oldToken, "stale-cp") {
			t.Fatalf("stale worker must not overwrite checkpoint")
		}
		if _, err := st.CompleteRunByWorkerFenced(j1.Run.ID, "instA:worker-1", oldToken, map[string]any{"bad": true}, now.Add(33*time.Second)); err == nil {
			t.Fatalf("stale worker must not complete run")
		}
		if err := st.FailRunByWorkerFenced(j1.Run.ID, "instA:worker-1", oldToken, StatusFailed, "stale", now.Add(33*time.Second)); err == nil {
			t.Fatalf("stale worker must not fail run")
		}

		// Legitimate Worker 2 completes
		if _, err := st.CompleteRunByWorkerFenced(j2.Run.ID, "instB:worker-1", j2.Run.LeaseToken, map[string]any{"ok": true}, now.Add(35*time.Second)); err != nil {
			t.Fatalf("worker 2 failed to complete: %v", err)
		}
	})

	t.Run(label+"/requeue_respects_recovery_policy", func(t *testing.T) {
		st.CreateDeployment(CreateDeploymentInput{
			OwnerID:   "u-rec",
			ProjectID: "p-rec",
			Schedules: []struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{
				{
					Name:   "no-rec",
					Source: "OsTask.log(\"x\")",
					Manifest: &ScriptManifest{
						Version:   1,
						Execution: &ExecutionConfig{Recovery: "none", Retry: 3},
					},
				},
			},
		})
		res, _ := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-rec", ProjectID: "p-rec", ScriptName: "no-rec", Operation: "start", TaskName: "t-none",
		}, now)
		j := st.ClaimNextQueuedRunAt("w-rec", 60*time.Second, now)
		if j == nil || j.Run.ID != res.RunID {
			t.Fatalf("expected claim")
		}
		if !st.RequeueInterruptedRunFenced(j.Run.ID, "w-rec", j.Run.LeaseToken, "SIGTERM", now) {
			t.Fatalf("expected requeue handler to accept valid token")
		}
		after, _ := st.GetRun("u-rec", res.RunID)
		if after.Status != StatusFailed || after.RecoveryState != "failed_no_recovery" {
			t.Fatalf("recovery=none must fail on SIGTERM instead of requeueing, got status=%s state=%s", after.Status, after.RecoveryState)
		}
	})

	t.Run(label+"/parent_10_children_max_3_concurrent", func(t *testing.T) {
		st.SetLimits(SchedulerLimits{
			MaxChildConcurrency: 3,
			MaxChildrenPerRun:   50,
			MaxDepth:            3,
			MaxTasksPerTree:     100,
			MaxUserConcurrency:  10, // higher than 3 to prove child cap works independently
			MaxRetry:            3,
		})
		st.CreateDeployment(CreateDeploymentInput{
			OwnerID:   "u-mc",
			ProjectID: "p-mc",
			Schedules: []struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{
				{Name: "parent", Source: "OsTask.log(\"p\")", Manifest: &ScriptManifest{Version: 1, Execution: &ExecutionConfig{MaxConcurrent: 4}}},
				{Name: "child", Source: "OsTask.log(\"c\")", Manifest: &ScriptManifest{Version: 1, Execution: &ExecutionConfig{MaxConcurrent: 10}}},
			},
		})
		pRes, _ := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-mc", ProjectID: "p-mc", ScriptName: "parent", Operation: "start", TaskName: "p10",
		}, now)
		pj := st.ClaimNextQueuedRunAt("w-p", 60*time.Second, now)
		if pj == nil {
			t.Fatalf("expected parent claim")
		}
		for i := 0; i < 10; i++ {
			if _, _, err := st.SpawnChildRun(SpawnChildInput{
				ParentRunID: pRes.RunID,
				ScriptName:  "child",
				ChildKey:    "k-" + string(rune('a'+i)),
				Input:       map[string]any{"i": i},
			}); err != nil {
				t.Fatalf("spawn child %d failed: %v", i, err)
			}
		}
		requeued, err := st.EnterWaitChildrenFenced(pRes.RunID, "w-p", pj.Run.LeaseToken, "all", "", "wait", now)
		if err != nil || requeued {
			t.Fatalf("expected parent to wait, requeued=%v err=%v", requeued, err)
		}

		// Simulate a 4-worker pool: MUST still claim at most 3 concurrent children!
		var active []*ClaimedJob
		for i := 0; i < 4; i++ {
			if c := st.ClaimNextQueuedRunAt("w-c", 60*time.Second, now); c != nil {
				active = append(active, c)
			}
		}
		if len(active) != 3 {
			t.Fatalf("expected cap of 3 concurrent children even with 4 workers, got %d", len(active))
		}
		// Drain remaining 7 children
		done := 0
		for len(active) > 0 {
			cur := active[0]
			active = active[1:]
			if _, err := st.CompleteRunByWorkerFenced(cur.Run.ID, "w-c", cur.Run.LeaseToken, map[string]any{"ok": true}, now); err != nil {
				t.Fatalf("complete child %s: %v", cur.Run.ID, err)
			}
			done++
			if next := st.ClaimNextQueuedRunAt("w-c", 60*time.Second, now); next != nil {
				active = append(active, next)
			}
		}
		if done != 10 {
			t.Fatalf("expected all 10 children completed, got %d", done)
		}
		if woken := st.ResolveWaitingParents(now); woken != 1 {
			t.Fatalf("expected parent woken, got %d", woken)
		}
		// Drain the woken parent so subsequent subtests start with an empty queue
		if pw := st.ClaimNextQueuedRunAt("w-p", 60*time.Second, now); pw != nil {
			_, _ = st.CompleteRunByWorkerFenced(pw.Run.ID, "w-p", pw.Run.LeaseToken, map[string]any{"done": true}, now)
		}
	})

	t.Run(label+"/result_expiry_and_last_or_start", func(t *testing.T) {
		st.CreateDeployment(CreateDeploymentInput{
			OwnerID:   "u-exp",
			ProjectID: "p-exp",
			Schedules: []struct {
				Name     string          `json:"name"`
				Source   string          `json:"source"`
				Manifest *ScriptManifest `json:"manifest,omitempty"`
			}{
				{
					Name:   "cached",
					Source: "OsTask.log(\"cached\")",
					Manifest: &ScriptManifest{
						Version: 1,
						Result:  &ResultConfig{RetentionDays: 7},
					},
				},
			},
		})
		r1, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-exp", ProjectID: "p-exp", ScriptName: "cached", Operation: "start", TaskName: "job-1",
			Input: map[string]any{"k": "v"},
		}, now)
		if err != nil {
			t.Fatalf("start failed: %v", err)
		}
		j := st.ClaimNextQueuedRunAt("w-exp", 60*time.Second, now)
		if j == nil || j.Run.ID != r1.RunID {
			t.Fatalf("expected claim for r1")
		}
		rec, err := st.CompleteRunByWorkerFenced(j.Run.ID, "w-exp", j.Run.LeaseToken, map[string]any{"ans": float64(42)}, now)
		if err != nil {
			t.Fatalf("complete failed: %v", err)
		}
		if rec == nil || rec.SizeBytes <= 0 {
			t.Fatalf("expected ResultRecord returned with positive SizeBytes, got %+v", rec)
		}
		if _, ok := st.(*PostgresStore); ok {
			// A separate connection pool must see the committed payload.
			reader, err := NewPostgresStore("pgx", os.Getenv("TEST_DATABASE_URL"))
			if err != nil {
				t.Fatal(err)
			}
			defer reader.Close()
			out, exists, expired := reader.GetRunValidOutput("u-exp", r1.RunID, now)
			value, ok := out.(map[string]any)
			if !exists || expired || !ok || value["ans"] != float64(42) {
				t.Fatalf("reopened store lost result: %v", out)
			}
		}
		if out, exists, expired := st.GetRunValidOutput("u-exp", r1.RunID, now); !exists || expired || out == nil {
			t.Fatalf("missing fresh output: %v exists=%v expired=%v", out, exists, expired)
		}
		// Valid before expiry -> lastOrStart reuses cached result
		reuse, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-exp", ProjectID: "p-exp", ScriptName: "cached", Operation: "lastOrStart", TaskName: "job-1",
			Input: map[string]any{"k": "v"},
		}, now.Add(time.Hour))
		if err != nil || !reuse.Reused || !reuse.Cached || reuse.RunID != r1.RunID {
			t.Fatalf("expected cached reuse, got %+v err=%v", reuse, err)
		}
		if cached, ok := reuse.Output.(map[string]any); !ok || cached["ans"] != float64(42) {
			t.Fatalf("incorrect cached payload: %v", reuse.Output)
		}
		// Expired after 8 days -> GetRunValidOutput reports expired=true, CleanupExpiredResults frees bytes
		future := now.Add(8 * 24 * time.Hour)
		if out, exists, expired := st.GetRunValidOutput("u-exp", r1.RunID, future); !exists || !expired || out != nil {
			t.Fatalf("expected expired output, got out=%v exists=%v expired=%v", out, exists, expired)
		}
		if cleaned := st.CleanupExpiredResults(future); cleaned < 1 {
			t.Fatalf("expected at least 1 expired result cleaned, got %d", cleaned)
		}
		// After cleanup, GetRunValidOutput must STILL report expired=true (not valid/nil)
		if out, exists, expired := st.GetRunValidOutput("u-exp", r1.RunID, future); !exists || !expired || out != nil {
			t.Fatalf("after cleanup expected expired=true, got out=%v exists=%v expired=%v", out, exists, expired)
		}
		usage := st.GetStorageUsage("u-exp")
		if usage.UsedBytes != 0 {
			t.Fatalf("expected storage usage freed to 0, got %d", usage.UsedBytes)
		}
		// last() must fail after expiry
		if _, err := st.ExecuteAt(ExecuteInput{
			OwnerID: "u-exp", ProjectID: "p-exp", ScriptName: "cached", Operation: "last", TaskName: "job-1",
		}, future); err == nil {
			t.Fatalf("expected last() to fail after expiry")
		}
	})

	t.Run(label+"/DeployReplacesEveryTask", func(t *testing.T) {
		deploy := func(sources map[string]string) *Deployment {
			t.Helper()
			in := CreateDeploymentInput{OwnerID: "u-rep", ProjectID: "p-rep"}
			for name, source := range sources {
				in.Schedules = append(in.Schedules, struct {
					Name     string          `json:"name"`
					Source   string          `json:"source"`
					Manifest *ScriptManifest `json:"manifest,omitempty"`
				}{Name: name, Source: source})
			}
			dep, _ := st.CreateDeployment(in)
			if dep == nil {
				t.Fatal("deployment was not saved")
			}
			return dep
		}
		start := func(script, task string) *ExecuteResult {
			t.Helper()
			res, err := st.Execute(ExecuteInput{OwnerID: "u-rep", ProjectID: "p-rep", ScriptName: script, TaskName: task, Operation: "lastOrStart"})
			if err != nil {
				t.Fatal(err)
			}
			return res
		}
		v1 := deploy(map[string]string{"keep": "v1", "drop": "v1"})
		done := start("keep", "finished")
		if _, err := st.CompleteRun(done.RunID, map[string]any{"v": 1}, time.Now().UTC()); err != nil {
			t.Fatal(err)
		}
		if runs, ok := st.GetTaskRuns("u-rep", done.TaskID); !ok || len(runs) != 1 || runs[0].FinishedAt == nil {
			t.Fatalf("a finished run should report when it ended: ok=%v runs=%+v", ok, runs)
		}
		if again := start("keep", "finished"); again.RunID != done.RunID {
			t.Fatal("expected the cached result before the update")
		}
		queued := start("keep", "queued")
		dropped := start("drop", "queued")

		// A list must say exactly what reading each task one by one says.
		listed := st.ListTasks("u-rep", "p-rep", "", "")
		if len(listed) != 3 {
			t.Fatalf("listed %d tasks, want 3", len(listed))
		}
		for _, task := range listed {
			if one, ok := st.GetTask("u-rep", task.ID); !ok || task.RunID == "" || !reflect.DeepEqual(one, task) {
				t.Fatalf("list and single read differ:\nlist=%+v\nread=%+v", task, one)
			}
		}
		if got := st.ListTasks("u-rep", "p-rep", "keep", StatusCompleted); len(got) != 1 || got[0].RunID != done.RunID {
			t.Fatalf("filter by script and status: %+v", got)
		}
		if got := st.ListTasks("someone-else", "", "", ""); len(got) != 0 {
			t.Fatalf("listed another owner's tasks: %+v", got)
		}

		v2 := deploy(map[string]string{"keep": "v2"})
		if v2.Version != v1.Version+1 {
			t.Fatalf("version=%d want=%d", v2.Version, v1.Version+1)
		}
		for _, task := range st.ListTasks("u-rep", "p-rep", "", "") {
			if task.DeploymentID != v2.ID || task.Enabled != (task.ScriptName == "keep") {
				t.Fatalf("task not moved: %+v", task)
			}
		}
		if run, _ := st.GetRun("u-rep", queued.RunID); run == nil || run.Status != StatusQueued || run.DeploymentID != v2.ID {
			t.Fatalf("queued run should use the new version: %+v", run)
		}
		if run, _ := st.GetRun("u-rep", dropped.RunID); run == nil || run.Status != StatusCancelled {
			t.Fatalf("run of a removed schedule should be cancelled: %+v", run)
		}
		if again := start("keep", "finished"); again.RunID == done.RunID {
			t.Fatal("a result of the old version was reused")
		}

		// The old version remains only for the history of "drop"; once that is gone so is it.
		if _, scripts, ok := st.GetDeployment("u-rep", v1.ID); !ok || len(scripts) != 1 || scripts[0].Name != "drop" {
			t.Fatalf("unexpected old version: ok=%v scripts=%+v", ok, scripts)
		}
		if !st.DeleteTask("u-rep", dropped.TaskID) {
			t.Fatal("could not delete the task of the removed schedule")
		}
		v3 := deploy(map[string]string{"keep": "v3"})
		deps := st.ListDeployments("u-rep", "p-rep")
		if len(deps) != 1 || deps[0].ID != v3.ID || deps[0].Status != "ACTIVE" {
			t.Fatalf("expected only v3 to remain: %+v", deps)
		}
	})

	t.Run(label+"/due_tasks_are_enqueued_and_run", func(t *testing.T) {
		in := CreateDeploymentInput{OwnerID: "u-due", ProjectID: "p-due"}
		in.Schedules = append(in.Schedules, struct {
			Name     string          `json:"name"`
			Source   string          `json:"source"`
			Manifest *ScriptManifest `json:"manifest,omitempty"`
		}{Name: "tick", Source: "OsTask.log(\"ok\")"})
		st.CreateDeployment(in)
		ids := map[string]bool{}
		for _, name := range []string{"one", "two"} {
			task, _, err := st.CreateTask(CreateTaskInput{
				OwnerID: "u-due", ProjectID: "p-due", ScriptName: "tick", TaskName: name,
				Trigger: &cron.TriggerSpec{Type: "interval", IntervalSeconds: 3600},
			})
			if err != nil {
				t.Fatalf("CreateTask: %v", err)
			}
			ids[task.ID] = true
		}

		due := time.Now().UTC().Add(2 * time.Hour)
		st.EnqueueDueTasks(due)
		// Neither a second pass nor the next due time may queue a run while one is waiting.
		st.EnqueueDueTasks(due)
		st.EnqueueDueTasks(due.Add(2 * time.Hour))
		for id := range ids {
			runs, _ := st.GetTaskRuns("u-due", id)
			if len(runs) != 1 || runs[0].Status != StatusQueued {
				t.Fatalf("task %s should have one queued run: %+v", id, runs)
			}
			task, _ := st.GetTask("u-due", id)
			next, err := time.Parse(time.RFC3339, *task.NextRunAt)
			if err != nil || !next.After(due) {
				t.Fatalf("next run was not moved past %s: %v", due, *task.NextRunAt)
			}
		}
		for id := range ids {
			if !st.DeleteTask("u-due", id) {
				t.Fatalf("could not delete task %s", id)
			}
		}
	})
}

func TestSharedBehaviorMemoryStore(t *testing.T) {
	runSharedBehaviorSuite(t, NewMemoryStore(), "MemoryStore")
}

func TestSharedBehaviorPostgresStore(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping live PostgreSQL integration test")
	}
	pg, err := NewPostgresStore("pgx", dsn)
	if err != nil {
		t.Fatalf("failed to connect PostgresStore: %v", err)
	}
	defer func() { _ = pg.Close() }()
	runSharedBehaviorSuite(t, pg, "PostgresStore")
}
