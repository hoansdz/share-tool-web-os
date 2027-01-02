package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"
	"unicode/utf8"
)

const (
	DefaultExportRateLimit = 30
	MaxExportRateLimit     = 120

	// ExportTaskPrefix marks the temporary tasks created by outside calls. They do not
	// count toward maxTasks, so callers cannot stop the owner from creating tasks.
	ExportTaskPrefix = "webosapi-"

	maxExportErrorRunes = 300
)

// Export states shown to the owner.
const (
	ExportStateDeclared = "declared" // the manifest allows it, no link was made yet
	ExportStateOpen     = "open"     // the link works
	ExportStateOff      = "off"      // the owner turned the link off
	ExportStateRemoved  = "removed"  // the live deployment no longer declares export
)

// ExportConfig is the optional "export" block of a schedule manifest. Declaring it only
// allows the owner to open a link; it does not open one.
type ExportConfig struct {
	RateLimitPerMinute int `json:"rateLimitPerMinute,omitempty"`
}

// Limit returns the calls allowed per minute, within the supported range.
func (c *ExportConfig) Limit() int {
	if c == nil || c.RateLimitPerMinute <= 0 {
		return DefaultExportRateLimit
	}
	return min(c.RateLimitPerMinute, MaxExportRateLimit)
}

// ValidateExportManifest rejects an export block the server cannot honour.
func ValidateExportManifest(m *ScriptManifest) error {
	if m == nil || m.Export == nil {
		return nil
	}
	if n := m.Export.RateLimitPerMinute; n < 0 || n > MaxExportRateLimit {
		return fmt.Errorf("%w: export.rateLimitPerMinute phải từ 1 đến %d", ErrInvalidInput, MaxExportRateLimit)
	}
	if m.Result != nil && m.Result.Enabled != nil && !*m.Result.Enabled {
		return fmt.Errorf("%w: lịch có export cần result.enabled là true để trả kết quả", ErrInvalidInput)
	}
	return nil
}

// ScheduleExport joins the owner's link for a schedule with what the live deployment declares.
type ScheduleExport struct {
	OwnerID            string     `json:"-"`
	ProjectID          string     `json:"projectId"`
	ScriptName         string     `json:"schedule"`
	Description        string     `json:"description"`
	PublicID           string     `json:"-"`
	Key                string     `json:"key,omitempty"`
	Enabled            bool       `json:"-"`
	Declared           bool       `json:"-"`
	State              string     `json:"state"`
	RateLimitPerMinute int        `json:"rateLimitPerMinute"`
	CallCount          int64      `json:"callCount"`
	ErrorCount         int64      `json:"errorCount"`
	LastCalledAt       *time.Time `json:"lastCalledAt"`
	LastError          string     `json:"lastError"`
	LastErrorAt        *time.Time `json:"lastErrorAt"`
}

func (e *ScheduleExport) setState() {
	switch {
	case !e.Declared:
		e.State = ExportStateRemoved
	case e.PublicID == "":
		e.State = ExportStateDeclared
	case e.Enabled:
		e.State = ExportStateOpen
	default:
		e.State = ExportStateOff
	}
}

