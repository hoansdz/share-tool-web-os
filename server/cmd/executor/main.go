//go:build cgo

package main

import "webos-autolang-scheduler/internal/executor"

func main() {
	executor.RunSubprocess()
}
