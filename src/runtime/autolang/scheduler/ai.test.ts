import { describe, expect, it } from "vitest";
import { compileScheduleEntry } from "./compiler/target-compiler";
import { parseScheduleManifest } from "./manifest/parser";

describe("OsAi schedule support", () => {
  it("parses ai permission and test.input / test.ai variants", () => {
    const both = parseScheduleManifest(
      JSON.stringify({
        version: 1,
        permissions: ["ai"],
        execution: { timeoutSeconds: 60 },
        test: { input: { topic: "news" }, ai: { summary: "ok" } },
      }),
      "digest",
    );
    expect(both.errors).toEqual([]);
    expect(both.manifest?.permissions).toEqual(["ai"]);
    expect(both.manifest?.test).toEqual({ input: { topic: "news" }, ai: { summary: "ok" } });

    const onlyAi = parseScheduleManifest(
      JSON.stringify({ version: 1, permissions: ["ai"], test: { ai: { summary: "ok" } } }),
      "digest",
    );
    expect(onlyAi.errors).toEqual([]);
    expect(onlyAi.manifest?.test).toEqual({ ai: { summary: "ok" } });

    const emptyTest = parseScheduleManifest(JSON.stringify({ version: 1, test: {} }), "digest");
    expect(emptyTest.errors[0]).toContain('Trường test phải có dạng { "input": { ... }, "ai": { ... } }.');

    const badAi = parseScheduleManifest(
      JSON.stringify({ version: 1, test: { ai: "not-an-object" } }),
      "digest",
    );
    expect(badAi.errors[0]).toContain('Trường test phải có dạng { "input": { ... }, "ai": { ... } }.');
  });

  it("compiles a schedule script that explicitly imports os/ai", async () => {
    const res = await compileScheduleEntry(
      {
        name: "digest",
        sourcePath: "schedule/digest.atl",
        source: `
@import("os/ai")
val answer = OsAi.ask("tóm tắt", "bạn là trợ lý", 128)
val json = OsAi.askJson("trả json")
val left = OsAi.remaining()
OsTask.log(answer + json + left.toString())
`,
      },
      {},
      {},
    );
    expect(res.diagnostics).toEqual([]);
    expect(res.ok).toBe(true);
  });
});
