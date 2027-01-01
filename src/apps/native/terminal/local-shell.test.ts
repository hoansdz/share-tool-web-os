import { beforeEach, describe, expect, it, vi } from "vitest";
import { osFs } from "@/lib/os-fs";
import { HOME } from "@/lib/path";
import { autocompleteLocalInput, executeLocalCommand, tokenizeCommand, type LocalShellContext } from "./local-shell";

function createCtx(overrides?: Partial<LocalShellContext>) {
  let cwd = HOME;
  const openedCloud: Array<string | undefined> = [];
  let cleared = 0;
  const ctx: LocalShellContext = {
    get cwd() {
      return cwd;
    },
    history: [],
    setCwd(next) {
      cwd = next;
    },
    clear() {
      cleared += 1;
    },
    openCloud(cmd) {
      openedCloud.push(cmd);
    },
    ...overrides,
  };
  return { ctx, getCwd: () => cwd, openedCloud, getCleared: () => cleared };
}

describe("local-shell", () => {
  beforeEach(async () => {
    await osFs.setUserScope("local-shell-test");
  });

  it("tokenizes quoted arguments cleanly", () => {
    expect(tokenizeCommand('echo "hello world" \'a b\' c\\ d')).toEqual([
      "echo",
      "hello world",
      "a b",
      "c d",
    ]);
  });

  it("handles basic filesystem operations, redirection, and grep", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir demo", ctx);
    await executeLocalCommand("cd demo", ctx);
    expect((await executeLocalCommand("pwd", ctx)).output).toBe("~/demo");

    await executeLocalCommand('echo "alpha line" > notes.txt', ctx);
    await executeLocalCommand('echo "beta line" >> notes.txt', ctx);
    expect((await executeLocalCommand("cat notes.txt", ctx)).output).toBe("alpha line\nbeta line");
    expect((await executeLocalCommand("grep beta notes.txt", ctx)).output).toBe("2: beta line");
    expect((await executeLocalCommand("wc notes.txt", ctx)).output).toContain("2 dòng");
  });

  it("treats > inside quotes as text and accepts a quoted redirect target", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir quoted && cd quoted", ctx);
    expect((await executeLocalCommand('echo "a > b"', ctx)).output).toBe("a > b");
    expect((await executeLocalCommand("ls", ctx)).output).toBe("");
    await executeLocalCommand('echo xin chào > "ghi chú.txt"', ctx);
    expect((await executeLocalCommand('cat "ghi chú.txt"', ctx)).output).toBe("xin chào");
  });

  it("chains commands with && and ; and stops && after a failure", async () => {
    const { ctx, getCwd } = createCtx();
    await executeLocalCommand("mkdir chain && cd chain; echo ok > a.txt", ctx);
    expect(getCwd()).toBe(`${HOME}/chain`);
    expect((await executeLocalCommand("ls", ctx)).output).toBe("a.txt");

    const failed = await executeLocalCommand("cd missing && rm a.txt", ctx);
    expect(failed.error).toBe(true);
    expect((await executeLocalCommand("ls", ctx)).output).toBe("a.txt");
    expect((await executeLocalCommand("cd missing; echo sau", ctx)).output).toContain("sau");
  });

  it("rejects a line it cannot run without running any part of it", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir strict && cd strict", ctx);
    for (const line of ["touch a.txt | cat", "touch a.txt && ", "touch a.txt; echo >", 'touch a.txt; echo "hở', "touch a.txt & ls"]) {
      expect((await executeLocalCommand(line, ctx)).error, line).toBe(true);
    }
    expect((await executeLocalCommand("ls", ctx)).output).toBe("");
  });

  it("refuses paths outside home and empty paths instead of using home", async () => {
    const { ctx, getCwd } = createCtx();
    await executeLocalCommand("mkdir outside && cd outside", ctx);
    for (const line of ["ls /etc", "cd ../../..  && ls /etc", 'cd ""', "cp /etc/passwd x"]) {
      expect((await executeLocalCommand(line, ctx)).error, line).toBe(true);
    }
    await executeLocalCommand("cd ~", ctx);
    expect(getCwd()).toBe(HOME);
  });

  it("copies and moves into an existing folder and never overwrites", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir moves && cd moves && mkdir box && echo 1 > a.txt && echo 2 > b.txt", ctx);
    expect((await executeLocalCommand("cp a.txt box && mv b.txt box/", ctx)).error).toBeFalsy();
    expect((await executeLocalCommand("find . -name '*.txt'", ctx)).output.split("\n").sort()).toEqual([
      "~/moves/a.txt",
      "~/moves/box/a.txt",
      "~/moves/box/b.txt",
    ]);
    expect((await executeLocalCommand("mv a.txt box", ctx)).error).toBe(true);
    expect((await executeLocalCommand("cat a.txt box/b.txt", ctx)).output).toBe("1\n2");
  });

  it("completes a name with spaces as one word", async () => {
    const { ctx, getCwd } = createCtx();
    await executeLocalCommand("mkdir tab-demo && cd tab-demo && touch ghi 'ghi chú.txt' && mkdir 'du an'", ctx);
    const complete = (input: string) => autocompleteLocalInput(input, getCwd());
    expect(await complete("rm ghi\\ ")).toBe("rm ghi\\ chú.txt");
    expect(await complete("cat 'ghi c")).toBe("cat ghi\\ chú.txt");
    expect(await complete("cd ~/tab-demo/d")).toBe("cd ~/tab-demo/du\\ an/");
    expect(await complete("pw")).toBe("pwd ");
    expect(await complete("cat ../../../x")).toBeNull();

    await executeLocalCommand((await complete("rm ghi\\ "))!, ctx);
    expect((await executeLocalCommand("ls", ctx)).output).toBe("du an/  ghi");
  });

  it("accepts several files and expands unquoted wildcards", async () => {
    const { ctx } = createCtx();
    const run = async (line: string) => (await executeLocalCommand(line, ctx)).output;
    await run("mkdir globs && cd globs && mkdir out");
    await run("touch a.txt b.txt c.md .hidden.txt -rf");
    await run("echo hello > a.txt; echo hello > b.txt");
    expect(await run("ls *.txt")).toBe("a.txt  b.txt");
    expect(await run("ls ?.md")).toBe("c.md");
    expect(await run('ls "*.txt"')).toContain("không tìm thấy");
    expect(await run("echo *.txt")).toBe("*.txt");
    expect(await run("grep hello *")).toBe("a.txt:1: hello\nb.txt:1: hello");
    expect((await run("wc *.txt")).split("\n")).toHaveLength(2);
    await run("cp *.txt out");
    expect(await run("ls out")).toBe("a.txt  b.txt");
    expect((await executeLocalCommand("mv a.txt b.txt c.md", ctx)).error).toBe(true);
    // The file named `-rf` must not turn into an option that deletes the folder.
    expect((await executeLocalCommand("rm *", ctx)).error).toBe(true);
    expect(await run("ls out")).toBe("a.txt  b.txt");
    expect((await executeLocalCommand("rm */a.txt", ctx)).output).toContain("phần tên cuối");
  });

  it("refuses to wipe the whole home folder with a wildcard", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir keep1 keep2", ctx);
    expect((await executeLocalCommand("rm -rf *", ctx)).output).toContain("không xóa toàn bộ ~");
    expect((await executeLocalCommand("ls keep1", ctx)).error).toBeFalsy();
  });

  it("reports a failed redirect instead of throwing", async () => {
    const { ctx } = createCtx();
    const result = await executeLocalCommand("echo x > ../../outside.txt; pwd", ctx);
    expect(result.output).toContain("Nằm ngoài thư mục ~");
    expect(result.output).toContain("\n~");
  });

  it("does not count the empty line after a trailing newline", async () => {
    const { ctx } = createCtx();
    await osFs.writeText(`${HOME}/lines.txt`, "một\nhai\nba\n");
    expect((await executeLocalCommand("tail -n 1 lines.txt", ctx)).output).toBe("ba");
    expect((await executeLocalCommand("head -2 lines.txt", ctx)).output).toBe("một\nhai");
    expect((await executeLocalCommand("wc lines.txt", ctx)).output).toContain("3 dòng");
  });

  it("passes a cloud command through untouched", async () => {
    const { ctx, openedCloud } = createCtx();
    await executeLocalCommand('cloud npm test && echo "a b" | cat', ctx);
    expect(openedCloud).toEqual(['npm test && echo "a b" | cat']);
  });

  it("switches to cloud terminal only when explicitly requested", async () => {
    const { ctx, openedCloud } = createCtx();
    expect((await executeLocalCommand("terminal --status", ctx)).output).toContain("local");
    const res = await executeLocalCommand("terminal --cloud", ctx);
    expect(res.error).toBeFalsy();
    expect(openedCloud).toEqual([undefined]);
  });

  it("says why atl list cannot use a project", async () => {
    const { ctx } = createCtx();
    await executeLocalCommand("mkdir ~/Apps/broken && mkdir ~/Apps/empty", ctx);
    await executeLocalCommand(`echo '{"id":"broken"}' > ~/Apps/broken/manifest.json`, ctx);
    const { output } = await executeLocalCommand("atl list", ctx);
    expect(output).toMatch(/^broken .*không dùng được.*manifest.*engine/m);
    expect(output).toMatch(/^empty .*thiếu manifest\.json/m);
  });

  it("reports atl help and version", async () => {
    const { ctx } = createCtx();
    expect((await executeLocalCommand("atl help", ctx)).output).toContain("build");
    expect((await executeLocalCommand("atl version", ctx)).output).toContain("atl");
  });
});
