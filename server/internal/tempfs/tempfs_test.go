package tempfs

import (
	"errors"
	"testing"
)

func TestRunSpace_CRUDAndSecurity(t *testing.T) {
	root := t.TempDir()
	rs, err := NewRunSpace(Config{RootDir: root, QuotaBytes: 1024, MaxFiles: 5}, "owner-1", "app-1", "task-1", "run-1")
	if err != nil {
		t.Fatalf("NewRunSpace: %v", err)
	}
	defer rs.Destroy()

	// Unicode / Vietnamese write & read
	if err := rs.WriteText("docs/xin-chao.txt", "Xin chào Việt Nam"); err != nil {
		t.Fatalf("WriteText: %v", err)
	}
	got, err := rs.ReadText("docs/xin-chao.txt")
	if err != nil || got != "Xin chào Việt Nam" {
		t.Fatalf("ReadText mismatch: %q err=%v", got, err)
	}

	// Base64
	if err := rs.WriteBase64("bin/data.bin", "AQIDBA=="); err != nil {
		t.Fatalf("WriteBase64: %v", err)
	}
	b64, err := rs.ReadBase64("bin/data.bin")
	if err != nil || b64 != "AQIDBA==" {
		t.Fatalf("ReadBase64 mismatch: %q err=%v", b64, err)
	}

	// Path traversal blocked
	if err := rs.WriteText("../escape.txt", "nope"); !errors.Is(err, ErrInvalidPath) {
		t.Fatalf("expected ErrInvalidPath for traversal, got %v", err)
	}
	if err := rs.WriteText("/abs.txt", "nope"); !errors.Is(err, ErrInvalidPath) {
		t.Fatalf("expected ErrInvalidPath for absolute path, got %v", err)
	}

	// Quota enforced
	big := make([]byte, 2048)
	if err := rs.WriteBytes("big.bin", big); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded, got %v", err)
	}

	// Copy & Move
	if err := rs.Copy("docs/xin-chao.txt", "docs/copy.txt"); err != nil {
		t.Fatalf("Copy: %v", err)
	}
	if err := rs.Move("docs/copy.txt", "docs/moved.txt"); err != nil {
		t.Fatalf("Move: %v", err)
	}
	if ok, _ := rs.Exists("docs/copy.txt"); ok {
		t.Fatalf("expected copy.txt to be removed after move")
	}

	// Clear
	if err := rs.Clear(); err != nil {
		t.Fatalf("Clear: %v", err)
	}
	if rs.GetUsage() != 0 {
		t.Fatalf("expected usage 0 after clear, got %d", rs.GetUsage())
	}
}
