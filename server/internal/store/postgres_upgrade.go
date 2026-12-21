package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"
)

func (p *PostgresStore) SetLimits(limits SchedulerLimits) {
	p.limitsMu.Lock()
	defer p.limitsMu.Unlock()
	if limits.MaxChildConcurrency > 0 {
		p.limits.MaxChildConcurrency = limits.MaxChildConcurrency
	}
	if limits.MaxChildrenPerRun > 0 {
		p.limits.MaxChildrenPerRun = limits.MaxChildrenPerRun
	}
	if limits.MaxDepth > 0 {
		p.limits.MaxDepth = limits.MaxDepth
	}
	if limits.MaxTasksPerTree > 0 {
		p.limits.MaxTasksPerTree = limits.MaxTasksPerTree
	}
	if limits.MaxUserConcurrency > 0 {
		p.limits.MaxUserConcurrency = limits.MaxUserConcurrency
	}
	if limits.MaxUserQueued > 0 {
		p.limits.MaxUserQueued = limits.MaxUserQueued
	}
	if limits.MaxRetry > 0 {
		p.limits.MaxRetry = limits.MaxRetry
	}
	if limits.MaxCPUHeavyTasks > 0 {
		p.limits.MaxCPUHeavyTasks = limits.MaxCPUHeavyTasks
	}
}

func (p *PostgresStore) GetLimits() SchedulerLimits {
	p.limitsMu.RLock()
	defer p.limitsMu.RUnlock()
	if p.limits.MaxChildConcurrency <= 0 {
		return DefaultSchedulerLimits()
	}
	return p.limits
}

// PromoteRetryWaitRuns transitions RETRY_WAIT runs whose retry_at <= now back to QUEUED.
func (p *PostgresStore) PromoteRetryWaitRuns(now time.Time) int {
	res, err := p.db.Exec(
		`UPDATE scheduler_runs
		 SET status = 'QUEUED', retry_at = NULL, wait_reason = '',
		     message = 'Đang chờ thực thi (lần thử ' || attempt || ')'
		 WHERE status = 'RETRY_WAIT' AND retry_at IS NOT NULL AND retry_at <= $1`,
		now.UTC(),
	)
	if err != nil {
		return 0
	}
	n, _ := res.RowsAffected()
	return int(n)
}

// RequeueInterruptedRun returns a running job back to QUEUED during graceful shutdown
// while respecting its configured recovery policy.
func (p *PostgresStore) RequeueInterruptedRun(runID, workerID, reason string, now time.Time) bool {
	return p.requeueInterruptedRunInternal(runID, workerID, "", false, reason, now)
}

func (p *PostgresStore) RequeueInterruptedRunFenced(runID, workerID, leaseToken, reason string, now time.Time) bool {
	return p.requeueInterruptedRunInternal(runID, workerID, leaseToken, true, reason, now)
}

