package monitor

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// Render Free 512 MiB container thresholds
	ThresholdLowMB      = 200
	ThresholdMidMB      = 300
	ThresholdPauseMB    = 380
	ThresholdProtectMB  = 450
	DefaultLimitMB      = 512
	HysteresisMarginMB  = 20
	HysteresisMinStable = 5 * time.Second
)

// Snapshot represents container-level memory/CPU telemetry and recommended concurrency.
type Snapshot struct {
	MemoryUsedBytes    uint64  `json:"memoryUsedBytes"`
	MemoryLimitBytes   uint64  `json:"memoryLimitBytes"`
	MemoryUsedMB       float64 `json:"memoryUsedMB"`
	MemoryLimitMB      float64 `json:"memoryLimitMB"`
	MemorySource       string  `json:"memorySource"` // "cgroup-v2" | "cgroup-v1" | "go-runtime"
	CPUPercent         float64 `json:"cpuPercent"`
	Goroutines         int     `json:"goroutines"`
	BaseWorkers        int     `json:"baseWorkers"`
	AllowedWorkers     int     `json:"allowedWorkers"`
	AcceptingNewTasks  bool    `json:"acceptingNewTasks"`
	MemoryProtection   bool    `json:"memoryProtection"`
	MeasuredAt         string  `json:"measuredAt"`
}

// Monitor samples container memory/CPU and computes dynamic worker concurrency with hysteresis.
type Monitor struct {
	mu             sync.Mutex
	baseWorkers    int
	allowedWorkers int
	lastChangeAt   time.Time
	lastSnap       Snapshot
}

func New(baseWorkers int) *Monitor {
	if baseWorkers <= 0 {
		baseWorkers = 3
	}
	m := &Monitor{
		baseWorkers:    baseWorkers,
		allowedWorkers: baseWorkers,
		lastChangeAt:   time.Now().UTC(),
	}
	m.Sample(time.Now().UTC())
	return m
}

func readUintFile(path string) (uint64, bool) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, false
	}
	text := strings.TrimSpace(string(raw))
	if text == "" || text == "max" {
		return 0, false
	}
	v, err := strconv.ParseUint(text, 10, 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

func readMemory() (used uint64, limit uint64, source string) {
	// cgroup v2 (standard on modern Linux containers / Render)
	if u, ok := readUintFile("/sys/fs/cgroup/memory.current"); ok {
		lim, okLim := readUintFile("/sys/fs/cgroup/memory.max")
		if !okLim || lim == 0 || lim > uint64(64)*1024*1024*1024 {
			lim = uint64(DefaultLimitMB) * 1024 * 1024
		}
		return u, lim, "cgroup-v2"
	}
	// cgroup v1 fallback
	if u, ok := readUintFile("/sys/fs/cgroup/memory/memory.usage_in_bytes"); ok {
		lim, okLim := readUintFile("/sys/fs/cgroup/memory/memory.limit_in_bytes")
		if !okLim || lim == 0 || lim > uint64(64)*1024*1024*1024 {
			lim = uint64(DefaultLimitMB) * 1024 * 1024
		}
		return u, lim, "cgroup-v1"
	}
	// Cross-platform fallback (Windows/macOS dev)
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	return ms.Sys, uint64(DefaultLimitMB) * 1024 * 1024, "go-runtime"
}

// ComputeAllowedWorkers applies container RAM thresholds with hysteresis so worker count
// does not thrash when memory oscillates around a boundary.
func ComputeAllowedWorkers(baseWorkers int, usedMB float64, currentAllowed int) (allowed int, accepting bool, protect bool) {
	if baseWorkers <= 0 {
		baseWorkers = 3
	}
	switch {
	case usedMB >= ThresholdProtectMB:
		return 0, false, true
	case usedMB >= ThresholdPauseMB:
		return 0, false, false
	case usedMB >= ThresholdMidMB:
		target := 2
		if target > baseWorkers {
			target = baseWorkers
		}
		if usedMB >= ThresholdMidMB+HysteresisMarginMB {
			target = 1
		}
		return target, true, false
	case usedMB >= ThresholdLowMB:
		target := baseWorkers
		if target > 2 && usedMB >= ThresholdLowMB+50 {
			target = 2
		}
		return target, true, false
	default:
		// Recover upward conservatively when well below threshold
		if currentAllowed == 0 && usedMB >= ThresholdPauseMB-HysteresisMarginMB {
			return 0, false, false
		}
		return baseWorkers, true, false
	}
}

func (m *Monitor) Sample(now time.Time) Snapshot {
	used, limit, src := readMemory()
	usedMB := float64(used) / (1024 * 1024)
	limitMB := float64(limit) / (1024 * 1024)

	m.mu.Lock()
	defer m.mu.Unlock()

	allowed, accepting, protect := ComputeAllowedWorkers(m.baseWorkers, usedMB, m.allowedWorkers)
	// Always react immediately when throttling downward or entering protection mode.
	// Apply hysteresis delay only when scaling back up.
	if allowed < m.allowedWorkers || protect {
		m.allowedWorkers = allowed
		m.lastChangeAt = now
	} else if allowed > m.allowedWorkers && now.Sub(m.lastChangeAt) >= HysteresisMinStable {
		m.allowedWorkers = allowed
		m.lastChangeAt = now
	} else if allowed == m.allowedWorkers {
		m.lastChangeAt = now
	}

	snap := Snapshot{
		MemoryUsedBytes:   used,
		MemoryLimitBytes:  limit,
		MemoryUsedMB:      usedMB,
		MemoryLimitMB:     limitMB,
		MemorySource:      src,
		Goroutines:        runtime.NumGoroutine(),
		BaseWorkers:       m.baseWorkers,
		AllowedWorkers:    m.allowedWorkers,
		AcceptingNewTasks: accepting,
		MemoryProtection:  protect,
		MeasuredAt:        now.UTC().Format(time.RFC3339),
	}
	m.lastSnap = snap
	return snap
}

func (m *Monitor) Snapshot() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.lastSnap
}

// CanAcceptTask reports whether workerIndex (0-based) is permitted to claim a new job right now.
func (m *Monitor) CanAcceptTask(workerIndex int) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.lastSnap.AcceptingNewTasks || m.lastSnap.MemoryProtection {
		return false
	}
	return workerIndex < m.allowedWorkers
}
