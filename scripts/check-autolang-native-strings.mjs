import { ACompiler } from "autolang-compiler";

// Use only compiler bindings. No WebOS UI, SDK, React or filesystem.
const compiler = await ACompiler.create({limits:{maxOpcodeCount:1000000,maxMemoryBytes:16777216}});
const expected = new Map();
let checked = 0;
let failure;
compiler.registerBuiltInLibrary("probe", `
class FsEntry(val path: String, val kind: String, val size: Int, val updatedAt: Int)
@native("list") fun list(dir: String): Array<FsEntry>
fun entries(dir: String): Array<FsEntry> {
    val raw = list(dir)
    var out: Array<FsEntry> = []
    var i: Int = 0
    while (i < raw.size()) {
        val e = raw[i]
        out.add(FsEntry(e.path + "", e.kind + "", e.size, e.updatedAt))
        i = i + 1
    }
    return out
}
@native("make") fun make(id: String, children: String[]): String
@native("collect") fun collect(children: String[])
`, {autoImport:true}, {
  list(dir) {
    return Array.from({length:10}, (_,i) => ({path:dir+"/"+i,kind:"dir",size:0,updatedAt:1}));
  },
  make(id, children) {
    verify(children);
    const value = JSON.stringify({ id, label:"a".repeat(50), children: children.map(child => {
      try {return JSON.parse(child)} catch {return null}
    })});
    expected.set(value, id);
    return value;
  },
  collect(children) { verify(children); }
});
function verify(children) {
  for (const child of children) {
    checked++;
    if (!expected.has(child) && !failure) failure = {checked, length:child?.length, received:String(child).slice(0,128)};
  }
}
const control = process.argv.includes("--control");
const code = `
fun tree(prefix: String, depth: Int): String[] {
    var out: String[] = []
    if (depth == 0) { return out }
    val files = entries(prefix)
    var i: Int = 0
    while (i < files.size()) {
        val f = files[i]
        val id = f.path
        val children = tree(id, depth - 1)
        out.add(make(id, children))
        i = i + 1
    }
    return out
}
collect(tree("root", 3))
`;
const source = control ? code.replace("val files = entries(prefix)", "")
  .replace("files.size()", "10").replace("val f = files[i]", "")
  .replace("val id = f.path", 'val id = prefix + "/" + i.toString()') : code;
try {
  compiler.setOnError(message => console.error(message));
  if (!await compiler.compile("main.atl",source)) throw new Error("Compilation failed");
  if (!await compiler.run()) throw new Error(compiler.getException()?.message ?? "Runtime failed");
  console.log({control,checked, expectedCount:1110, failure});
  if (checked !== 1110 || failure) process.exitCode = 1;
} finally {
  compiler.dispose();
}
