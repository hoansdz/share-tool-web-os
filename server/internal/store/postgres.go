package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

// PostgresStore persists scheduler state in PostgreSQL / Supabase using database/sql.
// Callers must register a PostgreSQL driver (for example github.com/jackc/pgx/v5/stdlib
// with driver name "pgx" or github.com/lib/pq with driver name "postgres").
type PostgresStore struct {
	db         *sql.DB
	quotaBytes int64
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
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("không thể kết nối PostgreSQL: %w", err)
	}
	return &PostgresStore{
		db:         db,
		quotaBytes: DefaultQuotaBytes,
	}, nil
}

// Close closes the underlying database pool.
func (p *PostgresStore) Close() error {
	return p.db.Close()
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
	tx, err := p.db.Begin()
	if err != nil {
		return nil, nil
	}
	defer func() { _ = tx.Rollback() }()

	var maxVer int
	_ = tx.QueryRow(
		`SELECT COALESCE(MAX(version), 0) FROM scheduler_deployments WHERE owner_id = $1 AND project_id = $2`,
		in.OwnerID, in.ProjectID,
	).Scan(&maxVer)

	compilerVer := in.CompilerVersion
	if compilerVer == "" {
		compilerVer = "0.0.34"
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
	_, _ = tx.Exec(
		`UPDATE scheduler_deployments SET status = 'INACTIVE' WHERE owner_id = $1 AND project_id = $2 AND status = 'ACTIVE'`,
		in.OwnerID, in.ProjectID,
	)
	_, err = tx.Exec(
		`INSERT INTO scheduler_deployments (id, project_id, owner_id, version, source_hash, compiler_version, sdk_version, status, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		dep.ID, dep.ProjectID, dep.OwnerID, dep.Version, dep.SourceHash, dep.CompilerVersion, dep.SDKVersion, dep.Status, now,
	)
	if err != nil {
		return nil, nil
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
			return nil, nil
		}
		created = append(created, scr)
	}
	if err := tx.Commit(); err != nil {
		return nil, nil
	}
	return dep, created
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

func (p *PostgresStore) ActivateDeployment(ownerID, deploymentID string) (*Deployment, error) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var d Deployment
	var createdAt time.Time
	err = tx.QueryRow(
		`SELECT id, project_id, owner_id, version, COALESCE(source_hash,''), compiler_version, sdk_version, status, created_at
		 FROM scheduler_deployments WHERE owner_id = $1 AND id = $2`,
		ownerID, deploymentID,
	).Scan(&d.ID, &d.ProjectID, &d.OwnerID, &d.Version, &d.SourceHash, &d.CompilerVersion, &d.SDKVersion, &d.Status, &createdAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if _, err := tx.Exec(
		`UPDATE scheduler_deployments SET status = 'INACTIVE' WHERE owner_id = $1 AND project_id = $2 AND status = 'ACTIVE'`,
		ownerID, d.ProjectID,
	); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(
		`UPDATE scheduler_deployments SET status = 'ACTIVE' WHERE id = $1 AND owner_id = $2`,
		deploymentID, ownerID,
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	d.Status = "ACTIVE"
	d.CreatedAt = createdAt.UTC().Format(time.RFC3339)
	return &d, nil
}

func (p *PostgresStore) DeleteDeployment(ownerID, deploymentID string) error {
	tx, err := p.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var status string
	err = tx.QueryRow(
		`SELECT status FROM scheduler_deployments WHERE owner_id = $1 AND id = $2`,
		ownerID, deploymentID,
	).Scan(&status)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if status == "ACTIVE" {
		return fmt.Errorf("%w: không thể xóa deployment đang hoạt động", ErrConflict)
	}
	var refCount int
	_ = tx.QueryRow(
		`SELECT COUNT(*) FROM scheduler_tasks WHERE owner_id = $1 AND deployment_id = $2`,
		ownerID, deploymentID,
	).Scan(&refCount)
	if refCount > 0 {
		return fmt.Errorf("%w: deployment đang được tham chiếu bởi %d tác vụ", ErrConflict, refCount)
	}
	if _, err := tx.Exec(`DELETE FROM scheduler_deployments WHERE id = $1 AND owner_id = $2`, deploymentID, ownerID); err != nil {
		return err
	}
	return tx.Commit()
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
			sum, ok := p.getTaskTx(tx, in.OwnerID, existingID)
			if ok {
				return sum, true, nil
			}
		}
		return nil, false, fmt.Errorf("%w: task %q đã tồn tại", ErrConflict, in.TaskName)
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

	sum, _ := p.getTaskTx(tx, in.OwnerID, taskID)
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	return sum, false, nil
}

func (p *PostgresStore) getTaskTx(tx *sql.Tx, ownerID, taskID string) (*TaskSummary, bool) {
	var sum TaskSummary
	var nextRun sql.NullTime
	var createdAt, updatedAt time.Time
	err := tx.QueryRow(
		`SELECT id, project_id, script_name, task_name, deployment_id, enabled, trigger_type, next_run_at, created_at, updated_at
		 FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`,
		taskID, ownerID,
	).Scan(&sum.ID, &sum.ProjectID, &sum.ScriptName, &sum.TaskName, &sum.DeploymentID, &sum.Enabled, &sum.TriggerType, &nextRun, &createdAt, &updatedAt)
	if err != nil {
		return nil, false
	}
	sum.CreatedAt = createdAt.UTC().Format(time.RFC3339)
	sum.UpdatedAt = updatedAt.UTC().Format(time.RFC3339)
	sum.Status = StatusQueued
	if nextRun.Valid {
		v := nextRun.Time.UTC().Format(time.RFC3339)
		sum.NextRunAt = &v
	}
	var runID, status, msg string
	var errText sql.NullString
	var progress, attempt int
	if err := tx.QueryRow(
		`SELECT id, status, progress, message, error, attempt
		 FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC LIMIT 1`,
		taskID,
	).Scan(&runID, &status, &progress, &msg, &errText, &attempt); err == nil {
		sum.RunID = runID
		sum.Status = RunStatus(status)
		sum.Progress = progress
		sum.Message = msg
		sum.Attempt = attempt
		if errText.Valid {
			sum.Error = errText.String
		}
	}
	return &sum, true
}

func (p *PostgresStore) ListTasks(ownerID, projectID, scriptName string, status RunStatus) []*TaskSummary {
	query := `SELECT id FROM scheduler_tasks WHERE owner_id=$1`
	args := []any{ownerID}
	idx := 2
	if projectID != "" {
		query += fmt.Sprintf(" AND project_id=$%d", idx)
		args = append(args, projectID)
		idx++
	}
	if scriptName != "" {
		query += fmt.Sprintf(" AND script_name=$%d", idx)
		args = append(args, scriptName)
	}
	query += " ORDER BY created_at DESC"
	rows, err := p.db.Query(query, args...)
	if err != nil {
		return []*TaskSummary{}
	}
	defer rows.Close()

	ids := make([]string, 0)
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	out := make([]*TaskSummary, 0, len(ids))
	for _, id := range ids {
		if sum, ok := p.GetTask(ownerID, id); ok {
			if status != "" && sum.Status != status {
				continue
			}
			out = append(out, sum)
		}
	}
	return out
}

func (p *PostgresStore) GetTask(ownerID, taskID string) (*TaskSummary, bool) {
	tx, err := p.db.Begin()
	if err != nil {
		return nil, false
	}
	defer func() { _ = tx.Rollback() }()
	return p.getTaskTx(tx, ownerID, taskID)
}

func (p *PostgresStore) DeleteTask(ownerID, taskID string) bool {
	res, err := p.db.Exec(`DELETE FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`, taskID, ownerID)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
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
	sum, ok := p.getTaskTx(tx, ownerID, taskID)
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
	sum, _ := p.getTaskTx(tx, ownerID, taskID)
	return sum, tx.Commit()
}

func (p *PostgresStore) SetTaskEnabled(ownerID, taskID string, enabled bool) (*TaskSummary, bool) {
	res, err := p.db.Exec(
		`UPDATE scheduler_tasks SET enabled=$1, updated_at=NOW() WHERE id=$2 AND owner_id=$3`,
		enabled, taskID, ownerID,
	)
	if err != nil {
		return nil, false
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, false
	}
	return p.GetTask(ownerID, taskID)
}

func (p *PostgresStore) GetTaskRuns(ownerID, taskID string) ([]*Run, bool) {
	var exists string
	if p.db.QueryRow(`SELECT id FROM scheduler_tasks WHERE id=$1 AND owner_id=$2`, taskID, ownerID).Scan(&exists) != nil {
		return nil, false
	}
	rows, err := p.db.Query(
		`SELECT id, task_id, script_id, COALESCE(deployment_id,''), status, progress, message, error, attempt, created_at
		 FROM scheduler_runs WHERE task_id=$1 ORDER BY created_at DESC`,
		taskID,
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
		if rows.Scan(&r.ID, &r.TaskID, &r.ScriptID, &r.DeploymentID, &r.Status, &r.Progress, &r.Message, &errText, &r.Attempt, &createdAt) == nil {
			r.CreatedAt = createdAt.UTC().Format(time.RFC3339)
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
		`SELECT r.id, r.task_id, r.script_id, r.deployment_id, r.input_snapshot::text, r.status, r.progress, r.message, r.error, r.attempt, r.created_at
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 WHERE r.id=$1 AND t.owner_id=$2`,
		runID, ownerID,
	).Scan(&r.ID, &r.TaskID, &r.ScriptID, &depID, &inputRaw, &r.Status, &r.Progress, &r.Message, &errText, &r.Attempt, &createdAt)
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
	var outputRaw sql.NullString
	var expiresAt sql.NullTime
	err := p.db.QueryRow(
		`SELECT r.output::text, res.expires_at
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 LEFT JOIN scheduler_results res ON res.run_id = r.id
		 WHERE r.id=$1 AND t.owner_id=$2`,
		runID, ownerID,
	).Scan(&outputRaw, &expiresAt)
	if err != nil {
		return nil, false, false
	}
	if expiresAt.Valid && !expiresAt.Time.After(now.UTC()) {
		return nil, true, true
	}
	if !outputRaw.Valid || outputRaw.String == "" {
		return nil, true, false
	}
	var out any
	if json.Unmarshal([]byte(outputRaw.String), &out) != nil {
		return outputRaw.String, true, false
	}
	return out, true, false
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
	var nextRunAt sql.NullTime
	if triggerType != "immediate" {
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

	taskID := newID("tsk")
	err = tx.QueryRow(
		`SELECT id FROM scheduler_tasks WHERE owner_id=$1 AND project_id=$2 AND script_name=$3 AND task_name=$4 FOR UPDATE`,
		in.OwnerID, in.ProjectID, in.ScriptName, taskName,
	).Scan(&taskID)
	if errors.Is(err, sql.ErrNoRows) {
		if op == "last" {
			return nil, fmt.Errorf("%w: không tìm thấy task %q", ErrNotFound, taskName)
		}
		taskID = newID("tsk")
		_, err = tx.Exec(
			`INSERT INTO scheduler_tasks
			 (id, owner_id, project_id, script_name, task_name, deployment_id, input, input_hash, auto_delete, is_auto_named, trigger_type, trigger_config, timezone, enabled, next_run_at, created_at, updated_at)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE,$14,$15,$15)`,
			taskID, in.OwnerID, in.ProjectID, in.ScriptName, taskName, script.DeploymentID,
			string(inputJSON), inputHash, autoDel, isAuto, triggerType, string(trigJSON), tz, nextRunAt, now,
		)
		if err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	}

	var runID string
	if op == "start" || op == "lastOrStart" {
		if triggerType == "immediate" {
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
		AutoDelete:   autoDel,
		IsAutoNamed:  isAuto,
		Status:       StatusQueued,
		CreatedAt:    now.Format(time.RFC3339),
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

func (p *PostgresStore) EnqueueDueTasks(now time.Time) int {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.Query(
		`SELECT t.id, t.deployment_id, t.script_name, t.input::text, t.input_hash, t.trigger_type, t.trigger_config::text
		 FROM scheduler_tasks t
		 WHERE t.enabled = TRUE AND t.next_run_at IS NOT NULL AND t.next_run_at <= $1
		 ORDER BY t.next_run_at ASC
		 FOR UPDATE SKIP LOCKED
		 LIMIT 50`,
		now,
	)
	if err != nil {
		return 0
	}
	defer rows.Close()

	enqueued := 0
	for rows.Next() {
		var taskID, depID, scriptName, inputRaw, inputHash, trigType string
		var trigRaw sql.NullString
		if rows.Scan(&taskID, &depID, &scriptName, &inputRaw, &inputHash, &trigType, &trigRaw) != nil {
			continue
		}
		var scriptID string
		if tx.QueryRow(`SELECT id FROM scheduler_scripts WHERE deployment_id=$1 AND name=$2`, depID, scriptName).Scan(&scriptID) != nil {
			continue
		}
		_, err := tx.Exec(
			`INSERT INTO scheduler_runs (id, task_id, script_id, deployment_id, input_snapshot, input_hash, status, progress, message, attempt, created_at)
			 VALUES ($1,$2,$3,$4,$5,$6,'QUEUED',0,'Đang chờ thực thi',1,$7)`,
			newID("run"), taskID, scriptID, depID, inputRaw, inputHash, now,
		)
		if err != nil {
			continue
		}
		var nextRun sql.NullTime
		if isPeriodicTrigger(trigType) && trigRaw.Valid {
			var spec cron.TriggerSpec
			if json.Unmarshal([]byte(trigRaw.String), &spec) == nil {
				if next := cron.ComputeNextRunAt(&spec, now); next != nil {
					nextRun = sql.NullTime{Time: *next, Valid: true}
				}
			}
		}
		_, _ = tx.Exec(`UPDATE scheduler_tasks SET next_run_at=$1, updated_at=$2 WHERE id=$3`, nextRun, now, taskID)
		enqueued++
	}
	_ = tx.Commit()
	return enqueued
}

func (p *PostgresStore) ClaimNextQueuedRun(workerID string, lease time.Duration) *ClaimedJob {
	return p.ClaimNextQueuedRunAt(workerID, lease, time.Now().UTC())
}

func (p *PostgresStore) ClaimNextQueuedRunAt(workerID string, lease time.Duration, now time.Time) *ClaimedJob {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return nil
	}
	defer func() { _ = tx.Rollback() }()

	var runID, taskID, scriptID, inputRaw string
	err = tx.QueryRow(
		`SELECT r.id, r.task_id, r.script_id, r.input_snapshot::text
		 FROM scheduler_runs r
		 JOIN scheduler_tasks t ON t.id = r.task_id
		 WHERE r.status = 'QUEUED' AND t.enabled = TRUE
		 ORDER BY r.created_at ASC
		 FOR UPDATE OF r SKIP LOCKED
		 LIMIT 1`,
	).Scan(&runID, &taskID, &scriptID, &inputRaw)
	if err != nil {
		return nil
	}
	exp := now.Add(lease)
	leaseToken := newLeaseToken()
	_, err = tx.Exec(
		`UPDATE scheduler_runs
		 SET status = 'RUNNING', worker_id = $1, lease_token = $2, started_at = $3, heartbeat_at = $3, lease_expires_at = $4
		 WHERE id = $5 AND status = 'QUEUED'`,
		workerID, leaseToken, now, exp, runID,
	)
	if err != nil {
		return nil
	}

	var task Task
	if tx.QueryRow(
		`SELECT id, owner_id, project_id, script_name, task_name, deployment_id, trigger_type, auto_delete
		 FROM scheduler_tasks WHERE id=$1`,
		taskID,
	).Scan(&task.ID, &task.OwnerID, &task.ProjectID, &task.ScriptName, &task.TaskName, &task.DeploymentID, &task.TriggerType, &task.AutoDelete) != nil {
		return nil
	}
	scr, err := scanScript(tx.QueryRow(
		`SELECT id, deployment_id, name, source, manifest, shared_modules, server_modules, created_at FROM scheduler_scripts WHERE id=$1`,
		scriptID,
	))
	if err != nil {
		return nil
	}
	if err := tx.Commit(); err != nil {
		return nil
	}
	var snap map[string]any
	_ = json.Unmarshal([]byte(inputRaw), &snap)
	return &ClaimedJob{
		Run: &Run{
			ID:            runID,
			TaskID:        taskID,
			ScriptID:      scriptID,
			InputSnapshot: snap,
			Status:        StatusRunning,
			WorkerID:      workerID,
		},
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

func (p *PostgresStore) CompleteRun(runID string, output any, now time.Time) (*ResultRecord, error) {
	now = now.UTC()
	outJSON, _ := json.Marshal(output)
	_, err := p.db.Exec(
		`UPDATE scheduler_runs SET status='COMPLETED', progress=100, message='Hoàn tất', output=$1, has_output=$2, finished_at=$3, lease_expires_at=NULL WHERE id=$4`,
		string(outJSON), output != nil, now, runID,
	)
	return nil, err
}

func (p *PostgresStore) CompleteRunByWorker(runID, workerID string, output any, now time.Time) (*ResultRecord, error) {
	now = now.UTC()
	outJSON, _ := json.Marshal(output)
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET status='COMPLETED', progress=100, message='Hoàn tất', output=$1, has_output=$2, finished_at=$3, lease_expires_at=NULL, lease_token=''
		 WHERE id=$4 AND worker_id=$5 AND status IN ('RUNNING','CANCELLING')`,
		string(outJSON), output != nil, now, runID, workerID,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrConflict
	}
	return nil, nil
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
	res, err := p.db.Exec(`DELETE FROM scheduler_results WHERE expires_at <= $1`, now.UTC())
	if err != nil {
		return 0
	}
	n, _ := res.RowsAffected()
	return int(n)
}

func (p *PostgresStore) CleanupExpiredAutoDeleteTasks(now time.Time) int {
	res, err := p.db.Exec(
		`DELETE FROM scheduler_tasks WHERE auto_delete=TRUE AND delete_after_at IS NOT NULL AND delete_after_at <= $1`,
		now.UTC(),
	)
	if err != nil {
		return 0
	}
	n, _ := res.RowsAffected()
	return int(n)
}
