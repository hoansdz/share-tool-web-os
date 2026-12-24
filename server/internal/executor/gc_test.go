//go:build cgo

package executor

import (
	"testing"

	autolang "github.com/hoansdz/autolang-compiler"
)

// Two objects that hold each other, dropped on every turn: far more than 32 MB in total.
const circularScript = `
class Node(var tag: String) {
    var next: Node? = null
}
val live = Node("live-a")
val other = Node("live-b")
live.next = other
other.next = live
val big = "x" * 4096
var i = 0
while (i < 12000) {
    val a = Node(big + i.toString())
    val b = Node(big + i.toString())
    a.next = b
    b.next = a
    i = i + 1
}
val back = live.next?.next?.tag ?? "lost"
`

func TestCircularObjectsNeedTheCollector(t *testing.T) {
	c, err := autolang.NewCompiler()
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetMaxManagedMemory(32 * 1024 * 1024)
	c.SetLimitOpcodeCount(5_000_000)
	if ok := c.Compile("main.atl", circularScript); !ok {
		t.Fatal("script did not compile")
	}
	c.Run()
	if !c.HasException() {
		t.Fatal("expected the memory limit to be reached without the collector")
	}
}

func TestExecuteScriptCollectsCircularObjects(t *testing.T) {
	res := ExecuteScript(ExecutionRequest{
		TaskID: "gc", RunID: "gc", ScriptName: "gc", TaskName: "gc", InputJSON: "{}",
		Source: circularScript + `setOutput("{\"r\":\"" + back + "," + other.tag + "\"}")`,
	}, nil)
	if res.Status != "COMPLETED" {
		t.Fatalf("expected COMPLETED, got %s (err=%s)", res.Status, res.Error)
	}
	if res.OutputJSON != `{"r":"live-a,live-b"}` {
		t.Fatalf("live data was lost: %q", res.OutputJSON)
	}
}
