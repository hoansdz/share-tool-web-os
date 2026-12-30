package weboscli

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"
)

const Version = "1.0.0"

// Config defines API gateway URLs and scoped session token used by the webos CLI.
type Config struct {
	APIBaseURL      string
	SchedulerURL    string
	SessionToken    string
	DisplayUser     string
	HomeDir         string
	OutputJSON      bool
	HTTPClient      *http.Client
}

func DefaultConfig() Config {
	home := os.Getenv("WEBOS_HOME")
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	return Config{
		APIBaseURL:   strings.TrimSuffix(envOr("WEBOS_API_URL", "http://localhost:3000"), "/"),
		SchedulerURL: strings.TrimSuffix(envOr("WEBOS_SCHEDULER_URL", "http://localhost:8787"), "/"),
		SessionToken: os.Getenv("WEBOS_SESSION_TOKEN"),
		DisplayUser:  envOr("WEBOS_DISPLAY_USER", "webos"),
		HomeDir:      home,
		HTTPClient:   &http.Client{Timeout: 30 * time.Second},
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// Run executes the webos CLI command tree and returns a POSIX exit code.
func Run(args []string, cfg Config, stdout, stderr io.Writer) int {
	// Extract global --json flag anywhere in args while preserving order
	var cleanArgs []string
	for _, a := range args {
		if a == "--json" {
			cfg.OutputJSON = true
			continue
		}
		cleanArgs = append(cleanArgs, a)
	}
	if len(cleanArgs) == 0 {
		printHelp(stdout)
		return 0
	}
	cmd := cleanArgs[0]
	rest := cleanArgs[1:]

	switch cmd {
	case "help", "--help", "-h":
		printHelp(stdout)
		return 0
	case "version", "--version", "-v":
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]string{"version": Version})
		}
		fmt.Fprintf(stdout, "webos %s\n", Version)
		return 0
	case "whoami":
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]string{"user": cfg.DisplayUser, "home": cfg.HomeDir})
		}
		fmt.Fprintln(stdout, cfg.DisplayUser)
		return 0
	case "system":
		return handleSystem(rest, cfg, stdout, stderr)
	case "project":
		return handleProject(rest, cfg, stdout, stderr)
	case "compile":
		return handleCompile(rest, cfg, stdout, stderr)
	case "app":
		return handleApp(rest, cfg, stdout, stderr)
	case "publish":
		return handlePublish(rest, cfg, stdout, stderr)
	case "schedule":
		return handleSchedule(rest, cfg, stdout, stderr)
	case "sdk", "docs":
		return handleSDK(rest, cfg, stdout, stderr)
	case "agent":
		return handleAgent(rest, cfg, stdout, stderr)
	case "preview":
		return forwardAction("studio", rest, cfg, stdout, stderr)
	case "open", "studio", "run", "install", "notify", "clipboard", "window", "settings", "cloud", "logs":
		return forwardAction(cmd, rest, cfg, stdout, stderr)
	case "completion":
		return handleCompletion(rest, stdout)
	default:
		fmt.Fprintf(stderr, "webos: unknown command %q (run 'webos help')\n", cmd)
		return 2
	}
}

func printHelp(w io.Writer) {
	fmt.Fprintln(w, `WebOS CLI - control WebOS applications, projects, compiler, and scheduler.

Usage:
  webos <command> [subcommand] [flags]

Commands:
  help                 Show this help message
  version              Print CLI version
  whoami               Print current WebOS user
  system info          Show WebOS environment info
  app list|info|open|close|publish
  project list|create|info|validate|tree
  compile [file|--all] Compile Autolang source via WebOS compiler
  publish [path] [--dry-run] Publish app from project directory
  agent list|status|install|update|launch [id]
  run <path>           Run app in WebOS
  install <path>       Install app into ~/Apps
  schedule list|validate|deploy|run|status|cancel|restart|logs|output|history
  cloud ls|mkdir|upload|download|usage|kv
  docs [query]         Search WebOS & Autolang SDK docs
  sdk list|search|show|examples|guide
  preview [path]       Open active project preview in App Studio
  open <path>          Open file or directory in WebOS
  studio <path>        Open project/file in App Studio
  notify <message>     Send desktop notification
  clipboard read|write Read or write WebOS clipboard
  window list          List open windows
  settings get <key>   Read WebOS setting
  logs [--follow]      Show logs
  completion bash      Output Bash completion script

Global flags:
  --json               Emit clean JSON output on stdout`)
}