func newExportPublicID() (string, error) {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func newExportKey() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func trimExportError(msg string) string {
	if utf8.RuneCountInString(msg) <= maxExportErrorRunes {
		return msg
	}
	return string([]rune(msg)[:maxExportErrorRunes])
}

func sortExports(list []ScheduleExport) {
	sort.Slice(list, func(i, j int) bool {
		if list[i].ProjectID != list[j].ProjectID {
			return list[i].ProjectID < list[j].ProjectID
		}
		return list[i].ScriptName < list[j].ScriptName
	})
}

func exportNotDeclared(projectID, scriptName string) error {
	return fmt.Errorf("%w: bản đang chạy của %q không có lịch %q khai báo export", ErrNotFound, projectID, scriptName)
}

// --- MemoryStore ---

func (s *MemoryStore) EnsureExportSchema(context.Context) error { return nil }

func exportMapKey(ownerID, projectID, scriptName string) string {
	return ownerID + "\x00" + projectID + "\x00" + scriptName
}

// declaredExportsLocked lists the exports of every live deployment of an owner. Callers hold s.mu.
func (s *MemoryStore) declaredExportsLocked(ownerID string) map[string]ScheduleExport {
	out := map[string]ScheduleExport{}
	for _, scr := range s.scripts {
		d := s.deployments[scr.DeploymentID]
		if d == nil || d.OwnerID != ownerID || d.Status != "ACTIVE" || scr.Manifest == nil || scr.Manifest.Export == nil {
			continue
		}
		out[exportMapKey(ownerID, d.ProjectID, scr.Name)] = ScheduleExport{
			OwnerID: ownerID, ProjectID: d.ProjectID, ScriptName: scr.Name,
			Description: scr.Manifest.Description, Declared: true,
			RateLimitPerMinute: scr.Manifest.Export.Limit(),
		}
	}
	return out
}

func mergeExport(row, declared ScheduleExport) ScheduleExport {
	row.Declared = declared.Declared
	row.Description = declared.Description
	row.RateLimitPerMinute = declared.RateLimitPerMinute
	row.setState()
	return row
}

func (s *MemoryStore) ListExports(_ context.Context, ownerID, projectID string) ([]ScheduleExport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	declared := s.declaredExportsLocked(ownerID)
	out := make([]ScheduleExport, 0, len(declared))
	for k, row := range s.exports {
		if row.OwnerID != ownerID {
			continue
		}
		if projectID == "" || row.ProjectID == projectID {
			out = append(out, mergeExport(*row, declared[k]))
		}
		delete(declared, k)
	}
	for _, d := range declared {
		if projectID == "" || d.ProjectID == projectID {
			d.setState()
			out = append(out, d)
		}
	}
	sortExports(out)
	return out, nil
}

func (s *MemoryStore) EnableExport(_ context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	id, err := newExportPublicID()
	if err != nil {
		return nil, err
	}
	key, err := newExportKey()
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	k := exportMapKey(ownerID, projectID, scriptName)
	declared, ok := s.declaredExportsLocked(ownerID)[k]
	if !ok {
		return nil, exportNotDeclared(projectID, scriptName)
	}
	row := s.exports[k]
	if row == nil {
		row = &ScheduleExport{OwnerID: ownerID, ProjectID: projectID, ScriptName: scriptName, PublicID: id, Key: key}
		if s.exports == nil {
			s.exports = map[string]*ScheduleExport{}
		}
		s.exports[k] = row
	}
	row.Enabled = true
	merged := mergeExport(*row, declared)
	return &merged, nil
}

func (s *MemoryStore) updateExport(ownerID, projectID, scriptName string, change func(*ScheduleExport)) (*ScheduleExport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := exportMapKey(ownerID, projectID, scriptName)
	row := s.exports[k]
	if row == nil {
		return nil, fmt.Errorf("%w: lịch %q chưa có link", ErrNotFound, scriptName)
	}
	change(row)
	merged := mergeExport(*row, s.declaredExportsLocked(ownerID)[k])
	return &merged, nil
}

func (s *MemoryStore) DisableExport(_ context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	return s.updateExport(ownerID, projectID, scriptName, func(e *ScheduleExport) { e.Enabled = false })
}

func (s *MemoryStore) RotateExportKey(_ context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	key, err := newExportKey()
	if err != nil {
		return nil, err
	}
	return s.updateExport(ownerID, projectID, scriptName, func(e *ScheduleExport) { e.Key = key })
}

func (s *MemoryStore) FindExport(_ context.Context, publicID string) (*ScheduleExport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, row := range s.exports {
		if row.PublicID == publicID {
			merged := mergeExport(*row, s.declaredExportsLocked(row.OwnerID)[k])
			return &merged, nil
		}
	}
	return nil, ErrNotFound
}

func (s *MemoryStore) RecordExportCall(_ context.Context, publicID, errMsg string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, row := range s.exports {
		if row.PublicID != publicID {
			continue
		}
		row.CallCount++
		row.LastCalledAt = &now
		if errMsg != "" {
			row.ErrorCount++
			row.LastError = trimExportError(errMsg)
			row.LastErrorAt = &now
		}
		return nil
	}
	return ErrNotFound
}

// --- PostgresStore ---

const exportSchemaSQL = `
CREATE TABLE IF NOT EXISTS scheduler_exports (
    public_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    access_key TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    call_count BIGINT NOT NULL DEFAULT 0,
    error_count BIGINT NOT NULL DEFAULT 0,
    last_called_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT '',
    last_error_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, script_name)
);
ALTER TABLE scheduler_exports ENABLE ROW LEVEL SECURITY;
`

// EnsureExportSchema creates the link table and enables RLS without policies.
func (p *PostgresStore) EnsureExportSchema(ctx context.Context) error {
	_, err := p.db.ExecContext(ctx, exportSchemaSQL)
	return err
}

// The full join keeps schedules without a link and links whose schedule stopped declaring export.
const exportSelectSQL = `
WITH declared AS (
    SELECT d.owner_id, d.project_id, s.name AS script_name,
           COALESCE(s.manifest->>'description', '') AS description,
           s.manifest->'export' AS export
    FROM scheduler_scripts s
    JOIN scheduler_deployments d ON d.id = s.deployment_id
    WHERE d.status = 'ACTIVE' AND jsonb_typeof(s.manifest->'export') = 'object'
)
SELECT COALESCE(e.owner_id, c.owner_id), COALESCE(e.project_id, c.project_id),
       COALESCE(e.script_name, c.script_name), COALESCE(c.description, ''), c.export,
       COALESCE(e.public_id, ''), COALESCE(e.access_key, ''), COALESCE(e.enabled, FALSE),
       COALESCE(e.call_count, 0), COALESCE(e.error_count, 0),
       e.last_called_at, COALESCE(e.last_error, ''), e.last_error_at
FROM scheduler_exports e
FULL JOIN declared c
  ON c.owner_id = e.owner_id AND c.project_id = e.project_id AND c.script_name = e.script_name
`

func scanExport(row interface{ Scan(dest ...any) error }) (*ScheduleExport, error) {
	var e ScheduleExport
	var cfgRaw sql.NullString
	var calledAt, errorAt sql.NullTime
	if err := row.Scan(&e.OwnerID, &e.ProjectID, &e.ScriptName, &e.Description, &cfgRaw,
		&e.PublicID, &e.Key, &e.Enabled, &e.CallCount, &e.ErrorCount,
		&calledAt, &e.LastError, &errorAt); err != nil {
		return nil, err
	}
	if cfgRaw.Valid {
		var cfg ExportConfig
		if err := json.Unmarshal([]byte(cfgRaw.String), &cfg); err != nil {
			return nil, err
		}
		e.Declared = true
		e.RateLimitPerMinute = cfg.Limit()
	}
	if calledAt.Valid {
		v := calledAt.Time.UTC()
		e.LastCalledAt = &v
	}
	if errorAt.Valid {
		v := errorAt.Time.UTC()
		e.LastErrorAt = &v
	}
	e.setState()
	return &e, nil
}

func (p *PostgresStore) ListExports(ctx context.Context, ownerID, projectID string) ([]ScheduleExport, error) {
	rows, err := p.db.QueryContext(ctx, exportSelectSQL+`
WHERE COALESCE(e.owner_id, c.owner_id) = $1 AND ($2 = '' OR COALESCE(e.project_id, c.project_id) = $2)`,
		ownerID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ScheduleExport{}
	for rows.Next() {
		e, err := scanExport(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *e)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sortExports(out)
	return out, nil
}

func (p *PostgresStore) getExport(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	e, err := scanExport(p.db.QueryRowContext(ctx, exportSelectSQL+`
WHERE COALESCE(e.owner_id, c.owner_id) = $1 AND COALESCE(e.project_id, c.project_id) = $2
  AND COALESCE(e.script_name, c.script_name) = $3`, ownerID, projectID, scriptName))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, exportNotDeclared(projectID, scriptName)
	}
	return e, err
}

func (p *PostgresStore) EnableExport(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	cur, err := p.getExport(ctx, ownerID, projectID, scriptName)
	if err != nil {
		return nil, err
	}
	if !cur.Declared {
		return nil, exportNotDeclared(projectID, scriptName)
	}
	id, err := newExportPublicID()
	if err != nil {
		return nil, err
	}
	key, err := newExportKey()
	if err != nil {
		return nil, err
	}
	if _, err := p.db.ExecContext(ctx,
		`INSERT INTO scheduler_exports (public_id, owner_id, project_id, script_name, access_key)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (owner_id, project_id, script_name) DO UPDATE SET enabled = TRUE, updated_at = NOW()`,
		id, ownerID, projectID, scriptName, key,
	); err != nil {
		return nil, err
	}
	return p.getExport(ctx, ownerID, projectID, scriptName)
}

func (p *PostgresStore) changeExport(ctx context.Context, query, ownerID, projectID, scriptName string, extra ...any) (*ScheduleExport, error) {
	res, err := p.db.ExecContext(ctx, query, append([]any{ownerID, projectID, scriptName}, extra...)...)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil {
		return nil, err
	} else if n == 0 {
		return nil, fmt.Errorf("%w: lịch %q chưa có link", ErrNotFound, scriptName)
	}
	return p.getExport(ctx, ownerID, projectID, scriptName)
}

func (p *PostgresStore) DisableExport(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	return p.changeExport(ctx,
		`UPDATE scheduler_exports SET enabled = FALSE, updated_at = NOW()
		 WHERE owner_id = $1 AND project_id = $2 AND script_name = $3`,
		ownerID, projectID, scriptName)
}

func (p *PostgresStore) RotateExportKey(ctx context.Context, ownerID, projectID, scriptName string) (*ScheduleExport, error) {
	key, err := newExportKey()
	if err != nil {
		return nil, err
	}
	return p.changeExport(ctx,
		`UPDATE scheduler_exports SET access_key = $4, updated_at = NOW()
		 WHERE owner_id = $1 AND project_id = $2 AND script_name = $3`,
		ownerID, projectID, scriptName, key)
}

func (p *PostgresStore) FindExport(ctx context.Context, publicID string) (*ScheduleExport, error) {
	e, err := scanExport(p.db.QueryRowContext(ctx, exportSelectSQL+`WHERE e.public_id = $1`, publicID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return e, err
}

func (p *PostgresStore) RecordExportCall(ctx context.Context, publicID, errMsg string, now time.Time) error {
	_, err := p.db.ExecContext(ctx,
		`UPDATE scheduler_exports
		 SET call_count = call_count + 1, last_called_at = $2,
		     error_count = error_count + CASE WHEN $3 = '' THEN 0 ELSE 1 END,
		     last_error = CASE WHEN $3 = '' THEN last_error ELSE $3 END,
		     last_error_at = CASE WHEN $3 = '' THEN last_error_at ELSE $2 END
		 WHERE public_id = $1`,
		publicID, now, trimExportError(errMsg))
	return err
}
