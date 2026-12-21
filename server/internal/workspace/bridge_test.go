package workspace

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveSafeAndExclusions(t *testing.T) {
	root := t.TempDir()
	if _, err := ResolveSafe(root, "../../etc/passwd"); err == nil {
		t.Fatal("expected traversal to be rejected")
	}
	if !IsExcluded("Apps/my-app/node_modules/pkg/index.js") {
		t.Fatal("expected node_modules to be excluded")
	}
	if !IsExcluded(".cache/fontconfig") {
		t.Fatal("expected .cache to be excluded")
	}
	if !IsExcluded("Apps/my-app/.git/config") {
		t.Fatal("expected .git to be excluded")
	}
	if !IsExcluded("Apps/my-app/.env") {
		t.Fatal("expected .env to be excluded")
	}
	if !IsExcluded("Apps/my-app/server.pem") {
		t.Fatal("expected .pem to be excluded")
	}
	if IsExcluded("Apps/my-app/.env.example") {
		t.Fatal("expected .env.example not to be excluded")
	}
	if IsExcluded("Apps/my-app/main.atl") {
		t.Fatal("expected main.atl not to be excluded")
	}
}

func TestScopedScanMkdirRename(t *testing.T) {
	root := t.TempDir()
	if err := MkdirSafe(root, "Apps/alpha"); err != nil {
		t.Fatalf("MkdirSafe failed: %v", err)
	}
	if err := WriteAtomic(root, "Apps/alpha/main.atl", []byte("class App {}")); err != nil {
		t.Fatalf("WriteAtomic alpha failed: %v", err)
	}
	if err := WriteAtomic(root, "Apps/beta/main.atl", []byte("class Beta {}")); err != nil {
		t.Fatalf("WriteAtomic beta failed: %v", err)
	}
	if err := RenameSafe(root, "Apps/alpha/main.atl", "Apps/alpha/app.atl"); err != nil {
		t.Fatalf("RenameSafe failed: %v", err)
	}
	entries, err := ScanScoped(root, "Apps/alpha")
	if err != nil {
		t.Fatalf("ScanScoped failed: %v", err)
	}
	if len(entries) != 1 || entries[0].Path != "Apps/alpha/app.atl" {
		t.Fatalf("expected only Apps/alpha/app.atl, got %+v", entries)
	}
}

func TestAtomicWriteAndScan(t *testing.T) {
	root := t.TempDir()
	if err := WriteAtomic(root, "Documents/hello.txt", []byte("Hello WebOS")); err != nil {
		t.Fatalf("WriteAtomic failed: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(root, "Apps/demo/node_modules"), 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(root, "Apps/demo/node_modules/x.js"), []byte("ignored"), 0o644)

	entries, err := Scan(root)
	if err != nil {
		t.Fatalf("Scan failed: %v", err)
	}
	if len(entries) != 1 || entries[0].Path != "Documents/hello.txt" {
		t.Fatalf("expected only Documents/hello.txt, got %+v", entries)
	}
}