func (p *PostgresStore) requeueInterruptedRunInternal(runID, workerID, leaseToken string, strict bool, reason string, now time.Time) bool {
	now = now.UTC()
	tx, err := p.db.Begin()
	if err != nil {
		return false
	}
	defer func() { _ = tx.Rollback() }()

	var attempt int
	var policy, checkpoint, dbToken string
	var manifestRaw sql.NullString
	err = tx.QueryRow(
		`SELECT r.attempt, COALESCE(r.recovery_policy,'restart'), COALESCE(r.checkpoint,''),
		        COALESCE(r.lease_token,''), s.manifest
		 FROM scheduler_runs r
		 JOIN scheduler_scripts s ON s.id = r.script_id
		 WHERE r.id = $1 AND r.worker_id = $2 AND r.status = 'RUNNING'
		 FOR UPDATE OF r`,
		runID, workerID,
	).Scan(&attempt, &policy, &checkpoint, &dbToken, &manifestRaw)
	if err != nil {
		return false
	}
	if strict && (leaseToken == "" || dbToken != leaseToken) {
		return false
	}

	r := &Run{
		ID:             runID,
		Status:         StatusRunning,
		Attempt:        attempt,
		RecoveryPolicy: policy,
		Checkpoint:     checkpoint,
	}
	var execCfg *ExecutionConfig
	if manifestRaw.Valid && manifestRaw.String != "" {
		var m ScriptManifest
		if json.Unmarshal([]byte(manifestRaw.String), &m) == nil {
			execCfg = m.Execution
		}
	}
	if reason == "" {
		reason = "Máy chủ khởi động lại"
	}
	applyRecoveryPolicy(r, execCfg, reason, now)
	if r.Status == StatusRetryWait {
		r.Status = StatusQueued
		r.RetryAt = nil
		r.WaitReason = "server_shutdown"
		if r.RecoveryState == "resuming_from_checkpoint" {
			r.Message = fmt.Sprintf("Tiếp tục từ checkpoint sau khi máy chủ khởi động lại (lần thử %d)", r.Attempt)
		} else {
			r.RecoveryState = "graceful_shutdown"
			r.Message = fmt.Sprintf("Máy chủ khởi động lại, tác vụ được đưa lại hàng đợi (lần thử %d)", r.Attempt)
		}
	}
	var finAt any
	if r.FinishedAt != nil {
		if t, err := time.Parse(time.RFC3339, *r.FinishedAt); err == nil {
			finAt = t
		}
	}
	res, err := tx.Exec(
		`UPDATE scheduler_runs
		 SET status = $1, attempt = $2, worker_id = NULL, lease_token = '', lease_expires_at = NULL,
		     heartbeat_at = NULL, retry_at = NULL, finished_at = $3,
		     recovery_state = $4, wait_reason = $5, message = $6, error = $7
		 WHERE id = $8 AND status = 'RUNNING'`,
		string(r.Status), r.Attempt, finAt, r.RecoveryState, r.WaitReason, r.Message, nullIfEmpty(r.Error), runID,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return false
	}
	return tx.Commit() == nil
}

