import { afterEach, expect, it, vi } from "vitest";
import { buildProjectManifest } from "@/apps/native/studio/templates";
import { saveCustomApp, removeCustomApp } from "@/apps/custom-apps";
import { loadApp } from "@/apps/registry";
import { osFs } from "@/lib/os-fs";
import { useShellStore } from "@/store/shell-store";
import { closeApp, openApp, refreshRunningApp } from "./app-host-manager";
import type { ShellToWorker } from "@/runtime/contracts/messages";

const workers: TestWorker[] = [];
class TestWorker {
  onmessage?: (event: { data: unknown }) => void;
  boot?: Extract<ShellToWorker, { kind: "boot" }>;
  terminate = vi.fn();
  constructor() { workers.push(this); }
  postMessage(message: ShellToWorker) {
    if (message.kind === "boot") {
      this.boot = message;
      this.onmessage?.({ data: { kind: "ready", engine: "autolang" } });
    }
    if (message.kind === "run" || message.kind === "event") {
      this.onmessage?.({ data: { kind: "run.result", result: { ok: true, durationMs: 1, memoryBytes: 0 } } });
    }
    if (message.kind === "shutdown") queueMicrotask(() => this.onmessage?.({ data: { kind: "shutdown.ack" } }));
  }
}

const id = "live-reload-test";
const manifest = buildProjectManifest({ id, name: "Test", engine: "autolang" });

afterEach(async () => {
  for (const key of useShellStore.getState().order) closeApp(key);
  await removeCustomApp(id);
  workers.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("reloads an unchanged-version public entry, preserving the window and discarding stale UI", async () => {
  vi.stubGlobal("Worker", TestWorker);
  let source = "old";
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.endsWith("manifest.json") ? manifest : { files: { [manifest.entry]: source } }));
  await openApp(id);
  const key = useShellStore.getState().activeId!;
  const win = useShellStore.getState().windows[key];
  expect(workers[0].boot?.source).toBe("old");
  await refreshRunningApp(id);
  expect(workers).toHaveLength(1);
  useShellStore.getState().setSchema(key, { root: { type: "text", value: "old" } });
  useShellStore.getState().setStatus(key, "error", "stale");
  source = "updated";
  await refreshRunningApp(id);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(workers[1].boot?.source).toBe("updated");
  expect(useShellStore.getState().windows[key]).toEqual(win);
  expect(useShellStore.getState().instances[key]).toMatchObject({ status: "ready", error: null, schema: null });
  workers[1].onmessage?.({ data: { kind: "ui.render", schemaJson: JSON.stringify({ root: { type: "text", value: "updated" } }) } });
  expect(useShellStore.getState().instances[key].schema?.root).toMatchObject({ value: "updated" });
  workers[0].onmessage?.({ data: { kind: "window.meta", dirty: true } });
  expect(useShellStore.getState().windows[key].dirty).toBeFalsy();
});

it("coalesces local module edits and waits for unsaved work before restarting", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", TestWorker);
  await saveCustomApp(manifest, "local", { "lib/ui.atl": "v1" });
  await openApp(id);
  const key = useShellStore.getState().activeId!;
  workers[0].onmessage?.({ data: { kind: "window.meta", dirty: true } });
  await osFs.writeText("/home/Apps/" + id + "/lib/ui.atl", "v2");
  await osFs.writeText("/home/Apps/" + id + "/lib/ui.atl", "v3");
  await vi.advanceTimersByTimeAsync(600);
  expect(workers).toHaveLength(1);
  workers[0].onmessage?.({ data: { kind: "window.meta", dirty: false } });
  await vi.advanceTimersByTimeAsync(600);
  expect(workers).toHaveLength(2);
  expect(workers[1].boot?.modules?.["lib/ui.atl"]).toBe("v3");
  await osFs.writeText("/home/Apps/" + id + "/main.atl", "saved");
  closeApp(key);
  await vi.advanceTimersByTimeAsync(600);
  expect(workers).toHaveLength(2);
});

it("never replaces an invalid local project with a public namesake", async () => {
  await saveCustomApp(manifest, "personal");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect((await loadApp(id)).source).toBe("personal");
  await osFs.writeText("/home/Apps/" + id + "/manifest.json", "{");
  await expect(loadApp(id)).rejects.toThrow("~/Apps/" + id);
  expect(fetch).not.toHaveBeenCalled();
});
