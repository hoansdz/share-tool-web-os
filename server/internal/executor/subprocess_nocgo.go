//go:build !cgo

package executor

import (
	"fmt"
	"os"
)

// Embedded reports whether this binary can run Autolang scripts itself.
const Embedded = false

// RunSubprocess exits with an error: Autolang needs CGO.
func RunSubprocess() {
	fmt.Fprintln(os.Stderr, "bản build này không có CGO nên không chạy được Autolang")
	os.Exit(1)
}
