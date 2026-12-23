package cloud

import (
	"strings"
	"testing"

	"webos-autolang-scheduler/internal/executor"
)

var _ executor.CloudBridge = (*MemoryBridge)(nil)

func TestMemoryBridgeKeepsFilesPerProject(t *testing.T) {
	b := NewMemoryBridge()
	if err := b.WriteText("o", "app-one", "a/b.txt", "hello"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ReadText("o", "app-two", "a/b.txt"); err == nil || !strings.HasPrefix(err.Error(), "FILE_NOT_FOUND:") {
		t.Fatalf("err=%v", err)
	}
	if err := b.WriteText("o", "app-one", "../x", ""); err == nil || !strings.HasPrefix(err.Error(), "INVALID_PATH:") {
		t.Fatalf("err=%v", err)
	}
	if err := b.Move("o", "app-one", "a/b.txt", "a/c.txt"); err != nil {
		t.Fatal(err)
	}
	root, _ := b.List("o", "app-one", "")
	inner, _ := b.List("o", "app-one", "a")
	if !strings.Contains(root, `"name":"a","path":"a","isDir":true`) || !strings.Contains(inner, `"path":"a/c.txt","isDir":false,"size":5`) {
		t.Fatalf("root=%s inner=%s", root, inner)
	}
	if err := b.SetKV("o", "app-one", "k", "v", "string"); err != nil {
		t.Fatal(err)
	}
	if keys, _ := b.KeysKV("o", "app-one"); keys != `["k"]` {
		t.Fatalf("keys=%s", keys)
	}
	if used, _ := b.GetUsage("o", "app-one"); used != 7 {
		t.Fatalf("usage=%d", used)
	}
}
