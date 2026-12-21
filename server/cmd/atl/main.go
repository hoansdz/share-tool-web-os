package main

import (
	"fmt"
	"os"

	"webos-autolang-scheduler/internal/weboscli"
)

// atl provides the Autolang CLI bridge inside the Linux container:
//   atl compile [file]
//   atl check [path]
//   atl run [file]
//   atl version
func main() {
	cfg := weboscli.DefaultConfig()
	args := os.Args[1:]
	if len(args) == 0 {
		fmt.Fprintln(os.Stdout, "Usage: atl <compile|check|run|version> [args]")
		os.Exit(0)
	}
	switch args[0] {
	case "version", "--version", "-v":
		fmt.Fprintf(os.Stdout, "atl (webos bridge) %s\n", weboscli.Version)
	case "compile", "check":
		os.Exit(weboscli.Run(append([]string{"compile"}, args[1:]...), cfg, os.Stdout, os.Stderr))
	case "run":
		os.Exit(weboscli.Run(append([]string{"run"}, args[1:]...), cfg, os.Stdout, os.Stderr))
	default:
		fmt.Fprintf(os.Stderr, "atl: unknown command %q (supported: compile, check, run, version)\n", args[0])
		os.Exit(2)
	}
}
