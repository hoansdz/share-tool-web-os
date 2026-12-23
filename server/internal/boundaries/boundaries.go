package boundaries

import (
	"fmt"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// Diagnostic represents an environment boundary or SDK isolation violation.
type Diagnostic struct {
	Code    string `json:"code"`
	File    string `json:"file"`
	Line    int    `json:"line"`
	Column  int    `json:"column"`
	Message string `json:"message"`
}

func (d Diagnostic) Error() string {
	return fmt.Sprintf("%s — %s:%d:%d: %s", d.Code, d.File, d.Line, d.Column, d.Message)
}

type moduleKind string

const (
	kindShared        moduleKind = "shared"
	kindScheduleEntry moduleKind = "schedule_entry"
	kindServerModule  moduleKind = "server_module"
)

type parsedImport struct {
	raw        string
	normalized string
	line       int
	column     int
	isBuiltin  bool
	isInvalid  bool
}

var (
	importStmtRe     = regexp.MustCompile(`^@import\s*\(\s*"([^"]*)"\s*\)`)
	builtinPrefixes  = []string{"std/", "os/", "ui/", "app/"}
	clientOnlyMods   = map[string]bool{
		"app/core":     true,
		"app/terminal": true,
		"os/dialog":    true,
		"os/clipboard": true,
		"os/keyboard":  true,
		"os/theme":     true,
		"os/schedule":  true,
		"os/db":        true,
	}
	clientOnlyTokens = []struct {
		re    *regexp.Regexp
		label string
	}{
		{regexp.MustCompile(`\bScheduler\s*\.`), "Scheduler"},
		{regexp.MustCompile(`\bOsScheduler\s*\.`), "OsScheduler"},
		{regexp.MustCompile(`\bOsUi\s*\.`), "OsUi"},
		{regexp.MustCompile(`\bOsState\s*\.`), "OsState"},
		{regexp.MustCompile(`\bOsData\s*\.`), "OsData"},
		{regexp.MustCompile(`\bOsWindow\s*\.`), "OsWindow"},
		{regexp.MustCompile(`\bOsDialog\s*\.`), "OsDialog"},
		{regexp.MustCompile(`\bRender\s*\(`), "Render()"},
		{regexp.MustCompile(`\bModifier\s*\(`), "Modifier()"},
		{regexp.MustCompile(`\bModifierEx\s*\(`), "ModifierEx()"},
	}
	serverOnlyTokens = []struct {
		re    *regexp.Regexp
		label string
	}{
		{regexp.MustCompile(`\bOsTask\s*\.`), "OsTask"},
		{regexp.MustCompile(`\bOsTemp\s*\.`), "OsTemp"},
		{regexp.MustCompile(`\bOsCache\s*\.`), "OsCache"},
		{regexp.MustCompile(`\bOsHttp\s*\.`), "OsHttp"},
	}
	scheduleEntryOnlyTokens = []struct {
		re    *regexp.Regexp
		label string
	}{
		{regexp.MustCompile(`\bgetInput\s*\(`), "getInput()"},
		{regexp.MustCompile(`\bsetOutput\s*\(`), "setOutput()"},
	}
	cloudToken = regexp.MustCompile(`\bOsCloud\s*\.`)
)

func computeLineCol(source string, offset int) (int, int) {
	line := 1
	lastNL := -1
	for i := 0; i < offset && i < len(source); i++ {
		if source[i] == '\n' {
			line++
			lastNL = i
		}
	}
	return line, offset - lastNL
}

func stripCommentsAndStrings(source string) string {
	b := []byte(source)
	n := len(b)
	for i := 0; i < n; {
		if b[i] == '/' && i+1 < n && b[i+1] == '/' {
			b[i], b[i+1] = ' ', ' '
			i += 2
			for i < n && b[i] != '\n' {
				b[i] = ' '
				i++
			}
			continue
		}
		if b[i] == '/' && i+1 < n && b[i+1] == '*' {
			b[i], b[i+1] = ' ', ' '
			i += 2
			for i < n {
				if b[i] == '*' && i+1 < n && b[i+1] == '/' {
					b[i], b[i+1] = ' ', ' '
					i += 2
					break
				}
				if b[i] != '\n' {
					b[i] = ' '
				}
				i++
			}
			continue
		}
		if b[i] == '"' || b[i] == '\'' {
			quote := b[i]
			b[i] = ' '
			i++
			for i < n {
				if b[i] == '\\' && i+1 < n {
					if b[i] != '\n' {
						b[i] = ' '
					}
					if b[i+1] != '\n' {
						b[i+1] = ' '
					}
					i += 2
					continue
				}
				cur := b[i]
				if cur != '\n' {
					b[i] = ' '
				}
				i++
				if cur == quote {
					break
				}
			}
			continue
		}
		i++
	}
	return string(b)
}

func normalizeImport(raw string) (string, bool, bool) {
	trimmed := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	if trimmed == "" || strings.ContainsRune(trimmed, 0) {
		return trimmed, false, true
	}
	if strings.HasPrefix(trimmed, "/") || (len(trimmed) >= 2 && trimmed[1] == ':') {
		return trimmed, false, true
	}
	withoutExt := strings.TrimSuffix(trimmed, ".atl")
	parts := strings.Split(withoutExt, "/")
	resolved := make([]string, 0, len(parts))
	for _, p := range parts {
		if p == "" || p == "." {
			continue
		}
		if p == ".." {
			return trimmed, false, true
		}
		resolved = append(resolved, p)
	}
	if len(resolved) == 0 {
		return trimmed, false, true
	}
	norm := strings.Join(resolved, "/")
	for _, prefix := range builtinPrefixes {
		if strings.HasPrefix(norm, prefix) {
			return norm, true, false
		}
	}
	return norm, false, false
}

func extractImports(source string) []parsedImport {
	var out []parsedImport
	n := len(source)
	for i := 0; i < n; {
		if source[i] == '/' && i+1 < n && source[i+1] == '/' {
			i += 2
			for i < n && source[i] != '\n' {
				i++
			}
			continue
		}
		if source[i] == '/' && i+1 < n && source[i+1] == '*' {
			i += 2
			for i < n {
				if source[i] == '*' && i+1 < n && source[i+1] == '/' {
					i += 2
					break
				}
				i++
			}
			continue
		}
		if source[i] == '"' || source[i] == '\'' {
			quote := source[i]
			i++
			for i < n {
				if source[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				if source[i] == quote {
					i++
					break
				}
				i++
			}
			continue
		}
		if source[i] == '@' {
			if m := importStmtRe.FindStringSubmatchIndex(source[i:]); m != nil {
				raw := source[i+m[2] : i+m[3]]
				line, col := computeLineCol(source, i)
				norm, isBuiltin, isInvalid := normalizeImport(raw)
				out = append(out, parsedImport{
					raw:        raw,
					normalized: norm,
					line:       line,
					column:     col,
					isBuiltin:  isBuiltin,
					isInvalid:  isInvalid,
				})
				i += m[1]
				continue
			}
		}
		i++
	}
	return out
}

func isUIModule(id string) bool {
	return strings.HasPrefix(id, "ui/") || clientOnlyMods[id]
}

// ValidateServerDeployment verifies import boundaries and SDK isolation for all
// schedule entries, shared modules, and server libs before deployment or execution.
func ValidateServerDeployment(
	schedules map[string]string,
	sharedModules map[string]string,
	serverModules map[string]string,
) []Diagnostic {
	type modInfo struct {
		id      string
		file    string
		kind    moduleKind
		source  string
		imports []parsedImport
	}

	mods := make(map[string]modInfo)
	for id, src := range sharedModules {
		cleanID := strings.TrimSuffix(filepath.ToSlash(id), ".atl")
		mods[cleanID] = modInfo{
			id:      cleanID,
			file:    cleanID + ".atl",
			kind:    kindShared,
			source:  src,
			imports: extractImports(src),
		}
	}
	for id, src := range serverModules {
		cleanID := strings.TrimSuffix(filepath.ToSlash(id), ".atl")
		mods[cleanID] = modInfo{
			id:      cleanID,
			file:    cleanID + ".atl",
			kind:    kindServerModule,
			source:  src,
			imports: extractImports(src),
		}
	}
	for name, src := range schedules {
		cleanID := "schedule/" + name
		mods[cleanID] = modInfo{
			id:      cleanID,
			file:    cleanID + ".atl",
			kind:    kindScheduleEntry,
			source:  src,
			imports: extractImports(src),
		}
	}

	var diags []Diagnostic
	keys := make([]string, 0, len(mods))
	for k := range mods {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	for _, k := range keys {
		mod := mods[k]
		for _, imp := range mod.imports {
			if imp.isInvalid {
				diags = append(diags, Diagnostic{
					Code:    "ENV006",
					File:    mod.file,
					Line:    imp.line,
					Column:  imp.column,
					Message: fmt.Sprintf("Đường dẫn import không hợp lệ %q", imp.raw),
				})
				continue
			}
			if imp.isBuiltin {
				if isUIModule(imp.normalized) {
					code := "ENV001"
					if mod.kind == kindShared {
						code = "ENV007"
					}
					diags = append(diags, Diagnostic{
						Code:    code,
						File:    mod.file,
						Line:    imp.line,
						Column:  imp.column,
						Message: fmt.Sprintf("Không được import module giao diện/client %q trong %s", imp.normalized, mod.kind),
					})
				}
				continue
			}
			dep, exists := mods[imp.normalized]
			if !exists {
				if strings.HasPrefix(imp.normalized, "schedule/") && !strings.HasPrefix(imp.normalized, "schedule/libs/") {
					code := "ENV002"
					if mod.kind == kindShared {
						code = "ENV007"
					}
					diags = append(diags, Diagnostic{
						Code:    code,
						File:    mod.file,
						Line:    imp.line,
						Column:  imp.column,
						Message: fmt.Sprintf("Không được import Schedule entry %q", imp.normalized),
					})
					continue
				}
				diags = append(diags, Diagnostic{
					Code:    "ENV005",
					File:    mod.file,
					Line:    imp.line,
					Column:  imp.column,
					Message: fmt.Sprintf("Không tìm thấy module %q", imp.normalized),
				})
				continue
			}
			if dep.kind == kindScheduleEntry {
				code := "ENV002"
				if mod.kind == kindShared {
					code = "ENV007"
				}
				diags = append(diags, Diagnostic{
					Code:    code,
					File:    mod.file,
					Line:    imp.line,
					Column:  imp.column,
					Message: fmt.Sprintf("Không được import Schedule entry %q", imp.normalized),
				})
			} else if mod.kind == kindShared && dep.kind != kindShared {
				diags = append(diags, Diagnostic{
					Code:    "ENV007",
					File:    mod.file,
					Line:    imp.line,
					Column:  imp.column,
					Message: fmt.Sprintf("Shared module không được phụ thuộc %q (%s)", imp.normalized, dep.kind),
				})
			}
		}

		clean := stripCommentsAndStrings(mod.source)
		for _, tok := range clientOnlyTokens {
			if loc := tok.re.FindStringIndex(clean); loc != nil {
				line, col := computeLineCol(mod.source, loc[0])
				diags = append(diags, Diagnostic{
					Code:    "ENV003",
					File:    mod.file,
					Line:    line,
					Column:  col,
					Message: fmt.Sprintf("Không được sử dụng API client %s trong %s", tok.label, mod.kind),
				})
			}
		}
		if mod.kind == kindShared {
			for _, tok := range serverOnlyTokens {
				if loc := tok.re.FindStringIndex(clean); loc != nil {
					line, col := computeLineCol(mod.source, loc[0])
					diags = append(diags, Diagnostic{
						Code:    "ENV003",
						File:    mod.file,
						Line:    line,
						Column:  col,
						Message: fmt.Sprintf("Shared module không được sử dụng API server %s", tok.label),
					})
				}
			}
			if loc := cloudToken.FindStringIndex(clean); loc != nil {
				line, col := computeLineCol(mod.source, loc[0])
				diags = append(diags, Diagnostic{
					Code:    "ENV003",
					File:    mod.file,
					Line:    line,
					Column:  col,
					Message: "Shared module không được sử dụng OsCloud",
				})
			}
		}
		if mod.kind == kindShared || mod.kind == kindServerModule {
			for _, tok := range scheduleEntryOnlyTokens {
				if loc := tok.re.FindStringIndex(clean); loc != nil {
					line, col := computeLineCol(mod.source, loc[0])
					diags = append(diags, Diagnostic{
						Code:    "ENV003",
						File:    mod.file,
						Line:    line,
						Column:  col,
						Message: fmt.Sprintf("Chỉ Schedule entry mới được sử dụng %s", tok.label),
					})
				}
			}
		}
	}

	// Circular dependency detection (ENV004)
	visited := make(map[string]bool)
	onStack := make(map[string]bool)
	reported := make(map[string]bool)
	var dfs func(id string, stack []string)
	dfs = func(id string, stack []string) {
		visited[id] = true
		onStack[id] = true
		mod := mods[id]
		for _, imp := range mod.imports {
			if imp.isBuiltin || imp.isInvalid {
				continue
			}
			if _, ok := mods[imp.normalized]; !ok {
				continue
			}
			if !visited[imp.normalized] {
				dfs(imp.normalized, append(stack, imp.normalized))
			} else if onStack[imp.normalized] {
				start := 0
				for i, s := range stack {
					if s == imp.normalized {
						start = i
						break
					}
				}
				cycle := append(append([]string{}, stack[start:]...), imp.normalized)
				sorted := append([]string{}, cycle...)
				sort.Strings(sorted)
				key := strings.Join(sorted, "->")
				if !reported[key] {
					reported[key] = true
					diags = append(diags, Diagnostic{
						Code:    "ENV004",
						File:    mod.file,
						Line:    imp.line,
						Column:  imp.column,
						Message: fmt.Sprintf("Phát hiện circular dependency: %s", strings.Join(cycle, " -> ")),
					})
				}
			}
		}
		onStack[id] = false
	}
	for _, k := range keys {
		if !visited[k] {
			dfs(k, []string{k})
		}
	}

	return diags
}
