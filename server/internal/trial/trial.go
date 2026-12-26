// Package trial runs every schedule of a deployment once before it goes live.
package trial

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/ai"
	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/cloud"
	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/httpguard"
	"webos-autolang-scheduler/internal/notify"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/tempfs"
	"webos-autolang-scheduler/internal/worker"
)

const (
	defaultScheduleTimeout = 30 * time.Second
	// Must stay below the deploy timeout of the web proxy (src/app/api/scheduler).
	defaultTotalTimeout = 100 * time.Second
	pollInterval        = 25 * time.Millisecond
)

// Failure is one schedule that did not complete.
type Failure struct {
	Schedule string `json:"schedule"`
	Error    string `json:"error"`
}

// Runner uses the real worker and executor, but keeps tasks, cache and cloud data in a
// throwaway memory store. Only outgoing HTTP reads leave the sandbox.
type Runner struct {
	NewExecutor func(services *executor.RuntimeServices) worker.JobExecutor
	TempConfig  tempfs.Config
	HTTP        *httpguard.Client
	// HasCloud is false when the server has no OsCloud, so the trial fails like a real run would.
	HasCloud bool
	// HasAI is false when OsAi is not configured, so the trial fails like a real run would.
	HasAI           bool
	ScheduleTimeout time.Duration
	TotalTimeout    time.Duration

	mu sync.Mutex // one trial at a time keeps small servers responsive
}

// Run returns the schedules that failed. Every schedule is tried so all errors show at once.
func (r *Runner) Run(ctx context.Context, in store.CreateDeploymentInput) []Failure {
	r.mu.Lock()
	defer r.mu.Unlock()

	total := r.TotalTimeout
	if total <= 0 {
		total = defaultTotalTimeout
	}
	perSchedule := r.ScheduleTimeout
	if perSchedule <= 0 {
		perSchedule = defaultScheduleTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, total)
	defer cancel()

	st := store.NewMemoryStore()
	st.CreateDeployment(prepare(in, perSchedule))

	services := &executor.RuntimeServices{
		Cache:      cache.NewMemoryCache(cache.DefaultQuotaBytes, cache.DefaultMaxTTLSecond),
		TempConfig: r.TempConfig,
		HTTP:       r.HTTP,
		Tasks:      worker.NewTaskBridge(st),
		Notify:     fakeNotifyBridge{},
	}
	if r.HasCloud {
		services.Cloud = cloud.NewMemoryBridge()
	}
	if r.HasAI {
		fixtures := make(map[string]string, len(in.Schedules))
		for _, item := range in.Schedules {
			if item.Manifest != nil && item.Manifest.Test != nil && item.Manifest.Test.AI != nil {
				if raw, err := json.Marshal(item.Manifest.Test.AI); err == nil {
					fixtures[item.Name] = string(raw)
				}
			}
		}
		services.AI = fakeAIBridge{fake: ai.Fake{
			JSON: func(scriptName string) string { return fixtures[scriptName] },
		}}
	}
	pool := worker.NewPool(st, r.NewExecutor(services), scheduler.NewDispatcher(), worker.PoolConfig{
		Workers:      2,
		PollInterval: pollInterval,
	})
	pool.Start(ctx)
	defer pool.Wait()
	defer cancel()

	failures := []Failure{}
	runIDs := make([]string, len(in.Schedules))
	for i, item := range in.Schedules {
		input := map[string]any{}
		hasTest := item.Manifest != nil && item.Manifest.Test != nil
		if hasTest && item.Manifest.Test.Input != nil {
			input = item.Manifest.Test.Input
		}
		res, err := st.Execute(store.ExecuteInput{
			OwnerID: in.OwnerID, ProjectID: in.ProjectID, ScriptName: item.Name,
			TaskName: "trial", Operation: "start", Input: input,
		})
		if err != nil {
			msg := err.Error()
			if !hasTest {
				msg += fmt.Sprintf(". Thêm dữ liệu chạy thử \"test\": {\"input\": {...}} vào %s.manifest.json", item.Name)
			}
			failures = append(failures, Failure{Schedule: item.Name, Error: msg})
			continue
		}
		runIDs[i] = res.RunID
	}
	for i, item := range in.Schedules {
		if runIDs[i] == "" {
			continue
		}
		if msg := wait(ctx, st, in.OwnerID, runIDs[i], perSchedule); msg != "" {
			failures = append(failures, Failure{Schedule: item.Name, Error: msg})
		}
	}
	return failures
}

// prepare copies the manifests with no retries and a short time limit.
func prepare(in store.CreateDeploymentInput, limit time.Duration) store.CreateDeploymentInput {
	seconds := max(1, int(limit/time.Second))
	out := in
	out.Schedules = append(out.Schedules[:0:0], in.Schedules...)
	for i := range out.Schedules {
		manifest := store.ScriptManifest{Version: 1}
		if out.Schedules[i].Manifest != nil {
			manifest = *out.Schedules[i].Manifest
		}
		execution := store.ExecutionConfig{}
		if manifest.Execution != nil {
			execution = *manifest.Execution
		}
		execution.Retry = 0
		if execution.TimeoutSeconds <= 0 || execution.TimeoutSeconds > seconds {
			execution.TimeoutSeconds = seconds
		}
		manifest.Execution = &execution
		out.Schedules[i].Manifest = &manifest
	}
	return out
}

type fakeAIBridge struct{ fake ai.Fake }

func (b fakeAIBridge) Ask(_ context.Context, _, scriptName, prompt, system string, maxTokens int, jsonMode, _ bool) (string, error) {
	return b.fake.Ask(scriptName, ai.Request{
		Prompt:    prompt,
		System:    system,
		MaxTokens: maxTokens,
		JSON:      jsonMode,
	})
}

func (b fakeAIBridge) Remaining(_ context.Context, _ string) (int, error) {
	return b.fake.Remaining(), nil
}

type fakeNotifyBridge struct{ fake notify.Fake }

func (b fakeNotifyBridge) Send(_ context.Context, _, _, _, _, title, body, key string) (bool, error) {
	return b.fake.Send(title, body, key)
}

func wait(ctx context.Context, st store.Store, ownerID, runID string, limit time.Duration) string {
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	for {
		st.ResolveWaitingParents(time.Now().UTC())
		run, ok := st.GetRun(ownerID, runID)
		if !ok {
			return "Không tìm thấy lượt chạy thử"
		}
		switch run.Status {
		case store.StatusCompleted:
			return ""
		case store.StatusTimeout:
			return fmt.Sprintf("Chạy thử quá thời gian cho phép (tối đa %d giây). Hãy dùng dữ liệu thử nhỏ hơn", int(limit/time.Second))
		case store.StatusFailed, store.StatusCancelled:
			if run.Error != "" {
				return run.Error
			}
			return "Lượt chạy thử kết thúc với trạng thái " + string(run.Status)
		}
		select {
		case <-ctx.Done():
			return "Chạy thử chưa xong khi hết thời gian triển khai"
		case <-ticker.C:
		}
	}
}
