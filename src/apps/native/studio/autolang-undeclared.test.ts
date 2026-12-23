import { afterAll, describe, expect, it } from "vitest";
import { ALL_AUTOLANG_MODULES } from "@/runtime/worker/engine/autolang/framework/registry";
import { checkAutolangSyntaxAndTypes, disposeAutolangCheckCompiler } from "./autolang-check";
import { findUndeclaredAssignments } from "./autolang-undeclared";

const libraries = ALL_AUTOLANG_MODULES.map((module) => module.source);
const find = (source: string, extra: Record<string, string> = {}) =>
  findUndeclaredAssignments({ "main.atl": source, ...extra }, libraries).map(
    (item) => `${item.file}:${item.line}:${item.column} ${/^"(\w+)"/.exec(item.message)![1]}`,
  );

describe("assignments to undeclared names", () => {
  afterAll(() => disposeAutolangCheckCompiler());

  it("warns once per function and suggests the likely name", () => {
    const found = findUndeclaredAssignments(
      { "main.atl": "class A() {\n    var count = 1\n    fun f() {\n        cuont = 2\n        cuont = 3\n    }\n}\n" },
      libraries,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ code: "UNDECLARED_ASSIGNMENT", severity: "warn", line: 4, column: 9, endColumn: 14 });
    expect(found[0].message).toContain('"count"');
    expect(find("fun f() {\n    tam = 1\n}\nfun g() {\n    tam = 1\n}")).toEqual(["main.atl:2:5 tam", "main.atl:5:5 tam"]);
  });

  it("finds them in lambdas, branches and one-line bodies", () => {
    expect(find("fun f() {\n    Button(\"a\", { zz = 1 })\n}")).toEqual(["main.atl:2:19 zz"]);
    expect(find("fun f(b: Bool) {\n    if (b) zz = 1\n    else yy = 2\n}")).toEqual(["main.atl:2:12 zz", "main.atl:3:10 yy"]);
    expect(find("fun f(b: Int) {\n    when (b) {\n        1 -> zz = 1\n        else -> { }\n    }\n}")).toEqual(["main.atl:3:14 zz"]);
    expect(find("var count = 1\ncuont = 2\n")).toEqual(["main.atl:2:1 cuont"]);
  });

  it("knows parameters, locals, members, parents, globals and other files", () => {
    for (const source of [
      "fun f(a: Int) {\n    a = 1\n    for (i in 0..2) { i = 3 }\n}",
      "fun f() {\n    if (true) { var zz = 1 }\n    zz = 2\n}",
      "fun f() {\n    zz = 2\n}\nvar zz = 1\n",
      "fun f() {\n    g({ a, b -> a = 1\n        b = 2 })\n}",
      "class A(var zz: Int) {\n    fun f() { zz = 1\n        yy = 2 }\n    var yy = 1\n}",
      "class B {\n    var zz = 1\n    constructor() { }\n}\nclass A extends B {\n    constructor() { super() }\n    fun f() { zz = 2 }\n}",
      "class A extends ChuaBiet {\n    fun f() { zz = 2 }\n}",
      "fun f(h: () -> Void = { }) {\n    var zz = 1\n    zz = 2\n}",
      "fun f() {\n    g(ten = 1, h = { })\n    val x: Int = 2\n    this.zz = 3\n    if (x == 2) { }\n}",
      "fun f() {\n    // zz = 1\n    val s = \"\n zz = 1\"\n}",
      "enum E {\n    A = 1\n}",
      "fun f() {\n    zz = 1",
    ]) {
      expect(find(source), source).toEqual([]);
    }
    expect(find('@import("lib/kho")\nfun f() {\n    tong = 1\n}', { "lib/kho.atl": "var tong = 0\n" })).toEqual([]);
    expect(
      find('@import("lib/kho")\nclass A extends Kho {\n    fun f() { tong = 1\n        tnog = 2 }\n}', {
        "lib/kho.atl": "class Kho {\n    var tong = 0\n    constructor() { }\n}\n",
      }),
    ).toEqual(["main.atl:4:9 tnog"]);
  });

  it("is part of the project check and does not count as an error", async () => {
    const diagnostics = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": [
          "class A extends Application {",
          "    var count: Int = 1",
          "    constructor() { super() }",
          "    @override",
          "    fun onCreate() {",
          "        cuont = 2",
          "    }",
          "    @override",
          '    fun onBuild(): Widget { return Text("${this.count}") }',
          "}",
          "",
        ].join("\n"),
      },
    });
    expect(diagnostics.map((item) => [item.severity, item.code, item.line])).toEqual([["warn", "UNDECLARED_ASSIGNMENT", 6]]);
  }, 30_000);
});
