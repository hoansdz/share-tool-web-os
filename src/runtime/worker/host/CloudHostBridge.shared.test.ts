import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseManifest } from "../../contracts/manifest";
import { parseScheduleManifest } from "../../autolang/scheduler/manifest/parser";
import type { WorkerToShell } from "../../contracts/messages";
import { AutolangEngineAdapter } from "../engine/autolang/AutolangEngineAdapter";
import { createCloudHostBridge } from "./CloudHostBridge";
import { WorkerHostAPI } from "./WorkerHostAPI";

interface RecordedRequest {
  method: string;
  url: string;
}

let requests: RecordedRequest[] = [];
let respond: (req: RecordedRequest) => { status?: number; body?: unknown };

class FakeXhr {
  status = 0;
  responseText = "";
  timeout = 0;
  private req: RecordedRequest = { method: "", url: "" };

  open(method: string, url: string) {
    this.req = { method, url };
  }
  setRequestHeader() {}
  send() {
    requests.push(this.req);
    const { status = 200, body = {} } = respond(this.req);
    this.status = status;
    this.responseText = typeof body === "string" ? body : JSON.stringify(body);
  }
}

beforeEach(() => {
  requests = [];
  respond = () => ({ status: 200, body: {} });
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CloudHostBridge shared read-only access", () => {
  it("calls /api/cloud with the target appId for readShared, existsShared, and listShared", () => {
    respond = (req) => {
      if (req.url.includes("/files/meta")) return { body: { exists: true } };
      if (req.url.includes("/files/list")) return { body: [{ path: "shared/a.json" }] };
      return { body: { content: '{"ok":true}' } };
    };
    const bridge = createCloudHostBridge({ appId: "caller-app", canRead: false, canWrite: false, canReadShared: true });

    expect(bridge.readShared("journal-app", "shared/summary.json")).toBe('{"ok":true}');
    expect(bridge.existsShared("journal-app", "shared/summary.json")).toBe(true);
    expect(bridge.listShared("journal-app", "shared")).toBe('[{"path":"shared/a.json"}]');
    expect(bridge.listShared("journal-app", "shared/")).toBe('[{"path":"shared/a.json"}]');
    expect(bridge.listShared("journal-app", "shared/sub")).toBe('[{"path":"shared/a.json"}]');

    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET /api/cloud/files?appId=journal-app&path=shared%2Fsummary.json&encoding=utf8",
      "GET /api/cloud/files/meta?appId=journal-app&path=shared%2Fsummary.json",
      "GET /api/cloud/files/list?appId=journal-app&path=shared",
      "GET /api/cloud/files/list?appId=journal-app&path=shared",
      "GET /api/cloud/files/list?appId=journal-app&path=shared%2Fsub",
    ]);
  });

  it("returns false when existsShared gets 404", () => {
    respond = () => ({ status: 404, body: { error: "FILE_NOT_FOUND" } });
    const bridge = createCloudHostBridge({ appId: "caller-app", canRead: false, canWrite: false, canReadShared: true });
    expect(bridge.existsShared("other-app", "shared/missing.json")).toBe(false);
  });

  it("enforces cloud.readShared independently from cloud.read", () => {
    const readOnly = createCloudHostBridge({ appId: "caller-app", canRead: true, canWrite: false });
    expect(() => readOnly.readShared("other-app", "shared/a.txt")).toThrow(/PERMISSION_DENIED:.*cloud\.readShared/);
    expect(() => readOnly.existsShared("other-app", "shared/a.txt")).toThrow(/PERMISSION_DENIED:.*cloud\.readShared/);
    expect(() => readOnly.listShared("other-app", "shared")).toThrow(/PERMISSION_DENIED:.*cloud\.readShared/);
    expect(requests).toHaveLength(0);

    const sharedOnly = createCloudHostBridge({ appId: "caller-app", canRead: false, canWrite: false, canReadShared: true });
    expect(() => sharedOnly.readText("a.txt")).toThrow(/PERMISSION_DENIED:.*cloud\.read\./);
    expect(() => sharedOnly.exists("a.txt")).toThrow(/PERMISSION_DENIED:.*cloud\.read\./);
    expect(() => sharedOnly.list("")).toThrow(/PERMISSION_DENIED:.*cloud\.read\./);
    expect(requests).toHaveLength(0);
  });

  it("rejects invalid appId values with INVALID_PATH", () => {
    const bridge = createCloudHostBridge({ appId: "caller-app", canRead: false, canWrite: false, canReadShared: true });
    for (const badId of ["", "a", "BadApp", "-bad", "app_one", "a/b", "a".repeat(65)]) {
      expect(() => bridge.readShared(badId, "shared/a.txt"), badId).toThrow(/^INVALID_PATH:/);
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects invalid paths with INVALID_PATH and paths outside shared/ with PERMISSION_DENIED", () => {
    const bridge = createCloudHostBridge({ appId: "caller-app", canRead: false, canWrite: false, canReadShared: true });
    for (const badPath of [
      "",
      "/shared/a.txt",
      "shared\\a.txt",
      "shared/\0a.txt",
      "shared/%2e%2e/secret.txt",
      "shared/%2Ea.txt",
      "shared/%2fa.txt",
      "shared/%2Fa.txt",
      "shared/../secret.txt",
      "shared/./a.txt",
      "shared//a.txt",
      "../secret.txt",
      ".",
      "shared/",
    ]) {
      expect(() => bridge.readShared("other-app", badPath), `read:${badPath}`).toThrow(/^INVALID_PATH:/);
      expect(() => bridge.existsShared("other-app", badPath), `exists:${badPath}`).toThrow(/^INVALID_PATH:/);
    }
    for (const outside of ["entries/a.json", "shared2/a.json", "shared"]) {
      expect(() => bridge.readShared("other-app", outside), `read:${outside}`).toThrow(
        "PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.",
      );
      expect(() => bridge.existsShared("other-app", outside), `exists:${outside}`).toThrow(
        "PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.",
      );
    }
    expect(() => bridge.listShared("other-app", "entries")).toThrow(
      "PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.",
    );
    expect(() => bridge.listShared("other-app", "shared2")).toThrow(
      "PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.",
    );
    expect(requests).toHaveLength(0);
  });

  it("parses cloud.readShared in both app and schedule manifests", () => {
    const appManifest = parseManifest({
      id: "reader-app",
      name: "Reader",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      permissions: { ui: true, notifications: false, cloud: { readShared: true } },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
      ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    });
    expect(appManifest.permissions.cloud?.readShared).toBe(true);

    const parsed = parseScheduleManifest(
      JSON.stringify({ version: 1, permissions: ["cloud.readShared"] }),
      "reader",
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.permissions).toEqual(["cloud.readShared"]);
  });

  it("compiles and runs readShared, existsShared, listShared and their Async variants in Autolang", async () => {
    respond = (req) => {
      if (req.url.includes("/files/meta")) return { body: { exists: true } };
      if (req.url.includes("/files/list")) return { body: [{ path: "shared/note.txt" }] };
      return { body: { content: "hello-shared" } };
    };
    const messages: WorkerToShell[] = [];
    const manifest = parseManifest({
      id: "shared-reader",
      name: "Shared Reader",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      permissions: { ui: true, notifications: false, cloud: { readShared: true } },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
      ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    });
    const host = new WorkerHostAPI({
      instanceId: "i",
      userId: "u",
      manifest,
      post: (msg) => void messages.push(msg),
    });
    const source = `
@import("os/cloud")
class App extends Application {
    constructor() { super() }
    @override
    fun onCreate() {
        val ok = OsCloud.existsShared("journal-app", "shared/note.txt")
        val content = OsCloud.readShared("journal-app", "shared/note.txt")
        val items = OsCloud.listShared("journal-app", "shared")
        Os.log("sync:" + ok.toString() + ":" + content + ":" + items)
        OsCloud.existsSharedAsync("e", "journal-app", "shared/note.txt")
        OsCloud.readSharedAsync("r", "journal-app", "shared/note.txt")
        OsCloud.listSharedAsync("l", "journal-app", "shared")
    }
    @override
    fun onBuild(): Widget {
        return Text("ok")
    }
}
`;
    const engine = new AutolangEngineAdapter({
      instanceId: "i",
      manifest,
      host,
      source,
      setEvent: () => undefined,
    });
    try {
      expect(await engine.init()).toMatchObject({ ok: true });
      expect(await engine.run()).toMatchObject({ ok: true });
      const logs = messages.flatMap((m) => (m.kind === "log" ? [m.line.trim()] : []));
      expect(logs).toContain('sync:true:hello-shared:[{"path":"shared/note.txt"}]');
      expect(host.async.isPending("e")).toBe(true);
      expect(host.async.isPending("r")).toBe(true);
      expect(host.async.isPending("l")).toBe(true);
      host.async.cancel("e");
      host.async.cancel("r");
      host.async.cancel("l");
    } finally {
      engine.destroy();
    }
  });
});
