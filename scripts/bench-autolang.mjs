import { performance } from "node:perf_hooks";
import { ACompiler } from "autolang-compiler";

function generateAppSource(widgetCount) {
  const items = Array.from({ length: widgetCount }, (_, i) => `Text("Dong ${i + 1}")`).join(",\n        ");
  return `
fun Text(v: String): String { return v }
fun Column(children: String[]): String { return "col:" + children.size().toString() }

class BenchApp {
    var count: Int = 0
    fun onBuild(): String {
        return Column([
        ${items}
        ])
    }
}

val app = BenchApp()
val out = app.onBuild()
`;
}

async function runCase(widgetCount) {
  const code = generateAppSource(widgetCount);
  const setupStart = performance.now();
  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 1_000_000, maxMemoryBytes: 16_777_216 },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const setupMs = performance.now() - setupStart;

  const coldStart = performance.now();
  const ok1 = await compiler.compile("bench.atl", code);
  const coldCompileMs = performance.now() - coldStart;

  const warmStart = performance.now();
  const ok2 = await compiler.compile("bench.atl", code);
  const warmCompileMs = performance.now() - warmStart;

  const runStart = performance.now();
  const okRun = await compiler.run();
  const runMs = performance.now() - runStart;

  const memoryBytes = compiler.getCurrentManagedMemory();
  compiler.dispose();

  return {
    widgetCount,
    ok: ok1 && ok2 && okRun,
    setupMs: Number(setupMs.toFixed(2)),
    coldCompileMs: Number(coldCompileMs.toFixed(2)),
    warmCompileMs: Number(warmCompileMs.toFixed(2)),
    runMs: Number(runMs.toFixed(2)),
    memoryBytes,
  };
}

const sizes = [10, 50, 150];
const results = [];
for (const size of sizes) {
  results.push(await runCase(size));
}

console.log(JSON.stringify({ engine: "autolang-compiler", results }, null, 2));
