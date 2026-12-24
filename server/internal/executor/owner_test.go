package executor

import (
	"context"
	"strings"
	"testing"
)

func TestHostServicesRefuseARunWithoutOwner(t *testing.T) {
	s := &RuntimeServices{}
	for _, service := range []string{"cache", "temp", "cloud", "http", "task", "ai"} {
		resp := s.handleRPC(context.Background(), ExecutionRequest{Permissions: []string{service}}, nil, &RPCRequest{Service: service})
		if !strings.Contains(resp.Error, "không có chủ sở hữu") {
			t.Fatalf("%s: got %+v", service, resp)
		}
	}
}
