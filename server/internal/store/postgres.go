package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

// PostgresStore persists scheduler state in PostgreSQL / Supabase using database/sql.
// Callers must register a PostgreSQL driver (for example github.com/jackc/pgx/v5/stdlib
// with driver name "pgx" or github.com/lib/pq with driver name "postgres").
type PostgresStore struct {
	db         *sql.DB
	quotaBytes int64
	limitsMu   sync.RWMutex
	limits     SchedulerLimits
}

// NewPostgresStore opens and pings a PostgreSQL connection pool.
func NewPostgresStore(driverName, dsn string) (*PostgresStore, error) {
	if driverName == "" {
		driverName = "pgx"
	}
	db, err := sql.Open(driverName, dsn)
	if err != nil {
		return nil, fmt.Errorf("không thể mở kết nối PostgreSQL: %w", err)
	}
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(10)
	// A new connection costs several round trips to log in, then one more the first time it
	// runs each statement, so keep the warm ones.
	db.SetConnMaxLifetime(2 * time.Hour)
	db.SetConnMaxIdleTime(30 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("không thể kết nối PostgreSQL: %w", err)
	}
	return &PostgresStore{
		db:         db,
		quotaBytes: DefaultQuotaBytes,
		limits:     DefaultSchedulerLimits(),
	}, nil
}

// Close closes the underlying database pool.
func (p *PostgresStore) Close() error {
	return p.db.Close()
}

// Ping verifies database connectivity for readiness checks without exposing connection details.
func (p *PostgresStore) Ping(ctx context.Context) error {
	return p.db.PingContext(ctx)
}

func (p *PostgresStore) SetQuotaBytes(quota int64) {
	if quota > 0 {
		p.quotaBytes = quota
	}
}

func (p *PostgresStore) GetStorageUsage(ownerID string) StorageUsage {
	var used, quota int64
	err := p.db.QueryRow(
		`SELECT used_bytes, quota_bytes FROM scheduler_storage_usage WHERE owner_id = $1`,
		ownerID,
	).Scan(&used, &quota)
	if err != nil {
		return StorageUsage{OwnerID: ownerID, UsedBytes: 0, QuotaBytes: p.quotaBytes}
	}
	return StorageUsage{OwnerID: ownerID, UsedBytes: used, QuotaBytes: quota}
}

func (p *PostgresStore) CreateDeployment(in CreateDeploymentInput) (*Deployment, []*Script) {
	dep, scripts, _ := p.SaveDeployment(in)
	return dep, scripts
}

// SaveDeployment is CreateDeployment that also reports why nothing was saved.
func (p *PostgresStore) SaveDeployment(in CreateDeploymentInput) (*Deployment, []*Script, error) {
	// A run queued while the old scripts are being removed can abort the transaction, so try again.
	for attempt := 1; ; attempt++ {
		dep, scripts, err := p.replaceDeployment(in)
		if err == nil {
			return dep, scripts, nil
		}
		log.Printf("[postgres-store] deployment of project %q not saved (attempt %d): %v", in.ProjectID, attempt, err)
		if attempt == 3 {
			return nil, nil, err
		}
	}
}

func (p *PostgresStore) replaceDeployment(in CreateDeploymentInput) (*Deployment, []*Script, error) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, in.OwnerID, in.ProjectID); err != nil {
		return nil, nil, err
	}
	var maxVer int
	err = tx.QueryRow(
		`SELECT COALESCE(MAX(version), 0) FROM scheduler_deployments WHERE owner_id = $1 AND project_id = $2`,
		in.OwnerID, in.ProjectID,
	).Scan(&maxVer)
	if err != nil {
		return nil, nil, err
	}

	compilerVer := in.CompilerVersion
	if compilerVer == "" {
		compilerVer = "0.0.41"
	}
	sdkVer := in.SDKVersion
	if sdkVer == "" {
		sdkVer = "1"
	}
	now := time.Now().UTC()
	sourceHash := ComputeDeploymentSourceHash(in)
	dep := &Deployment{
		ID:              newID("dep"),
		ProjectID:       in.ProjectID,
		OwnerID:         in.OwnerID,
		Version:         maxVer + 1,
		SourceHash:      sourceHash,
		CompilerVersion: compilerVer,
		SDKVersion:      sdkVer,
		Status:          "ACTIVE",
		CreatedAt:       now.Format(time.RFC3339),
	}
	_, err = tx.Exec(
		`UPDATE scheduler_deployments SET status = 'INACTIVE' WHERE owner_id = $1 AND project_id = $2 AND status = 'ACTIVE'`,
		in.OwnerID, in.ProjectID,
	)
	if err != nil {
		return nil, nil, err
	}
	_, err = tx.Exec(
		`INSERT INTO scheduler_deployments (id, project_id, owner_id, version, source_hash, compiler_version, sdk_version, status, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		dep.ID, dep.ProjectID, dep.OwnerID, dep.Version, dep.SourceHash, dep.CompilerVersion, dep.SDKVersion, dep.Status, now,
	)
	if err != nil {
		return nil, nil, err
	}

	sharedJSON, _ := json.Marshal(in.SharedModules)
	if len(sharedJSON) == 0 || string(sharedJSON) == "null" {
		sharedJSON = []byte("{}")
	}
	serverJSON, _ := json.Marshal(in.ServerModules)
	if len(serverJSON) == 0 || string(serverJSON) == "null" {
		serverJSON = []byte("{}")
	}
	created := make([]*Script, 0, len(in.Schedules))
	for _, item := range in.Schedules {
		var manifestJSON any
		if item.Manifest != nil {
			raw, _ := json.Marshal(item.Manifest)
			manifestJSON = string(raw)
		}
		scr := &Script{
			ID:            newID("scr"),
			DeploymentID:  dep.ID,
			Name:          item.Name,
			Source:        item.Source,
			Manifest:      item.Manifest,
			SharedModules: in.SharedModules,
			ServerModules: in.ServerModules,
			CreatedAt:     dep.CreatedAt,
		}
		_, err = tx.Exec(
			`INSERT INTO scheduler_scripts (id, deployment_id, name, source, manifest, shared_modules, server_modules, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			scr.ID, scr.DeploymentID, scr.Name, scr.Source, manifestJSON, string(sharedJSON), string(serverJSON), now,
		)
		if err != nil {
			return nil, nil, err
		}
		created = append(created, scr)
	}
	if err := replaceOldDeploymentsTx(tx, dep, now); err != nil {
		return nil, nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}
	return dep, created, nil
}

// replaceOldDeploymentsTx mirrors MemoryStore.replaceOldDeploymentsLocked.
func replaceOldDeploymentsTx(tx *sql.Tx, dep *Deployment, now time.Time) error {
	steps := []struct {
		query string
		args  []any
	}{
		{`UPDATE scheduler_tasks SET deployment_id = $1 WHERE owner_id = $2 AND project_id = $3`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID}},
		{`UPDATE scheduler_tasks t SET enabled = FALSE, next_run_at = NULL
		  WHERE t.owner_id = $2 AND t.project_id = $3
		    AND NOT EXISTS (SELECT 1 FROM scheduler_scripts n WHERE n.deployment_id = $1 AND n.name = t.script_name)`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID}},
		// Finished runs keep the old deployment id so their cached results are not reused by new code.
		{`UPDATE scheduler_runs r
		  SET script_id = n.id,
		      deployment_id = CASE WHEN r.status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN n.deployment_id ELSE r.deployment_id END
		  FROM scheduler_scripts o
		  JOIN scheduler_deployments d ON d.id = o.deployment_id
		  JOIN scheduler_scripts n ON n.name = o.name AND n.deployment_id = $1
		  WHERE r.script_id = o.id AND d.id <> $1 AND d.owner_id = $2 AND d.project_id = $3`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID}},
		{`UPDATE scheduler_runs r
		  SET finished_at = CASE WHEN r.status = 'RUNNING' THEN r.finished_at ELSE $4 END,
		      status = CASE WHEN r.status = 'RUNNING' THEN 'CANCELLING' ELSE 'CANCELLED' END,
		      message = $5
		  FROM scheduler_scripts o
		  JOIN scheduler_deployments d ON d.id = o.deployment_id
		  WHERE r.script_id = o.id AND d.id <> $1 AND d.owner_id = $2 AND d.project_id = $3
		    AND r.status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN','RUNNING')`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID, now, removedScheduleMessage}},
		{`DELETE FROM scheduler_scripts o USING scheduler_deployments d
		  WHERE d.id = o.deployment_id AND d.id <> $1 AND d.owner_id = $2 AND d.project_id = $3
		    AND NOT EXISTS (SELECT 1 FROM scheduler_runs r WHERE r.script_id = o.id)`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID}},
		{`DELETE FROM scheduler_deployments d
		  WHERE d.id <> $1 AND d.owner_id = $2 AND d.project_id = $3
		    AND NOT EXISTS (SELECT 1 FROM scheduler_scripts o WHERE o.deployment_id = d.id)`,
			[]any{dep.ID, dep.OwnerID, dep.ProjectID}},
	}
	for _, step := range steps {
		if _, err := tx.Exec(step.query, step.args...); err != nil {
			return err
		}
	}
	return nil
}

