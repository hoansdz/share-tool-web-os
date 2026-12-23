import { describe, expect, it } from "vitest";
import {
  canCompleteAt,
  completionInsertText,
  findAllReferences,
  findDefinition,
  getAutolangSdkMetadata,
  getCompletions,
  getHoverInfo,
  getSignatureHelp,
  identifierProblem,
  renameSymbolAcrossFiles,
} from "./autolang-language-service";
import { maskAutolangSource } from "./autolang-source-mask";

describe("autolang-language-service", () => {
  it("extracts core Os* services, enums, DTOs, and widgets directly from the SDK modules", () => {
    const sdk = getAutolangSdkMetadata();
    expect(sdk.services.has("OsFs")).toBe(true);
    expect(sdk.services.has("OsState")).toBe(true);
    expect(sdk.services.has("OsUi")).toBe(true);
    expect(sdk.enums.has("Tone")).toBe(true);
    expect(sdk.enums.get("Tone")?.members).toContain("INFO");
    expect(sdk.dtos.has("FsEntry")).toBe(true);
    expect(sdk.widgets.has("Button")).toBe(true);
    expect(sdk.widgets.has("Input")).toBe(true);
  });

  it("provides member completions for OsFs. and Tone.", () => {
    const fsCode = "OsFs.";
    const fsItems = getCompletions(fsCode, fsCode.length).items;
    expect(fsItems.some((item) => item.label === "readText")).toBe(true);
    expect(fsItems.some((item) => item.label === "writeText")).toBe(true);
    expect(fsItems.some((item) => item.label === "treeNodes")).toBe(true);

    const toneCode = "Tone.";
    const toneItems = getCompletions(toneCode, toneCode.length).items;
    expect(toneItems.map((i) => i.label)).toEqual(expect.arrayContaining(["INFO", "WARN", "ERROR"]));

    const customCode = "enum TaskState {\n  TODO, // dang cho\n  DONE\n}\nval s = TaskState.";
    const customItems = getCompletions(customCode, customCode.length).items;
    expect(customItems.map((i) => i.label)).toEqual(["TODO", "DONE"]);

    const otherFileCode = "val role = Role.";
    const otherFileItems = getCompletions(
      otherFileCode,
      otherFileCode.length,
      { "shared/types.atl": 'enum Role(val label: String) {\n  ADMIN("Admin"),\n  USER("User")\n}' },
      "main.atl",
    ).items;
    expect(otherFileItems.map((i) => i.label)).toEqual(["ADMIN", "USER"]);
  });

  it("provides signature help with active parameter tracking inside calls", () => {
    const call1 = "OsFs.writeText(\"a.txt\", ";
    const sig1 = getSignatureHelp(call1, call1.length);
    expect(sig1).not.toBeNull();
    expect(sig1?.callable.name).toBe("writeText");
    expect(sig1?.activeParamIndex).toBe(1);

    const call2 = "Button(label = \"Lưu\"";
    const sig2 = getSignatureHelp(call2, call2.length);
    expect(sig2).not.toBeNull();
    expect(sig2?.callable.name).toBe("Button");
    expect(sig2?.activeParamIndex).toBe(0);
  });

  it("provides hover docs for SDK members and project symbols", () => {
    const code = "val title = OsFs.readText(\"a.txt\")";
    const hover = getHoverInfo(code, code.indexOf("readText") + 2);
    expect(hover?.symbol).toBe("OsFs.readText");
    expect(hover?.signature).toContain("readText");
  });

  it("finds definitions, references, and renames symbols across files", () => {
    const files = {
      "main.atl": "val count = 1\nfun run() {\n  return helperName(count)\n}",
      "lib/helper.atl": "fun helperName(v: Int): Int {\n  return v + 1\n}",
    };

    const def = findDefinition(files["main.atl"], files["main.atl"].indexOf("helperName") + 2, files, "main.atl");
    expect(def?.path).toBe("lib/helper.atl");
    expect(def?.line).toBe(1);

    const refs = findAllReferences("helperName", files);
    expect(refs).toHaveLength(2);

    const renamed = renameSymbolAcrossFiles("helperName", "computeNext", files);
    expect(renamed.changeCount).toBe(2);
    expect(renamed.updatedFiles["main.atl"]).toContain("computeNext(count)");
    expect(renamed.updatedFiles["lib/helper.atl"]).toContain("fun computeNext(");
  });
});

