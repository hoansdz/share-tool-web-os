import { beforeEach, describe, expect, it, vi } from "vitest";
import { osFs } from "@/lib/os-fs";
import { HOME } from "@/lib/path";
import { executeLocalCommand, tokenizeCommand, type LocalShellContext } from "./local-shell";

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

  it("switches to cloud terminal only when explicitly requested", async () => {
    const { ctx, openedCloud } = createCtx();
    expect((await executeLocalCommand("terminal --status", ctx)).output).toContain("local");
    const res = await executeLocalCommand("terminal --cloud", ctx);
    expect(res.error).toBeFalsy();
    expect(openedCloud).toEqual([undefined]);
  });

  it("reports atl help and version", async () => {
    const { ctx } = createCtx();
    expect((await executeLocalCommand("atl help", ctx)).output).toContain("build");
    expect((await executeLocalCommand("atl version", ctx)).output).toContain("atl");
  });
});