func writeJSON(w io.Writer, v any) int {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	if err := enc.Encode(v); err != nil {
		return 1
	}
	return 0
}

func handleSystem(args []string, cfg Config, stdout, _ io.Writer) int {
	info := map[string]any{
		"cliVersion":   Version,
		"user":         cfg.DisplayUser,
		"home":         cfg.HomeDir,
		"apiUrl":       cfg.APIBaseURL,
		"schedulerUrl": cfg.SchedulerURL,
	}
	if cfg.OutputJSON || len(args) > 0 && args[0] == "info" {
		if cfg.OutputJSON {
			return writeJSON(stdout, info)
		}
		fmt.Fprintf(stdout, "User: %s\nHome: %s\nAPI: %s\nScheduler: %s\nCLI: %s\n",
			cfg.DisplayUser, cfg.HomeDir, cfg.APIBaseURL, cfg.SchedulerURL, Version)
		return 0
	}
	return writeJSON(stdout, info)
}

func handleProject(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: webos project <list|create|info>")
		return 2
	}
	appsDir := filepath.Join(cfg.HomeDir, "Apps")
	switch args[0] {
	case "list":
		entries, err := os.ReadDir(appsDir)
		if err != nil {
			if cfg.OutputJSON {
				return writeJSON(stdout, []any{})
			}
			fmt.Fprintln(stdout, "(no projects in ~/Apps)")
			return 0
		}
		var names []string
		for _, e := range entries {
			if e.IsDir() {
				names = append(names, e.Name())
			}
		}
		if cfg.OutputJSON {
			return writeJSON(stdout, names)
		}
		for _, n := range names {
			fmt.Fprintln(stdout, n)
		}
		return 0
	case "create":
		if len(args) < 2 {
			fmt.Fprintln(stderr, "usage: webos project create <slug>")
			return 2
		}
		slug := strings.ToLower(strings.TrimSpace(args[1]))
		dir := filepath.Join(appsDir, slug)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			fmt.Fprintf(stderr, "webos project create: %v\n", err)
			return 1
		}
		manifest := fmt.Sprintf(`{
  "id": %q,
  "name": %q,
  "version": "1.0.0",
  "author": { "name": %q },
  "engine": "autolang",
  "entry": "main.atl",
  "description": "Created from WebOS Terminal",
  "icon": "notebook",
  "multiInstance": true,
  "supportsMobile": true,
  "permissions": { "ui": true, "notifications": true },
  "limits": { "maxMemoryBytes": 16777216, "maxOpcodeCount": 2000000, "timeoutMs": 3000 },
  "ui": { "width": 640, "height": 480, "minWidth": 360, "minHeight": 280 }
}
`, slug, slug, cfg.DisplayUser)
		mainAtl := fmt.Sprintf(`class App extends Application {
    var count: Int = 0

    constructor() {
        super()
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title(%q),
            Stat(label = "Count", value = this.count.toString(), tone = Tone.INFO),
            Button(label = "+1", tone = ButtonTone.PRIMARY, onClick = {
                this.count = this.count + 1
            })
        ])
    }
}
`, slug)
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(manifest), 0o644); err != nil {
			fmt.Fprintf(stderr, "webos project create: %v\n", err)
			return 1
		}
		if err := os.WriteFile(filepath.Join(dir, "main.atl"), []byte(mainAtl), 0o644); err != nil {
			fmt.Fprintf(stderr, "webos project create: %v\n", err)
			return 1
		}
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]string{"id": slug, "path": dir})
		}
		fmt.Fprintf(stdout, "Created project %s at %s\n", slug, dir)
		return 0
	case "info":
		cwd, _ := os.Getwd()
		manifestPath := filepath.Join(cwd, "manifest.json")
		raw, err := os.ReadFile(manifestPath)
		if err != nil {
			fmt.Fprintf(stderr, "webos project info: manifest.json not found in %s\n", cwd)
			return 1
		}
		fmt.Fprintln(stdout, string(raw))
		return 0
	case "validate":
		cwd, _ := os.Getwd()
		manifestPath := filepath.Join(cwd, "manifest.json")
		raw, err := os.ReadFile(manifestPath)
		if err != nil {
			fmt.Fprintf(stderr, "webos project validate: manifest.json not found in %s\n", cwd)
			return 1
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			fmt.Fprintf(stderr, "webos project validate: invalid manifest.json: %v\n", err)
			return 1
		}
		entry, _ := m["entry"].(string)
		if entry == "" {
			fmt.Fprintln(stderr, "webos project validate: missing 'entry' field in manifest.json")
			return 1
		}
		if _, err := os.Stat(filepath.Join(cwd, entry)); err != nil {
			fmt.Fprintf(stderr, "webos project validate: entry file %q not found\n", entry)
			return 1
		}
		return handleCompile([]string{entry}, cfg, stdout, stderr)
	case "tree":
		cwd, _ := os.Getwd()
		var paths []string
		_ = filepath.WalkDir(cwd, func(path string, d os.DirEntry, wErr error) error {
			if wErr != nil {
				return nil
			}
			rel, rErr := filepath.Rel(cwd, path)
			if rErr != nil || rel == "." {
				return nil
			}
			relSlash := filepath.ToSlash(rel)
			name := d.Name()
			if d.IsDir() && (name == "node_modules" || name == ".git" || name == ".next" || name == ".cache") {
				return filepath.SkipDir
			}
			paths = append(paths, relSlash)
			return nil
		})
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]any{"root": cwd, "entries": paths})
		}
		for _, p := range paths {
			fmt.Fprintln(stdout, p)
		}
		return 0
	default:
		fmt.Fprintf(stderr, "webos project: unknown subcommand %q\n", args[0])
		return 2
	}
}