func (p *PostgresStore) RenewLeaseFenced(runID, workerID, leaseToken string, lease time.Duration, now time.Time) bool {
	if leaseToken == "" {
		return false
	}
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET heartbeat_at = $1, lease_expires_at = $2
		 WHERE id = $3 AND worker_id = $4 AND lease_token = $5
		   AND status IN ('RUNNING','CANCELLING')`,
		now.UTC(), now.UTC().Add(lease), runID, workerID, leaseToken,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) UpdateRunProgressFenced(runID, workerID, leaseToken string, progress int, message string) bool {
	if leaseToken == "" {
		return false
	}
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET progress = $1, message = $2
		 WHERE id = $3 AND worker_id = $4 AND lease_token = $5
		   AND status = 'RUNNING'`,
		progress, message, runID, workerID, leaseToken,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) UpdateRunCheckpointFenced(runID, workerID, leaseToken string, checkpoint string) bool {
	if leaseToken == "" || len(checkpoint) > maxCheckpointBytes {
		return false
	}
	res, err := p.db.Exec(
		`UPDATE scheduler_runs SET checkpoint = $1
		 WHERE id = $2 AND worker_id = $3 AND lease_token = $4
		   AND status = 'RUNNING'`,
		checkpoint, runID, workerID, leaseToken,
	)
	if err != nil {
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}

func (p *PostgresStore) CompleteRunByWorkerFenced(runID, workerID, leaseToken string, output any, now time.Time) (*ResultRecord, error) {
	return p.completeRunInternal(runID, workerID, leaseToken, true, true, output, now)
}

func (p *PostgresStore) FailRunByWorkerFenced(runID, workerID, leaseToken string, status RunStatus, errMsg string, now time.Time) error {
	if leaseToken == "" {
		return ErrConflict
	}
	res, err := p.db.Exec(
		`UPDATE scheduler_runs
		 SET status = $1, error = $2, message = $2, finished_at = $3, lease_expires_at = NULL, heartbeat_at = NULL, lease_token = ''
		 WHERE id = $4 AND worker_id = $5 AND lease_token = $6
		   AND status IN ('RUNNING','CANCELLING')`,
		string(status), errMsg, now.UTC(), runID, workerID, leaseToken,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}

func (p *PostgresStore) SpawnChildRun(in SpawnChildInput) (*Run, bool, error) {
	if err := assertPayloadSize(in.Input, "child input"); err != nil {
		return nil, false, err
	}
	limits := p.GetLimits()
	tx, err := p.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()

	var parentTaskID, parentDepID, parentRootID, parentStatus string
	var parentDepth int
	err = tx.QueryRow(
		`SELECT task_id, COALESCE(deployment_id,''), COALESCE(root_run_id, id), depth, status
		 FROM scheduler_runs WHERE id = $1 FOR UPDATE`,
		in.ParentRunID,
	).Scan(&parentTaskID, &parentDepID, &parentRootID, &parentDepth, &parentStatus)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, false, fmt.Errorf("%w: không tìm thấy parent run %q", ErrNotFound, in.ParentRunID)
		}
		return nil, false, err
	}
	if parentStatus == string(StatusCancelled) || parentStatus == string(StatusCancelling) {
		return nil, false, fmt.Errorf("%w: parent run đang bị hủy", ErrConflict)
	}
	if parentDepth+1 > limits.MaxDepth {
		return nil, false, fmt.Errorf("%w: vượt quá độ sâu tối đa (%d)", ErrConflict, limits.MaxDepth)
	}

	var ownerID, projectID, parentTaskName, tz string
	err = tx.QueryRow(
		`SELECT owner_id, project_id, task_name, timezone FROM scheduler_tasks WHERE id = $1`,
		parentTaskID,
	).Scan(&ownerID, &projectID, &parentTaskName, &tz)
	if err != nil {
		return nil, false, ErrNotFound
	}

	if in.ChildKey != "" {
		var existingID, existingStatus string
		if err := tx.QueryRow(
			`SELECT id, status FROM scheduler_runs WHERE parent_run_id = $1 AND child_key = $2`,
			in.ParentRunID, in.ChildKey,
		).Scan(&existingID, &existingStatus); err == nil {
			return &Run{
				ID:          existingID,
				ParentRunID: in.ParentRunID,
				RootRunID:   parentRootID,
				ChildKey:    in.ChildKey,
				Status:      RunStatus(existingStatus),
			}, true, nil
		}
	}

	var directCount, treeCount int
	_ = tx.QueryRow(`SELECT COUNT(*) FROM scheduler_runs WHERE parent_run_id = $1`, in.ParentRunID).Scan(&directCount)
	if directCount >= limits.MaxChildrenPerRun {
		return nil, false, fmt.Errorf("%w: vượt quá giới hạn %d child trực tiếp mỗi parent", ErrConflict, limits.MaxChildrenPerRun)
	}
	_ = tx.QueryRow(`SELECT COUNT(*) FROM scheduler_runs WHERE id = $1 OR root_run_id = $1`, parentRootID).Scan(&treeCount)
	if treeCount >= limits.MaxTasksPerTree {
		return nil, false, fmt.Errorf("%w: vượt quá giới hạn %d task mỗi cây", ErrConflict, limits.MaxTasksPerTree)
	}

	scr, err := p.findScriptTx(tx, ownerID, projectID, in.ScriptName, parentDepID)
	if err != nil {
		return nil, false, fmt.Errorf("%w: không tìm thấy script con %q", ErrNotFound, in.ScriptName)
	}

	input := in.Input
	if input == nil {
		input = map[string]any{}
	}
	inputJSON, _ := json.Marshal(input)
	inputHash := hashInput(input)
	childKey := in.ChildKey
	if childKey == "" {
		childKey = fmt.Sprintf("child-%d", directCount+1)
	}
	suffix := in.ParentRunID
	if len(suffix) > 6 {
		suffix = suffix[len(suffix)-6:]
	}
	childTaskName := fmt.Sprintf("%s__%s__%s", parentTaskName, suffix, childKey)
	childTaskID := newID("tsk")
	childRunID := newID("run")
	now := time.Now().UTC()

	_, err = tx.Exec(
		`INSERT INTO scheduler_tasks
		 (id, owner_id, project_id, script_name, task_name, deployment_id, input, input_hash, auto_delete, is_auto_named, trigger_type, timezone, enabled, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,TRUE,'immediate',$9,TRUE,$10,$10)`,
		childTaskID, ownerID, projectID, scr.Name, childTaskName, scr.DeploymentID, string(inputJSON), inputHash, tz, now,
	)
	if err != nil {
		return nil, false, err
	}

	recPolicy := string(RecoveryRestart)
	execTarget := string(TargetServer)
	if scr.Manifest != nil && scr.Manifest.Execution != nil {
		if scr.Manifest.Execution.Recovery != "" {
			recPolicy = string(normalizeRecoveryPolicy(scr.Manifest.Execution.Recovery))
		}
		if scr.Manifest.Execution.Target != "" {
			execTarget = scr.Manifest.Execution.Target
		}
	}

	_, err = tx.Exec(
		`INSERT INTO scheduler_runs
		 (id, task_id, script_id, deployment_id, parent_run_id, root_run_id, depth, child_key, child_concurrency,
		  recovery_policy, execution_target, idempotency_key, input_snapshot, input_hash, status, progress, message, attempt, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'QUEUED',0,'Đang chờ thực thi',1,$15)`,
		childRunID, childTaskID, scr.ID, scr.DeploymentID, in.ParentRunID, parentRootID, parentDepth+1, childKey,
		limits.MaxChildConcurrency, recPolicy, execTarget, nullIfEmpty(in.IdempotencyKey), string(inputJSON), inputHash, now,
	)
	if err != nil {
		return nil, false, err
	}

	if err := tx.Commit(); err != nil {
		return nil, false, err
	}

	return &Run{
		ID:               childRunID,
		TaskID:           childTaskID,
		ScriptID:         scr.ID,
		DeploymentID:     scr.DeploymentID,
		ParentRunID:      in.ParentRunID,
		RootRunID:        parentRootID,
		Depth:            parentDepth + 1,
		ChildKey:         childKey,
		ChildConcurrency: limits.MaxChildConcurrency,
		RecoveryPolicy:   recPolicy,
		ExecutionTarget:  execTarget,
		Status:           StatusQueued,
		Attempt:          1,
		InputSnapshot:    input,
		CreatedAt:        now.Format(time.RFC3339),
	}, false, nil
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (p *PostgresStore) ListChildRuns(parentRunID string) []*Run {
	rows, err := p.db.Query(
		`SELECT id, task_id, script_id, COALESCE(deployment_id,''), COALESCE(parent_run_id,''), COALESCE(root_run_id,''),
		        depth, COALESCE(child_key,''), status, progress, message, COALESCE(error,''), attempt, created_at
		 FROM scheduler_runs WHERE parent_run_id = $1 ORDER BY created_at ASC`,
		parentRunID,
	)
	if err != nil {
		return []*Run{}
	}
	defer rows.Close()
	out := make([]*Run, 0)
	for rows.Next() {
		var r Run
		var createdAt time.Time
		if rows.Scan(&r.ID, &r.TaskID, &r.ScriptID, &r.DeploymentID, &r.ParentRunID, &r.RootRunID,
			&r.Depth, &r.ChildKey, &r.Status, &r.Progress, &r.Message, &r.Error, &r.Attempt, &createdAt) == nil {
			r.CreatedAt = createdAt.UTC().Format(time.RFC3339)
			out = append(out, &r)
		}
	}
	return out
}

func (p *PostgresStore) EnterWaitChildren(parentRunID, workerID, mode, targetID, reason string, now time.Time) (bool, error) {
	return p.enterWaitChildrenInternal(parentRunID, workerID, "", false, mode, targetID, reason, now)
}

func (p *PostgresStore) EnterWaitChildrenFenced(parentRunID, workerID, leaseToken, mode, targetID, reason string, now time.Time) (bool, error) {
	if leaseToken == "" {
		return false, ErrConflict
	}
	return p.enterWaitChildrenInternal(parentRunID, workerID, leaseToken, true, mode, targetID, reason, now)
}

func (p *PostgresStore) enterWaitChildrenInternal(parentRunID, workerID, leaseToken string, strict bool, mode, targetID, reason string, _ time.Time) (bool, error) {
	tx, err := p.db.Begin()
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var res sql.Result
	if strict {
		res, err = tx.Exec(
			`UPDATE scheduler_runs
			 SET status = 'WAITING_CHILDREN', worker_id = NULL, lease_token = '', lease_expires_at = NULL,
			     heartbeat_at = NULL, wait_mode = $1, wait_target_id = $2, wait_reason = $3,
			     message = 'Đang chờ tác vụ con hoàn tất'
			 WHERE id = $4 AND status = 'RUNNING' AND worker_id = $5 AND lease_token = $6`,
			mode, targetID, reason, parentRunID, workerID, leaseToken,
		)
	} else {
		res, err = tx.Exec(
			`UPDATE scheduler_runs
			 SET status = 'WAITING_CHILDREN', worker_id = NULL, lease_token = '', lease_expires_at = NULL,
			     heartbeat_at = NULL, wait_mode = $1, wait_target_id = $2, wait_reason = $3,
			     message = 'Đang chờ tác vụ con hoàn tất'
			 WHERE id = $4 AND status = 'RUNNING' AND ($5 = '' OR worker_id = $5)`,
			mode, targetID, reason, parentRunID, workerID,
		)
	}
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, ErrConflict
	}

	satisfied, err := p.isWaitConditionSatisfiedTx(tx, parentRunID, mode, targetID)
	if err == nil && satisfied {
		_, _ = tx.Exec(
			`UPDATE scheduler_runs
			 SET status = 'QUEUED', wait_mode = '', wait_target_id = '', wait_reason = '',
			     message = 'Tác vụ con đã hoàn tất, tiếp tục tổng hợp'
			 WHERE id = $1`,
			parentRunID,
		)
		_ = tx.Commit()
		return true, nil
	}
	return false, tx.Commit()
}

