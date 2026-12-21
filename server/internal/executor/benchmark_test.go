package executor

import (
	"fmt"
	"strings"
	"testing"
)

func BenchmarkAnalyzeSDKDependencies(b *testing.B) {
	src := `
// Sample scheduler script with comments
@import("os/http")
fun main() {
    val resp = OsHttp.get("https://example.com")
    OsTask.log(resp)
}
`
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = AnalyzeSDKDependencies(src, nil, nil)
	}
}

func BenchmarkMinifyForDeploy(b *testing.B) {
	var sb strings.Builder
	sb.WriteString("// Header comment line for deployment benchmark\n")
	for i := 0; i < 200; i++ {
		sb.WriteString(fmt.Sprintf("/* block comment %d */\nval item_%d = \"keep // literal %d\"\n\n", i, i, i))
	}
	src := sb.String()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = MinifyForDeploy(src)
	}
}
