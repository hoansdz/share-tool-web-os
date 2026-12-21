//go:build cgo && !netgo

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sync"

	"webos-autolang-scheduler/internal/executor"
)

func main() {
	raw, err := io.ReadAll(os.Stdin)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to read stdin: %v\n", err)
		os.Exit(1)
	}

	var req executor.ExecutionRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		fmt.Fprintf(os.Stderr, "invalid execution request JSON: %v\n", err)
		os.Exit(1)
	}

	var mu sync.Mutex
	enc := json.NewEncoder(os.Stdout)
	emit := func(ev executor.StreamEvent) {
		mu.Lock()
		defer mu.Unlock()
		_ = enc.Encode(ev)
	}

	res := executor.ExecuteScript(req, emit)
	emit(executor.StreamEvent{Type: "result", Result: &res})
}