func (p *PostgresStore) isWaitConditionSatisfiedTx(tx *sql.Tx, parentRunID, mode, targetID string) (bool, error) {
	var total, active, done int
	if err := tx.QueryRow(
		`SELECT
		   COUNT(*),
		   COUNT(*) FILTER (WHERE status NOT IN ('COMPLETED','FAILED','CANCELLED','TIMEOUT')),
		   COUNT(*) FILTER (WHERE status IN ('COMPLETED','FAILED','CANCELLED','TIMEOUT'))
		 FROM scheduler_runs WHERE parent_run_id = $1`,
		parentRunID,
	).Scan(&total, &active, &done); err != nil {
		return false, err
	}
	if total == 0 {
		return true, nil
	}
	switch mode {
	case "one":
		var st string
		err := tx.QueryRow(
			`SELECT status FROM scheduler_runs WHERE parent_run_id = $1 AND (id = $2 OR child_key = $2) LIMIT 1`,
			parentRunID, targetID,
		).Scan(&st)
		if err != nil {
			return true, nil
		}
		return isTerminalStatus(RunStatus(st)), nil
	case "any":
		return done > 0, nil
	default:
		return active == 0, nil
	}
}

func (p *PostgresStore) ResolveWaitingParents(_ time.Time) int {
	tx, err := p.db.Begin()
	if err != nil {
		return 0
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.Query(
		`SELECT id, wait_mode, wait_target_id FROM scheduler_runs
		 WHERE status = 'WAITING_CHILDREN' FOR UPDATE SKIP LOCKED LIMIT 50`,
	)
	if err != nil {
		return 0
	}
	type waitRow struct{ id, mode, target string }
	list := make([]waitRow, 0)
	for rows.Next() {
		var w waitRow
		if rows.Scan(&w.id, &w.mode, &w.target) == nil {
			list = append(list, w)
		}
	}
	_ = rows.Close()

	woken := 0
	for _, w := range list {
		ok, err := p.isWaitConditionSatisfiedTx(tx, w.id, w.mode, w.target)
		if err == nil && ok {
			_, _ = tx.Exec(
				`UPDATE scheduler_runs
				 SET status = 'QUEUED', wait_mode = '', wait_target_id = '', wait_reason = '',
				     message = 'Tác vụ con đã hoàn tất, chờ tổng hợp kết quả'
				 WHERE id = $1`,
				w.id,
			)
			woken++
		}
	}
	_ = tx.Commit()
	return woken
}

func (p *PostgresStore) CancelChildRun(parentRunID, childRunID string, _ time.Time) error {
	var exists string
	if p.db.QueryRow(`SELECT id FROM scheduler_runs WHERE id = $1 AND parent_run_id = $2`, childRunID, parentRunID).Scan(&exists) != nil {
		return ErrNotFound
	}
	_, err := p.db.Exec(
		`WITH RECURSIVE tree AS (
		   SELECT id FROM scheduler_runs WHERE id = $1
		   UNION ALL
		   SELECT r.id FROM scheduler_runs r JOIN tree t ON r.parent_run_id = t.id
		 )
		 UPDATE scheduler_runs
		 SET status = CASE WHEN status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN 'CANCELLED'
		                   WHEN status = 'RUNNING' THEN 'CANCELLING'
		                   ELSE status END,
		     message = 'Đã hủy cùng cây tác vụ',
		     finished_at = CASE WHEN status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN NOW() ELSE finished_at END,
		     lease_expires_at = CASE WHEN status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN NULL ELSE lease_expires_at END
		 WHERE id IN (SELECT id FROM tree)`,
		childRunID,
	)
	return err
}

func (p *PostgresStore) RetryChildRun(parentRunID, childRunID string, _ time.Time) (*Run, error) {
	var r Run
	err := p.db.QueryRow(
		`UPDATE scheduler_runs
		 SET status = 'QUEUED', attempt = attempt + 1, error = NULL, finished_at = NULL,
		     worker_id = NULL, lease_token = '', lease_expires_at = NULL, wait_reason = '',
		     message = 'Đang chờ chạy lại (lần thử ' || (attempt + 1) || ')'
		 WHERE id = $1 AND parent_run_id = $2 AND status IN ('FAILED','CANCELLED','TIMEOUT')
		 RETURNING id, parent_run_id, status, attempt`,
		childRunID, parentRunID,
	).Scan(&r.ID, &r.ParentRunID, &r.Status, &r.Attempt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrConflict
		}
		return nil, err
	}
	return &r, nil
}

