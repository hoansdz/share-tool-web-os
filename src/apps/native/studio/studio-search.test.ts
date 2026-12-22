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

  it("replaces regex matches that depend on the text around them", () => {
    const re = { useRegex: true };
    expect(replaceAllMatchesInText("foobar foo", "foo(?=bar)", "X", re)).toMatchObject({ nextText: "Xbar foo", count: 1 });
    expect(replaceAllMatchesInText("a1 b1", "(?<=b)1", "2", re)).toMatchObject({ nextText: "a1 b2", count: 1 });
    const found = findMatchesInText("xfoo foo", "\\Bfoo", re);
    expect(replaceMatchAt("xfoo foo", found.matches[0], "\\Bfoo", "Y", re)).toBe("xY foo");
  });

  it("expands replacement templates like String.replace, and only for regex searches", () => {
    const re = { useRegex: true };
    const cases: Array<[string, string]> = [
      ["(a)(b)?", "[$1|$2]"],
      ["(a)", "$10-$2-$$-$&"],
      ["(?<k>a)", "<$<k>$<none>>"],
      ["a", "$<k>$1$0"],
      ["a", "($`|$')"],
    ];
    for (const [query, replacement] of cases) {
      expect(replaceAllMatchesInText("xay a", query, replacement, re).nextText).toBe(
        "xay a".replace(new RegExp(query, "g"), replacement),
      );
    }
    expect(replaceAllMatchesInText("a.b", ".", "$&$1").nextText).toBe("a$&$1b");
  });

  it("treats ^ and $ as line boundaries, with CRLF files too", () => {
    const text = "import a\r\nimport b\r\n";
    expect(findMatchesInText(text, "^import", { useRegex: true }).matches.map((m) => m.line)).toEqual([1, 2]);
    expect(replaceAllMatchesInText(text, "$(?<=b)|b$", "c", { useRegex: true }).nextText).toBe("import a\r\nimport c\r\n");
  });

  it("reports truncation only when a match was really left out", () => {
    expect(findMatchesInText("a a", "a", {}, 2)).toMatchObject({ truncated: false });
    expect(findMatchesInText("a a a", "a", {}, 2)).toMatchObject({ truncated: true });
  });

  it("applies file filters before the file limit and reports what was left out", async () => {
    const fs = createMemoryFs();
    await fs.mkdir("/home/Projects/big");
    for (const name of ["a.txt", "b.txt", "c.txt", "z.atl"]) await fs.writeText(`/home/Projects/big/${name}`, "hit");
    const base = { rootDir: "/home/Projects/big", query: "hit", fs };
    const filtered = await searchWorkspace({ ...base, includePattern: "*.atl", maxFiles: 2 });
    expect(filtered.files.map((f) => f.name)).toEqual(["z.atl"]);
    expect(filtered.truncated).toBe(false);
    expect(await searchWorkspace({ ...base, maxFiles: 2 })).toMatchObject({ truncated: true, scannedFiles: 2 });
    expect(await searchWorkspace({ ...base, maxFileBytes: 2 })).toMatchObject({ skippedLargeFiles: 4, scannedFiles: 0 });
  });

  it("filters relative paths with include/exclude patterns and scores Quick Open queries", () => {
    expect(matchesFileFilter("src/main.atl", "*.atl, *.ts", "")).toBe(true);
    expect(matchesFileFilter("src/main.json", "*.atl, *.ts", "")).toBe(false);
    expect(matchesFileFilter("src/main.atl", "*.atl", "main")).toBe(false);
    expect(matchesFileFilter("src/app.atl", "", "*.json")).toBe(true);
    expect(matchesFileFilter("main.atl", "**/main.atl", "")).toBe(true);
    expect(matchesFileFilter("lib/ui/main.atl", "lib/**/main.atl", "")).toBe(true);
    expect(matchesFileFilter("lib/domain.atl", "**/main.atl", "")).toBe(false);

    const exact = scoreFileQuickOpen("lib/app.atl", "app.atl");
    const sub = scoreFileQuickOpen("lib/my-application.atl", "app");
    const miss = scoreFileQuickOpen("lib/notes.md", "xyz");
    expect(exact).not.toBeNull();
    expect(sub).not.toBeNull();
    expect(exact!).toBeGreaterThan(sub!);
    expect(miss).toBeNull();
    expect(scoreFileQuickOpen("Ghi chú.md", "ghi chu")).not.toBeNull();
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
