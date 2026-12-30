import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutolangEngineAdapter } from "../engine/autolang/AutolangEngineAdapter";
import { parseManifest } from "../../contracts/manifest";
import type { WorkerToShell } from "../../contracts/messages";
import { createCloudHostBridge } from "./CloudHostBridge";
import { createSchedulerHostBridge } from "./SchedulerHostBridge";
import { WorkerHostAPI } from "./WorkerHostAPI";

type Answer = { status?: number; body?: unknown; throws?: Error };

/** Stands in for the gateway. `log` holds requests and waits in the order they happened. */
let answer: (method: string, path: string) => Answer;
let log: string[];
let rawRequests: Array<{ method: string; url: string; headers: Record<string, string> }>;

class FakeXhr {
  status = 0;
  responseText = "";
  timeout = 0;
  private request: [string, string] = ["", ""];
  private url = "";
  private headers: Record<string, string> = {};
  open(method: string, url: string) {
    this.url = url;
    this.headers = {};
    this.request = [method, url.replace(/^\/api\/(scheduler\/v1|cloud)/, "").replace(/\?.*/, "")];
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
  }
  send() {
    log.push(this.request.join(" "));
    rawRequests.push({ method: this.request[0], url: this.url, headers: { ...this.headers } });
    expect(this.timeout).toBeGreaterThan(0);
    const { status = 200, body = null, throws } = answer(...this.request);
    if (throws) throw throws;
    this.status = status;
    this.responseText = JSON.stringify(body);
  }
}

const task = (name: string, extra: object = {}) => ({ id: `id-${name}`, scriptName: "check", taskName: name, runId: `run-${name}`, ...extra });
const server = (path: string): Answer => {
  if (path === "/tasks") return { body: [task("a"), task("b")] };
  if (path === "/execute") return { body: { taskId: "id-none1", taskName: "none1", runId: "run-none1", status: "QUEUED" } };
  if (path.endsWith("/output")) return { body: { output: { status: path.includes("run-a") ? "UP" : "DOWN", ms: 12 } } };
  return { body: {} };
};

