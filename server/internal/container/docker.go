package container

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DockerManager implements Manager using the Docker CLI with strict container isolation.
// User containers NEVER receive the docker socket, privileged mode, or host secrets.
type DockerManager struct {
	cfg Config
	mu  sync.Mutex
}

// NewDockerManager constructs a Docker-backed ContainerManager.
func NewDockerManager(cfg Config) (*DockerManager, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	return &DockerManager{cfg: cfg}, nil
}

// BuildCreateArgs returns the exact docker create flags enforcing isolation and resource limits.
func (d *DockerManager) BuildCreateArgs(name, workspacePath, displayUser string) []string {
	args := []string{
		"create",
		"--name", name,
		"--hostname", "webos",
		"--user", "1000:1000",
		"--init",
		"--interactive",
		"--tty",
		"--cap-drop", "ALL",
		"--security-opt", "no-new-privileges:true",
		"--memory", fmt.Sprintf("%dm", d.cfg.MemoryLimitMB),
		"--memory-swap", fmt.Sprintf("%dm", d.cfg.MemoryLimitMB),
		"--cpus", strconv.FormatFloat(d.cfg.CPULimit, 'f', 2, 64),
		"--pids-limit", strconv.Itoa(d.cfg.PIDsLimit),
		"--env", "HOME=/home/webos",
		"--env", "SHELL=/bin/bash",
		"--env", "TERM=xterm-256color",
		"--env", "COLORTERM=truecolor",
		"--env", "LANG=C.UTF-8",
		"--env", "WEBOS_HOME=/home/webos",
		"--env", "WEBOS_DISPLAY_USER=" + SanitizeDisplayUser(displayUser),
		"--mount", fmt.Sprintf("type=bind,source=%s,target=/home/webos", workspacePath),
	}
	if d.cfg.SeccompProfile != "" {
		args = append(args, "--security-opt", "seccomp="+d.cfg.SeccompProfile)
	}
	if d.cfg.NetworkName != "" {
		args = append(args, "--network", d.cfg.NetworkName)
	}
	args = append(args, d.cfg.RuntimeImage, "sleep", "infinity")
	return args
}

func (d *DockerManager) workspaceFor(userID string) (string, error) {
	slug, err := SanitizeUserID(userID)
	if err != nil {
		return "", err
	}
	root := filepath.Clean(d.cfg.WorkspaceRoot)
	full := filepath.Join(root, slug, "home")
	if !strings.HasPrefix(full, root+string(os.PathSeparator)) {
		return "", ErrInvalidOwner
	}
	return full, nil
}

func (d *DockerManager) ensureWorkspaceDirs(workspacePath string) error {
	subdirs := []string{
		"", "Apps", "Desktop", "Documents", "Downloads", "Pictures",
		"Music", "Videos", ".config", ".local/bin", ".local/share/webos/examples", ".cache",
	}
	for _, sub := range subdirs {
		if err := os.MkdirAll(filepath.Join(workspacePath, sub), 0o755); err != nil {
			return err
		}
	}
	return nil
}

func (d *DockerManager) runDocker(ctx context.Context, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "docker", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("docker %s failed: %w: %s", args[0], err, strings.TrimSpace(stderr.String()))
	}
	return strings.TrimSpace(stdout.String()), nil
}

func (d *DockerManager) Inspect(ctx context.Context, userID string) (Info, error) {
	name, err := ContainerName(userID)
	if err != nil {
		return Info{}, err
	}
	ws, err := d.workspaceFor(userID)
	if err != nil {
		return Info{}, err
	}
	out, err := d.runDocker(ctx, "inspect", "-f", "{{.Id}}|{{.State.Status}}", name)
	if err != nil {
		return Info{UserID: userID, Name: name, State: StateMissing, WorkspacePath: ws}, ErrNotFound
	}
	parts := strings.SplitN(out, "|", 2)
	id := parts[0]
	status := ""
	if len(parts) > 1 {
		status = parts[1]
	}
	state := StateStopped
	switch status {
	case "running":
		state = StateRunning
	case "created":
		state = StateCreated
	case "paused":
		state = StateSuspended
	}
	return Info{
		ID:            id,
		UserID:        userID,
		Name:          name,
		Image:         d.cfg.RuntimeImage,
		State:         state,
		WorkspacePath: ws,
		LastActiveAt:  time.Now().UTC(),
	}, nil
}

func (d *DockerManager) EnsureRunning(ctx context.Context, userID string, displayUser string) (Info, error) {
	if !d.cfg.Enabled {
		return Info{}, ErrDisabled
	}
	d.mu.Lock()
	defer d.mu.Unlock()

	info, err := d.Inspect(ctx, userID)
	if err == nil {
		if info.State == StateRunning {
			return info, nil
		}
		if _, startErr := d.runDocker(ctx, "start", info.Name); startErr != nil {
			return Info{}, startErr
		}
		info.State = StateRunning
		info.LastActiveAt = time.Now().UTC()
		return info, nil
	}

	if err := d.ensureWorkspaceDirs(info.WorkspacePath); err != nil {
		return Info{}, err
	}
	args := d.BuildCreateArgs(info.Name, info.WorkspacePath, displayUser)
	id, createErr := d.runDocker(ctx, args...)
	if createErr != nil {
		return Info{}, createErr
	}
	if _, startErr := d.runDocker(ctx, "start", info.Name); startErr != nil {
		return Info{}, startErr
	}
	return Info{
		ID:            id,
		UserID:        userID,
		Name:          info.Name,
		Image:         d.cfg.RuntimeImage,
		State:         StateRunning,
		WorkspacePath: info.WorkspacePath,
		CreatedAt:     time.Now().UTC(),
		LastActiveAt:  time.Now().UTC(),
	}, nil
}

