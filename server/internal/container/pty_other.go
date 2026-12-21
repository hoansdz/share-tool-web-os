//go:build !linux

package container

import (
	"os/exec"
	"sync"
)

type pipeProcess struct {
	cmd    *exec.Cmd
	stdin  interface{ Write([]byte) (int, error); Close() error }
	stdout interface{ Read([]byte) (int, error); Close() error }
	once   sync.Once
}

// startWithPTY falls back to standard pipes on non-Linux hosts (e.g. local Windows dev/tests).
// On Linux production hosts, pty_linux.go uses /dev/ptmx and TIOCSWINSZ for native PTY resize.
func startWithPTY(cmd *exec.Cmd, _ int, _ int) (Process, error) {
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return &pipeProcess{cmd: cmd, stdin: stdin, stdout: stdout}, nil
}

func (p *pipeProcess) Read(b []byte) (int, error)  { return p.stdout.Read(b) }
func (p *pipeProcess) Write(b []byte) (int, error) { return p.stdin.Write(b) }
func (p *pipeProcess) Resize(_, _ int) error       { return nil }

func (p *pipeProcess) Wait() (int, error) {
	err := p.cmd.Wait()
	if err == nil {
		return 0, nil
	}
	if exitErr, ok := err.(*exec.ExitError); ok {
		return exitErr.ExitCode(), nil
	}
	return -1, err
}

func (p *pipeProcess) Close() error {
	var err error
	p.once.Do(func() {
		_ = p.stdin.Close()
		_ = p.stdout.Close()
		if p.cmd.Process != nil {
			err = p.cmd.Process.Kill()
		}
	})
	return err
}