func (p *PostgresStore) ListDeployments(ownerID, projectID string) []*Deployment {
	var rows *sql.Rows
	var err error
	if projectID != "" {
		rows, err = p.db.Query(
			`SELECT id, project_id, owner_id, version, COALESCE(source_hash,''), compiler_version, sdk_version, status, created_at
			 FROM scheduler_deployments
			 WHERE owner_id = $1 AND project_id = $2
			 ORDER BY version DESC`,
			ownerID, projectID,
		)
	} else {
		rows, err = p.db.Query(
			`SELECT id, project_id, owner_id, version, COALESCE(source_hash,''), compiler_version, sdk_version, status, created_at
			 FROM scheduler_deployments
			 WHERE owner_id = $1
			 ORDER BY version DESC`,
			ownerID,
		)
	}
	if err != nil {
		return []*Deployment{}
	}
	defer rows.Close()

	out := make([]*Deployment, 0)
	for rows.Next() {
		var d Deployment
		var createdAt time.Time
		if err := rows.Scan(&d.ID, &d.ProjectID, &d.OwnerID, &d.Version, &d.SourceHash, &d.CompilerVersion, &d.SDKVersion, &d.Status, &createdAt); err == nil {
			d.CreatedAt = createdAt.UTC().Format(time.RFC3339)
			out = append(out, &d)
		}
	}
	return out
}

func (p *PostgresStore) GetDeployment(ownerID, deploymentID string) (*Deployment, []*Script, bool) {
	var d Deployment
	var createdAt time.Time
	err := p.db.QueryRow(
		`SELECT id, project_id, owner_id, version, COALESCE(source_hash,''), compiler_version, sdk_version, status, created_at
		 FROM scheduler_deployments WHERE owner_id = $1 AND id = $2`,
		ownerID, deploymentID,
	).Scan(&d.ID, &d.ProjectID, &d.OwnerID, &d.Version, &d.SourceHash, &d.CompilerVersion, &d.SDKVersion, &d.Status, &createdAt)
	if err != nil {
		return nil, nil, false
	}
	d.CreatedAt = createdAt.UTC().Format(time.RFC3339)

	rows, err := p.db.Query(
		`SELECT id, deployment_id, name, source, manifest, shared_modules, server_modules, created_at
		 FROM scheduler_scripts WHERE deployment_id = $1 ORDER BY name ASC`,
		deploymentID,
	)
	if err != nil {
		return &d, []*Script{}, true
	}
	defer rows.Close()
	scripts := make([]*Script, 0)
	for rows.Next() {
		if scr, scanErr := scanScript(rows); scanErr == nil {
			scripts = append(scripts, scr)
		}
	}
	return &d, scripts, true
}

func (p *PostgresStore) findScriptTx(tx *sql.Tx, ownerID, projectID, scriptName, deploymentID string) (*Script, error) {
	var row *sql.Row
	if deploymentID != "" {
		row = tx.QueryRow(
			`SELECT s.id, s.deployment_id, s.name, s.source, s.manifest, s.shared_modules, s.server_modules, s.created_at
			 FROM scheduler_scripts s
			 JOIN scheduler_deployments d ON d.id = s.deployment_id
			 WHERE d.owner_id = $1 AND d.project_id = $2 AND d.id = $3 AND s.name = $4`,
			ownerID, projectID, deploymentID, scriptName,
		)
	} else {
		row = tx.QueryRow(
			`SELECT s.id, s.deployment_id, s.name, s.source, s.manifest, s.shared_modules, s.server_modules, s.created_at
			 FROM scheduler_scripts s
			 JOIN scheduler_deployments d ON d.id = s.deployment_id
			 WHERE d.owner_id = $1 AND d.project_id = $2 AND s.name = $3
			 ORDER BY (d.status = 'ACTIVE') DESC, d.version DESC LIMIT 1`,
			ownerID, projectID, scriptName,
		)
	}
	return scanScript(row)
}

// prefixScanner reads extra leading columns from the same row as a script.
type prefixScanner struct {
	row    *sql.Row
	prefix []any
}

func (s prefixScanner) Scan(dest ...any) error {
	return s.row.Scan(append(append([]any{}, s.prefix...), dest...)...)
}

func scanScript(scanner interface{ Scan(dest ...any) error }) (*Script, error) {
	var scr Script
	var manifestRaw, sharedRaw, serverRaw sql.NullString
	var createdAt time.Time
	if err := scanner.Scan(&scr.ID, &scr.DeploymentID, &scr.Name, &scr.Source, &manifestRaw, &sharedRaw, &serverRaw, &createdAt); err != nil {
		return nil, err
	}
	scr.CreatedAt = createdAt.UTC().Format(time.RFC3339)
	if manifestRaw.Valid && manifestRaw.String != "" {
		var m ScriptManifest
		if json.Unmarshal([]byte(manifestRaw.String), &m) == nil {
			scr.Manifest = &m
		}
	}
	if sharedRaw.Valid && sharedRaw.String != "" {
		var sm map[string]string
		if json.Unmarshal([]byte(sharedRaw.String), &sm) == nil {
			scr.SharedModules = sm
		}
	}
	if serverRaw.Valid && serverRaw.String != "" {
		var srv map[string]string
		if json.Unmarshal([]byte(serverRaw.String), &srv) == nil {
			scr.ServerModules = srv
		}
	}
	return &scr, nil
}

func (p *PostgresStore) allocateAutoNameTx(tx *sql.Tx, ownerID, projectID, scriptName string) (string, error) {
	var num int64
	err := tx.QueryRow(
		`INSERT INTO scheduler_task_counters (owner_id, project_id, script_name, last_number, updated_at)
		 VALUES ($1, $2, $3, 1, NOW())
		 ON CONFLICT (owner_id, project_id, script_name)
		 DO UPDATE SET last_number = scheduler_task_counters.last_number + 1, updated_at = NOW()
		 RETURNING last_number`,
		ownerID, projectID, scriptName,
	).Scan(&num)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("none%d", num), nil
}

