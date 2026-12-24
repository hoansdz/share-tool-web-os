package store

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

type fakeDBError string

func (e fakeDBError) Error() string    { return "secret host db.internal" }
func (e fakeDBError) SQLState() string { return string(e) }

func TestExplainSaveError(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{fmt.Errorf("insert: %w", fakeDBError("42P01")), "all_scheduler_migrations.sql"},
		{fakeDBError("42703"), "all_scheduler_migrations.sql"},
		{fakeDBError("42501"), "không có quyền"},
		{fakeDBError("40P01"), "40P01"},
		{errors.New("dial db.internal"), "mất kết nối"},
	}
	for _, c := range cases {
		got := ExplainSaveError(c.err)
		if !strings.Contains(got, c.want) || strings.Contains(got, "db.internal") {
			t.Errorf("%v: %q", c.err, got)
		}
	}
}
