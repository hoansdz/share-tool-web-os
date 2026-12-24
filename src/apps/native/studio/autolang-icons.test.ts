import { afterAll, describe, expect, it } from "vitest";
import { ICON_NAMES, iconConstant } from "@/runtime/contracts/icon-names";
import { ALL_AUTOLANG_MODULES } from "@/runtime/worker/engine/autolang/framework/registry";
import { checkAutolangSyntaxAndTypes, disposeAutolangCheckCompiler } from "./autolang-check";
import { findUnknownIcons } from "./autolang-icons";

const libraries = ALL_AUTOLANG_MODULES.map((module) => module.source);
const find = (source: string) =>
  findUnknownIcons({ "main.atl": source }, libraries).map((item) => `${item.line}:${item.column}-${item.endColumn}`);

const app = (body: string) =>
  [
    "class A extends Application {",
    "    constructor() { super() }",
    "    @override",
    `    fun onBuild(): Widget { return ${body} }`,
    "}",
    "",
  ].join("\n");

describe("icon names", () => {
  afterAll(() => disposeAutolangCheckCompiler());

  it("reports unknown names in every widget that takes an icon", () => {
    expect(find('Button("Lưu", icon = "svae")')).toEqual(["1:22-28"]);
    expect(find('Icon("nope")')).toEqual(["1:6-12"]);
    expect(find('Icon(size = 12, name = "nope")')).toHaveLength(1);
    expect(find('IconButton("nope", label = "x")')).toHaveLength(1);
    expect(find('NavigationItem("a", "Lịch", "nope")')).toHaveLength(1);
    expect(find('Column([Chip("a",\n    icon = "nope")])')).toEqual(["2:12-18"]);
    expect(findUnknownIcons({ "main.atl": 'Icon("calender")' }, libraries)[0].message).toContain("Icons.CALENDAR?");
  });

  it("leaves everything else alone", () => {
    for (const source of [
      'Button("Lưu", icon = "save")',
      'Button("Lưu", icon = " Save ")',
      'Button("Lưu", icon = "")',
      'Button("nope", icon = Icons.SAVE)',
      'Button("nope", icon = ten)',
      'Button("nope", icon = "a" + ten)',
      'Button("nope", icon = "$ten")',
      'Note(icon = "📄")',
      'fun Chip(icon: String) { }\nChip(icon = "nope")',
      '// Icon("nope")',
      'x.Icon("nope")',
      'Icon("nope"',
    ]) {
      expect(find(source), source).toEqual([]);
    }
  });

  it("gives each icon its own constant", () => {
    expect(new Set(ICON_NAMES.map(iconConstant)).size).toBe(ICON_NAMES.length);
  });

  it("fails the project check for a wrong name or constant", async () => {
    const check = (body: string) =>
      checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files: { "main.atl": app(body) } });
    expect(await check("Icon(Icons.ALERT_TRIANGLE)")).toEqual([]);
    expect((await check('Icon("calender")')).map((item) => [item.severity, item.code])).toEqual([["error", "UNKNOWN_ICON"]]);
    expect((await check("Icon(Icons.CALENDER)")).some((item) => item.severity === "error")).toBe(true);
  }, 30_000);
});
