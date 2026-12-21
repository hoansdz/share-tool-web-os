package boundaries

import "testing"

func TestValidateServerDeployment_Valid(t *testing.T) {
	diags := ValidateServerDeployment(
		map[string]string{
			"syncData": `@import("shared/models")
@import("schedule/libs/processor")
val inp = getInput()
OsTemp.writeText("a.txt", "xin chào")
OsCache.set("k", "v", 60)
OsCloud.writeText("out.txt", "ok")
setOutput(inp)
`,
		},
		map[string]string{
			"shared/models": `fun helper(): String { return "ok" }`,
		},
		map[string]string{
			"schedule/libs/processor": `@import("shared/models")
fun run(): String { return helper() }`,
		},
	)
	if len(diags) != 0 {
		t.Fatalf("expected 0 diagnostics, got %v", diags)
	}
}

func TestValidateServerDeployment_Violations(t *testing.T) {
	diags := ValidateServerDeployment(
		map[string]string{
			"a": `@import("schedule/b")
@import("../escape")
@import("ui/basic")
val x = OsState.get("k")
`,
			"b": `// @import("schedule/a")
val s = "@import(\"ui/basic\")"
`,
		},
		map[string]string{
			"shared/bad": `@import("schedule/libs/p")
val c = OsCloud.get("k")
`,
		},
		map[string]string{
			"schedule/libs/p": `val i = getInput()`,
		},
	)
	codes := map[string]bool{}
	for _, d := range diags {
		codes[d.Code] = true
	}
	for _, want := range []string{"ENV001", "ENV002", "ENV003", "ENV006", "ENV007"} {
		if !codes[want] {
			t.Errorf("expected diagnostic code %s, got %v", want, diags)
		}
	}
}

func TestValidateServerDeployment_Circular(t *testing.T) {
	diags := ValidateServerDeployment(
		map[string]string{},
		map[string]string{
			"shared/a": `@import("shared/b")`,
			"shared/b": `@import("shared/a")`,
		},
		map[string]string{},
	)
	found := false
	for _, d := range diags {
		if d.Code == "ENV004" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected ENV004 circular dependency, got %v", diags)
	}
}