func handleCompile(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "--all" {
		return httpJSON(http.MethodGet, cfg.APIBaseURL+"/api/autolang/compile-all", nil, cfg, stdout, stderr)
	}
	target := "main.atl"
	if len(args) > 0 {
		target = args[0]
	}
	abs, err := filepath.Abs(target)
	if err != nil {
		fmt.Fprintf(stderr, "webos compile: %v\n", err)
		return 1
	}
	dir := filepath.Dir(abs)
	files := make(map[string]string)
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, wErr error) error {
		if wErr != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(d.Name(), ".atl") || d.Name() == "manifest.json" {
			rel, rErr := filepath.Rel(dir, path)
			if rErr != nil {
				return nil
			}
			if data, rdErr := os.ReadFile(path); rdErr == nil {
				files[filepath.ToSlash(rel)] = string(data)
			}
		}
		return nil
	})
	if len(files) == 0 {
		fmt.Fprintf(stderr, "webos compile: no .atl files found for %s\n", target)
		return 1
	}
	payload := map[string]any{
		"id":        filepath.Base(dir),
		"entryFile": filepath.Base(abs),
		"files":     files,
	}
	return httpJSON(http.MethodPost, cfg.APIBaseURL+"/api/autolang/compile-all", payload, cfg, stdout, stderr)
}

func handleApp(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: webos app <list|info|open|close|publish>")
		return 2
	}
	if args[0] == "publish" {
		return handlePublish(args[1:], cfg, stdout, stderr)
	}
	return forwardAction("app", args, cfg, stdout, stderr)
}

func handlePublish(args []string, cfg Config, stdout, stderr io.Writer) int {
	dryRun := false
	targetPath := "."
	hasPath := false
	for _, a := range args {
		if a == "--dry-run" {
			dryRun = true
			continue
		}
		if strings.HasPrefix(a, "-") {
			fmt.Fprintf(stderr, "webos publish: unknown flag %q\n", a)
			return 2
		}
		if hasPath {
			fmt.Fprintln(stderr, "usage: webos publish [path] [--dry-run]")
			return 2
		}
		targetPath = a
		hasPath = true
	}
	trimmed := strings.TrimSpace(targetPath)
	if trimmed == "" {
		trimmed = "."
	}
	cleanPath := path.Clean(strings.ReplaceAll(trimmed, "\\", "/"))
	payload := map[string]any{
		"path":   cleanPath,
		"dryRun": dryRun,
	}
	return httpJSON(http.MethodPost, cfg.APIBaseURL+"/api/apps/publish", payload, cfg, stdout, stderr)
}