beforeEach(() => {
  log = [];
  rawRequests = [];
  answer = (_method, path) => server(path);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Scheduler host bridge", () => {
  it("returns the script's own output and lists tasks once per refresh", () => {
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    bridge.list("check");
    expect(JSON.parse(bridge.getOutput("check", "a"))).toEqual({ status: "UP", ms: 12 });
    expect(JSON.parse(bridge.getOutput("check", "b"))).toEqual({ status: "DOWN", ms: 12 });
    expect(log).toEqual(["GET /tasks", "GET /runs/run-a/output", "GET /runs/run-b/output"]);
  });

  it("looks for a newer run once the list is old or a task changed", () => {
    vi.useFakeTimers();
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    bridge.getOutput("check", "a");
    vi.advanceTimersByTime(11_000);
    bridge.getOutput("check", "a");
    bridge.restart("check", "a");
    bridge.getOutput("check", "a");
    expect(log.filter((line) => line === "GET /tasks")).toHaveLength(3);
  });

  it("asks for the runs when the list does not name one", () => {
    answer = (_method, path) => path === "/tasks" ? { body: [task("a", { runId: undefined })] }
      : path === "/tasks/id-a/runs" ? { body: [{ id: "run-a" }] } : server(path);
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    expect(bridge.getOutput("check", "a")).toContain("UP");
  });

  it("has no output while a run is unfinished or its result expired", () => {
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    answer = (_method, path) => path.endsWith("/output") ? { body: { output: null } } : server(path);
    expect(bridge.getOutput("check", "a")).toBe("");
    answer = (_method, path) => path.endsWith("/output") ? { status: 404, body: { error: "hết hạn" } } : server(path);
    expect(bridge.getOutput("check", "a")).toBe("");
  });

  it("returns the name the server gave the task and can use it right away", () => {
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    expect(bridge.execute("check", "start", "none", "{}", "", "", 0)).toBe("none1");
    bridge.getOutput("check", "none1");
    expect(log).toEqual(["POST /execute", "GET /runs/run-none1/output"]);
  });

  it("reports unknown tasks, server errors and slow answers", () => {
    const bridge = createSchedulerHostBridge({ projectId: "p" });
    expect(() => bridge.getOutput("check", "zzz")).toThrow(/FILE_NOT_FOUND/);
    answer = () => ({ status: 500, body: { error: "hỏng" } });
    expect(() => bridge.list("check")).toThrow("hỏng");
    answer = () => ({ throws: Object.assign(new Error("late"), { name: "TimeoutError" }) });
    expect(() => bridge.list("check")).toThrow(/REQUEST_TIMEOUT/);
  });

  it("sends x-webos-app-id, appends projectId on task routes, and filters cross-project tasks", () => {
    answer = (_method, path) =>
      path === "/tasks"
        ? { body: [task("mine", { projectId: "proj-a" }), task("other", { projectId: "proj-b" })] }
        : server(path);
    const bridge = createSchedulerHostBridge({ projectId: "proj-a" });
    const listed = JSON.parse(bridge.list("check")) as Array<{ taskName: string }>;
    expect(listed.map((item) => item.taskName)).toEqual(["mine"]);
    expect(() => bridge.getOutput("check", "other")).toThrow(/FILE_NOT_FOUND/);

    bridge.get("check", "mine");
    bridge.cancel("check", "mine");
    bridge.getHistory("check", "mine");

    expect(rawRequests.length).toBeGreaterThan(0);
    for (const req of rawRequests) {
      expect(req.headers["x-webos-app-id"]).toBe("proj-a");
    }
    expect(rawRequests.find((r) => r.method === "GET" && r.url.includes("/tasks/id-mine?"))?.url).toContain(
      "projectId=proj-a",
    );
    expect(rawRequests.find((r) => r.method === "POST" && r.url.includes("/tasks/id-mine/cancel"))?.url).toContain(
      "projectId=proj-a",
    );
    expect(rawRequests.find((r) => r.method === "GET" && r.url.includes("/tasks/id-mine/runs"))?.url).toContain(
      "projectId=proj-a",
    );
  });

  it("denies every operation when scheduler permission is disabled", () => {
    const bridge = createSchedulerHostBridge({ projectId: "p", enabled: false });
    expect(() => bridge.invoke("check", "a", "{}", "")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.execute("check", "start", "a", "{}", "", "", 0)).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.list("check")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.get("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.cancel("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.restart("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.delete("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.enable("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.disable("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.getLogs("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.getHistory("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(() => bridge.getOutput("check", "a")).toThrow(/PERMISSION_DENIED:/);
    expect(log).toHaveLength(0);
  });
});

it("marks every wait for the network, also when the request fails", () => {
  const onWait = (waiting: boolean) => void log.push(waiting ? "wait" : "done");
  createSchedulerHostBridge({ projectId: "p", onWait }).list("check");
  answer = () => ({ throws: new Error("offline") });
  const cloud = createCloudHostBridge({ appId: "p", canRead: true, canWrite: true, onWait });
  expect(() => cloud.readText("x")).toThrow(/STORAGE_UNAVAILABLE/);
  expect(log).toEqual(["wait", "GET /tasks", "done", "wait", "GET /files", "done"]);
});

it("gives an app its results as typed objects through the real host", async () => {
  const messages: WorkerToShell[] = [];
  const manifest = parseManifest({
    id: "result-app", name: "P", version: "1.0.0", author: { name: "T" }, engine: "autolang", entry: "main.atl",
    permissions: { ui: true, notifications: true, scheduler: true },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
  });
  const host = new WorkerHostAPI({ instanceId: "i", userId: "u", manifest, post: (message) => void messages.push(message) });
  const engine = new AutolangEngineAdapter({
    instanceId: "i", manifest, host, setEvent: () => undefined,
    source: `Scheduler.check().start { res -> Os.log("started " + res.status + " " + res.ms.toString()) }
val out = Scheduler.getCheck("a")?.getOutput()
if (out != null) { Os.log("latest " + out.status) }
`,
    modules: {
      "schedule/check.atl": `setOutput(status = "UP", ms = 1)`,
      "schedule/check.manifest.json": JSON.stringify({
        version: 1,
        output: { type: "object", required: ["status", "ms"], properties: { status: { type: "string" }, ms: { type: "integer" } } },
      }),
    },
  });
  try {
    expect(await engine.init()).toMatchObject({ ok: true });
    expect(await engine.run()).toMatchObject({ ok: true });
    const lines = messages.flatMap((message) => (message.kind === "log" ? [message.line.trim()] : []));
    expect(lines).toEqual(["started DOWN 12", "latest UP"]);
    expect(messages).toContainEqual({ kind: "host.wait", waiting: true });
  } finally {
    engine.destroy();
  }
});
