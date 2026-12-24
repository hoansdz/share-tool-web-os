package trial

import (
	"context"
	"testing"
)

func TestFakeNotifyBridgeValidatesAndReturnsTrue(t *testing.T) {
	var b fakeNotifyBridge
	ok, err := b.Send(context.Background(), "owner-1", "proj-1", "watch", "run-1", "Alert", "Body", "k1")
	if err != nil || !ok {
		t.Fatalf("expected true, nil; got %v, %v", ok, err)
	}
	if _, err := b.Send(context.Background(), "owner-1", "proj-1", "watch", "run-1", "", "Body", "k1"); err == nil {
		t.Fatalf("expected validation error for empty title")
	}
}