func handleSchedule(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: webos schedule <list|validate|deploy|run|status|cancel|restart|logs|output|history>")
		return 2
	}
	switch args[0] {
	case "validate":
		cwd, _ := os.Getwd()
		schedDir := filepath.Join(cwd, "schedule")
		entries, err := os.ReadDir(schedDir)
		if err != nil {
			if cfg.OutputJSON {
				return writeJSON(stdout, map[string]any{"ok": true, "schedules": []any{}})
			}
			fmt.Fprintln(stdout, "No schedule/ directory found.")
			return 0
		}
		var issues []string
		var valid []string
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".manifest.json") {
				continue
			}
			full := filepath.Join(schedDir, e.Name())
			raw, rErr := os.ReadFile(full)
			if rErr != nil {
				issues = append(issues, fmt.Sprintf("%s: unreadable", e.Name()))
				continue
			}
			var m map[string]any
			if jErr := json.Unmarshal(raw, &m); jErr != nil {
				issues = append(issues, fmt.Sprintf("%s: invalid JSON (%v)", e.Name(), jErr))
				continue
			}
			if name, _ := m["name"].(string); strings.TrimSpace(name) == "" {
				issues = append(issues, fmt.Sprintf("%s: missing 'name'", e.Name()))
				continue
			}
			valid = append(valid, e.Name())
		}
		ok := len(issues) == 0
		if cfg.OutputJSON {
			code := 0
			if !ok {
				code = 1
			}
			writeJSON(stdout, map[string]any{"ok": ok, "valid": valid, "issues": issues})
			return code
		}
		for _, v := range valid {
			fmt.Fprintf(stdout, "OK: %s\n", v)
		}
		for _, iss := range issues {
			fmt.Fprintf(stderr, "ERROR: %s\n", iss)
		}
		if !ok {
			return 1
		}
		return 0
	case "list":
		return httpJSON(http.MethodGet, cfg.SchedulerURL+"/v1/tasks", nil, cfg, stdout, stderr)
	case "status":
		if len(args) < 2 {
			fmt.Fprintln(stderr, "usage: webos schedule status <task-id>")
			return 2
		}
		return httpJSON(http.MethodGet, cfg.SchedulerURL+"/v1/tasks/"+args[1], nil, cfg, stdout, stderr)
	case "cancel":
		if len(args) < 2 {
			fmt.Fprintln(stderr, "usage: webos schedule cancel <task-id>")
			return 2
		}
		return httpJSON(http.MethodPost, cfg.SchedulerURL+"/v1/tasks/"+args[1]+"/cancel", nil, cfg, stdout, stderr)
	case "restart":
		if len(args) < 2 {
			fmt.Fprintln(stderr, "usage: webos schedule restart <task-id>")
			return 2
		}
		return httpJSON(http.MethodPost, cfg.SchedulerURL+"/v1/tasks/"+args[1]+"/restart", nil, cfg, stdout, stderr)
	default:
		return forwardAction("schedule", args, cfg, stdout, stderr)
	}
}

func handleSDK(args []string, cfg Config, stdout, stderr io.Writer) int {
	query := ""
	if len(args) > 1 {
		query = strings.Join(args[1:], " ")
	}
	action := "guide"
	if len(args) > 0 {
		action = args[0]
	}
	payload := map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{
		"name":      "get_autolang_guide",
		"arguments": map[string]string{"query": query},
	}}
	if action == "list" || action == "examples" {
		payload["params"] = map[string]any{"name": "list_autolang_apps", "arguments": map[string]any{}}
	}
	return httpJSON(http.MethodPost, cfg.APIBaseURL+"/api/mcp", payload, cfg, stdout, stderr)
}

func forwardAction(cmd string, args []string, cfg Config, stdout, stderr io.Writer) int {
	payload := map[string]any{
		"command": cmd,
		"args":    args,
		"cwd":     mustGetwd(),
		"json":    cfg.OutputJSON,
	}
	return httpJSON(http.MethodPost, cfg.APIBaseURL+"/api/terminal/cli", payload, cfg, stdout, stderr)
}

func httpJSON(method, url string, body any, cfg Config, stdout, stderr io.Writer) int {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			fmt.Fprintf(stderr, "webos: marshal error: %v\n", err)
			return 1
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, r)
	if err != nil {
		fmt.Fprintf(stderr, "webos: request error: %v\n", err)
		return 1
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if cfg.SessionToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.SessionToken)
	}
	resp, err := cfg.HTTPClient.Do(req)
	if err != nil {
		fmt.Fprintf(stderr, "webos: %s unreachable: %v\n", url, err)
		return 1
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if len(data) > 0 {
		fmt.Fprintln(stdout, string(bytes.TrimSpace(data)))
	}
	if resp.StatusCode >= 400 {
		return 1
	}
	return 0
}

