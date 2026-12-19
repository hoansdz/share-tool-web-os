import { ACompiler } from "autolang-compiler";

const compiler = await ACompiler.create({ limits: { maxOpcodeCount: 1000000, maxMemoryBytes: 16777216 } });
const values = [];
compiler.registerBuiltInLibrary("probe", '@native("capture") fun capture(value: String)', { autoImport: true },
  { capture: value => { values.push(value); } });
try {
  const source = `
fun collect(prefix: String, depth: Int): String[] {
    var out: String[] = []
    if (depth == 0) {
        out.add(prefix)
        return out
    }
    var i: Int = 0
    while (i < 10) {
        val child = collect(prefix + i.toString(), depth - 1)
        var j: Int = 0
        while (j < child.size()) {
            out.add(child[j])
            j = j + 1
        }
        i = i + 1
    }
    return out
}
val items = collect("", 2)
capture(items.size().toString())
if (items.size() == 100) { capture(items[99]) }
`;
  compiler.setOnError(message => console.error(message));
  if (!await compiler.compile("main.atl", source)) throw new Error("Compilation failed");
  if (!await compiler.run()) throw new Error(compiler.getException()?.message ?? "Runtime failed");
  const output = values.join(" ");
  console.log({ expected: "100 99", actual: output });
  if (output.split(/\s+/).join(" ") !== "100 99") process.exitCode = 1;
} finally {
  compiler.dispose();
}
