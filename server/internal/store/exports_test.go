package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

type exportTestStore interface {
	Store
	EnsureExportSchema(ctx context.Context) error
	ListExports(ctx context.Context, ownerID, projectID string) ([]ScheduleExport, error)
	EnableExport(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error)
	DisableExport(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error)
	RotateExportKey(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error)
	FindExport(ctx context.Context, publicID string) (*ScheduleExport, error)
	RecordExportCall(ctx context.Context, publicID, errMsg string, now time.Time) error
}

func deployExport(t *testing.T, st Store, owner string, export *ExportConfig) {
	t.Helper()
	in := CreateDeploymentInput{OwnerID: owner, ProjectID: "game"}
	in.Schedules = append(in.Schedules, struct {
		Name     string          `json:"name"`
		Source   string          `json:"source"`
		Manifest *ScriptManifest `json:"manifest,omitempty"`
	}{Name: "save", Source: "setOutput(1)", Manifest: &ScriptManifest{
		Version: 1, Description: "Save game", Export: export, Execution: &ExecutionConfig{MaxTasks: 1},
	}})
	if dep, _ := st.CreateDeployment(in); dep == nil {
		t.Fatal("deployment was not saved")
	}
}

// runExportSuite checks that both stores open, close and count links the same way.
func runExportSuite(t *testing.T, st exportTestStore) {
	ctx := context.Background()
	owner := fmt.Sprintf("export-owner-%d", time.Now().UnixNano())
	// Twice, as on every server start.
	for range 2 {
		if err := st.EnsureExportSchema(ctx); err != nil {
			t.Fatal(err)
		}
	}
	state := func(want string) ScheduleExport {
		t.Helper()
		list, err := st.ListExports(ctx, owner, "game")
		if err != nil || len(list) != 1 || list[0].State != want {
			t.Fatalf("want one export in state %q, got %+v err=%v", want, list, err)
		}
		return list[0]
	}

	deployExport(t, st, owner, nil)
	if list, err := st.ListExports(ctx, owner, ""); err != nil || len(list) != 0 {
		t.Fatalf("undeclared schedule listed: %+v %v", list, err)
	}
	if _, err := st.EnableExport(ctx, owner, "game", "save"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("opened an undeclared schedule: %v", err)
	}

	deployExport(t, st, owner, &ExportConfig{})
	if e := state(ExportStateDeclared); e.Key != "" || e.Description != "Save game" || e.RateLimitPerMinute != DefaultExportRateLimit {
		t.Fatalf("declared=%+v", e)
	}
	opened, err := st.EnableExport(ctx, owner, "game", "save")
	if err != nil || opened.State != ExportStateOpen || opened.PublicID == "" || opened.Key == "" {
		t.Fatalf("opened=%+v err=%v", opened, err)
	}
	if other, err := st.ListExports(ctx, owner+"-other", ""); err != nil || len(other) != 0 {
		t.Fatalf("another owner sees %+v %v", other, err)
	}
	if _, err := st.DisableExport(ctx, owner+"-other", "game", "save"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another owner closed the link: %v", err)
	}

	// The link survives deployments and follows the newest limit.
	deployExport(t, st, owner, &ExportConfig{RateLimitPerMinute: 5})
	if e := state(ExportStateOpen); e.PublicID != opened.PublicID || e.Key != opened.Key || e.RateLimitPerMinute != 5 {
		t.Fatalf("after redeploy=%+v", e)
	}

	now := time.Now().UTC().Truncate(time.Microsecond)
	if err := st.RecordExportCall(ctx, opened.PublicID, strings.Repeat("ế", 400), now); err != nil {
		t.Fatal(err)
	}
	later := now.Add(time.Minute)
	if err := st.RecordExportCall(ctx, opened.PublicID, "", later); err != nil {
		t.Fatal(err)
	}
	if e := state(ExportStateOpen); e.CallCount != 2 || e.ErrorCount != 1 || len([]rune(e.LastError)) != 300 ||
		e.LastErrorAt == nil || !e.LastErrorAt.Equal(now) || e.LastCalledAt == nil || !e.LastCalledAt.Equal(later) {
		t.Fatalf("stats=%+v", e)
	}

	rotated, err := st.RotateExportKey(ctx, owner, "game", "save")
	if err != nil || rotated.Key == opened.Key || rotated.PublicID != opened.PublicID {
		t.Fatalf("rotated=%+v err=%v", rotated, err)
	}

	// Turned off by hand stays off after a deployment.
	if _, err := st.DisableExport(ctx, owner, "game", "save"); err != nil {
		t.Fatal(err)
	}
	deployExport(t, st, owner, &ExportConfig{})
	state(ExportStateOff)
	if again, err := st.EnableExport(ctx, owner, "game", "save"); err != nil || again.PublicID != opened.PublicID || again.Key != rotated.Key {
		t.Fatalf("reopened=%+v err=%v", again, err)
	}

	// Removing export from the manifest stops the link at once.
	deployExport(t, st, owner, nil)
	state(ExportStateRemoved)
	if e, err := st.FindExport(ctx, opened.PublicID); err != nil || e.State != ExportStateRemoved || e.OwnerID != owner {
		t.Fatalf("found=%+v err=%v", e, err)
	}
	if _, err := st.FindExport(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing link: %v", err)
	}

	// Outside calls neither use nor obey the owner's maxTasks of 1.
	deployExport(t, st, owner, &ExportConfig{})
	start := func(name string) error {
		res, err := st.Execute(ExecuteInput{OwnerID: owner, ProjectID: "game", ScriptName: "save", Operation: "start", TaskName: name})
		if err == nil {
			// Other suites share the database and would claim the queued run.
			t.Cleanup(func() { st.DeleteTask(owner, res.TaskID) })
		}
		return err
	}
	for _, name := range []string{ExportTaskPrefix + "1", "mine", ExportTaskPrefix + "2"} {
		if err := start(name); err != nil {
			t.Fatalf("start %s: %v", name, err)
		}
	}
	if err := start("second"); !errors.Is(err, ErrConflict) {
		t.Fatalf("maxTasks no longer applies to the owner: %v", err)
	}
}

func TestExportsMemoryStore(t *testing.T) {
	runExportSuite(t, NewMemoryStore())
}

func TestExportsPostgresStore(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping live PostgreSQL integration test")
	}
	pg, err := NewPostgresStore("pgx", dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(func() { _ = pg.Close() })
	runExportSuite(t, pg)
}