func checkTaskLimitsTx(tx *sql.Tx, script *Script, ownerID, projectID, scriptName, taskName string) error {
	// Enforce maxTasks and onBusy/maxConcurrent matching MemoryStore
	maxTasks := 10
	maxConcurrent := 2
	onBusy := "queue"
	if script.Manifest != nil && script.Manifest.Execution != nil {
		cfg := script.Manifest.Execution
		if cfg.MaxTasks > 0 {
			maxTasks = cfg.MaxTasks
		}
		if cfg.MaxConcurrent > 0 {
			maxConcurrent = cfg.MaxConcurrent
		}
		if cfg.OnBusy != "" {
			onBusy = cfg.OnBusy
		}
	}
	// Calls from outside do not count towards maxTasks, so most need no check at all.
	exported := strings.HasPrefix(taskName, ExportTaskPrefix)
	if exported && onBusy != "reject" {
		return nil
	}
	// The counts below must run after this statement: a query does not see what was committed
	// while it waited for the lock.
	if _, err := tx.Exec("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", ownerID, projectID); err != nil {
		return err
	}
	var taskCount int
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM scheduler_tasks WHERE owner_id=$1 AND project_id=$2 AND script_name=$3
		   AND NOT starts_with(task_name, $4)`,
		ownerID, projectID, scriptName, ExportTaskPrefix,
	).Scan(&taskCount); err != nil {
		return err
	}
	if taskCount >= maxTasks && !exported {
		return fmt.Errorf("%w: vượt quá giới hạn maxTasks (%d) cho Schedule %q", ErrConflict, maxTasks, scriptName)
	}
	if onBusy == "reject" {
		var activeRuns int
		if err := tx.QueryRow(
			`SELECT COUNT(*) FROM scheduler_runs WHERE script_id=$1 AND status IN ('RUNNING','QUEUED')`,
			script.ID,
		).Scan(&activeRuns); err != nil {
			return err
		}
		if activeRuns >= maxConcurrent {
			return fmt.Errorf("%w: Schedule %q đang bận (maxConcurrent=%d)", ErrConflict, scriptName, maxConcurrent)
		}
	}

	return nil
}

func (p *PostgresStore) CreateTask(in CreateTaskInput) (*TaskSummary, bool, error) {
	if err := assertPayloadSize(in.Input, "input"); err != nil {
		return nil, false, err
	}
	tx, err := p.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()

	script, err := p.findScriptTx(tx, in.OwnerID, in.ProjectID, in.ScriptName, in.DeploymentID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, false, fmt.Errorf("%w: không tìm thấy Schedule %q", ErrNotFound, in.ScriptName)
		}
		return nil, false, err
	}
	if script.Manifest != nil && len(script.Manifest.Input) > 0 {
		if err := ValidateSchemaPayload(script.Manifest.Input, in.Input, "input"); err != nil {
			return nil, false, err
		}
	}

	var existingID string
	err = tx.QueryRow(
		`SELECT id FROM scheduler_tasks WHERE owner_id=$1 AND project_id=$2 AND script_name=$3 AND task_name=$4`,
		in.OwnerID, in.ProjectID, in.ScriptName, in.TaskName,
	).Scan(&existingID)
	if err == nil {
		onDup := "reject"
		if script.Manifest != nil && script.Manifest.Execution != nil && script.Manifest.Execution.OnDuplicate != "" {
			onDup = script.Manifest.Execution.OnDuplicate
		}
		if onDup == "returnExisting" {
			sum, ok := getTask(tx, in.OwnerID, existingID)
			if ok {
				return sum, true, nil
			}
		}
		return nil, false, fmt.Errorf("%w: task %q đã tồn tại", ErrConflict, in.TaskName)
	}

	if !errors.Is(err, sql.ErrNoRows) {
		return nil, false, err
	}
	if err := checkTaskLimitsTx(tx, script, in.OwnerID, in.ProjectID, in.ScriptName, in.TaskName); err != nil {
		return nil, false, err
	}
	triggerType := "immediate"
	tz := "UTC"
	if in.Trigger != nil {
		if in.Trigger.Type != "" {
			triggerType = in.Trigger.Type
		}
		if in.Trigger.Timezone != "" {
			tz = in.Trigger.Timezone
		}
	}
	switch triggerType {
	case "immediate", "delay", "at", "interval", "cron":
	default:
		return nil, false, fmt.Errorf("%w: loại trigger không hợp lệ: %q", ErrInvalidInput, triggerType)
	}

	now := time.Now().UTC()
	var nextRunAt sql.NullTime
	if triggerType != "immediate" {
		next := cron.ComputeNextRunAt(in.Trigger, now)
		if next == nil && (triggerType == "at" || triggerType == "cron") {
			return nil, false, fmt.Errorf("%w: cấu hình trigger %q không hợp lệ", ErrInvalidInput, triggerType)
		}
		if next != nil {
			nextRunAt = sql.NullTime{Time: *next, Valid: true}
		}
	}

	inputJSON, _ := json.Marshal(in.Input)
	trigJSON, _ := json.Marshal(in.Trigger)
	taskID := newID("tsk")
	_, err = tx.Exec(
		`INSERT INTO scheduler_tasks
		 (id, owner_id, project_id, script_name, task_name, deployment_id, input, input_hash, trigger_type, trigger_config, timezone, enabled, next_run_at, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,$12,$13,$13)`,
		taskID, in.OwnerID, in.ProjectID, in.ScriptName, in.TaskName, script.DeploymentID,
		string(inputJSON), hashInput(in.Input), triggerType, string(trigJSON), tz, nextRunAt, now,
	)
	if err != nil {
		return nil, false, err
	}

	if triggerType == "immediate" {
		runID := newID("run")
		_, err = tx.Exec(
			`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
			 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,$7)`,
			runID, taskID, script.ID, script.DeploymentID, string(inputJSON), hashInput(in.Input), now,
		)
		if err != nil {
			return nil, false, err
		}
	}

	sum, _ := getTask(tx, in.OwnerID, taskID)
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	return sum, false, nil
}

// taskSummarySelect reads each task together with its latest run, so listing tasks costs
// one round trip however many tasks there are.
const taskSummarySelect = `SELECT t.id, t.project_id, t.script_name, t.task_name, t.deployment_id, t.enabled, t.trigger_type,
		t.next_run_at, t.created_at, t.updated_at, t.input::text, t.trigger_config::text,
		r.id, r.status, r.progress, r.message, r.error, r.attempt
	 FROM scheduler_tasks t
	 LEFT JOIN LATERAL (
		SELECT id, status, progress, message, error, attempt
		FROM scheduler_runs WHERE task_id=t.id ORDER BY created_at DESC LIMIT 1
	 ) r ON TRUE`

func scanTaskSummary(row interface{ Scan(dest ...any) error }) (*TaskSummary, error) {
	var sum TaskSummary
	var nextRun sql.NullTime
	var createdAt, updatedAt time.Time
	var inputRaw, triggerRaw sql.NullString
	var runID, status, msg, errText sql.NullString
	var progress, attempt sql.NullInt64
	if err := row.Scan(
		&sum.ID, &sum.ProjectID, &sum.ScriptName, &sum.TaskName, &sum.DeploymentID, &sum.Enabled, &sum.TriggerType,
		&nextRun, &createdAt, &updatedAt, &inputRaw, &triggerRaw,
		&runID, &status, &progress, &msg, &errText, &attempt,
	); err != nil {
		return nil, err
	}
	if inputRaw.Valid {
		_ = json.Unmarshal([]byte(inputRaw.String), &sum.Input)
	}
	if sum.Input == nil {
		sum.Input = map[string]any{}
	}
	if triggerRaw.Valid {
		_ = json.Unmarshal([]byte(triggerRaw.String), &sum.TriggerConfig)
	}
	sum.CreatedAt = createdAt.UTC().Format(time.RFC3339)
	sum.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)
	sum.Status = StatusQueued
	if nextRun.Valid {
		v := nextRun.Time.UTC().Format(time.RFC3339)
		sum.NextRunAt = &v
	}
	if runID.Valid {
		sum.RunID = runID.String
		sum.Status = RunStatus(status.String)
		sum.Progress = int(progress.Int64)
		sum.Message = msg.String
		sum.Attempt = int(attempt.Int64)
		sum.Error = errText.String
	}
	return &sum, nil
}

// getTask reads one task from the pool or from inside a transaction.
func getTask(q interface {
	QueryRow(query string, args ...any) *sql.Row
}, ownerID, taskID string) (*TaskSummary, bool) {
	sum, err := scanTaskSummary(q.QueryRow(taskSummarySelect+` WHERE t.id=$1 AND t.owner_id=$2`, taskID, ownerID))
	return sum, err == nil
}

func (p *PostgresStore) ListTasks(ownerID, projectID, scriptName string, status RunStatus) []*TaskSummary {
	query := taskSummarySelect + ` WHERE t.owner_id=$1`
	args := []any{ownerID}
	if projectID != "" {
		args = append(args, projectID)
		query += fmt.Sprintf(" AND t.project_id=$%d", len(args))
	}
	if scriptName != "" {
		args = append(args, scriptName)
		query += fmt.Sprintf(" AND t.script_name=$%d", len(args))
	}
	query += " ORDER BY t.created_at DESC"
	out := make([]*TaskSummary, 0)
	rows, err := p.db.Query(query, args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		sum, err := scanTaskSummary(rows)
		if err != nil || (status != "" && sum.Status != status) {
			continue
		}
		out = append(out, sum)
	}
	return out
}

func (p *PostgresStore) GetTask(ownerID, taskID string) (*TaskSummary, bool) {
	return getTask(p.db, ownerID, taskID)
}

func (p *PostgresStore) DeleteTask(ownerID, taskID string) bool {
	tx, err := p.db.Begin()
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback() }()
	var freedBytes int64
	_ = tx.QueryRow(
		`SELECT COALESCE(SUM(size_bytes), 0) FROM scheduler_results WHERE task_id = $1 AND owner_id = $2`,
		taskID, ownerID,
	).Scan(&freedBytes)
	res, err := tx.Exec(`DELETE FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`, taskID, ownerID)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return false
	}
	if freedBytes > 0 {
		_, _ = tx.Exec(
			`UPDATE scheduler_storage_usage SET used_bytes = GREATEST(0, used_bytes - $1), updated_at = NOW() WHERE owner_id = $2`,
			freedBytes, ownerID,
		)
	}
	return tx.Commit() == nil
}

func (p *PostgresStore) CancelTask(ownerID, taskID string) (*TaskSummary, bool) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, false
	}
	defer func() { _ = tx.Rollback() }()
	var exists string
	if tx.QueryRow(`SELECT id FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`, taskID, ownerID).Scan(&exists) != nil {
		return nil, false
	}
	_, _ = tx.Exec(
		`UPDATE scheduler_runs
		 SET status = CASE WHEN status='QUEUED' THEN 'CANCELLED' ELSE 'CANCELLING' END,
		     message = 'Đã yêu cầu hủy'
		 WHERE id = (SELECT id FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC LIMIT 1)
		   AND status IN ('QUEUED', 'RUNNING')`,
		taskID,
	)
	_, _ = tx.Exec(`UPDATE scheduler_tasks SET updated_at=NOW() WHERE id=$1`, taskID)
	sum, ok := getTask(tx, ownerID, taskID)
	_ = tx.Commit()
	return sum, ok
}

func (p *PostgresStore) RestartTask(ownerID, taskID string) (*TaskSummary, error) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var deploymentID, scriptName string
	var inputRaw string
	err = tx.QueryRow(
		`SELECT deployment_id, script_name, input::text FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`,
		taskID, ownerID,
	).Scan(&deploymentID, &scriptName, &inputRaw)
	if err != nil {
		return nil, ErrNotFound
	}
	var scriptID string
	err = tx.QueryRow(
		`SELECT id FROM scheduler_scripts WHERE deployment_id=$1 AND name=$2`,
		deploymentID, scriptName,
	).Scan(&scriptID)
	if err != nil {
		return nil, ErrConflict
	}
	var inputMap map[string]any
	_ = json.Unmarshal([]byte(inputRaw), &inputMap)
	_, err = tx.Exec(
		`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,NOW())`,
		newID("run"), taskID, scriptID, deploymentID, inputRaw, hashInput(inputMap),
	)
	if err != nil {
		return nil, err
	}
	_, _ = tx.Exec(`UPDATE scheduler_tasks SET updated_at=NOW() WHERE id=$1`, taskID)
	sum, _ := getTask(tx, ownerID, taskID)
	return sum, tx.Commit()
}

func (p *PostgresStore) SetTaskEnabled(ownerID, taskID string, enabled bool) (*TaskSummary, bool) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, false
	}
	defer func() { _ = tx.Rollback() }()
	var wasEnabled bool
	var triggerRaw sql.NullString
	var nextRun sql.NullTime
	if tx.QueryRow(
		`SELECT enabled, trigger_config::text, next_run_at FROM scheduler_tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE`,
		taskID, ownerID,
	).Scan(&wasEnabled, &triggerRaw, &nextRun) != nil {
		return nil, false
	}
	now := time.Now().UTC()
	if enabled && !wasEnabled && nextRun.Valid && triggerRaw.Valid {
		var trigger *cron.TriggerSpec
		if json.Unmarshal([]byte(triggerRaw.String), &trigger) == nil {
			if next := nextRunAfterResume(trigger, nextRun.Time, now); next != nil {
				nextRun.Time = *next
			}
		}
	}
	if _, err := tx.Exec(
		`UPDATE scheduler_tasks SET enabled=$1, next_run_at=$2, updated_at=$3 WHERE id=$4`,
		enabled, nextRun, now, taskID,
	); err != nil {
		return nil, false
	}
	sum, ok := getTask(tx, ownerID, taskID)
	if !ok || tx.Commit() != nil {
		return nil, false
	}
	return sum, true
}

// maxListedTaskRuns bounds the run history of tasks that run every few minutes.
const maxListedTaskRuns = 100

// nullTimeText keeps milliseconds so clients can show how long short runs took.
func nullTimeText(t sql.NullTime) *string {
	if !t.Valid {
		return nil
	}
	v := t.Time.UTC().Format("2006-01-02T15:04:05.000Z07:00")
	return &v
}

func (p *PostgresStore) GetTaskRuns(ownerID, taskID string) ([]*Run, bool) {
	var exists string
	if p.db.QueryRow(`SELECT id FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`, taskID, ownerID).Scan(&exists) != nil {
		return nil, false
	}
	rows, err := p.db.Query(
		`SELECT id, task_id, script_id, COALESCE(deployment_id,''), status, progress, message, error, attempt, created_at, started_at, finished_at
		 FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC LIMIT $2`,
		taskID, maxListedTaskRuns,
	)
	if err != nil {
		return nil, false
	}
	defer rows.Close()
	out := make([]*Run, 0)
	for rows.Next() {
		var r Run
		var errText sql.NullString
		var createdAt time.Time
		var startedAt, finishedAt sql.NullTime
		if rows.Scan(&r.ID, &r.TaskID, &r.ScriptID, &r.DeploymentID, &r.Status, &r.Progress, &r.Message, &errText, &r.Attempt, &createdAt, &startedAt, &finishedAt) == nil {
			r.CreatedAt = createdAt.UTC().Format(time.RFC3339)
			r.StartedAt = nullTimeText(startedAt)
			r.FinishedAt = nullTimeText(finishedAt)
			if errText.Valid {
				r.Error = errText.String
			}
			out = append(out, &r)
		}
	}
	return out, true
}

func (p *PostgresStore) GetRun(ownerID, runID string) (*Run, bool) {
	var r Run
	var errText, depID, inputRaw sql.NullString
	var createdAt time.Time
	err := p.db.QueryRow(
		`SELECT r.id, r.task_id, r.script_id, r.deployment_id, r.input_snapshot::text, r.status, r.progress, r.message, r.error, r.attempt, r.created_at, r.recovery_state
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 WHERE r.id=$1 AND t.owner_id=$2`,
		runID, ownerID,
	).Scan(&r.ID, &r.TaskID, &r.ScriptID, &depID, &inputRaw, &r.Status, &r.Progress, &r.Message, &errText, &r.Attempt, &createdAt, &r.RecoveryState)
	if err != nil {
		return nil, false
	}
	r.CreatedAt = createdAt.UTC().Format(time.RFC3339)
	if depID.Valid {
		r.DeploymentID = depID.String
	}
	if errText.Valid {
		r.Error = errText.String
	}
	if inputRaw.Valid {
		_ = json.Unmarshal([]byte(inputRaw.String), &r.InputSnapshot)
	}
	return &r, true
}

func (p *PostgresStore) GetRunLogs(ownerID, runID string) ([]LogEntry, bool) {
	var exists string
	err := p.db.QueryRow(
		`SELECT r.id FROM scheduler_runs r JOIN scheduler_tasks t ON t.id=r.task_id WHERE r.id=$1 AND t.owner_id=$2`,
		runID, ownerID,
	).Scan(&exists)
	if err != nil {
		return nil, false
	}
	rows, err := p.db.Query(
		`SELECT id, run_id, level, message, created_at FROM scheduler_logs WHERE run_id=$1 ORDER BY id ASC LIMIT $2`,
		runID, maxLogsPerRun,
	)
	if err != nil {
		return []LogEntry{}, true
	}
	defer rows.Close()
	out := make([]LogEntry, 0)
	for rows.Next() {
		var e LogEntry
		var createdAt time.Time
		if rows.Scan(&e.ID, &e.RunID, &e.Level, &e.Message, &createdAt) == nil {
			e.CreatedAt = createdAt.UTC().Format(time.RFC3339)
			out = append(out, e)
		}
	}
	return out, true
}

func (p *PostgresStore) GetRunValidOutput(ownerID, runID string, now time.Time) (any, bool, bool) {
	var hasOutput bool
	var runOutputRaw sql.NullString
	var expiresAt sql.NullTime
	err := p.db.QueryRow(
		`SELECT COALESCE(r.has_output, FALSE), r.output::text, res.expires_at
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 LEFT JOIN scheduler_results res ON res.run_id = r.id
		 WHERE r.id=$1 AND t.owner_id=$2`,
		runID, ownerID,
	).Scan(&hasOutput, &runOutputRaw, &expiresAt)
	if err != nil {
		return nil, false, false
	}
	if expiresAt.Valid && !expiresAt.Time.After(now.UTC()) {
		return nil, true, true
	}
	if hasOutput && (!runOutputRaw.Valid || runOutputRaw.String == "") {
		return nil, true, true
	}
	if !runOutputRaw.Valid || runOutputRaw.String == "" {
		return nil, true, false
	}
	var out any
	if json.Unmarshal([]byte(runOutputRaw.String), &out) != nil {
		return runOutputRaw.String, true, false
	}
	return out, true, false
}

func (p *PostgresStore) loadValidResultTx(tx *sql.Tx, runID string, maxAgeSeconds int, now time.Time) (*ResultRecord, bool) {
	var rec ResultRecord
	var outRaw sql.NullString
	var storagePath sql.NullString
	err := tx.QueryRow(
		`SELECT id, owner_id, project_id, task_id, run_id, script_name, task_name,
		        COALESCE(deployment_id,''), COALESCE(input_hash,''), COALESCE(storage_path,''),
		        size_bytes, (SELECT r.output::text FROM scheduler_runs r WHERE r.id = scheduler_results.run_id), expires_at, created_at
		 FROM scheduler_results
		 WHERE run_id = $1`,
		runID,
	).Scan(
		&rec.ID, &rec.OwnerID, &rec.ProjectID, &rec.TaskID, &rec.RunID,
		&rec.ScriptName, &rec.TaskName, &rec.DeploymentID, &rec.InputHash,
		&storagePath, &rec.SizeBytes, &outRaw, &rec.ExpiresAt, &rec.CreatedAt,
	)
	if err != nil {
		return nil, false
	}
	if !rec.ExpiresAt.After(now) {
		return nil, false
	}
	if maxAgeSeconds > 0 && now.Sub(rec.CreatedAt) > time.Duration(maxAgeSeconds)*time.Second {
		return nil, false
	}
	rec.StoragePath = storagePath.String
	if outRaw.Valid && outRaw.String != "" {
		var parsed any
		if json.Unmarshal([]byte(outRaw.String), &parsed) == nil {
			rec.Output = parsed
		} else {
			rec.Output = outRaw.String
		}
	}
	return &rec, true
}

func (p *PostgresStore) Execute(in ExecuteInput) (*ExecuteResult, error) {
	return p.ExecuteAt(in, time.Now().UTC())
}

func (p *PostgresStore) ExecuteAt(in ExecuteInput, now time.Time) (*ExecuteResult, error) {
	now = now.UTC()
	if in.Input == nil {
		in.Input = map[string]any{}
	}
	if err := assertPayloadSize(in.Input, "input"); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidInput, err)
	}
	op := in.Operation
	if op == "" {
		op = "start"
	}
	if op != "start" && op != "last" && op != "lastOrStart" {
		return nil, fmt.Errorf("%w: operation không hợp lệ: %q", ErrInvalidInput, op)
	}
	normName, isAuto, err := normalizeTaskName(in.TaskName)
	if err != nil {
		return nil, err
	}
	if op == "last" && isAuto {
		return nil, fmt.Errorf("%w: không thể gọi last() khi không chỉ định taskName", ErrInvalidInput)
	}

	tx, err := p.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	script, err := p.findScriptTx(tx, in.OwnerID, in.ProjectID, in.ScriptName, in.DeploymentID)
	if err != nil {
		return nil, fmt.Errorf("%w: không tìm thấy Schedule %q", ErrNotFound, in.ScriptName)
	}
	if op != "last" && script.Manifest != nil && len(script.Manifest.Input) > 0 {
		if err := ValidateSchemaPayload(script.Manifest.Input, in.Input, "input"); err != nil {
			return nil, err
		}
	}

	taskName := normName
	if isAuto {
		taskName, err = p.allocateAutoNameTx(tx, in.OwnerID, in.ProjectID, in.ScriptName)
		if err != nil {
			return nil, err
		}
	}

	triggerType := "immediate"
	tz := "UTC"
	if in.Trigger != nil {
		if in.Trigger.Type != "" {
			triggerType = in.Trigger.Type
		}
		if in.Trigger.Timezone != "" {
			tz = in.Trigger.Timezone
		}
	}
	switch triggerType {
	case "immediate", "delay", "at", "interval", "cron":
	default:
		return nil, fmt.Errorf("%w: loại trigger không hợp lệ: %q", ErrInvalidInput, triggerType)
	}
	var nextRunAt sql.NullTime
	if in.Trigger != nil {
		if next := cron.ComputeNextRunAt(in.Trigger, now); next != nil {
			nextRunAt = sql.NullTime{Time: *next, Valid: true}
		} else if triggerType == "at" || triggerType == "cron" {
			return nil, fmt.Errorf("%w: cấu hình trigger %q không hợp lệ", ErrInvalidInput, triggerType)
		}
	}

	inputJSON, _ := json.Marshal(in.Input)
	inputHash := hashInput(in.Input)
	trigJSON, _ := json.Marshal(in.Trigger)
	autoDel := isAuto
	if in.AutoDelete != nil {
		autoDel = *in.AutoDelete
	}

	var taskID string
	var existingAutoDel, existingIsAuto bool
	var existingTrigger string
	var existingCreated, existingUpdated time.Time
	err = tx.QueryRow(
		`SELECT id, auto_delete, is_auto_named, trigger_type, created_at, updated_at
		 FROM scheduler_tasks
		 WHERE owner_id=$1 AND project_id=$2 AND script_name=$3 AND task_name=$4
		 FOR UPDATE`,
		in.OwnerID, in.ProjectID, in.ScriptName, taskName,
	).Scan(&taskID, &existingAutoDel, &existingIsAuto, &existingTrigger, &existingCreated, &existingUpdated)

	taskExisted := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	if op == "last" {
		if !taskExisted {
			return nil, fmt.Errorf("%w: không tìm thấy task %q cho Schedule %q", ErrNotFound, taskName, in.ScriptName)
		}
		var latestID, latestDep, latestStatus, latestMsg string
		var latestErr sql.NullString
		var latestProg int
		if qErr := tx.QueryRow(
			`SELECT id, COALESCE(deployment_id,''), status, progress, message, error
			 FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC LIMIT 1`,
			taskID,
		).Scan(&latestID, &latestDep, &latestStatus, &latestProg, &latestMsg, &latestErr); qErr != nil {
			return nil, fmt.Errorf("%w: task %q chưa có lượt chạy nào", ErrNotFound, taskName)
		}
		if latestDep != "" && in.DeploymentID != "" && latestDep != script.DeploymentID {
			return nil, fmt.Errorf("%w: kết quả cũ thuộc deployment khác", ErrNotFound)
		}
		if latestStatus != string(StatusCompleted) {
			return nil, fmt.Errorf("%w: không có kết quả hợp lệ hoặc kết quả đã hết hạn", ErrNotFound)
		}
		rec, ok := p.loadValidResultTx(tx, latestID, in.MaxAgeSeconds, now)
		if !ok {
			return nil, fmt.Errorf("%w: không có kết quả hợp lệ hoặc kết quả đã hết hạn", ErrNotFound)
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		exp := rec.ExpiresAt.UTC().Format(time.RFC3339)
		return &ExecuteResult{
			TaskID:          taskID,
			RunID:           latestID,
			ProjectID:       in.ProjectID,
			ScriptName:      in.ScriptName,
			TaskName:        taskName,
			DeploymentID:    latestDep,
			Operation:       op,
			AutoDelete:      existingAutoDel,
			IsAutoNamed:     existingIsAuto,
			Reused:          true,
			Cached:          true,
			Status:          RunStatus(latestStatus),
			Progress:        latestProg,
			Message:         latestMsg,
			Error:           latestErr.String,
			Output:          rec.Output,
			ResultExpiresAt: &exp,
			StoragePath:     rec.StoragePath,
			CreatedAt:       existingCreated.UTC().Format(time.RFC3339),
			UpdatedAt:       existingUpdated.UTC().Format(time.RFC3339),
		}, nil
	}

	if op == "lastOrStart" && taskExisted {
		var latestID, latestDep, latestHash, latestStatus, latestMsg string
		var latestErr sql.NullString
		var latestProg int
		if qErr := tx.QueryRow(
			`SELECT id, COALESCE(deployment_id,''), COALESCE(input_hash,''), status, progress, message, error
			 FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC LIMIT 1`,
			taskID,
		).Scan(&latestID, &latestDep, &latestHash, &latestStatus, &latestProg, &latestMsg, &latestErr); qErr == nil {
			if latestDep == script.DeploymentID && latestHash == inputHash {
				if latestStatus == string(StatusQueued) || latestStatus == string(StatusRunning) {
					if err := tx.Commit(); err != nil {
						return nil, err
					}
					return &ExecuteResult{
						TaskID:       taskID,
						RunID:        latestID,
						ProjectID:    in.ProjectID,
						ScriptName:   in.ScriptName,
						TaskName:     taskName,
						DeploymentID: latestDep,
						Operation:    op,
						AutoDelete:   existingAutoDel,
						IsAutoNamed:  existingIsAuto,
						Reused:       true,
						Cached:       false,
						Status:       RunStatus(latestStatus),
						Progress:     latestProg,
						Message:      latestMsg,
						Error:        latestErr.String,
						CreatedAt:    existingCreated.UTC().Format(time.RFC3339),
						UpdatedAt:    existingUpdated.UTC().Format(time.RFC3339),
					}, nil
				}
				if latestStatus == string(StatusCompleted) {
					if rec, ok := p.loadValidResultTx(tx, latestID, in.MaxAgeSeconds, now); ok {
						if err := tx.Commit(); err != nil {
							return nil, err
						}
						exp := rec.ExpiresAt.UTC().Format(time.RFC3339)
						return &ExecuteResult{
							TaskID:          taskID,
							RunID:           latestID,
							ProjectID:       in.ProjectID,
							ScriptName:      in.ScriptName,
							TaskName:        taskName,
							DeploymentID:    latestDep,
							Operation:       op,
							AutoDelete:      existingAutoDel,
							IsAutoNamed:     existingIsAuto,
							Reused:          true,
							Cached:          true,
							Status:          RunStatus(latestStatus),
							Progress:        latestProg,
							Message:         latestMsg,
							Error:           latestErr.String,
							Output:          rec.Output,
							ResultExpiresAt: &exp,
							StoragePath:     rec.StoragePath,
							CreatedAt:       existingCreated.UTC().Format(time.RFC3339),
							UpdatedAt:       existingUpdated.UTC().Format(time.RFC3339),
						}, nil
					}
				}
			}
		}

		// Expired, failed, cancelled, timeout, or input/deployment changed -> enqueue new run.
		if in.AutoDelete != nil {
			existingAutoDel = *in.AutoDelete
		}
		_, err = tx.Exec(
			`UPDATE scheduler_tasks
			 SET deployment_id=$1, input=$2, input_hash=$3, auto_delete=$4, updated_at=$5
			 WHERE id=$6`,
			script.DeploymentID, string(inputJSON), inputHash, existingAutoDel, now, taskID,
		)
		if err != nil {
			return nil, err
		}
		runID := newID("run")
		_, err = tx.Exec(
			`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
			 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,$7)`,
			runID, taskID, script.ID, script.DeploymentID, string(inputJSON), inputHash, now,
		)
		if err != nil {
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return &ExecuteResult{
			TaskID:       taskID,
			RunID:        runID,
			ProjectID:    in.ProjectID,
			ScriptName:   in.ScriptName,
			TaskName:     taskName,
			DeploymentID: script.DeploymentID,
			Operation:    op,
			AutoDelete:   existingAutoDel,
			IsAutoNamed:  existingIsAuto,
			Status:       StatusQueued,
			CreatedAt:    existingCreated.UTC().Format(time.RFC3339),
			UpdatedAt:    now.Format(time.RFC3339),
		}, nil
	}

	var runID string
	if !taskExisted {
		if err := checkTaskLimitsTx(tx, script, in.OwnerID, in.ProjectID, in.ScriptName, taskName); err != nil {
			return nil, err
		}
		taskID = newID("tsk")
		const insertTask = `INSERT INTO scheduler_tasks
			 (id, owner_id, project_id, script_name, task_name, deployment_id, input, input_hash, auto_delete, is_auto_named, trigger_type, trigger_config, timezone, enabled, next_run_at, created_at, updated_at)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,$14,$15,$15)`
		args := []any{
			taskID, in.OwnerID, in.ProjectID, in.ScriptName, taskName, script.DeploymentID,
			string(inputJSON), inputHash, autoDel, isAuto, triggerType, string(trigJSON), tz, nextRunAt, now,
		}
		if triggerType == "immediate" {
			// The task and its first run go in one statement to save a round trip.
			runID = newID("run")
			_, err = tx.Exec(
				`WITH new_task AS (`+insertTask+`)
				 INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
				 VALUES ($16,$1,$17,$6,$7,$8,'QUEUED',0,'Đang chờ thực thi',1,$15)`,
				append(args, runID, script.ID)...,
			)
		} else {
			_, err = tx.Exec(insertTask, args...)
		}
		if err != nil {
			return nil, err
		}
		existingCreated = now
		existingAutoDel = autoDel
		existingIsAuto = isAuto
	} else {
		// op == "start" on existing task
		if in.AutoDelete != nil {
			existingAutoDel = *in.AutoDelete
		}
		if in.Trigger != nil {
			existingTrigger = triggerType
			_, err = tx.Exec(
				`UPDATE scheduler_tasks
				 SET deployment_id=$1, input=$2, input_hash=$3, auto_delete=$4,
				     trigger_type=$5, trigger_config=$6, timezone=$7, next_run_at=$8, updated_at=$9
				 WHERE id=$10`,
				script.DeploymentID, string(inputJSON), inputHash, existingAutoDel,
				triggerType, string(trigJSON), tz, nextRunAt, now, taskID,
			)
		} else {
			triggerType = existingTrigger
			_, err = tx.Exec(
				`UPDATE scheduler_tasks
				 SET deployment_id=$1, input=$2, input_hash=$3, auto_delete=$4, updated_at=$5
				 WHERE id=$6`,
				script.DeploymentID, string(inputJSON), inputHash, existingAutoDel, now, taskID,
			)
		}
		if err != nil {
			return nil, err
		}
	}

	if triggerType == "immediate" && runID == "" {
		runID = newID("run")
		_, err = tx.Exec(
			`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
			 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,$7)`,
			runID, taskID, script.ID, script.DeploymentID, string(inputJSON), inputHash, now,
		)
		if err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &ExecuteResult{
		TaskID:       taskID,
		RunID:        runID,
		ProjectID:    in.ProjectID,
		ScriptName:   in.ScriptName,
		TaskName:     taskName,
		DeploymentID: script.DeploymentID,
		Operation:    op,
		AutoDelete:   existingAutoDel,
		IsAutoNamed:  existingIsAuto,
		Status:       StatusQueued,
		CreatedAt:    existingCreated.UTC().Format(time.RFC3339),
		UpdatedAt:    now.Format(time.RFC3339),
	}, nil
}

func (p *PostgresStore) AppendLog(runID, level, message string) {
	if len(message) > 4096 {
		message = message[:4096]
	}
	_, _ = p.db.Exec(
		`INSERT INTO scheduler_logs (run_id, level, message, created_at) VALUES ($1,$2,$3,NOW())`,
		runID, level, message,
	)
}

// EnqueueDueTasks mirrors MemoryStore.EnqueueDueTasks. Due rows are read completely before the
// first write: a transaction has one connection, which refuses commands while rows are open.
func (p *PostgresStore) EnqueueDueTasks(now time.Time) int {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	// Handle CANCELLING runs whose worker died (never retry user cancellations).
	_, _ = tx.Exec(
		`UPDATE scheduler_runs
		 SET status = 'CANCELLED', worker_id = NULL, lease_token = '', lease_expires_at = NULL,
		     heartbeat_at = NULL, finished_at = $1,
		     message = 'Đã hủy (worker mất kết nối trong khi hủy)'
		 WHERE status = 'CANCELLING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1`,
		now,
	)

	rows, err := tx.Query(
		`SELECT t.id, t.deployment_id, t.script_name, t.input::text, t.input_hash, t.trigger_type, t.trigger_config::text
		 FROM scheduler_tasks t
		 WHERE t.enabled = TRUE AND t.next_run_at IS NOT NULL AND t.next_run_at <= $1
		   AND NOT EXISTS (
		     SELECT 1 FROM scheduler_runs r
		     WHERE r.task_id = t.id AND r.status IN ('QUEUED', 'RUNNING', 'CANCELLING')
		   )
		 ORDER BY t.next_run_at ASC
		 FOR UPDATE OF t SKIP LOCKED
		 LIMIT 50`,
		now,
	)
	if err != nil {
		log.Printf("[postgres] could not read due tasks: %v", err)
		return 0
	}
	type dueTask struct {
		id, deploymentID, scriptName, input, inputHash, triggerType string
		trigger                                                     sql.NullString
	}
	due := make([]dueTask, 0)
	for rows.Next() {
		var t dueTask
		if err := rows.Scan(&t.id, &t.deploymentID, &t.scriptName, &t.input, &t.inputHash, &t.triggerType, &t.trigger); err != nil {
			log.Printf("[postgres] could not read a due task: %v", err)
			continue
		}
		due = append(due, t)
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		log.Printf("[postgres] could not read due tasks: %v", err)
		return 0
	}

	enqueued := 0
	for _, t := range due {
		// The savepoint keeps one failing task from undoing the others.
		if _, err := tx.Exec(`SAVEPOINT due_task`); err != nil {
			log.Printf("[postgres] could not enqueue due tasks: %v", err)
			return 0
		}
		if err := enqueueDueTaskTx(tx, t.id, t.deploymentID, t.scriptName, t.input, t.inputHash, t.triggerType, t.trigger, now); err != nil {
			log.Printf("[postgres] could not enqueue due task %s: %v", t.id, err)
			if _, err := tx.Exec(`ROLLBACK TO SAVEPOINT due_task`); err != nil {
				return 0
			}
			continue
		}
		enqueued++
	}
	if err := tx.Commit(); err != nil {
		log.Printf("[postgres] could not enqueue due tasks: %v", err)
		return 0
	}
	return enqueued
}

