package container

import (
	"context"
	"strings"
	"testing"
)

func TestSanitizeAndContainerName(t *testing.T) {
	if _, err := SanitizeUserID(""); err == nil {
		t.Fatal("expected error for empty userID")
	}
	name1, err := ContainerName("user-a")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	name2, err := ContainerName("user-b")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if name1 == name2 {
		t.Fatalf("expected isolated container names, got same %q", name1)
	}
	if got := SanitizeDisplayUser("Ngọc Hoàn!"); got != "ngochoan" {
		t.Fatalf("unexpected display user: %q", got)
	}
	if got := SanitizeDisplayUser("Đặng Minh Tuấn"); got != "dangminhtuan" {
		t.Fatalf("unexpected display user: %q", got)
	}
	if got := SanitizeDisplayUser("   "); got != "webos" {
		t.Fatalf("expected fallback webos, got %q", got)
	}
}

func TestDockerIsolationFlags(t *testing.T) {
	cfg := DefaultConfig()
	cfg.NetworkName = "webos-isolated"
	mgr, err := NewDockerManager(cfg)
	if err != nil {
		t.Fatalf("NewDockerManager failed: %v", err)
	}
	args := mgr.BuildCreateArgs("webos-term-u1", "/tmp/ws/u1/home", "Hoan")
	joined := strings.Join(args, " ")

	mustContain := []string{
		"--user 1000:1000",
		"--cap-drop ALL",
		"no-new-privileges:true",
		"--memory 2048m",
		"--pids-limit 256",
		"--network webos-isolated",
		"WEBOS_DISPLAY_USER=hoan",
	}
	for _, s := range mustContain {
		if !strings.Contains(joined, s) {
			t.Errorf("expected docker args to contain %q, got: %s", s, joined)
		}
	}
	if strings.Contains(joined, "docker.sock") || strings.Contains(joined, "--privileged") {
		t.Fatalf("user container must NEVER mount docker socket or run privileged: %s", joined)
	}
}

func TestBlockedContainerEnv(t *testing.T) {
	blocked := []string{
		"SUPABASE_SERVICE_ROLE_KEY=secret",
		"DATABASE_URL=postgres://...",
		"TERMINAL_AUTH_SECRET=xyz",
		"SCHEDULER_API_TOKEN=abc",
		"AWS_SECRET_ACCESS_KEY=123",
	}
	for _, kv := range blocked {
		if isAllowedContainerEnv(kv) {
			t.Errorf("expected %q to be blocked from user container", kv)
		}
	}
	allowed := []string{
		"WEBOS_API_URL=http://webos-gateway",
		"WEBOS_SESSION_SCOPE=user:abc",
		"LANG=C.UTF-8",
	}
	for _, kv := range allowed {
		if !isAllowedContainerEnv(kv) {
			t.Errorf("expected %q to be allowed", kv)
		}
	}
}

func TestConfigValidation(t *testing.T) {
	cfg := DefaultConfig()
	if err := cfg.Validate(); err != nil {
		t.Fatalf("default config should be valid: %v", err)
	}
	cfg.MemoryLimitMB = 16
	if err := cfg.Validate(); err == nil {
		t.Fatal("expected error for tiny memory limit")
	}
	_ = context.Background()
}
