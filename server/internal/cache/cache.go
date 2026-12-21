package cache

import (
	"errors"
	"sort"
	"sync"
	"time"
)

const (
	DefaultQuotaBytes   = 10 * 1024 * 1024
	DefaultMaxTTLSecond = 86400
)

var ErrQuotaExceeded = errors.New("QUOTA_EXCEEDED")

// EntryMeta describes a cached entry without exposing unrelated apps' data.
type EntryMeta struct {
	Key        string `json:"key"`
	SizeBytes  int64  `json:"sizeBytes"`
	TTLSeconds int64  `json:"ttlSeconds"`
	ExpiresAt  string `json:"expiresAt"`
}

// Store is the pluggable backend interface for OsCache so MemoryCache can later
// be replaced by Redis with zero API changes.
// Note: MemoryCache is single-instance only and resets when Render restarts.
type Store interface {
	Set(ownerID, appID, key, value string, ttlSeconds int) error
	Get(ownerID, appID, key, defaultValue string) (string, bool)
	Has(ownerID, appID, key string) bool
	Remove(ownerID, appID, key string) bool
	Clear(ownerID, appID string) int
	Keys(ownerID, appID string) []string
	List(ownerID, appID string) []EntryMeta
	TTL(ownerID, appID, key string) int64
	GetUsage(ownerID, appID string) int64
	GetQuota() int64
	TotalUsageBytes() int64
	CleanupExpired() int
}

type cacheEntry struct {
	value     string
	sizeBytes int64
	expiresAt time.Time
}

// MemoryCache is a thread-safe in-memory TTL cache namespaced by (ownerID, appID).
type MemoryCache struct {
	mu          sync.RWMutex
	namespaces  map[string]map[string]cacheEntry
	quotaPerApp int64
	maxTTL      int
}

func NewMemoryCache(quotaBytes int64, maxTTLSeconds int) *MemoryCache {
	if quotaBytes <= 0 {
		quotaBytes = DefaultQuotaBytes
	}
	if maxTTLSeconds <= 0 {
		maxTTLSeconds = DefaultMaxTTLSecond
	}
	return &MemoryCache{
		namespaces:  make(map[string]map[string]cacheEntry),
		quotaPerApp: quotaBytes,
		maxTTL:      maxTTLSeconds,
	}
}

func nsKey(ownerID, appID string) string {
	return ownerID + "\x00" + appID
}

func (c *MemoryCache) clampTTL(ttl int) int {
	if ttl <= 0 {
		return 300
	}
	if ttl > c.maxTTL {
		return c.maxTTL
	}
	return ttl
}

func (c *MemoryCache) usageLocked(ns map[string]cacheEntry) int64 {
	var total int64
	for _, e := range ns {
		total += e.sizeBytes
	}
	return total
}

func (c *MemoryCache) pruneNamespaceLocked(ns map[string]cacheEntry, now time.Time) int {
	removed := 0
	for k, e := range ns {
		if !e.expiresAt.After(now) {
			delete(ns, k)
			removed++
		}
	}
	return removed
}

func (c *MemoryCache) evictIfNeededLocked(ns map[string]cacheEntry, needed int64) error {
	if needed > c.quotaPerApp {
		return ErrQuotaExceeded
	}
	for c.usageLocked(ns)+needed > c.quotaPerApp && len(ns) > 0 {
		var oldestKey string
		var oldestTime time.Time
		first := true
		for k, e := range ns {
			if first || e.expiresAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = e.expiresAt
				first = false
			}
		}
		delete(ns, oldestKey)
	}
	if c.usageLocked(ns)+needed > c.quotaPerApp {
		return ErrQuotaExceeded
	}
	return nil
}

func (c *MemoryCache) Set(ownerID, appID, key, value string, ttlSeconds int) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	nk := nsKey(ownerID, appID)
	ns := c.namespaces[nk]
	if ns == nil {
		ns = make(map[string]cacheEntry)
		c.namespaces[nk] = ns
	}
	c.pruneNamespaceLocked(ns, now)
	newSize := int64(len(key) + len(value))
	oldSize := int64(0)
	if old, ok := ns[key]; ok {
		oldSize = old.sizeBytes
	}
	delta := newSize - oldSize
	if delta > 0 {
		if err := c.evictIfNeededLocked(ns, delta); err != nil {
			return err
		}
	}
	ns[key] = cacheEntry{
		value:     value,
		sizeBytes: newSize,
		expiresAt: now.Add(time.Duration(c.clampTTL(ttlSeconds)) * time.Second),
	}
	return nil
}

func (c *MemoryCache) Get(ownerID, appID, key, defaultValue string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return defaultValue, false
	}
	e, ok := ns[key]
	if !ok {
		return defaultValue, false
	}
	if !e.expiresAt.After(time.Now()) {
		delete(ns, key)
		return defaultValue, false
	}
	return e.value, true
}

func (c *MemoryCache) Has(ownerID, appID, key string) bool {
	_, ok := c.Get(ownerID, appID, key, "")
	return ok
}

func (c *MemoryCache) Remove(ownerID, appID, key string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return false
	}
	if _, ok := ns[key]; !ok {
		return false
	}
	delete(ns, key)
	return true
}

func (c *MemoryCache) Clear(ownerID, appID string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	nk := nsKey(ownerID, appID)
	ns := c.namespaces[nk]
	n := len(ns)
	delete(c.namespaces, nk)
	return n
}

func (c *MemoryCache) Keys(ownerID, appID string) []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return []string{}
	}
	c.pruneNamespaceLocked(ns, time.Now())
	out := make([]string, 0, len(ns))
	for k := range ns {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func (c *MemoryCache) List(ownerID, appID string) []EntryMeta {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return []EntryMeta{}
	}
	c.pruneNamespaceLocked(ns, now)
	out := make([]EntryMeta, 0, len(ns))
	for k, e := range ns {
		ttl := int64(time.Until(e.expiresAt).Seconds())
		if ttl < 0 {
			ttl = 0
		}
		out = append(out, EntryMeta{
			Key:        k,
			SizeBytes:  e.sizeBytes,
			TTLSeconds: ttl,
			ExpiresAt:  e.expiresAt.UTC().Format(time.RFC3339),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

func (c *MemoryCache) TTL(ownerID, appID, key string) int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return -1
	}
	e, ok := ns[key]
	if !ok {
		return -1
	}
	now := time.Now()
	if !e.expiresAt.After(now) {
		delete(ns, key)
		return -1
	}
	rem := int64(e.expiresAt.Sub(now).Seconds())
	if rem < 0 {
		return 0
	}
	return rem
}

func (c *MemoryCache) GetUsage(ownerID, appID string) int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	ns := c.namespaces[nsKey(ownerID, appID)]
	if ns == nil {
		return 0
	}
	c.pruneNamespaceLocked(ns, time.Now())
	return c.usageLocked(ns)
}

func (c *MemoryCache) GetQuota() int64 {
	return c.quotaPerApp
}

func (c *MemoryCache) TotalUsageBytes() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	var total int64
	for nk, ns := range c.namespaces {
		c.pruneNamespaceLocked(ns, now)
		total += c.usageLocked(ns)
		if len(ns) == 0 {
			delete(c.namespaces, nk)
		}
	}
	return total
}

func (c *MemoryCache) CleanupExpired() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	removed := 0
	for nk, ns := range c.namespaces {
		removed += c.pruneNamespaceLocked(ns, now)
		if len(ns) == 0 {
			delete(c.namespaces, nk)
		}
	}
	return removed
}
