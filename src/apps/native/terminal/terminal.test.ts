import { describe, expect, it } from "vitest";
import { createMemoryFs } from "@/lib/os-fs";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { TerminalOutput } from "@/runtime/contracts/messages";
import { createEngine } from "@/runtime/worker/engine/factory";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { buildProjectManifest, PROJECT_TEMPLATES } from "../studio/templates";
import { completeCommand, runCommand, type CommandContext } from "./commands";
import { formatOutput } from "./use-cli";

describe("terminal command registry", () => {
  const context: CommandContext = {
    fs: createMemoryFs(), user: "dev", host: "webos", cwd: "/home",
    openEditor() {}, launch() {}, listApps: () => [],
    commands: [
      { appId: "one", name: "hello" }, { appId: "two", name: "hello" },
      { appId: "two", name: "pwd" }, { appId: "one", name: "greet" },
    ],
  };

  it("resolves aliases and quoted arguments, with explicit disambiguation", async () => {
    expect((await runCommand('greet "Ngọc Hoàn" 1', context)).cli).toEqual({
      appId: "one", name: "greet", args: ["Ngọc Hoàn", "1"],
    });
    expect((await runCommand('greet "" ok', context)).cli?.args).toEqual(["", "ok"]);
    expect((await runCommand("commands", context)).lines.map((l) => l.text).join(" ")).toContain("one:greet");
    expect((await runCommand("hello", context)).lines[0].text).toContain("two:hello");
    expect((await runCommand("one:hello", context)).cli?.appId).toBe("one");
    expect((await runCommand("pwd", context)).cli).toBeUndefined();
    expect((await runCommand("two:pwd", context)).cli?.appId).toBe("two");
    expect(await completeCommand("gree", context)).toBe("greet");
  });

  it("rejects malformed and duplicate command names", () => {
    const manifest = buildProjectManifest({ id: "demo", name: "Demo", engine: "quickjs" });
    for (const commands of [[], ["a", "a"], ["a:b"], ["hello world"]]) {
      expect(() => parseManifest({ ...manifest, mode: "cli", terminal: { commands } })).toThrow();
    }
  });

  it("merges print fragments and replaces progress in place", () => {
    const partial = formatOutput([], { op: "print", text: "a" });
    const line = formatOutput(partial, { op: "println", text: "b" });
    expect(line[0].text).toBe("ab");
    const progress = formatOutput(line, { op: "progress", value: 25 });
    expect(formatOutput(progress, { op: "progress", value: 75 })).toHaveLength(2);
    expect(formatOutput(progress, { op: "clear" })).toEqual([]);
  });
});

it.each(["hello-cli", "hello-js", "calculator"])("runs the shipped %s command in its sandbox", async (id) => {
  const tpl = PROJECT_TEMPLATES.find((item) => item.id === id)!;
  const manifest = parseManifest(buildProjectManifest(tpl));
  const output: TerminalOutput[] = [];
  const host = new WorkerHostAPI({ instanceId: id, manifest, userId: "test", post() {} });
  host.terminal = {
    command: manifest.terminal!.commands[0],
    args: id === "calculator" ? ["15", "+", "20"] : [],
    emit(op) { output.push(op); },
  };
  await host.init();
  const engine = createEngine({ instanceId: id, host, manifest, source: tpl.files[tpl.entry],
    setEvent: (event) => host.setEvent(event) });
  try {
    expect((await engine.init()).error).toBeUndefined();
    expect((await engine.run()).error).toBeUndefined();
    if (id === "calculator") {
      expect(output).toContainEqual({ op: "println", text: "35" });
    } else {
      expect(output[0].op).toBe("prompt");
      const run = await engine.dispatchEvent({ type: "change", nodeId: "input", value: "Mai", seq: 1 });
      expect(run.error).toBeUndefined();
      expect(output).toContainEqual({ op: "println", text: "Xin chào Mai!" });
      expect(output.at(-1)).toEqual({ op: "exit", value: 0 });
    }
  } finally {
    engine.destroy();
    await host.shutdown();
  }
}, 30000);

it("keeps a hybrid app graphical when launched outside Terminal", async () => {
  const tpl = PROJECT_TEMPLATES.find((item) => item.id === "calculator")!;
  const manifest = parseManifest(buildProjectManifest(tpl));
  const output: string[] = [];
  const host = new WorkerHostAPI({ instanceId: "gui", manifest, userId: "test", post: (m) => {
    if (m.kind === "ui.render") output.push(m.schemaJson);
  } });
  await host.init();
  const engine = createEngine({ instanceId: "gui", host, manifest, source: tpl.files[tpl.entry],
    setEvent: (event) => host.setEvent(event) });
  try {
    expect((await engine.init()).ok).toBe(true);
    expect((await engine.run()).error).toBeUndefined();
    expect(output[0]).toContain("button");
  } finally {
    engine.destroy();
    await host.shutdown();
  }
}, 30000);
