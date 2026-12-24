package store

import (
	"context"
	"database/sql"
	"errors"
)

type aiDayUsage struct {
	day   string
	calls int
}

// ReserveAICall atomically increments today's AI call count when below limit.
func (s *MemoryStore) ReserveAICall(_ context.Context, ownerID, day string, limit int) (int, bool, error) {
	if limit <= 0 {
		return 0, false, nil
	}
	s.aiUsageMu.Lock()
	defer s.aiUsageMu.Unlock()
	if s.aiUsage == nil {
		s.aiUsage = make(map[string]aiDayUsage)
	}
	cur := s.aiUsage[ownerID]
	if cur.day != day {
		// Drop prior days so memory stays bounded to one entry per owner.
		cur = aiDayUsage{day: day, calls: 0}
	}
	if cur.calls >= limit {
		s.aiUsage[ownerID] = cur
		return cur.calls, false, nil
	}
	cur.calls++
	s.aiUsage[ownerID] = cur
	return cur.calls, true, nil
}

// AICallsUsed returns the owner's AI call count for day.
func (s *MemoryStore) AICallsUsed(_ context.Context, ownerID, day string) (int, error) {
	s.aiUsageMu.Lock()
	defer s.aiUsageMu.Unlock()
	if s.aiUsage == nil {
		return 0, nil
	}
	cur := s.aiUsage[ownerID]
	if cur.day != day {
		return 0, nil
	}
	return cur.calls, nil
}

// ReserveAICall atomically increments today's AI call count in PostgreSQL when below limit.
func (p *PostgresStore) ReserveAICall(ctx context.Context, ownerID, day string, limit int) (int, bool, error) {
	if limit <= 0 {
		return 0, false, nil
	}
	var calls int
	err := p.db.QueryRowContext(
		ctx,
		`INSERT INTO scheduler_ai_usage (owner_id, day, calls)
		 VALUES ($1, $2, 1)
		 ON CONFLICT (owner_id, day)
		 DO UPDATE SET calls = scheduler_ai_usage.calls + 1
		 WHERE scheduler_ai_usage.calls < $3
		 RETURNING calls`,
		ownerID, day, limit,
	).Scan(&calls)
	if errors.Is(err, sql.ErrNoRows) {
		return limit, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	return calls, true, nil
}

// AICallsUsed returns the owner's AI call count for day from PostgreSQL.
func (p *PostgresStore) AICallsUsed(ctx context.Context, ownerID, day string) (int, error) {
	var calls int
	err := p.db.QueryRowContext(
		ctx,
		`SELECT calls FROM scheduler_ai_usage WHERE owner_id = $1 AND day = $2`,
		ownerID, day,
	).Scan(&calls)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return calls, nil
}