func (p *PostgresStore) CancelRunTree(ownerID, runID string, _ time.Time) int {
	var exists string
	if p.db.QueryRow(
		`SELECT r.id FROM scheduler_runs r JOIN scheduler_tasks t ON t.id = r.task_id WHERE r.id = $1 AND t.owner_id = $2`,
		runID, ownerID,
	).Scan(&exists) != nil {
		return 0
	}
	res, err := p.db.Exec(
		`WITH RECURSIVE tree AS (
		   SELECT id FROM scheduler_runs WHERE id = $1
		   UNION ALL
		   SELECT r.id FROM scheduler_runs r JOIN tree t ON r.parent_run_id = t.id
		 )
		 UPDATE scheduler_runs
		 SET status = CASE WHEN status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN 'CANCELLED'
		                   WHEN status = 'RUNNING' THEN 'CANCELLING'
		                   ELSE status END,
		     message = 'Đã hủy cùng cây tác vụ',
		     finished_at = CASE WHEN status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN') THEN NOW() ELSE finished_at END
		 WHERE id IN (SELECT id FROM tree)
		   AND status IN ('QUEUED','RETRY_WAIT','WAITING_CHILDREN','RUNNING')`,
		runID,
	)
	if err != nil {
		return 0
	}
	n, _ := res.RowsAffected()
	return int(n)
}

