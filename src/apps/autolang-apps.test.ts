import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import type { TerminalOutput } from "@/runtime/contracts/messages";
import { parseManifest } from "@/runtime/contracts/manifest";
import { validateUiJson } from "@/runtime/contracts/ui";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";

function createTestHarness(options?: { command?: string; args?: string[] }) {
  let schemaJson = "";
  let currentEvent: { type: string; nodeId: string; value?: string } | null = null;
  const stdoutLines: string[] = [];
  let exitCode: number | null = null;
  const state = new Map<string, string>();
  const dataFiles = new Map<string, string>();
  const schedules = new Map<
    string,
    { id: string; title: string; triggerAtMs: number; repeatMinutes: number; message: string; actionType: string; targetUrl: string; payloadJson: string }
  >();
  const runNowIds: string[] = [];
  let queueSnapshotJson = "[]";
  const files = new Map<string, string>([
    ["README.md", "# WebOS\nTài liệu mẫu"],
    ["Documents/sample.json", '{"z":2,"a":[1,2]}'],
    ["Documents/guide.md", "# Hướng dẫn\nNội dung kiểm thử"],
  ]);

  const host: HostAPI = {
    notify: () => undefined,
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render: (json) => {
        schemaJson = json;
      },
      hasEvent: () => (currentEvent ? 1 : 0),
      eventType: () => currentEvent?.type ?? "",
      eventNode: () => currentEvent?.nodeId ?? "",
      eventValue: () => currentEvent?.value ?? "",
    },
    state: {
      get: (key) => state.get(key) ?? "",
      set: (key, value) => void state.set(key, value),
      remove: (key) => void state.delete(key),
      clear: () => state.clear(),
    },
    data: {
      exists: (p) => (dataFiles.has(p) ? 1 : 0),
      list: (dir) =>
        JSON.stringify(
          [...dataFiles.keys()]
            .filter((k) => !dir || k.startsWith(`${dir}/`))
            .map((path) => ({ path, kind: "file", size: dataFiles.get(path)?.length ?? 0, updatedAt: 1 })),
        ),
      remove: (p) => (dataFiles.delete(p) ? 1 : 0),
      readText: (p) => {
        const val = dataFiles.get(p);
        if (val === undefined) throw new Error(`missing data: ${p}`);
        return val;
      },
      writeText: (p, d) => void dataFiles.set(p, d),
      mkdir: () => 1,
      stat: (p) => (dataFiles.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
    },
    fs: {
      open: () => 1,
      read: () => "",
      write: () => undefined,
      flush: () => undefined,
      close: () => undefined,
      exists: (p) => (files.has(p) ? 1 : 0),
      list: (dir) => {
        const prefix = dir ? `${dir.replace(/\/+$/, "")}/` : "";
        const entries = new Map<string, { path: string; kind: "dir" | "file"; size: number; updatedAt: number }>();
        for (const [k, v] of files) {
          if (prefix && !k.startsWith(prefix)) continue;
          const rest = prefix ? k.slice(prefix.length) : k;
          const slash = rest.indexOf("/");
          if (slash >= 0) {
            const dirPath = prefix + rest.slice(0, slash);
            entries.set(dirPath, { path: dirPath, kind: "dir", size: 0, updatedAt: 1 });
          } else {
            entries.set(k, { path: k, kind: "file", size: v.length, updatedAt: 1 });
          }
        }
        return JSON.stringify([...entries.values()]);
      },
      remove: (p) => (files.delete(p) ? 1 : 0),
      readText: (p) => {
        const val = files.get(p);
        if (val === undefined) throw new Error(`missing: ${p}`);
        return val;
      },
      writeText: (p, d) => void files.set(p, d),
      mkdir: () => 1,
      stat: (p) => (files.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
    },
    clipboard: { get: () => "", set: () => undefined },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    net: { fetchJson: () => '{"ok":true,"status":200,"body":{"status":"ok"}}' },
    json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
    schedule: {
      set: (id, title, triggerAtMs, repeatMinutes, message, options) => {
        schedules.set(id, {
          id,
          title,
          triggerAtMs,
          repeatMinutes,
          message,
          actionType: options?.actionType ?? "notify",
          targetUrl: options?.targetUrl ?? "",
          payloadJson: options?.payloadJson ?? "{}",
        });
        queueSnapshotJson = JSON.stringify(
          [...schedules.values()].map((item) => ({
            id: item.id,
            status: "queued",
            lastRunAt: "",
            lastResult: "",
            lastError: "",
          })),
        );
      },
      cancel: (id) => {
        schedules.delete(id);
      },
      runNow: (id) => {
        runNowIds.push(id);
        queueSnapshotJson = JSON.stringify(
          [...schedules.values()].map((item) => ({
            id: item.id,
            status: item.id === id ? "succeeded" : "queued",
            lastRunAt: item.id === id ? "2026-12-18T12:00:00.000Z" : "",
            lastResult: item.id === id ? "Webhook HTTP 200 — accepted" : "",
            lastError: "",
          })),
        );
      },
      listJson: () => queueSnapshotJson,
    },
    ...(options?.args !== undefined
      ? {
          terminal: {
            command: options.command ?? "cmd",
            args: options.args,
            emit(op: TerminalOutput) {
              if (op.op === "print" || op.op === "println") {
                stdoutLines.push(op.text);
              } else if (op.op === "exit") {
                exitCode = op.value;
              }
            },
          },
        }
      : {}),
  };

  return {
    host,
    schema: () => schemaJson,
    stdout: () => stdoutLines.join("\n"),
    exitCode: () => exitCode,
    schedules,
    runNowIds,
    dataFiles,
    state,
    setEvent: (evt: { type: string; nodeId: string; value?: string } | null) => {
      currentEvent = evt;
    },
  };
}

function findNode(
  node: unknown,
  pred: (rec: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  const rec = node as Record<string, unknown>;
  if (pred(rec)) return rec;
  for (const key of ["children", "nodes", "tabs"] as const) {
    const arr = rec[key];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const hit = findNode(item, pred);
        if (hit) return hit;
      }
    }
  }
  for (const key of ["first", "second", "content", "topBar", "body", "bottomBar"] as const) {
    if (rec[key]) {
      const hit = findNode(rec[key], pred);
      if (hit) return hit;
    }
  }
  return null;
}