describe("language service on strings, comments and nested code", () => {
  const help = (code: string, files = {}) => {
    const sig = getSignatureHelp(code, code.length, files);
    return sig && `${sig.callable.name}:${sig.callable.params[sig.activeParamIndex]?.name}`;
  };
  const labels = (code: string, files = {}, path = "main.atl") =>
    getCompletions(code, code.length, files, path).items.map((i) => i.label);

  it("masks comments and strings but keeps interpolated code and every offset", () => {
    const source = 'a // x\n"b $name ${f("c") + d} \\$e" /* y */ \'$z\' g';
    const { code, endsIn } = maskAutolangSource(source);
    expect(code).toHaveLength(source.length);
    expect(code.match(/\w+/g)).toEqual(["a", "name", "f", "d", "g"]);
    expect(endsIn).toBe("code");
    expect(maskAutolangSource('"a').endsIn).toBe("string");
    expect(maskAutolangSource('"${a').endsIn).toBe("code");
    expect(maskAutolangSource('"${"x" + 1} b').endsIn).toBe("string");
    expect(maskAutolangSource("/* a").endsIn).toBe("comment");
  });

  it("keeps signature help while a string argument is open", () => {
    expect(help('OsFs.writeText("a (b, c')).toBe("writeText:path");
    expect(help('OsFs.writeText(OsPath.join("x"), "it\'s, ')).toMatch(/^writeText:(?!path)/);
    expect(help('OsFs.writeText("a", OsPath.join("x')).toMatch(/^join:/);
  });

  it("follows named arguments and stays out of lambda bodies and declarations", () => {
    const files = { "a.atl": 'fun make(first: Int, second: String = "a, (b", third: Int = 1): Int { return 1 }' };
    expect(help("make(third = ", files)).toBe("make:third");
    expect(help("make(1, (2 + ", files)).toBe("make:second");
    expect(getSignatureHelp("make(", 5, files)?.callable.params.map((p) => p.defaultValue)).toEqual([
      undefined,
      '"a, (b"',
      "1",
    ]);
    expect(help('Button("x", onClick = () => { a, ')).toBeNull();
    expect(help("fun make(a, ", files)).toBeNull();
    expect(help("Point(1, ", { "p.atl": "class Point(val x: Int, val y: Int)" })).toBe("Point:y");
  });

  it("offers no code inside comments and strings, except in an interpolation", () => {
    expect(labels("// But")).toEqual([]);
    expect(labels('val a = "But')).toEqual([]);
    expect(labels('val a = "${But')).toContain("Button");
    expect(canCompleteAt('@import("ui/', 12)).toBe(true);
    expect(canCompleteAt("// OsFs.", 8)).toBe(false);
  });

  it("completes members of this, including inherited ones", () => {
    const code = [
      "class Base { var shared: Int = 0 }",
      "class App extends Base {",
      '  var title: String = "}"',
      "  fun save(name: String) { val local = 1 }",
      "  fun run() { this.",
    ].join("\n");
    const items = labels(code);
    expect(items).toEqual(expect.arrayContaining(["title", "save", "run", "shared"]));
    expect(items).not.toContain("local");
  });

  it("completes and opens project modules in @import", () => {
    const files = { "~/Apps/x/main.atl": "", "~/Apps/x/lib/views.atl": "", "~/Apps/y/lib/other.atl": "" };
    const items = labels('@import("lib/', files, "~/Apps/x/main.atl");
    expect(items).toEqual(["lib/views"]);
    const line = '@import("lib/views")';
    expect(findDefinition(line, 12, files, "~/Apps/x/main.atl")).toMatchObject({ path: "~/Apps/x/lib/views.atl", line: 1 });
  });

  it("does not repeat a bracket that is already there", () => {
    expect(completionInsertText("readText(", "x(", 1)).toBe("readText");
    expect(completionInsertText("now()", "x(", 1)).toBe("now");
    expect(completionInsertText("readText(", "x", 1)).toBe("readText(");
  });

  it("does not send an SDK member to a project symbol with the same name", () => {
    const code = "fun readText() {}\nval a = OsFs.readText()\nval n = 1 // readText";
    expect(findDefinition(code, code.indexOf("OsFs.") + 7)).toBeNull();
    expect(getHoverInfo(code, code.lastIndexOf("readText") + 1)).toBeNull();
    expect(findDefinition("val a = 1\na", 11)).toMatchObject({ line: 1, column: 5 });
  });

  it("renames only code and refuses names that would break the project", () => {
    const files = { "a.atl": 'val count = 1 // count\nval s = "count $count ${count + 1}"' };
    expect(findAllReferences("count", files).map((r) => [r.line, r.column])).toEqual([[1, 5], [2, 17], [2, 25]]);
    expect(renameSymbolAcrossFiles("count", "total", files).updatedFiles["a.atl"]).toBe(
      'val total = 1 // count\nval s = "count $total ${total + 1}"',
    );
    expect(renameSymbolAcrossFiles("count", "while", files)).toMatchObject({ changeCount: 0 });
    expect(renameSymbolAcrossFiles("count", "s", files).reason).toContain("đã được dùng");
    expect(identifierProblem("String")).not.toBeNull();
    expect(identifierProblem("total")).toBeNull();
  });
});
