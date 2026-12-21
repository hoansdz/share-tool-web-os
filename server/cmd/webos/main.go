package main

import (
	"os"

	"webos-autolang-scheduler/internal/weboscli"
)

func main() {
	cfg := weboscli.DefaultConfig()
	os.Exit(weboscli.Run(os.Args[1:], cfg, os.Stdout, os.Stderr))
}
