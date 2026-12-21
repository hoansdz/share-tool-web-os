package cache

import (
	"testing"
	"time"
)

func TestMemoryCache_IsolationAndTTL(t *testing.T) {
	c := NewMemoryCache(1024, 60)

	if err := c.Set("ownerA", "app1", "k", "valA", 1); err != nil {
		t.Fatalf("Set ownerA: %v", err)
	}
	if err := c.Set("ownerB", "app1", "k", "valB", 60); err != nil {
		t.Fatalf("Set ownerB: %v", err)
	}

	if v, ok := c.Get("ownerA", "app1", "k", ""); !ok || v != "valA" {
		t.Fatalf("unexpected ownerA value: %q ok=%v", v, ok)
	}
	if v, ok := c.Get("ownerB", "app1", "k", ""); !ok || v != "valB" {
		t.Fatalf("unexpected ownerB value: %q ok=%v", v, ok)
	}

	time.Sleep(1100 * time.Millisecond)
	if v, ok := c.Get("ownerA", "app1", "k", "fallback"); ok || v != "fallback" {
		t.Fatalf("expected expired key for ownerA, got %q ok=%v", v, ok)
	}
	if !c.Has("ownerB", "app1", "k") {
		t.Fatalf("expected ownerB key to remain valid")
	}
}
