package container

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config defines container isolation and resource limits for user Linux environments.
type Config struct {
	Enabled           bool
	Driver            string // "docker" or "memory" (for tests / dry-run)
	RuntimeImage      string
	WorkspaceRoot     string
	HostWorkspaceRoot string // Optional host path corresponding to WorkspaceRoot when Terminal Service runs in Docker
	NetworkName       string
	MaxSessionsUser   int
	MemoryLimitMB     int
	CPULimit          float64
	PIDsLimit         int
	DiskLimitMB       int
	IdleTimeout       time.Duration
	ReconnectTimeout  time.Duration
	SeccompProfile    string
	DisableReadOnlyFS bool
}

// DefaultConfig loads container settings from environment variables with safe defaults.
func DefaultConfig() Config {
	return Config{
		Enabled:           envBool("TERMINAL_ENABLED", true),
		Driver:            envString("TERMINAL_CONTAINER_DRIVER", "docker"),
		RuntimeImage:      envString("TERMINAL_RUNTIME_IMAGE", "webos-terminal-runtime:latest"),
		WorkspaceRoot:     envString("TERMINAL_WORKSPACE_ROOT", "/var/lib/webos/workspaces"),
		HostWorkspaceRoot: envString("TERMINAL_HOST_WORKSPACE_ROOT", ""),
		NetworkName:       envString("TERMINAL_CONTAINER_NETWORK", "webos-user-net"),
		MaxSessionsUser:  envInt("TERMINAL_MAX_SESSIONS_PER_USER", 5),
		MemoryLimitMB:    envInt("TERMINAL_MEMORY_LIMIT_MB", 2048),
		CPULimit:         envFloat("TERMINAL_CPU_LIMIT", 1.0),
		PIDsLimit:        envInt("TERMINAL_PIDS_LIMIT", 256),
		DiskLimitMB:      envInt("TERMINAL_DISK_LIMIT_MB", 5120),
		IdleTimeout:      time.Duration(envInt("TERMINAL_IDLE_TIMEOUT_SECONDS", 1800)) * time.Second,
		ReconnectTimeout: time.Duration(envInt("TERMINAL_RECONNECT_TIMEOUT_SECONDS", 300)) * time.Second,
		SeccompProfile:   envString("TERMINAL_SECCOMP_PROFILE", ""),
	}
}

// Validate checks that resource limits and configuration values are safe.
func (c Config) Validate() error {
	if c.MaxSessionsUser < 1 {
		return fmt.Errorf("max sessions per user must be >= 1")
	}
	if c.MemoryLimitMB < 64 {
		return fmt.Errorf("memory limit must be >= 64 MB")
	}
	if c.CPULimit <= 0 {
		return fmt.Errorf("cpu limit must be > 0")
	}
	if c.PIDsLimit < 16 {
		return fmt.Errorf("pids limit must be >= 16")
	}
	if c.DiskLimitMB < 64 {
		return fmt.Errorf("disk limit must be >= 64 MB")
	}
	if strings.TrimSpace(c.RuntimeImage) == "" {
		return fmt.Errorf("runtime image is required")
	}
	return nil
}

func envString(key, fallback string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	return v
}

func envBool(key string, fallback bool) bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv(key)))
	if v == "" {
		return fallback
	}
	return v == "1" || v == "true" || v == "yes"
}

func envInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func envFloat(key string, fallback float64) float64 {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil {
		return fallback
	}
	return n
}