func (p *PostgresStore) RecordExecutionMetric(m ExecutionMetric) {
	_, _ = p.db.Exec(
		`INSERT INTO scheduler_execution_metrics
		 (run_id, task_id, owner_id, project_id, script_id, script_name, deployment_id, execution_target,
		  queue_wait_ms, startup_ms, compile_ms, execution_ms, total_duration_ms, cpu_time_ms,
		  peak_memory_bytes, input_bytes, output_bytes, attempt, status)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
		m.RunID, m.TaskID, m.OwnerID, m.ProjectID, m.ScriptID, m.ScriptName, m.DeploymentID, m.ExecutionTarget,
		m.QueueWaitMs, m.StartupMs, m.CompileMs, m.ExecutionMs, m.TotalDurationMs, m.CPUTimeMs,
		m.PeakMemoryBytes, m.InputBytes, m.OutputBytes, m.Attempt, m.Status,
	)
}

func (p *PostgresStore) GetMetricSummary(ownerID, scriptName string) []ScriptMetricSummary {
	query := `SELECT script_name, deployment_id, execution_target, total_duration_ms, peak_memory_bytes, status
	          FROM scheduler_execution_metrics WHERE owner_id = $1`
	args := []any{ownerID}
	if scriptName != "" {
		query += " AND script_name = $2"
		args = append(args, scriptName)
	}
	query += " ORDER BY created_at DESC LIMIT 500"
	rows, err := p.db.Query(query, args...)
	if err != nil {
		return []ScriptMetricSummary{}
	}
	defer rows.Close()

	type key struct{ name, dep, target string }
	groups := make(map[key][]struct {
		dur, mem int64
		status   string
	})
	for rows.Next() {
		var name, dep, target, status string
		var dur, mem int64
		if rows.Scan(&name, &dep, &target, &dur, &mem, &status) == nil {
			k := key{name, dep, target}
			groups[k] = append(groups[k], struct {
				dur, mem int64
				status   string
			}{dur, mem, status})
		}
	}
	out := make([]ScriptMetricSummary, 0, len(groups))
	for k, items := range groups {
		durs := make([]int64, 0, len(items))
		var memSum, memPeak int64
		var errs, timeouts int
		for _, it := range items {
			durs = append(durs, it.dur)
			memSum += it.mem
			if it.mem > memPeak {
				memPeak = it.mem
			}
			if it.status == string(StatusFailed) {
				errs++
			} else if it.status == string(StatusTimeout) {
				timeouts++
			}
		}
		sort.Slice(durs, func(i, j int) bool { return durs[i] < durs[j] })
		n := len(items)
		out = append(out, ScriptMetricSummary{
			ScriptName:      k.name,
			DeploymentID:    k.dep,
			ExecutionTarget: k.target,
			Count:           n,
			P50DurationMs:   percentile(durs, 0.50),
			P95DurationMs:   percentile(durs, 0.95),
			AvgMemoryBytes:  memSum / int64(n),
			PeakMemoryBytes: memPeak,
			ErrorRate:       float64(errs) / float64(n),
			TimeoutRate:     float64(timeouts) / float64(n),
		})
	}
	return out
}

func (p *PostgresStore) ListRunTree(ownerID, projectID string) []*Run {
	query := `SELECT r.id, r.task_id, r.script_id, COALESCE(r.deployment_id,''), COALESCE(r.parent_run_id,''),
	                 COALESCE(r.root_run_id,''), r.depth, COALESCE(r.child_key,''), r.status, r.progress,
	                 r.message, COALESCE(r.error,''), COALESCE(r.checkpoint,''), r.attempt,
	                 COALESCE(r.execution_target,'server'), COALESCE(r.recovery_policy,'restart'),
	                 COALESCE(r.wait_reason,''), r.created_at
	          FROM scheduler_runs r
	          JOIN scheduler_tasks t ON t.id = r.task_id
	          WHERE t.owner_id = $1`
	args := []any{ownerID}
	if projectID != "" {
		query += " AND t.project_id = $2"
		args = append(args, projectID)
	}
	query += " ORDER BY r.created_at ASC LIMIT 500"
	rows, err := p.db.Query(query, args...)
	if err != nil {
		return []*Run{}
	}
	defer rows.Close()
	out := make([]*Run, 0)
	for rows.Next() {
		var r Run
		var createdAt time.Time
		if rows.Scan(&r.ID, &r.TaskID, &r.ScriptID, &r.DeploymentID, &r.ParentRunID,
			&r.RootRunID, &r.Depth, &r.ChildKey, &r.Status, &r.Progress,
			&r.Message, &r.Error, &r.Checkpoint, &r.Attempt,
			&r.ExecutionTarget, &r.RecoveryPolicy, &r.WaitReason, &createdAt) == nil {
			r.CreatedAt = createdAt.UTC().Format(time.RFC3339)
			out = append(out, &r)
		}
	}
	return out
}
