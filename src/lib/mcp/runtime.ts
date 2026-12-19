import type { ToolManifest } from "@/runtime/contracts/manifest";
import type { RunResult } from "@/runtime/contracts/engine";
import { validateUiJson, type UISchema, type ToolEvent } from "@/runtime/contracts/ui";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { resolveStep, type Step } from "./scenario";

export interface RuntimeInput {
  manifest: ToolManifest;
  files: Record<string,string>;
  seedFiles: Record<string,string>;
  launchPath?: string;
}

export async function createRuntime({ manifest, files, seedFiles, launchPath }: RuntimeInput) {
  const logs: string[] = [];
  let raw = "";
  let lastDialog: unknown = undefined;
  let windowMeta: { title?: string; dirty?: boolean } = {};
  const host = new WorkerHostAPI({
    instanceId: "mcp", userId: "mcp", manifest, launchPath,
    post(message) {
      if (message.kind === "ui.render") raw = message.schemaJson;
      if (message.kind === "dialog.open") {
        lastDialog = message.request;
        logs.push(`dialog.open: ${message.request.mode} (${message.request.requestId})`);
        if (logs.length > 100) logs.shift();
      }
      if (message.kind === "window.meta") {
        windowMeta = {
          ...windowMeta,
          ...(message.title !== undefined ? { title: message.title } : {}),
          ...(message.dirty !== undefined ? { dirty: message.dirty } : {}),
        };
      }
      if (message.kind === "log" || message.kind === "notify" || message.kind === "ui.toast") {
        logs.push(message.kind === "log" ? message.line : message.level + ": " + message.message);
        if (logs.length > 100) logs.shift();
      }
    },
  });
  // A Node worker has no OPFS. Keep the real VFS, permissions and state codecs.
  await host.init();
  for (const [path,text] of Object.entries(seedFiles)) host.fs.writeText(path,text);
  let engine: AutolangEngineAdapter | undefined;
  let ui: UISchema | undefined;
  let seq = 0;
  const metrics: Array<{phase:string; durationMs:number; memoryBytes:number; ok:boolean}> = [];

  function check(phase: string, result: RunResult) {
    metrics.push({phase, durationMs:result.durationMs, memoryBytes:result.memoryBytes, ok:result.ok});
    if (metrics.length > 100) metrics.shift();
    if (!result.ok) throw new Error(phase + ": " + (result.error?.message ?? "failed"));
  }
  async function render(event?: ToolEvent) {
    if (!engine) throw new Error("App not started");
    raw = "";
    ui = undefined;
    check(event?.type ?? "run", event ? await engine.dispatchEvent(event) : await engine.run());
    if (!raw) throw new Error("No new UI was rendered");
    const parsed = validateUiJson(raw);
    if (!parsed.ok) throw new Error(parsed.error + " (" + raw.length + " characters)");
    ui = parsed.schema;
  }
  async function start() {
    engine?.destroy();
    ui = undefined;
    engine = new AutolangEngineAdapter({
      instanceId: "mcp", manifest, host, source: files[manifest.entry],
      modules: Object.fromEntries(Object.entries(files).filter(([p]) => p !== manifest.entry)),
      setEvent: event => host.setEvent(event),
    });
    check("compile", await engine.init());
    await render();
  }
  return async function command({ name, steps = [] }: { name:string; steps?:Step[] }) {
    if (name === "get_runtime_logs") return {ok:true, logs};
    if (name === "get_app_metrics") return {ok:true, metrics};
    const trace: Array<{step:number; action:string}> = [];
    let phase = "launch";
    try {
      if (!engine) await start();
      for (const [i,step] of steps.entries()) {
        phase = step.action;
        if (step.action === "restart") await start();
        else {
          if (!ui) throw new Error("No valid UI. Restart the app.");
          const event = resolveStep(ui,step,++seq,path => host.fs.readText(path));
          if (event) await render(event);
        }
        trace.push({step:i+1, action:step.action});
      }
      if (!ui) throw new Error("No valid UI");
      return { ok:true, trace, ui, metrics, logs, ...(lastDialog ? { lastDialog } : {}), ...(Object.keys(windowMeta).length > 0 ? { windowMeta } : {}) };
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause);
      logs.push(phase + ": " + error);
      if (logs.length > 100) logs.shift();
      return { ok:false, phase, failedStep: phase === "launch" ? 0 : trace.length+1, error, trace, ui, metrics, logs };
    }
  };
}
