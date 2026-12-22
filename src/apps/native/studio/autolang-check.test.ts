import { describe, expect, it, vi } from "vitest";
import { ACompiler } from "autolang-compiler";
import {
  checkAutolangSyntaxAndTypes,
  checkAutolangSyntaxAndTypesWithMetrics,
  findAutolangReferences,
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

  it("exposes 0.0.37 Language Intelligence capabilities and semantic APIs", async () => {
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
});
