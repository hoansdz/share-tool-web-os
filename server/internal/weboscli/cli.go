package weboscli

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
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
	case "schedule":
		return handleSchedule(rest, cfg, stdout, stderr)
	case "sdk":
		return handleSDK(rest, cfg, stdout, stderr)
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
  app list|info|open|close
  project list|create|info
  compile [file|--all] Compile Autolang source via WebOS compiler
  run <path>           Run app in WebOS
  install <path>       Install app into ~/Apps
  schedule list|deploy|run|status|cancel|restart|logs|output|history
  cloud ls|mkdir|upload|download|usage|kv
  sdk list|search|show|examples|guide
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
		fmt.Fprintln(stderr, "usage: webos app <list|info|open|close>")
		return 2
	}
	return forwardAction("app", args, cfg, stdout, stderr)
}

func handleSchedule(args []string, cfg Config, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, "usage: webos schedule <list|deploy|run|status|cancel|restart|logs|output|history>")
		return 2
	}
	switch args[0] {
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

func handleCompletion(args []string, stdout io.Writer) int {
	if len(args) > 0 && args[0] == "bash" {
		fmt.Fprintln(stdout, `_webos_completions() {
  local cur="${COMP_WORDS[COMP_CWORD]}"
  local opts="help version whoami system app project compile run install schedule cloud sdk logs notify open studio clipboard window settings completion"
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
