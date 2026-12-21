//go:build cgo && !netgo

package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"sync"

	"webos-autolang-scheduler/internal/executor"
)

func main() {
	reader := bufio.NewReaderSize(os.Stdin, 8*1024*1024)
	firstLine, err := reader.ReadBytes('\n')
	if err != nil && len(firstLine) == 0 {
		fmt.Fprintf(os.Stderr, "failed to read execution request: %v\n", err)
		os.Exit(1)
	}

	var req executor.ExecutionRequest
	if err := json.Unmarshal(firstLine, &req); err != nil {
		fmt.Fprintf(os.Stderr, "invalid execution request JSON: %v\n", err)
		os.Exit(1)
	}

	var outMu sync.Mutex
	enc := json.NewEncoder(os.Stdout)
	emit := func(ev executor.StreamEvent) {
		outMu.Lock()
		defer outMu.Unlock()
		_ = enc.Encode(ev)
	}

	var rpcMu sync.Mutex
	rpcSeq := 0
	rpcCaller := func(service, method string, args ...string) (string, error) {
		rpcMu.Lock()
		defer rpcMu.Unlock()
		rpcSeq++
		id := "rpc-" + strconv.Itoa(rpcSeq)
		emit(executor.StreamEvent{
			Type: "rpc",
			RPC: &executor.RPCRequest{
				ID:      id,
				Service: service,
				Method:  method,
				Args:    args,
			},
		})
		line, readErr := reader.ReadBytes('\n')
		if readErr != nil && len(line) == 0 {
			return "", fmt.Errorf("STORAGE_UNAVAILABLE: mất kết nối RPC với máy chủ (%v)", readErr)
		}
		var resp executor.RPCResponse
		if unmarshalErr := json.Unmarshal(line, &resp); unmarshalErr != nil {
			return "", fmt.Errorf("STORAGE_UNAVAILABLE: phản hồi RPC không hợp lệ")
		}
		if !resp.OK {
			return "", fmt.Errorf("%s", resp.Error)
		}
		return resp.Value, nil
	}

	res := executor.ExecuteScriptWithRPC(req, emit, rpcCaller)
	emit(executor.StreamEvent{Type: "result", Result: &res})
}
