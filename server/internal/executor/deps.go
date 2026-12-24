package executor

import (
	"regexp"
	"strings"
)

// SDKDependencies describes which optional server SDKs are actually used by a
// deployment (either via explicit `@import("os/...")` or legacy symbol usage).
type SDKDependencies struct {
	NeedCache      bool
	NeedTemp       bool
	NeedCloud      bool
	NeedHttp       bool
	NeedAI         bool
	NeedNotify     bool
	CacheExplicit  bool
	TempExplicit   bool
	CloudExplicit  bool
	HttpExplicit   bool
	AIExplicit     bool
	NotifyExplicit bool
}

var (
	sdkImportRe = regexp.MustCompile(`@import\s*\(\s*"(os/(?:cache|temp|cloud|http|ai|notify))"\s*\)`)
	reOsCache   = regexp.MustCompile(`\bOsCache\s*\.`)
	reOsTemp    = regexp.MustCompile(`\bOsTemp\s*\.`)
	reOsCloud   = regexp.MustCompile(`\bOsCloud\s*\.`)
	reOsHttp    = regexp.MustCompile(`\bOsHttp\s*\.`)
	reOsAi      = regexp.MustCompile(`\bOsAi\s*\.`)
)

// StripCommentsAndStrings removes comments and string contents while preserving
// newlines so dependency scanning ignores commented-out imports or string literals.
func StripCommentsAndStrings(src string) string {
	b := []byte(src)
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

// StripCommentsOnly removes single-line and block comments while keeping string
// literals intact so `@import("os/...")` inside live code still matches.
func StripCommentsOnly(src string) string {
	b := []byte(src)
	n := len(b)
	for i := 0; i < n; {
		if b[i] == '"' || b[i] == '\'' {
			quote := b[i]
			i++
			for i < n {
				if b[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				cur := b[i]
				i++
				if cur == quote {
					break
				}
			}
			continue
		}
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
		i++
	}
	return string(b)
}

// AnalyzeSDKDependencies scans the entry source, shared modules, and server modules
// to determine which optional SDK libraries need to be registered.
func AnalyzeSDKDependencies(entry string, shared map[string]string, server map[string]string) SDKDependencies {
	var deps SDKDependencies
	inspect := func(src string) {
		if src == "" {
			return
		}
		noComments := StripCommentsOnly(src)
		// Match explicit @import("os/...") while ignoring comments
		for _, m := range sdkImportRe.FindAllStringSubmatch(noComments, -1) {
			switch m[1] {
			case "os/cache":
				deps.NeedCache = true
				deps.CacheExplicit = true
			case "os/temp":
				deps.NeedTemp = true
				deps.TempExplicit = true
			case "os/cloud":
				deps.NeedCloud = true
				deps.CloudExplicit = true
			case "os/http":
				deps.NeedHttp = true
				deps.HttpExplicit = true
			case "os/ai":
				deps.NeedAI = true
				deps.AIExplicit = true
			case "os/notify":
				deps.NeedNotify = true
				deps.NotifyExplicit = true
			}
		}
		// Legacy compatibility fallback: register when symbol is referenced without explicit @import
		clean := StripCommentsAndStrings(src)
		if reOsCache.MatchString(clean) {
			deps.NeedCache = true
		}
		if reOsTemp.MatchString(clean) {
			deps.NeedTemp = true
		}
		if reOsCloud.MatchString(clean) {
			deps.NeedCloud = true
		}
		if reOsHttp.MatchString(clean) {
			deps.NeedHttp = true
		}
		if reOsAi.MatchString(clean) {
			deps.NeedAI = true
		}
	}

	inspect(entry)
	for _, s := range shared {
		inspect(s)
	}
	for _, s := range server {
		inspect(s)
	}
	return deps
}

// MinifyForDeploy safely strips comments and redundant blank lines using a
// string-aware scanner. It never alters string literals, identifiers, or line
// semantics required by the Autolang compiler.
func MinifyForDeploy(src string) string {
	var out strings.Builder
	out.Grow(len(src))
	n := len(src)
	i := 0
	for i < n {
		// Preserve string literals verbatim
		if src[i] == '"' || src[i] == '\'' {
			quote := src[i]
			out.WriteByte(quote)
			i++
			for i < n {
				ch := src[i]
				out.WriteByte(ch)
				i++
				if ch == '\\' && i < n {
					out.WriteByte(src[i])
					i++
					continue
				}
				if ch == quote {
					break
				}
			}
			continue
		}
		// Strip single-line comment
		if src[i] == '/' && i+1 < n && src[i+1] == '/' {
			i += 2
			for i < n && src[i] != '\n' {
				i++
			}
			continue
		}
		// Strip block comment while preserving newline count
		if src[i] == '/' && i+1 < n && src[i+1] == '*' {
			i += 2
			for i < n {
				if src[i] == '*' && i+1 < n && src[i+1] == '/' {
					i += 2
					break
				}
				if src[i] == '\n' {
					out.WriteByte('\n')
				}
				i++
			}
			continue
		}
		out.WriteByte(src[i])
		i++
	}

	// Trim trailing spaces per line and drop empty duplicate lines
	lines := strings.Split(out.String(), "\n")
	var compact []string
	lastEmpty := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			if lastEmpty {
				continue
			}
			lastEmpty = true
			continue
		}
		lastEmpty = false
		compact = append(compact, trimmed)
	}
	return strings.Join(compact, "\n")
}

// ComputeBytecodeCacheKey produces a deterministic cache key combining source,
// dependencies, compiler/SDK versions, runtime ABI, and permission flags.
// Note: github.com/hoansdz/autolang-compiler v0.0.2 does not yet expose
// serialized bytecode save/load APIs; this key is prepared for future support.
func ComputeBytecodeCacheKey(sourceHash, depHash, compilerVer, sdkVer, abi string, permissions []string) string {
	return strings.Join([]string{sourceHash, depHash, compilerVer, sdkVer, abi, strings.Join(permissions, ",")}, "|")
}
