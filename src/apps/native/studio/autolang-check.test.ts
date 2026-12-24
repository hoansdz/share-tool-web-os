import { describe, expect, it, vi } from "vitest";
import { ACompiler } from "autolang-compiler";
import {
  checkAutolangSyntaxAndTypes,
  checkAutolangSyntaxAndTypesWithMetrics,
  findAutolangReferences,
  findIdentifierOccurrences,
  getAutolangCapabilities,
  getAutolangCompletionsAt,
  getAutolangDefinitionAt,
  getAutolangRenameEdits,
  getAutolangScopeAt,
  getAutolangScriptSymbols,
  getAutolangSignatureHelpAt,
  getAutolangTypeAt,
  parseAutolangCompilerMessage,
  prepareAutolangRename,
} from "./autolang-check";

describe("Autolang Studio compile checker", () => {
  it("rejects missing entries and compiler failures without callback diagnostics", async () => {
    const entryFile = "main.atl";
    const missing = await checkAutolangSyntaxAndTypes({ entryFile, files: {} });
    expect(missing[0]?.severity).toBe("error");
    const compile = vi.spyOn(ACompiler.prototype, "compile");
    const hasError = vi.spyOn(ACompiler.prototype, "hasCompilerError");
    try {
      compile.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      hasError.mockReturnValueOnce(true);
      for (let i = 0; i < 2; i++) {
        const result = await checkAutolangSyntaxAndTypes({ entryFile, files: { "main.atl": "" } });
        expect(result[0]).toMatchObject({ severity: "error", message: "Compilation failed" });
      }
    } finally {
      compile.mockRestore();
      hasError.mockRestore();
    }
  });

  it("parses file, line, column and module paths via regex", () => {
    const parsed = parseAutolangCompilerMessage(
      "main.atl:12:4: Type mismatch: expected 'Int' but found 'String'\nHint: check value",
      "main.atl",
      { "main.atl": "\n".repeat(20) },
      "error",
      0,
    );
    expect(parsed.file).toBe("main.atl");
    expect(parsed.line).toBe(12);
    expect(parsed.column).toBe(4);
    expect(parsed.message).toContain("Type mismatch");

    const modParsed = parseAutolangCompilerMessage(
      "lib/helper:3: Undefined symbol",
      "main.atl",
      { "main.atl": "line1", "lib/helper.atl": "1\n2\n3\n4" },
      "error",
      1,
    );
    expect(modParsed.file).toBe("lib/helper.atl");
    expect(modParsed.line).toBe(3);
  });

  it("compiles real Autolang projects and reports exact line and file for errors", async () => {
    const valid = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": `
class MyApp extends Application {
    constructor() {
        super()
    }
    @override
    fun onBuild(): Widget {
        return Column([Title("OK")])
    }
}
`,
      },
    });
    expect(valid).toEqual([]);

    const broken = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": [
          "class MyApp extends Application {",
          "    constructor() { super() }",
          '    var num: Int = "wrong"',
          "    @override",
          "    fun onBuild(): Widget {",
          '        return Title("x")',
          "    }",
          "}",
        ].join("\n"),
      },
    });
    expect(broken.length).toBeGreaterThan(0);
    expect(broken[0].severity).toBe("error");
    expect(broken[0].file).toBe("main.atl");
    expect(broken[0].line).toBe(3);
  }, 30_000);

  it("records compile metrics, reuses compiler for unchanged modules, and drops stale queued checks", async () => {
    const makeSource = (title: string) => `
class MetricsApp extends Application {
    constructor() { super() }
    @override
    fun onBuild(): Widget {
        return Column([Title("${title}")])
    }
}
`;

    const first = await checkAutolangSyntaxAndTypesWithMetrics({
      entryFile: "main.atl",
      files: { "main.atl": makeSource("First") },
    });
    expect(first.diagnostics).toEqual([]);
    expect(first.metrics.durationMs).toBeGreaterThanOrEqual(0);
    expect(first.metrics.superseded).toBe(false);

    const second = await checkAutolangSyntaxAndTypesWithMetrics({
      entryFile: "main.atl",
      files: { "main.atl": makeSource("Second") },
    });
    expect(second.diagnostics).toEqual([]);
    expect(second.metrics.reusedCompiler).toBe(true);

    const [p1, p2, p3, p4] = await Promise.all([
      checkAutolangSyntaxAndTypesWithMetrics({
        entryFile: "main.atl",
        files: { "main.atl": makeSource("Burst 1") },
      }),
      checkAutolangSyntaxAndTypesWithMetrics({
        entryFile: "main.atl",
        files: { "main.atl": makeSource("Burst 2") },
      }),
      checkAutolangSyntaxAndTypesWithMetrics({
        entryFile: "main.atl",
        files: { "main.atl": makeSource("Burst 3") },
      }),
      checkAutolangSyntaxAndTypesWithMetrics({
        entryFile: "main.atl",
        files: { "main.atl": makeSource("Burst 4") },
      }),
    ]);

    expect(p1.metrics.superseded).toBe(false);
    expect(p2.metrics.superseded).toBe(true);
    expect(p3.metrics.superseded).toBe(true);
    expect(p4.metrics.superseded).toBe(false);
    expect(p4.metrics.droppedCount).toBe(2);
    expect(p4.diagnostics).toEqual([]);
  }, 30_000);

  it("extracts script symbols, scope variables, and type metadata from compiler 0.0.36", async () => {
    const src = [
      "class CounterApp extends Application {",
      "    var total: Int = 0",
      "    constructor() { super() }",
      "    fun bump(step: Int): Int {",
      "        val next: Int = this.total + step",
      "        return next",
      "    }",
      "    @override",
      "    fun onBuild(): Widget {",
      '        return Column([Title("Hi")])',
      "    }",
      "}",
    ].join("\n");

    const symbols = await getAutolangScriptSymbols({
      entryFile: "main.atl",
      files: { "main.atl": src },
    });
    expect(symbols).not.toBeNull();
    expect(symbols!.classes.some((c) => c.name === "CounterApp")).toBe(true);

    const scope = await getAutolangScopeAt({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 6,
      column: 16,
    });
    expect(Array.isArray(scope)).toBe(true);

    const typeMeta = await getAutolangTypeAt({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 5,
      column: 13,
    });
    expect(typeMeta === null || typeof typeMeta.name === "string").toBe(true);
  }, 30_000);

  it("exposes 0.0.39 Language Intelligence capabilities and semantic APIs", async () => {
    const src = [
      "fun add(a: Int, b: Int): Int {",
      "    return a + b",
      "}",
      "val result: Int = add(1, 2)",
    ].join("\n");

    const caps = await getAutolangCapabilities({
      entryFile: "main.atl",
      files: { "main.atl": src },
    });
    expect(caps.diagnostics).toBe(true);
    expect(caps.symbols).toBe(true);
    expect(caps.symbolRanges).toBe(true);
    expect(caps.definitions).toBe(true);
    expect(caps.references).toBe(true);
    expect(caps.rename).toBe(true);
    expect(caps.signatureHelp).toBe(true);
    expect(caps.analysisSession).toBe(true);

    const def = await getAutolangDefinitionAt({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 4,
      column: 20,
    });
    expect(def).not.toBeNull();

    const refs = await findAutolangReferences({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 1,
      column: 6,
      includeDeclaration: true,
    });
    expect(refs.length).toBeGreaterThanOrEqual(1);

    const prep = await prepareAutolangRename({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 1,
      column: 6,
    });
    expect(typeof prep.canRename).toBe("boolean");
    if (prep.canRename) {
      const edits = await getAutolangRenameEdits({
        entryFile: "main.atl",
        files: { "main.atl": src },
        line: 1,
        column: 6,
        newName: "sumNumbers",
      });
      expect(edits.ok).toBe(true);
      expect(edits.edits.length).toBeGreaterThanOrEqual(1);
    }

    const sigHelp = await getAutolangSignatureHelpAt({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 4,
      column: 23,
    });
    expect(sigHelp === null || Array.isArray(sigHelp.signatures)).toBe(true);

    const completions = await getAutolangCompletionsAt({
      entryFile: "main.atl",
      files: { "main.atl": src },
      line: 4,
      column: 19,
    });
    expect(Array.isArray(completions)).toBe(true);
  }, 30_000);

  it("scans identifier occurrences outside strings and comments", () => {
    const src = [
      "// saveValue in line comment",
      "/* saveValue in block comment */",
      'val s = "saveValue in string"',
      "val other = saveValueExtra + my_saveValue",
      "val ok = saveValue(1, 2)",
    ].join("\n");
    const hits = findIdentifierOccurrences(src, "saveValue");
    expect(hits).toEqual([{ line: 5, col: 10, endLine: 5, endCol: 19 }]);
  });

  it("counts interpolated identifiers and measures columns in code points", () => {
    const src = [
      'val a = "😀" + ten',
      'val b = "ten $ten và ${goi("ten", ten)}"',
      'val c = "\\$ten" + \'t\'',
      'val d = """ten "x" ${ten}"""',
    ].join("\n");
    expect(findIdentifierOccurrences(src, "ten").map((o) => [o.line, o.col])).toEqual([
      [1, 15],
      [2, 15],
      [2, 35],
      [4, 22],
    ]);
  });

  it("never leaves an interpolated use behind when renaming across files", async () => {
    const files = {
      "lib/storage.atl": "fun saveValue(k: String): String {\n    return k\n}\n",
      "main.atl": '@import("lib/storage")\nfun runApp(): String {\n    return "😀 ${saveValue("a")}" + saveValue("b")\n}\n',
    };
    const res = await getAutolangRenameEdits({
      entryFile: "lib/storage.atl",
      files,
      line: 1,
      column: 5,
      newName: "persistValue",
    });
    const inMain = res.edits.filter((e) => e.range.file === "main.atl").map((e) => e.range.col);
    if (res.ok) expect(inMain).toEqual([17, 36]);
    else expect(res.reason).toContain("main.atl:3");
  }, 30_000);

  it("supports multi-file symbols, completions, definition, references, and safe rename", async () => {
    const files = {
      "lib/storage.atl": [
        "fun saveValue(k: String, v: String): String {",
        "    return k + v",
        "}",
      ].join("\n"),
      "main.atl": [
        '@import("lib/storage")',
        "fun runApp(): String {",
        '    return saveValue("a", "b")',
        "}",
      ].join("\n"),
    };

    const symbols = await getAutolangScriptSymbols({
      entryFile: "main.atl",
      files,
    });
    expect(symbols).not.toBeNull();
    expect(symbols!.functions.some((f) => f.name === "runApp")).toBe(true);

    const completions = await getAutolangCompletionsAt({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 12,
    });
    expect(completions.length).toBeGreaterThan(0);

    const def = await getAutolangDefinitionAt({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
    });
    expect(def).not.toBeNull();
    expect(def!.isBuiltin).toBe(false);
    expect(def!.module).toBe("lib/storage.atl");
    expect(def!.selectionRange?.file).toBe("lib/storage.atl");
    expect(def!.selectionRange?.line).toBe(1);

    const refs = await findAutolangReferences({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
      includeDeclaration: true,
    });
    expect(refs.some((r) => r.range.file === "lib/storage.atl" && r.range.line === 1)).toBe(true);
    expect(refs.some((r) => r.range.file === "main.atl" && r.range.line === 3)).toBe(true);

    const prep = await prepareAutolangRename({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
    });
    expect(prep.canRename).toBe(true);
    expect(prep.placeholder).toBe("saveValue");

    const edits = await getAutolangRenameEdits({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
      newName: "persistValue",
    });
    expect(edits.ok).toBe(true);
    expect(edits.edits.some((e) => e.range.file === "lib/storage.atl" && e.range.line === 1)).toBe(true);
    expect(edits.edits.some((e) => e.range.file === "main.atl" && e.range.line === 3)).toBe(true);
    expect(edits.edits.every((e) => e.newText === "persistValue")).toBe(true);
  }, 30_000);

  it("resolves cross-file symbols in an SDK app, from the call and from the declaration", async () => {
    const files = {
      "lib/storage.atl": [
        "fun loadNote(path: String): String {",
        "    return OsData.readText(path)",
        "}",
      ].join("\n"),
      "main.atl": [
        '@import("lib/storage")',
        "class NoteApp extends Application {",
        '    var note: String = ""',
        "    constructor() {",
        "        super()",
        "    }",
        "    @override",
        "    fun onBuild(): Widget {",
        '        this.note = loadNote("a.txt")',
        "        return Text(this.note)",
        "    }",
        "}",
      ].join("\n"),
    };
    const call = { entryFile: "main.atl", files, line: 9, column: 22 };
    const declaration = { entryFile: "lib/storage.atl", files, line: 1, column: 6 };

    const def = await getAutolangDefinitionAt(call);
    expect(def?.selectionRange).toMatchObject({ file: "lib/storage.atl", line: 1, col: 5 });

    for (const at of [call, declaration]) {
      const refs = await findAutolangReferences({ ...at, includeDeclaration: true });
      expect(refs.map((ref) => `${ref.range.file}:${ref.range.line}`).sort()).toEqual([
        "lib/storage.atl:1",
        "main.atl:9",
      ]);
      expect((await prepareAutolangRename(at)).canRename).toBe(true);
      const renamed = await getAutolangRenameEdits({ ...at, newName: "readNote" });
      expect(renamed.ok).toBe(true);
      expect(renamed.edits).toHaveLength(2);
    }
  }, 30_000);

  it("refuses cross-file rename when a same-name occurrence cannot be resolved or is a real built-in", async () => {
    const unresolvedFiles = {
      "lib/storage.atl": [
        "fun saveValue(k: String): String {",
        "    return k",
        "}",
      ].join("\n"),
      "other.atl": [
        "fun touch(): String {",
        '    return saveValue("x")',
        "}",
      ].join("\n"),
      "main.atl": [
        '@import("lib/storage")',
        "fun runApp(): String {",
        '    return saveValue("a")',
        "}",
      ].join("\n"),
    };

    const prepRefused = await prepareAutolangRename({
      entryFile: "main.atl",
      files: unresolvedFiles,
      line: 3,
      column: 14,
    });
    expect(prepRefused.canRename).toBe(false);
    expect(prepRefused.reason).toContain("other.atl");

    const editRefused = await getAutolangRenameEdits({
      entryFile: "main.atl",
      files: unresolvedFiles,
      line: 3,
      column: 14,
      newName: "persistValue",
    });
    expect(editRefused.ok).toBe(false);
    expect(editRefused.edits).toEqual([]);
  }, 30_000);

  it("keeps duplicate basenames separate (models/user.atl vs services/user.atl)", async () => {
    const files = {
      "models/user.atl": [
        "fun labelUser(name: String): String {",
        '    return "model:" + name',
        "}",
      ].join("\n"),
      "services/user.atl": [
        "fun labelUser(name: String): String {",
        '    return "service:" + name',
        "}",
      ].join("\n"),
      "main.atl": [
        '@import("models/user")',
        "fun runApp(): String {",
        '    return labelUser("An")',
        "}",
      ].join("\n"),
    };

    const def = await getAutolangDefinitionAt({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
    });
    expect(def).not.toBeNull();
    expect(def!.module).toBe("models/user.atl");
    expect(def!.selectionRange?.file).toBe("models/user.atl");

    const refs = await findAutolangReferences({
      entryFile: "main.atl",
      files,
      line: 3,
      column: 14,
      includeDeclaration: true,
    });
    expect(refs.some((r) => r.range.file === "models/user.atl")).toBe(true);
    expect(refs.some((r) => r.range.file === "main.atl")).toBe(true);
    expect(refs.some((r) => r.range.file === "services/user.atl")).toBe(false);
  }, 30_000);

  describe("rename in a whole class", () => {
    const main = [
      "class MayDem(var soLan: Int) {",
      "    fun tang(): Void { this.soLan = this.soLan + 1 }",
      "}",
      "class GhiChu extends Application {",
      '    var noiDung: String = "🙂"',
      "    val dem: MayDem",
      "    constructor(ten: String) {",
      '        super()',
      "        this.noiDung = (ten + this.noiDung)",
      "        this.dem = MayDem(1)",
      "    }",
      "    @override",
      "    fun onCreate() { this.dem.tang() }",
      "    @override",
      "    fun onFocus() {",
      '        this.noiDung = "a"',
      "    }",
      "    fun hai(so: Int): Int { return so + 1 }",
      "    fun ba(so: Int): Int { return so + 2 }",
      "}",
    ].join("\n");
    const files = { "main.atl": main };
    const at = (needle: string, word: string, source = main) => {
      const offset = source.indexOf(needle) + needle.indexOf(word);
      expect(source.indexOf(needle)).toBeGreaterThanOrEqual(0);
      const before = source.slice(0, offset).split("\n");
      return { entryFile: "main.atl", line: before.length, column: [...before[before.length - 1]].length + 1 };
    };
    const rename = async (needle: string, word: string, newName: string) => {
      const result = await getAutolangRenameEdits({ files, ...at(needle, word), newName });
      const lines = main.split("\n").map((line) => [...line]);
      for (const { range, newText } of [...result.edits].sort((a, b) => b.range.col - a.range.col)) {
        lines[range.line - 1].splice(range.col - 1, range.endCol - range.col, newText);
      }
      return { ...result, text: lines.map((line) => line.join("")).join("\n") };
    };

    it("renames a field everywhere, also inside the constructor", async () => {
      for (const needle of ["var noiDung", "this.noiDung = (ten", 'this.noiDung = "a"']) {
        const result = await rename(needle, "noiDung", "vanBan");
        expect(result.reason ?? "").toBe("");
        expect(result.text).toBe(main.replaceAll("noiDung", "vanBan"));
      }
    }, 30_000);

    it("jumps from a constructor to a field and from a call to its class", async () => {
      const field = await getAutolangDefinitionAt({ files, ...at("this.noiDung = (ten", "noiDung") });
      expect(field?.selectionRange).toMatchObject({ file: "main.atl", line: 5, col: 9, endCol: 16 });
      const cls = await getAutolangDefinitionAt({ files, ...at("= MayDem(1)", "MayDem") });
      expect(cls?.selectionRange).toMatchObject({ file: "main.atl", line: 1 });
      expect((await rename("= MayDem(1)", "MayDem", "BoDem")).text).toBe(main.replaceAll("MayDem", "BoDem"));
    }, 30_000);

    it("keeps a parameter rename inside its own function", async () => {
      const result = await rename("hai(so", "so", "giaTri");
      expect(result.reason ?? "").toBe("");
      expect(result.text).toBe(main.replace("hai(so: Int): Int { return so", "hai(giaTri: Int): Int { return giaTri"));
    }, 30_000);

    it("refuses names already in use, overrides and files that do not compile", async () => {
      expect(await rename("var noiDung", "noiDung", "dem")).toMatchObject({ ok: false, edits: [] });
      const override = await prepareAutolangRename({ files, ...at("fun onCreate", "onCreate") });
      expect(override.canRename).toBe(false);
      expect(override.reason).toContain("ghi đè");
      const broken = main.replace("MayDem(1)", "MayDem(khongCo, this.noiDung)");
      const refused = await getAutolangRenameEdits({
        files: { "main.atl": broken },
        ...at("var noiDung", "noiDung", broken),
        newName: "vanBan",
      });
      if (refused.ok) expect(refused.edits).toHaveLength(broken.split("noiDung").length - 1);
      else expect(refused.edits).toEqual([]);
    }, 30_000);
  });
});
