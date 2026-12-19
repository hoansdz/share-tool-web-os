import { describe, expect, it } from "vitest";
import { createMemoryFs } from "@/lib/os-fs";
import {
  collectWorkspaceFiles,
  findMatchesInText,
  matchesFileFilter,
  replaceAllMatchesInText,
  replaceMatchAt,
  scoreFileQuickOpen,
  searchWorkspace,
} from "./studio-search";

describe("App Studio search engine", () => {
  it("finds matches with accurate 1-based line, column, and line snippet offsets", () => {
    const sample = "const alpha = 1;\n  const beta = alpha + ALPHA;\n// end";
    const insensitive = findMatchesInText(sample, "alpha");
    expect(insensitive.error).toBeNull();
    expect(insensitive.matches).toHaveLength(3);
    expect(insensitive.matches[0]).toMatchObject({ line: 1, column: 7, start: 6, end: 11 });
    expect(insensitive.matches[1]).toMatchObject({ line: 2, column: 16, matchInLineStart: 15, matchInLineEnd: 20 });
    expect(insensitive.matches[2]).toMatchObject({ line: 2, column: 24, lineText: "  const beta = alpha + ALPHA;" });

    const sensitive = findMatchesInText(sample, "alpha", { caseSensitive: true });
    expect(sensitive.matches).toHaveLength(2);
  });

  it("supports whole word and regex search without infinite loops on empty matches", () => {
    const sample = "cat catalog scatter cat_1";
    const whole = findMatchesInText(sample, "cat", { wholeWord: true });
    expect(whole.matches).toHaveLength(1);
    expect(whole.matches[0].column).toBe(1);

    const regex = findMatchesInText(sample, "cat[a-z]*", { useRegex: true });
    expect(regex.matches.map((m) => sample.slice(m.start, m.end))).toEqual(["cat", "catalog", "catter", "cat"]);

    const zeroLen = findMatchesInText("abc", "a*", { useRegex: true });
    expect(zeroLen.error).toBeNull();
    expect(zeroLen.matches.map((m) => m.start)).toEqual([0]);

    const invalid = findMatchesInText("abc", "[unclosed", { useRegex: true });
    expect(invalid.error).toBeTruthy();
    expect(invalid.matches).toHaveLength(0);
  });

  it("replaces single match and all matches including regex capture groups", () => {
    const sample = "foo_1 foo_2 foo_3";
    const found = findMatchesInText(sample, "foo_(\\d+)", { useRegex: true });
    const afterOne = replaceMatchAt(sample, found.matches[1], "foo_(\\d+)", "bar_$1", { useRegex: true });
    expect(afterOne).toBe("foo_1 bar_2 foo_3");

    const all = replaceAllMatchesInText(sample, "foo_(\\d+)", "item:$1", { useRegex: true });
    expect(all.count).toBe(3);
    expect(all.nextText).toBe("item:1 item:2 item:3");
  });

  it("filters relative paths with include/exclude patterns and scores Quick Open queries", () => {
    expect(matchesFileFilter("src/main.atl", "*.atl, *.ts", "")).toBe(true);
    expect(matchesFileFilter("src/main.json", "*.atl, *.ts", "")).toBe(false);
    expect(matchesFileFilter("src/main.atl", "*.atl", "main")).toBe(false);
    expect(matchesFileFilter("src/app.atl", "", "*.json")).toBe(true);

    const exact = scoreFileQuickOpen("lib/app.atl", "app.atl");
    const sub = scoreFileQuickOpen("lib/my-application.atl", "app");
    const miss = scoreFileQuickOpen("lib/notes.md", "xyz");
    expect(exact).not.toBeNull();
    expect(sub).not.toBeNull();
    expect(exact!).toBeGreaterThan(sub!);
    expect(miss).toBeNull();
  });

  it("searches across workspace files and prefers unsaved draft buffers over disk content", async () => {
    const fs = createMemoryFs();
    await fs.mkdir("/home/Projects/demo");
    await fs.mkdir("/home/Projects/demo/lib");
    await fs.writeText("/home/Projects/demo/main.atl", "fun main() {\n  return greeting\n}");
    await fs.writeText("/home/Projects/demo/lib/text.txt", "greeting from disk");
    await fs.writeText("/home/Projects/demo/asset.png", "greeting inside binary");

    const files = await collectWorkspaceFiles("/home/Projects/demo", { fs, textOnly: true });
    expect(files).toEqual([
      "/home/Projects/demo/main.atl",
      "/home/Projects/demo/lib/text.txt",
    ]);

    const res = await searchWorkspace({
      rootDir: "/home/Projects/demo",
      query: "greeting",
      fs,
      getDraftText: (p) => (p === "/home/Projects/demo/lib/text.txt" ? "updated draft greeting\ngreeting again" : undefined),
    });

    expect(res.error).toBeNull();
    expect(res.files).toHaveLength(2);
    expect(res.totalMatches).toBe(3);
    const textResult = res.files.find((f) => f.relativePath === "lib/text.txt");
    expect(textResult?.matches).toHaveLength(2);
  });
});
