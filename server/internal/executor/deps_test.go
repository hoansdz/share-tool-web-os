package executor

import (
	"strings"
	"testing"
)

func TestAnalyzeSDKDependencies(t *testing.T) {
	src := `
@import("os/http")
// @import("os/cloud")
fun main() {
    val msg = "OsCache.get('x')"
    OsHttp.get("https://example.com")
}
`
	deps := AnalyzeSDKDependencies(src, nil, nil)
	if !deps.NeedHttp || !deps.HttpExplicit {
		t.Fatalf("expected NeedHttp & HttpExplicit true: %+v", deps)
	}
	if deps.NeedCache || deps.NeedTemp || deps.NeedCloud {
		t.Fatalf("expected unused SDKs to stay false: %+v", deps)
	}
}

func TestMinifyForDeployPreservesStrings(t *testing.T) {
	src := `
// This is a header comment
fun hello(): String {
    /* multi
       line comment */
    val s = "keep // comment and /* block */ inside string"
    return s
}
`
	out := MinifyForDeploy(src)
	if strings.Contains(out, "header comment") {
		t.Fatalf("expected single-line comment stripped: %s", out)
	}
	if strings.Contains(out, "multi\n       line") {
		t.Fatalf("expected block comment stripped: %s", out)
	}
	if !strings.Contains(out, `"keep // comment and /* block */ inside string"`) {
		t.Fatalf("expected string literal preserved verbatim: %s", out)
	}
}
