import { afterAll, describe, expect, it } from "vitest";
import { findUnclosedBracket } from "./autolang-brackets";
import { checkAutolangPartial, checkAutolangSyntaxAndTypes, disposeAutolangCheckCompiler } from "./autolang-check";

const good = [
  "class A extends Application {",
  "    constructor() { super() }",
  "    fun f(): Int {",
  "        if (true) {",
  "            return 1",
  "        }",
  "        return 2",
  "    }",
  "    @override",
  "    fun onCreate() {",
  '        Render(Text("a"))',
  "    }",
  "}",
  "",
].join("\n");

const check = (source: string) => checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files: { "main.atl": source } });

describe("unclosed brackets", () => {
  afterAll(() => disposeAutolangCheckCompiler());

  it("finds the opener and ignores text, comments and extra closers", () => {
    expect(findUnclosedBracket(good)).toBeNull();
    expect(findUnclosedBracket('val a = "(" // {\nval b = "${f(1)}"')).toBeNull();
    expect(findUnclosedBracket(`${good}}`)).toBeNull();
    expect(findUnclosedBracket("fun f() {\n    g(1))\n}")).toBeNull();
    expect(findUnclosedBracket("fun f() {\n    g(h(1)\n}")).toBe("fun f() {\n    g".length);
  });

  it("points at the block or call left open instead of 1:1 or the braces below", async () => {
    const cases: Array<[string, number, number]> = [
      [good.replace("        }\n        return 2", "        return 2"), 4, 19],
      [good.replace(/}\n$/, ""), 1, 29],
      [good.replace('Text("a"))', 'Text("a")'), 11, 15],
    ];
    for (const [source, line, column] of cases) {
      const errors = (await check(source)).filter((item) => item.severity === "error");
      expect(errors[0]).toMatchObject({ code: "UNCLOSED_BRACKET", file: "main.atl", line, column });
      expect(errors.map((item) => item.message).join("\n")).not.toMatch(/Expected }|you must use/);
    }
  }, 30_000);

  it("reports a file cut off before its last brace in modules and schedules too", async () => {
    const files = {
      "main.atl": `@import("lib/kho")\n${good}`,
      "lib/kho.atl": "class Kho() {\n    fun dem(): Int { return 1 }\n",
      "schedule/don.atl": "fun main() {\n    OsTask.log(\"x\")\n",
    };
    const errors = (await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files })).filter(
      (item) => item.severity === "error",
    );
    for (const [file, column] of [["lib/kho.atl", 13], ["schedule/don.atl", 12]] as const) {
      const own = errors.filter((item) => item.file === file);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ code: "UNCLOSED_BRACKET", line: 1, column });
    }
  }, 30_000);

  it("keeps the compiler's own message for an unfinished string and an extra brace", async () => {
    for (const source of [good.replace('"a"', '"a'), `${good}}\n`]) {
      const errors = (await check(source)).filter((item) => item.severity === "error");
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((item) => item.code === "UNCLOSED_BRACKET")).toBe(false);
    }
  }, 30_000);

  it("checks code that is still being written", async () => {
    const partial = (source: string) => checkAutolangPartial({ entryFile: "main.atl", files: { "main.atl": source } });
    const open = await partial(good.slice(0, good.indexOf("        }\n        return 2")));
    expect(open).toMatchObject({ state: "checked", ok: true });
    expect(open.openBlocks.map((block) => block.line)).toEqual([1, 3, 4]);
    expect(await partial(good.slice(0, good.indexOf('"a"') + 2))).toMatchObject({ state: "incomplete", reason: "string" });
    expect((await partial(good.replace("return 2", "return khongCo"))).ok).toBe(false);
    await expect(
      checkAutolangPartial({ entryFile: "schedule/a.atl", files: { "schedule/a.atl": "" } }),
    ).rejects.toThrow("schedule/");
  }, 30_000);
});