// enqueueDueTaskTx queues one run and moves the task to its next due time.
func enqueueDueTaskTx(tx *sql.Tx, taskID, deploymentID, scriptName, input, inputHash, triggerType string, trigger sql.NullString, now time.Time) error {
	var scriptID string
	if err := tx.QueryRow(`SELECT id FROM scheduler_scripts WHERE deployment_id=$1 AND name=$2`, deploymentID, scriptName).Scan(&scriptID); err != nil {
		return fmt.Errorf("find script: %w", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,$7)`,
		newID("run"), taskID, scriptID, deploymentID, input, inputHash, now,
	); err != nil {
		return fmt.Errorf("insert run: %w", err)
	}
	var nextRun sql.NullTime
	if isPeriodicTrigger(triggerType) && trigger.Valid {
		var spec cron.TriggerSpec
		if err := json.Unmarshal([]byte(trigger.String), &spec); err != nil {
			return fmt.Errorf("read trigger: %w", err)
		}
		if next := cron.ComputeNextRunAt(&spec, now); next != nil {
			nextRun = sql.NullTime{Time: *next, Valid: true}
		}
	}
	if _, err := tx.Exec(`UPDATE scheduler_tasks SET next_run_at=$1, updated_at=$2 WHERE id=$3`, nextRun, now, taskID); err != nil {
		return fmt.Errorf("advance task: %w", err)
	}
	return nil
}

func (p *PostgresStore) ClaimNextQueuedRun(workerID string, lease time.Duration) *ClaimedJob {
	return p.ClaimNextQueuedRunAt(workerID, lease, time.Now().UTC())
}

func (p *PostgresStore) ClaimNextQueuedRunAt(workerID string, lease time.Duration, now time.Time) *ClaimedJob {
	now = now.UTC()
	limits := p.GetLimits()
	tx, err := p.db.Begin()
	if err != nil {
		return nil
	}
	defer func() { _ = tx.Rollback() }()

	// Fairly order candidates by owner's active running count ASC, then FIFO created_at ASC.
	// Inspect a bounded batch with SKIP LOCKED so blocked runs never starve eligible ones.
	// The running counts come along, so checking the limits needs no further round trips.
	rows, err := tx.Query(
		`SELECT r.id, r.task_id, r.script_id, COALESCE(r.deployment_id,''),
		        COALESCE(r.parent_run_id,''), COALESCE(r.root_run_id,''), r.depth,
		        COALESCE(r.child_key,''), r.child_concurrency,
		        COALESCE(r.wait_mode,''), COALESCE(r.wait_target_id,''),
		        COALESCE(r.recovery_policy,'restart'), COALESCE(r.execution_target,'server'),
		        COALESCE(r.idempotency_key,''), COALESCE(r.checkpoint,''),
		        r.attempt, r.input_snapshot::text,
		        s.manifest,
		        (SELECT COUNT(*) FROM scheduler_runs x JOIN scheduler_tasks xt ON xt.id = x.task_id
		          WHERE xt.owner_id = t.owner_id AND x.status = 'RUNNING'),
		        (SELECT COUNT(*) FROM scheduler_runs x WHERE x.parent_run_id = r.parent_run_id AND x.status = 'RUNNING'),
		        (SELECT COUNT(*) FROM scheduler_runs x WHERE x.script_id = r.script_id AND x.status = 'RUNNING'),
		        (SELECT COUNT(*) FROM scheduler_runs x JOIN scheduler_scripts xs ON xs.id = x.script_id
		          WHERE x.status = 'RUNNING' AND COALESCE(xs.manifest->'execution'->>'workload','') = 'cpu')
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 JOIN scheduler_scripts s ON s.id = r.script_id
		 WHERE r.status = 'QUEUED' AND t.enabled = TRUE
		 ORDER BY (
		   SELECT COUNT(*) FROM scheduler_runs rr
		   JOIN scheduler_tasks tt ON tt.id = rr.task_id
		   WHERE tt.owner_id = t.owner_id AND rr.status = 'RUNNING'
		 ) ASC, r.created_at ASC
		 FOR UPDATE OF r SKIP LOCKED
		 LIMIT 25`,
	)
	if err != nil {
		return nil
	}
	type candidate struct {
		run         Run
		inputRaw    string
		manifestRaw sql.NullString
		// Runs going on now for the same owner, parent and script, and of CPU-heavy scripts.
		userRunning, childRunning, scriptRunning, cpuRunning int
	}
	cands := make([]candidate, 0, 8)
	for rows.Next() {
		var c candidate
		if rows.Scan(
			&c.run.ID, &c.run.TaskID, &c.run.ScriptID, &c.run.DeploymentID,
			&c.run.ParentRunID, &c.run.RootRunID, &c.run.Depth,
			&c.run.ChildKey, &c.run.ChildConcurrency,
			&c.run.WaitMode, &c.run.WaitTargetID,
			&c.run.RecoveryPolicy, &c.run.ExecutionTarget,
			&c.run.IdempotencyKey, &c.run.Checkpoint,
			&c.run.Attempt, &c.inputRaw,
			&c.manifestRaw,
			&c.userRunning, &c.childRunning, &c.scriptRunning, &c.cpuRunning,
		) == nil {
			cands = append(cands, c)
		}
	}
	_ = rows.Close()

	var picked *candidate
	for i := range cands {
		c := &cands[i]
		// 1. Per-user concurrency cap
		if limits.MaxUserConcurrency > 0 && c.userRunning >= limits.MaxUserConcurrency {
			continue
		}
		// 2. Per-parent child concurrency cap
		if c.run.ParentRunID != "" {
			parentLimit := c.run.ChildConcurrency
			if parentLimit <= 0 || (limits.MaxChildConcurrency > 0 && parentLimit > limits.MaxChildConcurrency) {
				parentLimit = limits.MaxChildConcurrency
			}
			if parentLimit > 0 && c.childRunning >= parentLimit {
				continue
			}
		}
		// 3. Per-script maxConcurrent & CPU-heavy cap from manifest
		maxConcurrent := 2
		workload := ""
		if c.manifestRaw.Valid && c.manifestRaw.String != "" {
			var m ScriptManifest
			if json.Unmarshal([]byte(c.manifestRaw.String), &m) == nil && m.Execution != nil {
				if m.Execution.MaxConcurrent > 0 {
					maxConcurrent = m.Execution.MaxConcurrent
				}
				workload = m.Execution.Workload
			}
		}
		if c.scriptRunning >= maxConcurrent {
			continue
		}
		if workload == "cpu" && limits.MaxCPUHeavyTasks > 0 && c.cpuRunning >= limits.MaxCPUHeavyTasks {
			continue
		}
		picked = c
		break
	}
	if picked == nil {
		return nil
	}

	exp := now.Add(lease)
	leaseToken := newLeaseToken()
	var task Task
	scr, err := scanScript(prefixScanner{
		row: tx.QueryRow(
			`UPDATE scheduler_runs r
			 SET status = 'RUNNING', worker_id = $1, lease_token = $2, started_at = $3, heartbeat_at = $3, lease_expires_at = $4
			 FROM scheduler_tasks t, scheduler_scripts s
			 WHERE r.id = $5 AND r.status = 'QUEUED' AND t.id = r.task_id AND s.id = r.script_id
			 RETURNING t.id, t.owner_id, t.project_id, t.script_name, t.task_name, t.deployment_id, t.trigger_type, t.auto_delete,
			           s.id, s.deployment_id, s.name, s.source, s.manifest, s.shared_modules, s.server_modules, s.created_at`,
			workerID, leaseToken, now, exp, picked.run.ID,
		),
		prefix: []any{&task.ID, &task.OwnerID, &task.ProjectID, &task.ScriptName, &task.TaskName, &task.DeploymentID, &task.TriggerType, &task.AutoDelete},
	})
	if err != nil {
		return nil
	}
	if err := tx.Commit(); err != nil {
		return nil
	}
	var snap map[string]any
	_ = json.Unmarshal([]byte(picked.inputRaw), &snap)
	started := now.Format(time.RFC3339)
	picked.run.InputSnapshot = snap
	picked.run.Status = StatusRunning
	picked.run.WorkerID = workerID
	picked.run.LeaseToken = leaseToken
	picked.run.StartedAt = &started
	picked.run.HeartbeatAt = &now
	picked.run.LeaseExpiresAt = &exp
	if picked.run.DeploymentID == "" {
		picked.run.DeploymentID = task.DeploymentID
	}
	return &ClaimedJob{
		Run:    &picked.run,
		Task:   &task,
		Script: scr,
	}
}

func (p *PostgresStore) RenewLease(runID, workerID string, lease time.Duration, now time.Time) bool {
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET heartbeat_at=$1, lease_expires_at=$2
		 WHERE id=$3 AND worker_id=$4 AND status IN ('RUNNING','CANCELLING')`,
		now.UTC(), now.UTC().Add(lease), runID, workerID,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) IsRunCancelling(runID string) bool {
	var status string
	if p.db.QueryRow(`SELECT status FROM scheduler_runs WHERE id=$1`, runID).Scan(&status) != nil {
		return true
	}
	return status == string(StatusCancelling) || status == string(StatusCancelled)
}

func (p *PostgresStore) UpdateRunProgress(runID, workerID string, progress int, message string) bool {
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET progress=$1, message=$2 WHERE id=$3 AND worker_id=$4 AND status='RUNNING'`,
		progress, message, runID, workerID,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) UpdateRunCheckpoint(runID, workerID string, checkpoint string) bool {
	if len(checkpoint) > maxCheckpointBytes {
		return false
	}
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET checkpoint=$1 WHERE id=$2 AND worker_id=$3 AND status='RUNNING'`,
		checkpoint, runID, workerID,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) completeRunInternal(runID, workerID, leaseToken string, checkWorker, strictToken bool, output any, now time.Time) (*ResultRecord, error) {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var taskID, scriptID, depID, inputHash, status, dbWorker, dbToken string
	var ownerID, projectID, scriptName, taskName, triggerType string
	var autoDelete bool
	var manifestRaw sql.NullString
	err = tx.QueryRow(
		`SELECT r.task_id, r.script_id, COALESCE(r.deployment_id,''), COALESCE(r.input_hash,''),
		        r.status, COALESCE(r.worker_id,''), COALESCE(r.lease_token,''),
		        t.owner_id, t.project_id, t.script_name, t.task_name, t.auto_delete, t.trigger_type,
		        s.manifest
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 JOIN scheduler_scripts s ON s.id = r.script_id
		 WHERE r.id=$1 FOR UPDATE OF r`,
		runID,
	).Scan(&taskID, &scriptID, &depID, &inputHash, &status, &dbWorker, &dbToken,
		&ownerID, &projectID, &scriptName, &taskName, &autoDelete, &triggerType, &manifestRaw)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if checkWorker {
		if dbWorker != workerID || (status != string(StatusRunning) && status != string(StatusCancelling)) {
			return nil, ErrConflict
		}
		if strictToken && (leaseToken == "" || dbToken != leaseToken) {
			return nil, ErrConflict
		}
	}

	var script *Script
	if manifestRaw.Valid && manifestRaw.String != "" {
		var m ScriptManifest
		if json.Unmarshal([]byte(manifestRaw.String), &m) == nil {
			script = &Script{ID: scriptID, Manifest: &m}
		}
	}

	var saved *ResultRecord
	var outJSONArg any
	var saveResult string
	var resultArgs []any
	if output != nil && resultStorageEnabledForScript(script) {
		encoded, err := json.Marshal(output)
		if err != nil {
			return nil, fmt.Errorf("không thể serialize kết quả: %w", err)
		}
		sizeBytes := int64(len(encoded))

		// Create or lock the owner's storage usage row and read its latest numbers.
		var usedBytes, quotaBytes, prevBytes int64
		if err := tx.QueryRow(
			`INSERT INTO scheduler_storage_usage (owner_id, used_bytes, quota_bytes, updated_at)
			 VALUES ($1, 0, $2, $3)
			 ON CONFLICT (owner_id) DO UPDATE SET updated_at = EXCLUDED.updated_at
			 RETURNING used_bytes, quota_bytes,
			           COALESCE((SELECT size_bytes FROM scheduler_results WHERE run_id = $4), 0)`,
			ownerID, p.quotaBytes, now, runID,
		).Scan(&usedBytes, &quotaBytes, &prevBytes); err != nil {
			return nil, err
		}
		delta := sizeBytes - prevBytes
		if quotaBytes <= 0 {
			quotaBytes = p.quotaBytes
		}
		if usedBytes+delta > quotaBytes {
			return nil, fmt.Errorf("%w: đã dùng %d/%d bytes, cần thêm %d bytes", ErrQuotaExceeded, usedBytes, quotaBytes, delta)
		}

		retention := retentionDurationForScript(script)
		expiresAt := now.Add(retention)
		storagePath := fmt.Sprintf("scheduler-results/%s/%s/%s.json", ownerID, projectID, runID)
		resID := newID("res")
		saveResult = `saved_result AS (
			INSERT INTO scheduler_results
			  (id, owner_id, project_id, task_id, run_id, script_name, task_name, deployment_id, input_hash, storage_path, size_bytes, expires_at, created_at)
			VALUES ($7,$8,$9,$3,$5,$10,$11,$12,$13,$14,$15,$16,$2)
			ON CONFLICT (run_id) DO UPDATE SET
			  size_bytes = EXCLUDED.size_bytes,
			  expires_at = EXCLUDED.expires_at,
			  created_at = EXCLUDED.created_at
		), saved_usage AS (
			UPDATE scheduler_storage_usage SET used_bytes = GREATEST(0, used_bytes + $17), updated_at = $2 WHERE owner_id = $8
		), `
		resultArgs = []any{
			resID, ownerID, projectID, scriptName, taskName, depID, inputHash,
			storagePath, sizeBytes, expiresAt, delta,
		}
		outJSONArg = string(encoded)
		saved = &ResultRecord{
			ID:           resID,
			OwnerID:      ownerID,
			ProjectID:    projectID,
			TaskID:       taskID,
			RunID:        runID,
			ScriptName:   scriptName,
			TaskName:     taskName,
			DeploymentID: depID,
			InputHash:    inputHash,
			StoragePath:  storagePath,
			SizeBytes:    sizeBytes,
			Output:       output,
			ExpiresAt:    expiresAt,
			CreatedAt:    now,
		}
	}

	var deleteAfter sql.NullTime
	if autoDelete && !isPeriodicTrigger(triggerType) {
		deleteAfter = sql.NullTime{Time: now.Add(DefaultTempTaskTTL), Valid: true}
	}
	// Everything is written in one statement to save round trips.
	if _, err := tx.Exec(
		`WITH `+saveResult+`touched_task AS (
			UPDATE scheduler_tasks SET updated_at = $2, delete_after_at = COALESCE($4, delete_after_at) WHERE id = $3
		 )
		 UPDATE scheduler_runs
		 SET status='COMPLETED', progress=100, message='Hoàn tất', output=$1, has_output=$6,
		     finished_at=$2, lease_expires_at=NULL, heartbeat_at=NULL, lease_token=''
		 WHERE id=$5`,
		append([]any{outJSONArg, now, taskID, deleteAfter, runID, saved != nil}, resultArgs...)...,
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return saved, nil
}

func (p *PostgresStore) CompleteRun(runID string, output any, now time.Time) (*ResultRecord, error) {
	return p.completeRunInternal(runID, "", "", false, false, output, now)
}

func (p *PostgresStore) CompleteRunByWorker(runID, workerID string, output any, now time.Time) (*ResultRecord, error) {
	return p.completeRunInternal(runID, workerID, "", true, false, output, now)
}

func (p *PostgresStore) FailRun(runID string, status RunStatus, errMsg string, now time.Time) error {
	_, err := p.db.Exec(
		`UPDATE scheduler_runs SET status=$1, error=$2, message=$2, finished_at=$3, lease_expires_at=NULL WHERE id=$4`,
		string(status), errMsg, now.UTC(), runID,
	)
	return err
}

func (p *PostgresStore) FailRunByWorker(runID, workerID string, status RunStatus, errMsg string, now time.Time) error {
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET status=$1, error=$2, message=$2, finished_at=$3, lease_expires_at=NULL, lease_token=''
		 WHERE id=$4 AND worker_id=$5 AND status IN ('RUNNING','CANCELLING')`,
		string(status), errMsg, now.UTC(), runID, workerID,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}

func (p *PostgresStore) RecoverExpiredLeases(now time.Time) int {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	// Handle CANCELLING runs whose worker died (never retry user cancellations).
	_, _ = tx.Exec(
		`UPDATE scheduler_runs
		 SET status = 'CANCELLED', worker_id = NULL, lease_token = '', lease_expires_at = NULL,
		     heartbeat_at = NULL, finished_at = $1,
		     message = 'Đã hủy (worker mất kết nối trong khi hủy)'
		 WHERE status = 'CANCELLING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= $1`,
		now,
	)

	rows, err := tx.Query(
		`SELECT r.id, r.attempt, COALESCE(r.recovery_policy,'restart'), COALESCE(r.checkpoint,''), s.manifest
		 FROM scheduler_runs r
		 JOIN scheduler_scripts s ON s.id = r.script_id
		 WHERE r.status = 'RUNNING' AND r.lease_expires_at IS NOT NULL AND r.lease_expires_at <= $1
		 FOR UPDATE OF r SKIP LOCKED
		 LIMIT 100`,
		now,
	)
	if err != nil {
		return 0
	}
	type expiredRow struct {
		id, policy, checkpoint string
		attempt                int
		manifestRaw            sql.NullString
	}
	items := make([]expiredRow, 0)
	for rows.Next() {
		var it expiredRow
		if rows.Scan(&it.id, &it.attempt, &it.policy, &it.checkpoint, &it.manifestRaw) == nil {
			items = append(items, it)
		}
	}
	_ = rows.Close()

	recovered := 0
	for _, it := range items {
		r := &Run{
			ID:             it.id,
			Status:         StatusRunning,
			Attempt:        it.attempt,
			RecoveryPolicy: it.policy,
			Checkpoint:     it.checkpoint,
		}
		var execCfg *ExecutionConfig
		if it.manifestRaw.Valid && it.manifestRaw.String != "" {
			var m ScriptManifest
			if json.Unmarshal([]byte(it.manifestRaw.String), &m) == nil {
				execCfg = m.Execution
			}
		}
		applyRecoveryPolicy(r, execCfg, "Worker mất kết nối", now)
		var retryAt any
		if r.RetryAt != nil {
			retryAt = *r.RetryAt
		}
		var finAt any
		if r.FinishedAt != nil {
			if t, err := time.Parse(time.RFC3339, *r.FinishedAt); err == nil {
				finAt = t
			}
		}
		_, err := tx.Exec(
			`UPDATE scheduler_runs
			 SET status = $1, attempt = $2, worker_id = NULL, lease_token = '', lease_expires_at = NULL,
			     heartbeat_at = NULL, retry_at = $3, finished_at = $4, message = $5, error = $6,
			     wait_reason = $7, recovery_state = $8
			 WHERE id = $9 AND status = 'RUNNING'`,
			string(r.Status), r.Attempt, retryAt, finAt, r.Message, nullIfEmpty(r.Error),
			r.WaitReason, r.RecoveryState, r.ID,
		)
		if err == nil {
			recovered++
		}
	}
	if err := tx.Commit(); err != nil {
		return 0
	}
	return recovered
}

func (p *PostgresStore) CleanupExpiredResults(now time.Time) int {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	// Bounded batch delete to avoid long table locks and reconcile runs + storage quota atomically.
	rows, err := tx.Query(
		`WITH expired AS (
		   SELECT run_id FROM scheduler_results WHERE expires_at <= $1 LIMIT 500
		 ),
		 deleted AS (
		   DELETE FROM scheduler_results res
		   USING expired e
		   WHERE res.run_id = e.run_id
		   RETURNING res.run_id, res.owner_id, res.size_bytes
		 )
		 SELECT run_id, owner_id, size_bytes FROM deleted`,
		now,
	)
	if err != nil {
		return 0
	}
	ownerFreed := make(map[string]int64)
	removed := 0
	runIDs := make([]string, 0)
	for rows.Next() {
		var runID, ownerID string
		var sizeBytes int64
		if rows.Scan(&runID, &ownerID, &sizeBytes) == nil {
			runIDs = append(runIDs, runID)
			ownerFreed[ownerID] += sizeBytes
			removed++
		}
	}
	_ = rows.Close()
	if removed == 0 {
		return 0
	}
	for _, runID := range runIDs {
		_, _ = tx.Exec(`UPDATE scheduler_runs SET output = NULL WHERE id = $1`, runID)
	}
	for ownerID, bytes := range ownerFreed {
		if bytes > 0 {
			_, _ = tx.Exec(
				`UPDATE scheduler_storage_usage
				 SET used_bytes = GREATEST(0, used_bytes - $1), updated_at = $2
				 WHERE owner_id = $3`,
				bytes, now, ownerID,
			)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0
	}
	return removed
}

func (p *PostgresStore) CleanupExpiredAutoDeleteTasks(now time.Time) int {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.Query(
		`SELECT id, owner_id FROM scheduler_tasks
		 WHERE auto_delete = TRUE
		   AND trigger_type NOT IN ('interval', 'cron')
		   AND delete_after_at IS NOT NULL
		   AND delete_after_at <= $1
		 LIMIT 200`,
		now,
	)
	if err != nil {
		return 0
	}
	type deadTask struct{ id, ownerID string }
	tasks := make([]deadTask, 0)
	for rows.Next() {
		var t deadTask
		if rows.Scan(&t.id, &t.ownerID) == nil {
			tasks = append(tasks, t)
		}
	}
	_ = rows.Close()
	if len(tasks) == 0 {
		return 0
	}
	ownerFreed := make(map[string]int64)
	removed := 0
	for _, t := range tasks {
		var freed int64
		_ = tx.QueryRow(`SELECT COALESCE(SUM(size_bytes),0) FROM scheduler_results WHERE task_id = $1`, t.id).Scan(&freed)
		if res, err := tx.Exec(`DELETE FROM scheduler_tasks WHERE id = $1`, t.id); err == nil {
			if n, _ := res.RowsAffected(); n > 0 {
				removed++
				ownerFreed[t.ownerID] += freed
			}
		}
	}
	for ownerID, bytes := range ownerFreed {
		if bytes > 0 {
			_, _ = tx.Exec(
				`UPDATE scheduler_storage_usage
				 SET used_bytes = GREATEST(0, used_bytes - $1), updated_at = $2
				 WHERE owner_id = $3`,
				bytes, now, ownerID,
			)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0
	}
	return removed
}