func (d *DockerManager) Start(ctx context.Context, userID string) (Info, error) {
	name, err := ContainerName(userID)
	if err != nil {
		return Info{}, err
	}
	if _, err := d.runDocker(ctx, "start", name); err != nil {
		return Info{}, err
	}
	return d.Inspect(ctx, userID)
}

func (d *DockerManager) Stop(ctx context.Context, userID string) (Info, error) {
	name, err := ContainerName(userID)
	if err != nil {
		return Info{}, err
	}
	if _, err := d.runDocker(ctx, "stop", "-t", "5", name); err != nil {
		return Info{}, err
	}
	return d.Inspect(ctx, userID)
}

func (d *DockerManager) Restart(ctx context.Context, userID string) (Info, error) {
	name, err := ContainerName(userID)
	if err != nil {
		return Info{}, err
	}
	if _, err := d.runDocker(ctx, "restart", "-t", "5", name); err != nil {
		return Info{}, err
	}
	return d.Inspect(ctx, userID)
}

func (d *DockerManager) Destroy(ctx context.Context, userID string, deleteWorkspace bool) error {
	name, err := ContainerName(userID)
	if err != nil {
		return err
	}
	_, _ = d.runDocker(ctx, "rm", "-f", name)
	if deleteWorkspace {
		ws, err := d.workspaceFor(userID)
		if err != nil {
			return err
		}
		return os.RemoveAll(filepath.Dir(ws))
	}
	return nil
}

func (d *DockerManager) List(ctx context.Context) ([]Info, error) {
	out, err := d.runDocker(ctx, "ps", "-a", "--filter", "name=webos-term-", "--format", "{{.ID}}|{{.Names}}|{{.Image}}|{{.State}}")
	if err != nil {
		return nil, err
	}
	if out == "" {
		return nil, nil
	}
	var list []Info
	for _, line := range strings.Split(out, "\n") {
		parts := strings.SplitN(line, "|", 4)
		if len(parts) < 4 {
			continue
		}
		state := StateStopped
		if parts[3] == "running" {
			state = StateRunning
		}
		list = append(list, Info{
			ID:    parts[0],
			Name:  parts[1],
			Image: parts[2],
			State: state,
		})
	}
	return list, nil
}

// ExecTTY starts an interactive process inside the user's container.
// Uses tmux when available so sessions survive browser refreshes and reconnects.
func (d *DockerManager) ExecTTY(ctx context.Context, spec ExecSpec) (Process, error) {
	name, err := ContainerName(spec.UserID)
	if err != nil {
		return nil, err
	}
	cwd := spec.Cwd
	if cwd == "" {
		cwd = "/home/webos"
	}
	args := []string{
		"exec", "-i", "-t",
		"-w", cwd,
		"-e", "TERM=xterm-256color",
		"-e", "COLORTERM=truecolor",
		"-e", "WEBOS_DISPLAY_USER=" + SanitizeDisplayUser(spec.DisplayUser),
	}
	if spec.Cols > 0 {
		args = append(args, "-e", "COLUMNS="+strconv.Itoa(spec.Cols))
	}
	if spec.Rows > 0 {
		args = append(args, "-e", "LINES="+strconv.Itoa(spec.Rows))
	}
	for _, kv := range spec.Env {
		if isAllowedContainerEnv(kv) {
			args = append(args, "-e", kv)
		}
	}
	args = append(args, name)
	if len(spec.Cmd) > 0 {
		args = append(args, spec.Cmd...)
	} else {
		// Prefer tmux session persistence per terminal session ID, falling back to login bash.
		tmuxName := "s_" + SanitizeDisplayUser(spec.SessionID)
		args = append(args, "/bin/bash", "-lc", fmt.Sprintf("if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s %s; else exec /bin/bash -l; fi", tmuxName))
	}

	cmd := exec.CommandContext(ctx, "docker", args...)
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
	return &dockerProcess{cmd: cmd, stdin: stdin, stdout: stdout}, nil
}

// isAllowedContainerEnv blocks host secrets from leaking into user containers.
func isAllowedContainerEnv(kv string) bool {
	key := kv
	if idx := strings.IndexByte(kv, '='); idx >= 0 {
		key = kv[:idx]
	}
	upper := strings.ToUpper(key)
	blockedPrefixes := []string{
		"SUPABASE_", "DATABASE_", "PG", "SCHEDULER_API_TOKEN",
		"AWS_", "SECRET", "SERVICE_ROLE", "TERMINAL_AUTH_SECRET",
	}
	for _, p := range blockedPrefixes {
		if strings.HasPrefix(upper, p) || strings.Contains(upper, "SERVICE_ROLE") {
			return false
		}
	}
	return true
}

type dockerProcess struct {
	cmd    *exec.Cmd
	stdin  interface{ Write([]byte) (int, error); Close() error }
	stdout interface{ Read([]byte) (int, error); Close() error }
	once   sync.Once
}

func (p *dockerProcess) Read(b []byte) (int, error)  { return p.stdout.Read(b) }
func (p *dockerProcess) Write(b []byte) (int, error) { return p.stdin.Write(b) }
func (p *dockerProcess) Resize(cols, rows int) error {
	// Actual PTY ioctl resize requires a native Linux PTY wrapper around docker exec;
	// on non-Linux hosts or pipe fallback this is a no-op.
	return nil
}
func (p *dockerProcess) Wait() (int, error) {
	err := p.cmd.Wait()
	if err == nil {
		return 0, nil
	}
	if exitErr, ok := err.(*exec.ExitError); ok {
		return exitErr.ExitCode(), nil
	}
	return -1, err
}
func (p *dockerProcess) Close() error {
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
