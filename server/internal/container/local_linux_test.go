package container

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOwnerShell(t *testing.T) {
	home := t.TempDir()
	p := &LocalProcess{home: home, owner: "owner"}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if _, err := p.EnsureRunning(ctx, "another", ""); err == nil {
		t.Fatal("non-owner allowed")
	}
	link := filepath.Join(home, "outside")
	if err := os.Symlink("/", link); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"/", link} {
		if _, err := p.ExecTTY(ctx, ExecSpec{UserID: "owner", Cwd: dir}); err == nil {
			t.Fatal("bad cwd")
		}
	}
	t.Setenv("TERMINAL_AUTH_SECRET", "should-not-be-in-shell")
	dir := filepath.Join(home, "Apps", "sample")
	proc, err := p.ExecTTY(ctx, ExecSpec{UserID: "owner", Cwd: dir, Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer proc.Close()
	cancel()
	if err := proc.Resize(99, 33); err != nil {
		t.Fatal(err)
	}
	_, err = io.WriteString(proc, "pwd; stty size; printenv TERMINAL_AUTH_SECRET; exit 0\n")
	if err != nil {
		t.Fatal(err)
	}
	out, _ := io.ReadAll(proc)
	code, err := proc.Wait()
	if err != nil || code != 0 || !strings.Contains(string(out), dir) || !strings.Contains(string(out), "33 99") || strings.Contains(string(out), "should-not-be-in-shell") {
		t.Fatalf("shell result %d %v %q", code, err, out)
	}
}