type agentSpec struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Binary  string `json:"binary"`
	Primary bool   `json:"primary,omitempty"`
}

var supportedAgents = []agentSpec{
	{ID: "agy", Name: "Antigravity CLI", Binary: "agy", Primary: true},
	{ID: "codex", Name: "OpenAI Codex CLI", Binary: "codex"},
	{ID: "claude", Name: "Claude Code", Binary: "claude"},
	{ID: "gemini", Name: "Gemini CLI", Binary: "gemini"},
}

func findAgent(id string) (agentSpec, bool) {
	needle := strings.ToLower(strings.TrimSpace(id))
	for _, a := range supportedAgents {
		if a.ID == needle {
			return a, true
		}
	}
	return agentSpec{}, false
}

func handleAgent(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) == 0 || args[0] == "list" {
		type statusItem struct {
			agentSpec
			Installed bool   `json:"installed"`
			Path      string `json:"path,omitempty"`
		}
		var out []statusItem
		for _, a := range supportedAgents {
			p, err := exec.LookPath(a.Binary)
			out = append(out, statusItem{agentSpec: a, Installed: err == nil, Path: p})
		}
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]any{"agents": out})
		}
		for _, item := range out {
			state := "not installed"
			if item.Installed {
				state = "installed (" + item.Path + ")"
			}
			fmt.Fprintf(stdout, "%-8s %-20s %s\n", item.ID, item.Name, state)
		}
		return 0
	}
	sub := args[0]
	targetID := "agy"
	if len(args) > 1 {
		targetID = args[1]
	}
	agent, ok := findAgent(targetID)
	if !ok {
		fmt.Fprintf(stderr, "webos agent: unknown agent %q\n", targetID)
		return 2
	}
	switch sub {
	case "status":
		p, err := exec.LookPath(agent.Binary)
		installed := err == nil
		if cfg.OutputJSON {
			return writeJSON(stdout, map[string]any{"id": agent.ID, "installed": installed, "path": p})
		}
		if installed {
			fmt.Fprintf(stdout, "%s is installed at %s\n", agent.ID, p)
			return 0
		}
		fmt.Fprintf(stdout, "%s is not installed (run: webos agent install %s)\n", agent.ID, agent.ID)
		return 1
	case "install", "update":
		script := "/usr/local/bin/install-agy.sh"
		if _, err := os.Stat(script); err != nil {
			fmt.Fprintf(stderr, "webos agent %s: installer script not found at %s\n", sub, script)
			return 1
		}
		cmd := exec.Command(script, agent.ID, sub)
		cmd.Stdout = stdout
		cmd.Stderr = stderr
		cmd.Stdin = os.Stdin
		if err := cmd.Run(); err != nil {
			return 1
		}
		return 0
	case "launch":
		p, err := exec.LookPath(agent.Binary)
		if err != nil {
			fmt.Fprintf(stderr, "webos agent launch: %s is not installed (run: webos agent install %s)\n", agent.ID, agent.ID)
			return 1
		}
		cmd := exec.Command(p, args[2:]...)
		cmd.Stdout = stdout
		cmd.Stderr = stderr
		cmd.Stdin = os.Stdin
		if err := cmd.Run(); err != nil {
			return 1
		}
		return 0
	default:
		fmt.Fprintln(stderr, "usage: webos agent <list|status|install|update|launch> [id]")
		return 2
	}
}

func handleCompletion(args []string, stdout io.Writer) int {
	if len(args) > 0 && args[0] == "bash" {
		fmt.Fprintln(stdout, `_webos_completions() {
  local cur="${COMP_WORDS[COMP_CWORD]}"
  local opts="help version whoami system app project compile publish agent run install schedule cloud docs sdk preview logs notify open studio clipboard window settings completion"
  COMPREPLY=( $(compgen -W "${opts}" -- "${cur}") )
}
complete -F _webos_completions webos`)
		return 0
	}
	return 0
}

func mustGetwd() string {
	d, _ := os.Getwd()
	return d
}