const STUDIO_AUTOLANG_TEMPLATES = PROJECT_TEMPLATES.filter((t) => t.engine === "autolang");

describe("Autolang apps end-to-end suite", () => {
  it.each(STUDIO_AUTOLANG_TEMPLATES.map((t) => [t.id, t] as const))(
    "compiles Studio Autolang template %s cleanly with zero errors",
    async (_id, tpl) => {
      const manifest = buildProjectManifest({
        id: tpl.id,
        name: tpl.name,
        authorName: tpl.author,
        engine: tpl.engine,
        entry: tpl.entry,
        mode: tpl.mode,
        fsPaths: tpl.fsPaths,
        multiInstance: tpl.multiInstance,
        supportsMobile: tpl.supportsMobile,
        ui: tpl.ui,
        fileAssociations: tpl.fileAssociations,
        terminal: tpl.terminal,
      });

      const diagnostics = await checkAutolangSyntaxAndTypes({
        entryFile: manifest.entry,
        files: tpl.files,
      });
      const errors = diagnostics.filter((d) => d.severity === "error");
      expect(errors).toEqual([]);
    },
    30_000,
  );

  it.each([
    { id: "note", clicks: ["Xuất ra ~/Documents", "tab.schedule"] },
    { id: "notepad-pro", clicks: ["Format", "Lưu", "Mới"] },
    { id: "calculator", clicks: ["2", "+", "3", "="] },
    { id: "markdown-preview", clicks: ["Làm mới"] },
    { id: "focus-clock", clicks: ["Hoàn thành phiên"] },
    { id: "autolang-project", clicks: ["Lưu ngay"] },
  ])(
    "runs GUI Autolang app %s, validates UI schema, and survives interactive events",
    async ({ id, clicks }) => {
      const tpl = PROJECT_TEMPLATES.find((t) => t.id === id);
      if (!tpl) throw new Error(`missing template ${id}`);

      const manifest = buildProjectManifest({
        id: tpl.id,
        name: tpl.name,
        authorName: tpl.author,
        engine: tpl.engine,
        entry: tpl.entry,
        mode: tpl.mode,
        fsPaths: tpl.fsPaths,
        multiInstance: tpl.multiInstance,
        supportsMobile: tpl.supportsMobile,
        ui: tpl.ui,
        fileAssociations: tpl.fileAssociations,
        terminal: tpl.terminal,
      });
      const modules: Record<string, string> = {};
      for (const [k, v] of Object.entries(tpl.files)) {
        if (k !== manifest.entry) modules[k] = v;
      }

      const harness = createTestHarness();
      const engine = new AutolangEngineAdapter({
        instanceId: `e2e-${id}`,
        manifest,
        source: tpl.files[manifest.entry],
        modules,
        host: harness.host,
        setEvent: (evt) => harness.setEvent(evt),
      });

      try {
        const init = await engine.init();
        expect(init.error).toBeUndefined();
        expect(init.ok).toBe(true);

        const first = await engine.run();
        expect(first.error).toBeUndefined();
        expect(first.ok).toBe(true);

        const initialUi = validateUiJson(harness.schema());
        if (!initialUi.ok) throw new Error(`${id} initial schema invalid: ${initialUi.error}`);

        let currentSchema: unknown = initialUi.schema.root;
        let seq = 1;
        for (const label of clicks) {
          const btn = findNode(currentSchema, (n) => n.type === "button" && n.label === label);
          const nav = btn
            ? null
            : findNode(
                currentSchema,
                (n) =>
                  (n.type === "adaptivescaffold" || n.type === "sidebar") &&
                  Array.isArray(n.navigation || n.items) &&
                  ((n.navigation || n.items) as Array<{ id?: string }>).some((item) => item.id === label),
              );
          const tab = btn || nav ? null : findNode(currentSchema, (n) => n.id === label);
          const targetId = (btn?.id ?? nav?.id ?? tab?.id) as string | undefined;
          const targetVal = nav ? label : "";
          if (!targetId) throw new Error(`${id}: missing interactive control "${label}"`);
          const res = await engine.dispatchEvent({ type: "click", nodeId: targetId, value: targetVal, seq: seq++ });
          expect(res.error).toBeUndefined();
          expect(res.ok).toBe(true);
          const updatedUi = validateUiJson(harness.schema());
          if (!updatedUi.ok) throw new Error(`${id} schema invalid after '${label}': ${updatedUi.error}`);
          currentSchema = updatedUi.schema.root;
        }
      } finally {
        engine.destroy();
      }
    },
    30_000,
  );

  it.each([
    { id: "hello-cli", args: ["WebOS"], expectText: "WebOS" },
    { id: "calculator", args: ["(12", "+", "8)", "*", "3"], expectText: "60" },
  ])(
    "runs CLI Autolang app %s cleanly in terminal mode",
    async ({ id, args, expectText }) => {
      const tpl = PROJECT_TEMPLATES.find((t) => t.id === id);
      if (!tpl) throw new Error(`missing template ${id}`);
      const manifest = buildProjectManifest({
        id: tpl.id,
        name: tpl.name,
        authorName: tpl.author,
        engine: tpl.engine,
        entry: tpl.entry,
        mode: tpl.mode,
        fsPaths: tpl.fsPaths,
        terminal: tpl.terminal,
      });

      const harness = createTestHarness({
        command: manifest.terminal?.commands[0] ?? id,
        args,
      });
      const engine = new AutolangEngineAdapter({
        instanceId: `cli-${id}`,
        manifest,
        source: tpl.files[manifest.entry],
        host: harness.host,
        setEvent: (evt) => harness.setEvent(evt),
      });

      try {
        const init = await engine.init();
        expect(init.error).toBeUndefined();
        expect(init.ok).toBe(true);
        const run = await engine.run();
        expect(run.error).toBeUndefined();
        expect(run.ok).toBe(true);
        expect(harness.stdout()).toContain(expectText);
      } finally {
        engine.destroy();
      }
    },
    30_000,
  );

  it.each(["note", "mock-api-tester"])(
    "compiles and runs public/apps/%s Autolang bundle cleanly",
    async (dirName) => {
      const rawManifest = JSON.parse(readFileSync(resolve(`public/apps/${dirName}/manifest.json`), "utf8"));
      const manifest = parseManifest(rawManifest);
      const source = readFileSync(resolve(`public/apps/${dirName}/${manifest.entry}`), "utf8");

      const diagnostics = await checkAutolangSyntaxAndTypes({
        entryFile: manifest.entry,
        files: { [manifest.entry]: source },
      });
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);

      const harness = createTestHarness();
      const engine = new AutolangEngineAdapter({
        instanceId: `public-${dirName}`,
        manifest,
        source,
        host: harness.host,
        setEvent: (evt) => harness.setEvent(evt),
      });

      try {
        const init = await engine.init();
        expect(init.error).toBeUndefined();
        expect(init.ok).toBe(true);
        const run = await engine.run();
        expect(run.error).toBeUndefined();
        expect(run.ok).toBe(true);
        const ui = validateUiJson(harness.schema());
        if (!ui.ok) throw new Error(`${dirName} invalid UI: ${ui.error}`);
      } finally {
        engine.destroy();
      }
    },
    30_000,
  );

  it("enqueues webhook tasks, runs them immediately via Edge Function queue, and migrates legacy schedules.json", async () => {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === "note");
    if (!tpl) throw new Error("missing note template");
    expect(tpl.name).toBe("Lịch & Tự động hóa");

    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      authorName: tpl.author,
      engine: tpl.engine,
      entry: tpl.entry,
      fsPaths: tpl.fsPaths,
      supportsMobile: tpl.supportsMobile ?? true,
      ui: tpl.ui,
    });
    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(tpl.files)) {
      if (k !== manifest.entry) modules[k] = v;
    }

    const harness = createTestHarness();
    const engine = new AutolangEngineAdapter({
      instanceId: "note-edge-queue",
      manifest,
      source: tpl.files[manifest.entry],
      modules,
      host: harness.host,
      setEvent: (evt) => harness.setEvent(evt),
    });

    try {
      expect((await engine.init()).ok).toBe(true);
      expect((await engine.run()).ok).toBe(true);

      // Switch to schedule tab
      expect((await engine.dispatchEvent({ type: "click", nodeId: "note.nav", value: "tab.schedule", seq: 1 })).ok).toBe(true);
      const schedTabUi = validateUiJson(harness.schema());
      if (!schedTabUi.ok) throw new Error(schedTabUi.error);
      const openModalBtn = findNode(schedTabUi.schema.root, (n) => n.type === "button" && n.label === "+ Tạo tác vụ mới");
      if (!openModalBtn?.id) throw new Error("missing + Tạo tác vụ mới button");
      expect((await engine.dispatchEvent({ type: "click", nodeId: String(openModalBtn.id), value: "", seq: 2 })).ok).toBe(true);

      const schedUi = validateUiJson(harness.schema());
      if (!schedUi.ok) throw new Error(schedUi.error);

      const titleInput = findNode(schedUi.schema.root, (n) => n.type === "input" && n.label === "Tiêu đề nhắc việc");
      const actionSelect = findNode(schedUi.schema.root, (n) => n.type === "select" && n.label === "Hành động khi đến giờ");
      const targetInput = findNode(schedUi.schema.root, (n) => n.type === "input" && n.label === "Đích gọi / Chat ID");
      const payloadInput = findNode(schedUi.schema.root, (n) => n.type === "input" && n.label === "Payload JSON");
      if (!titleInput?.id || !actionSelect?.id || !targetInput?.id || !payloadInput?.id) {
        throw new Error("missing schedule queue inputs");
      }

      await engine.dispatchEvent({ type: "change", nodeId: String(titleInput.id), value: "Webhook kiểm thử", seq: 3 });
      await engine.dispatchEvent({ type: "change", nodeId: String(actionSelect.id), value: "Gọi Webhook (Edge Function)", seq: 4 });
      await engine.dispatchEvent({ type: "change", nodeId: String(targetInput.id), value: "https://hooks.example.com/auto", seq: 5 });
      await engine.dispatchEvent({ type: "change", nodeId: String(payloadInput.id), value: '{"env":"prod"}', seq: 6 });

      const preSaveUi = validateUiJson(harness.schema());
      if (!preSaveUi.ok) throw new Error(preSaveUi.error);
      const saveBtn = findNode(preSaveUi.schema.root, (n) => n.type === "button" && n.label === "Đặt lịch ngay");
      if (!saveBtn?.id) throw new Error("missing save button");
      expect((await engine.dispatchEvent({ type: "click", nodeId: String(saveBtn.id), seq: 7 })).ok).toBe(true);

      const webhookTask = [...harness.schedules.values()].find((item) => item.title === "Webhook kiểm thử");
      expect(webhookTask).toBeDefined();
      expect(webhookTask?.actionType).toBe("webhook");
      expect(webhookTask?.targetUrl).toBe("https://hooks.example.com/auto");

      // Switch to List view to run task immediately and sync queue statuses
      const afterSaveUi = validateUiJson(harness.schema());
      if (!afterSaveUi.ok) throw new Error(afterSaveUi.error);
      const listModeBtn = findNode(afterSaveUi.schema.root, (n) => n.type === "button" && n.label === "Danh sách");
      if (!listModeBtn?.id) throw new Error("missing Danh sách view button");
      expect((await engine.dispatchEvent({ type: "click", nodeId: String(listModeBtn.id), seq: 8 })).ok).toBe(true);

      const postSaveUi = validateUiJson(harness.schema());
      if (!postSaveUi.ok) throw new Error(postSaveUi.error);
      const webhookCard = findNode(postSaveUi.schema.root, (n) => n.type === "card" && n.title === "Webhook kiểm thử");
      const runNowBtn = webhookCard ? findNode(webhookCard, (n) => n.type === "button" && n.label === "Chạy thử ngay") : null;
      if (!runNowBtn?.id) throw new Error("missing runNow button on schedule card");
      expect((await engine.dispatchEvent({ type: "click", nodeId: String(runNowBtn.id), seq: 9 })).ok).toBe(true);
      expect(harness.runNowIds).toContain(webhookTask?.id);

      const postRunUi = validateUiJson(harness.schema());
      if (!postRunUi.ok) throw new Error(postRunUi.error);
      const syncBtn = findNode(postRunUi.schema.root, (n) => n.type === "button" && n.label === "Đồng bộ hàng đợi");
      if (!syncBtn?.id) throw new Error("missing sync queue button");
      expect((await engine.dispatchEvent({ type: "click", nodeId: String(syncBtn.id), seq: 10 })).ok).toBe(true);
      expect(harness.schema()).toContain("Đã thực thi");
      expect(harness.schema()).toContain("Webhook HTTP 200");
    } finally {
      engine.destroy();
    }

    // Legacy schedules.json migration check
    const migHarness = createTestHarness();
    migHarness.state.set("seeded", "1");
    migHarness.dataFiles.set("notes.json", "[]");
    migHarness.dataFiles.set(
      "schedules.json",
      JSON.stringify([
        {
          id: "legacy_1",
          title: "Lịch cũ cần giữ lại",
          dueAt: "2026-12-31 10:00",
          repeatMinutes: 0,
          priority: "Cao",
          noteId: "",
          done: false,
          detail: "Tự chuyển đổi sang v2",
        },
      ]),
    );
    const migEngine = new AutolangEngineAdapter({
      instanceId: "note-legacy-migrate",
      manifest,
      source: tpl.files[manifest.entry],
      modules,
      host: migHarness.host,
      setEvent: (evt) => migHarness.setEvent(evt),
    });
    try {
      expect((await migEngine.init()).ok).toBe(true);
      expect((await migEngine.run()).ok).toBe(true);
      expect((await migEngine.dispatchEvent({ type: "click", nodeId: "note.nav", value: "tab.schedule", seq: 1 })).ok).toBe(true);
      const migCalUi = validateUiJson(migHarness.schema());
      if (!migCalUi.ok) throw new Error(migCalUi.error);
      const migListBtn = findNode(migCalUi.schema.root, (n) => n.type === "button" && n.label === "Danh sách");
      if (migListBtn?.id) {
        expect((await migEngine.dispatchEvent({ type: "click", nodeId: String(migListBtn.id), value: "", seq: 2 })).ok).toBe(true);
      }
      expect(migHarness.schema()).toContain("Lịch cũ cần giữ lại");
      expect(migHarness.dataFiles.has("schedules-v2.json")).toBe(true);
      expect(migHarness.schedules.has("legacy_1")).toBe(true);
    } finally {
      migEngine.destroy();
    }
  }, 40_000);
});
