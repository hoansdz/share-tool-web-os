package store

import (
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5/pgconn"
)

var missingName = regexp.MustCompile(`^(?:column|relation) [\w".]+(?: of relation "\w+")? does not exist$`)

// ExplainSaveError tells the owner why a deployment was not saved, without connection details or SQL.
func ExplainSaveError(err error) string {
	const kept = "Không lưu được bản triển khai, bản đang chạy được giữ nguyên. "
	var db interface{ SQLState() string }
	if !errors.As(err, &db) {
		return kept + "Máy chủ mất kết nối tới cơ sở dữ liệu, hãy thử lại sau."
	}
	code := db.SQLState()
	switch code {
	case "42P01", "42703", "23514":
		detail := code
		// Only the schema name PostgreSQL could not find; any other text stays in the server log.
		var pg *pgconn.PgError
		if errors.As(err, &pg) && missingName.MatchString(pg.Message) {
			detail += ": " + pg.Message
		}
		return kept + "Cơ sở dữ liệu Scheduler thiếu bảng hoặc cột (mã " + detail + "). Hãy chạy server/migrations/all_scheduler_migrations.sql trên đúng cơ sở dữ liệu trong DATABASE_URL rồi thử lại."
	case "42501":
		return kept + "Tài khoản trong DATABASE_URL không có quyền ghi vào các bảng scheduler_* (mã 42501)."
	}
	return kept + "Cơ sở dữ liệu báo lỗi mã " + code + "."
}
