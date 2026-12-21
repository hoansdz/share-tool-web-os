package container

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"webos-autolang-scheduler/internal/workspace"
)

// LocalProcess shares one dedicated Render instance with its single owner.
// It is not a multi-tenant sandbox.
type LocalProcess struct {
	home, owner string
}

func NewLocalProcess(owner string) (*LocalProcess, error) {
	if runtime.GOOS != "linux" || os.Geteuid() <= 0 || owner == "" {
		return nil, errors.New("local-process requires Linux, a non-root user and an owner")
	}
	p := &LocalProcess{home: "/home/webos", owner: owner}
	return p, os.MkdirAll(filepath.Join(p.home, "Apps"), 0700)
}

func (p *LocalProcess) EnsureRunning(_ context.Context, userID, display string) (Info, error) {
	if userID != p.owner {
		return Info{}, ErrInvalidOwner
	}
	return Info{UserID: userID, State: StateRunning, WorkspacePath: p.home}, nil
}

func (p *LocalProcess) ExecTTY(ctx context.Context, spec ExecSpec) (Process, error) {
	if _, err := p.EnsureRunning(ctx, spec.UserID, spec.DisplayUser); err != nil {
		return nil, err
	}
	dir := spec.Cwd
	if dir == "" {
		dir = p.home
	}
	// A fresh Render instance can receive a tab before its initial file sync.
	dir = filepath.Clean(dir)
	if strings.HasPrefix(dir, filepath.Join(p.home, "Apps")+string(os.PathSeparator)) {
		rel, err := filepath.Rel(p.home, dir)
		if err != nil {
			return nil, err
		}
		safe, err := workspace.ResolveSafe(p.home, rel)
		if err != nil {
			return nil, err
		}
		if err := os.MkdirAll(safe, 0700); err != nil {
			return nil, err
		}
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, err
	}
	if real != p.home && !strings.HasPrefix(real, p.home+string(os.PathSeparator)) {
		return nil, errors.New("invalid terminal directory")
	}
	// The session owns this process across WebSocket reconnects. Never inherit
	// service credentials, caller-supplied commands or arbitrary environment.
	cmd := exec.Command("/bin/bash", "--noprofile", "--norc", "-i")
	cmd.Dir = real
	cmd.Env = []string{"HOME=" + p.home, "USER=webos", "SHELL=/bin/bash", "LANG=C.UTF-8", "TERM=xterm-256color", "COLORTERM=truecolor", "PATH=" + p.home + "/.local/bin:/usr/local/bin:/usr/bin:/bin"}
	return startWithPTY(cmd, spec.Cols, spec.Rows)
}
