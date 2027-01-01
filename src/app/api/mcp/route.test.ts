import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleWebosMcpRequest } from "@/lib/mcp/webos-mcp-server";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import { loadApp } from "@/apps/registry";
import { GET, POST } from "./route";

vi.mock("@/apps/custom-apps", () => ({ loadCustomApp: async () => null }));

interface RpcReply<T = Record<string, unknown>> {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: T;
  error?: { code: number; message: string };
}

interface ToolCallEnvelope<T = Record<string, unknown>> {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: T;
  isError?: boolean;
}

const VALID_COUNTER_ATL = `
class McpCounterApp extends Application {
    var count: Int = 0

    constructor() {
        super()
        val saved = OsState.get("count")
        if (saved != "") {
            this.count = saved.toInt()
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("MCP Counter"),
            Stat(label = "Gia tri", value = this.count.toString(), tone = Tone.INFO),
            Button(label = "Tang", tone = ButtonTone.PRIMARY, onClick = {
                this.count = this.count + 1
                OsState.set("count", this.count.toString())
            })
        ])
    }
}
`;

async function callMcpPost(body: unknown) {
  const res = await POST(
    new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-preview" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as RpcReply };
}

describe("/api/mcp WebOS Autolang MCP Server", () => {
  beforeEach(() => { vi.stubEnv("WEBOS_MCP_PREVIEW_TOKEN", "test-preview"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("rejects anonymous requests and prevents preview credentials from writing", async () => {
    expect((await POST(new Request("http://localhost/api/mcp", { method: "POST" }))).status).toBe(401);
    const res = await callMcpPost({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_autolang_app" } });
    expect(res.json.error?.code).toBe(-32001);
  });

  async function tool(name:string, args:Record<string,unknown>) {
    const {json} = await callMcpPost({jsonrpc:"2.0", id:91, method:"tools/call", params:{name,arguments:args}});
    expect(json.error).toBeUndefined();
    return (json.result as unknown as ToolCallEnvelope).structuredContent;
  }

  it("rejects unprivileged runtime access, rollback and empty test plans", async () => {
    const args = { files:{"main.atl":VALID_COUNTER_ATL},steps:[{action:"click",target:{label:"Tang"}}] };
    expect(await tool("run_app_tests",args)).toMatchObject({ok:false,error:expect.stringContaining("assertion")});
    const denied = await callMcpPost({jsonrpc:"2.0",id:14,method:"tools/call",params:{name:"rollback_app"}});
    expect(denied.json.error?.code).toBe(-32001);
    vi.stubEnv("WEBOS_MCP_READ_TOKEN","test-preview");
    const readOnly = await callMcpPost({jsonrpc:"2.0",id:14,method:"tools/call",params:{name:"launch_app",arguments:args}});
    expect(readOnly.json.error?.code).toBe(-32001);
  });

  it("inspector retains state, reports missing controls and closes sessions", async () => {
    const launched = await tool("launch_app",{files:{"main.atl":VALID_COUNTER_ATL}});
    expect(launched).toMatchObject({ok:true,sessionId:expect.any(String)});
    const session = {sessionId:launched.sessionId};
    try {
      expect(await tool("interact_ui",{...session,step:{action:"click",target:{label:"Missing"}}})).toMatchObject({ok:false,failedStep:1});
      expect(await tool("interact_ui",{...session,step:{action:"click",target:{label:"Tang"}}})).toMatchObject({ok:true});
      expect(await tool("assert_ui",{...session,target:{label:"Gia tri"},equals:"1"})).toMatchObject({ok:true});
      expect(await tool("assert_ui",{...session,target:{label:"Gia tri"},equals:"2"})).toMatchObject({ok:false,error:expect.stringContaining("actual")});
      expect((await tool("get_app_metrics",session)).metrics).toHaveLength(3);
      expect((await tool("get_runtime_logs",session)).logs).toEqual(expect.arrayContaining([
        expect.stringContaining("Missing"), expect.stringContaining("UI mismatch"),
      ]));
      expect(await tool("inspect_ui",session)).toMatchObject({ok:true,ui:{root:{type:"column"}}});
    } finally { await tool("close_app",session); }
    expect(await tool("inspect_ui",session)).toMatchObject({ok:false});
  },60000);

  it("inspector checks real virtual file bytes and restored content after restart", async () => {
    const path = "Documents/test.json";
    const text = '{"hello":"WebOS"}';
    const result = await tool("run_app_tests",{
      appId:"notepad-pro", launchPath:path, seedFiles:{[path]:"{}"},
      steps:[
        {action:"assert_ui",target:{widget:"codeeditor"},equals:"{}"},
        {action:"change",target:{widget:"codeeditor"},value:text},
        {action:"click",target:{label:"Lưu"}},
        {action:"assert_file",path,equals:text},
        {action:"restart"},
        {action:"assert_ui",target:{widget:"codeeditor"},equals:text},
      ],
    });
    expect(result).toMatchObject({ok:true});
    expect(result.trace).toHaveLength(6);
  },60000);

  it("inspector drives a switch, a modal footer and its close button", async () => {
    const source = `
@import("ui/overlay")
class DialogApp extends Application {
    constructor() { super() }

    @override
    fun onBuild(): Widget {
        return Column([
            Switch(label = "Bat", checked = OsState.get("on") == "1", onChange = { next -> OsState.set("on", if (next) "1" else "0") }),
            Button(label = "Mo", onClick = { OsState.set("open", "1") }),
            Stat(label = "Da luu", value = OsState.get("saved", "0"), tone = Tone.INFO),
            Modal(title = "Hop thoai", open = OsState.get("open") == "1", children = [Text("Noi dung")],
                onClose = { OsState.set("open", "0") },
                footer = [Button(label = "Luu", onClick = { OsState.set("saved", "1") })])
        ])
    }
}
`;
    const result = await tool("run_app_tests",{files:{"main.atl":source},steps:[
      {action:"change",target:{label:"Bat"},value:"true"},
      {action:"assert_ui",target:{label:"Bat"},field:"checked",equals:true},
      {action:"click",target:{label:"Mo"}},
      {action:"click",target:{label:"Luu"}},
      {action:"assert_ui",target:{label:"Da luu"},equals:"1"},
      {action:"click",target:{label:"Đóng"}},
    ]});
    expect(result).toMatchObject({ok:true});
  },60000);

  it("preview storage knows folders like the real one", async () => {
    const source = `
@import("os/fs")

class FolderApp extends Application {
    constructor() { super() }

    @override
    fun onBuild(): Widget {
        OsFs.mkdir("Documents/moi")
        return Column([
            Text("dir=" + OsFs.exists("Documents/moi").toString() + " parent=" + OsFs.exists("Documents").toString())
        ])
    }
}
`;
    const result = await tool("run_autolang_preview",{files:{"main.atl":source}});
    expect(JSON.stringify(result)).toContain("dir=true parent=true");
  },60000);

  it("registry identifies aliases and keeps Studio and public packages distinct", async () => {
    const registry = await tool("list_app_registry",{});
    expect(registry.apps).toEqual(expect.arrayContaining([
      expect.objectContaining({id:"editor",source:"native",aliases:["notepad-pro","markdown-preview"]}),
      expect.objectContaining({id:"notepad-pro",source:"studio",launchId:"editor"}),
      expect.objectContaining({id:"quickjs-lab",source:"public",engine:"quickjs"}),
    ]));
  });

  it("exposes discovery metadata via GET and initializes cleanly", async () => {
    const discRes = await GET();
    expect(discRes.status).toBe(200);
    const disc = (await discRes.json()) as {
      name: string;
      tools: string[];
      resources: string[];
    };
    expect(disc.name).toBe("webos-autolang-mcp");
    expect(disc.tools).toEqual([
      "get_autolang_guide",
      "list_autolang_apps",
      "read_autolang_app",
      "compile_autolang",
      "run_autolang_preview",
      "create_autolang_app",
      "launch_app", "run_app_tests", "interact_ui", "assert_ui", "inspect_ui",
      "get_runtime_logs", "get_app_metrics", "close_app", "list_app_registry", "list_app_versions", "rollback_app",
    ]);
    expect(disc.resources).toEqual([
      "webos://docs/autolang-guide",
      "webos://sdk/autolang-api",
    ]);

    const { status, json } = await callMcpPost({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect(status).toBe(200);
    expect(json.result).toMatchObject({
      protocolVersion: "2024-11-05",
      serverInfo: { name: "webos-autolang-mcp" },
    });

    const latestInit = await callMcpPost({
      jsonrpc: "2.0",
      id: 11,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect(latestInit.status).toBe(200);
    expect(latestInit.json.result).toMatchObject({
      protocolVersion: "2025-03-26",
      serverInfo: { name: "webos-autolang-mcp" },
    });
  });

  it("lists and reads MCP guide and SDK resources", async () => {
    const listRes = await callMcpPost({ jsonrpc: "2.0", id: 2, method: "resources/list" });
    expect((listRes.json.result?.resources as unknown[]).length).toBe(2);

    const guideRes = await callMcpPost({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "webos://docs/autolang-guide" },
    });
    const guideText = ((guideRes.json.result?.contents as Array<{ text: string }>)[0]?.text ?? "");
    expect(guideText).toContain("OsState");
    expect(guideText).toContain("ButtonTone");

    const sdkRes = await callMcpPost({
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "webos://sdk/autolang-api" },
    });
    const sdkText = ((sdkRes.json.result?.contents as Array<{ text: string }>)[0]?.text ?? "");
    expect(sdkText).toContain("class OsFs");
    expect(sdkText).toContain("enum ButtonTone");
  });

  it("lists and reads built-in Autolang apps", async () => {
    const listCall = await callMcpPost({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_autolang_apps", arguments: { source: "all" } },
    });
    const listData = (listCall.json.result as unknown as ToolCallEnvelope<{ total: number; apps: Array<{ id: string }> }>)
      .structuredContent;
    expect(listData.total).toBeGreaterThanOrEqual(9);
    expect(listData.apps.some((a) => a.id === "notepad-pro")).toBe(true);

    const readCall = await callMcpPost({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "read_autolang_app", arguments: { id: "notepad-pro" } },
    });
    const readData = (readCall.json.result as unknown as ToolCallEnvelope<{ ok: boolean; files: Record<string, string> }>)
      .structuredContent;
    expect(readData.ok).toBe(true);
    expect(readData.files["main.atl"]).toContain("NotepadApp");
  });

  it("compiles custom source and rejects legacy removed APIs", async () => {
    const okCall = await callMcpPost({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "compile_autolang",
        arguments: { files: { "main.atl": VALID_COUNTER_ATL } },
      },
    });
    const okEnv = okCall.json.result as unknown as ToolCallEnvelope<{ ok: boolean; errorCount: number }>;
    expect(okEnv.isError).toBeUndefined();
    expect(okEnv.structuredContent.ok).toBe(true);

    const unfinished = VALID_COUNTER_ATL.trimEnd().slice(0, -1);
    for (const partial of [true, false]) {
      const call = await callMcpPost({
        jsonrpc: "2.0",
        id: 71,
        method: "tools/call",
        params: { name: "compile_autolang", arguments: { files: { "main.atl": unfinished }, partial } },
      });
      const env = call.json.result as unknown as ToolCallEnvelope<{ ok: boolean }>;
      expect(env.structuredContent.ok).toBe(partial);
    }

    const badCall = await callMcpPost({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "compile_autolang",
        arguments: {
          files: {
            "main.atl": `
class OldApp extends Application {
    constructor() { super() }
    @override
    fun onBuild(): Widget {
        os_state_set("k", "v")
        return Column([Button("Test", {}, "ghost")])
    }
}`,
          },
        },
      },
    });
    const badEnv = badCall.json.result as unknown as ToolCallEnvelope<{ ok: boolean; errorCount: number }>;
    expect(badEnv.isError).toBe(true);
    expect(badEnv.structuredContent.ok).toBe(false);
    expect(badEnv.structuredContent.errorCount).toBeGreaterThan(0);
  }, 120_000);

  it("runs app preview and applies simulated UI click events", async () => {
    const res = await callMcpPost({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "run_autolang_preview",
        arguments: {
          files: { "main.atl": VALID_COUNTER_ATL },
          events: [{ type: "click", nodeId: "__w_0" }],
        },
      },
    });
    const env = res.json.result as unknown as ToolCallEnvelope<{
      ok: boolean;
      eventsApplied: number;
      ui: { root: { children: Array<{ type: string; value?: string }> } };
    }>;
    expect(env.isError).toBeUndefined();
    expect(env.structuredContent.ok).toBe(true);
    expect(env.structuredContent.eventsApplied).toBe(1);
    const statNode = env.structuredContent.ui.root.children.find((c) => c.type === "stat");
    expect(statNode?.value).toBe("1");
  }, 120_000);

  it("reports scheduledTasks when running preview of TaskAction/OsSchedule app", async () => {
    const res = await callMcpPost({
      jsonrpc: "2.0",
      id: 19,
      method: "tools/call",
      params: {
        name: "run_autolang_preview",
        arguments: {
          files: {
            "main.atl": `
@import("os/schedule")

class PreviewQueueApp extends Application {
    constructor() { super() }
    @override
    fun onCreate() {
        OsSchedule.enqueue("mcp-q1", "Bao cao", "2026-12-30 12:00", 60, "Tu dong", TaskAction.WEBHOOK, "https://hooks.example.com/a", "{}")
        OsSchedule.runNow("mcp-q1")
    }
    @override
    fun onBuild(): Widget {
        return Text(OsSchedule.listJson())
    }
}`,
          },
        },
      },
    });
    const env = res.json.result as unknown as ToolCallEnvelope<{
      ok: boolean;
      scheduledTasks: Array<{ op: string; id: string; actionType?: string }>;
    }>;
    expect(env.structuredContent.ok).toBe(true);
    expect(env.structuredContent.scheduledTasks.some((t) => t.op === "set" && t.id === "mcp-q1" && t.actionType === "webhook")).toBe(true);
    expect(env.structuredContent.scheduledTasks.some((t) => t.op === "run_now" && t.id === "mcp-q1")).toBe(true);
  }, 120_000);

  it("validates, compiles, previews and writes a new app package cleanly via create_autolang_app", async () => {
    const sandboxAppsDir = mkdtempSync(join(tmpdir(), "webos-mcp-apps-"));
    try {
      const badCreate = await handleWebosMcpRequest(
        {
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: {
            name: "create_autolang_app",
            arguments: {
              id: "bad-demo",
              name: "Bad Demo",
              files: { "main.atl": "class Broken extends Application { fun onBuild(): Widget { os_notify(\"x\", \"info\"); return Column([]) } }" },
            },
          },
        },
        { publicAppsDir: sandboxAppsDir },
      );
      const badResult = badCreate?.result as ToolCallEnvelope<{ ok: boolean; stage: string }>;
      expect(badResult.isError).toBe(true);
      expect(badResult.structuredContent.ok).toBe(false);
      expect(existsSync(join(sandboxAppsDir, "bad-demo"))).toBe(false);

      const okCreate = await handleWebosMcpRequest(
        {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "create_autolang_app",
            arguments: {
              id: "mcp-counter",
              name: "Bộ đếm MCP",
              steps: [
                {action:"click",target:{label:"Tang"}},
                {action:"assert_ui",target:{label:"Gia tri"},equals:"1"},
              ],
              description: "Ứng dụng đếm tạo tự động qua MCP",
              icon: "notebook",
              files: { "main.atl": '@import("lib/helper")\n' + VALID_COUNTER_ATL,
                "lib/helper.atl": 'fun helper(): Int { return 1 }' },
            },
          },
        },
        { publicAppsDir: sandboxAppsDir },
      );
      const okResult = okCreate?.result as ToolCallEnvelope<{
        ok: boolean;
        id: string;
        shareUrl: string;
        revision: string;
        filesWritten: string[];
      }>;
      expect(okResult.isError).toBeUndefined();
      expect(okResult.structuredContent).toMatchObject({testTrace:[{action:"click"},{action:"assert_ui"}]});
      expect(okResult.structuredContent.ok).toBe(true);
      expect(okResult.structuredContent.shareUrl).toBe("/share/mcp-counter");
      expect(okResult.structuredContent.filesWritten).toEqual(["manifest.json", "main.atl", "lib/helper.atl"]);
      expect(existsSync(join(sandboxAppsDir, "mcp-counter", "manifest.json"))).toBe(true);
      const writtenManifest = JSON.parse(readFileSync(join(sandboxAppsDir, "mcp-counter", "manifest.json"), "utf8"));
      expect(writtenManifest.engine).toBe("autolang");
      expect(writtenManifest.id).toBe("mcp-counter");
      expect(writtenManifest.author.id).toBe(TERMINAL_OWNER_ID);
      const readWritten = (path: string) => readFileSync(join(sandboxAppsDir, "mcp-counter", path), "utf8");
      vi.stubGlobal("fetch", async (url: string) =>
        url === "/apps/mcp-counter/source"
          ? Response.json({ files: { "main.atl": readWritten("main.atl"), "lib/helper.atl": readWritten("lib/helper.atl") } })
          : new Response(readWritten(url.slice("/apps/mcp-counter/".length))));
      const loaded = await loadApp("mcp-counter");
      expect(loaded.modules?.["lib/helper.atl"]).toContain("fun helper");
      const update = () => handleWebosMcpRequest({
        jsonrpc: "2.0", id: 12, method: "tools/call",
        params: { name: "create_autolang_app", arguments: {
          id: "mcp-counter", name: "Updated", files: { "main.atl": VALID_COUNTER_ATL },
          overwrite: true, expectedRevision: okResult.structuredContent.revision,
        } },
      }, { publicAppsDir: sandboxAppsDir });
      expect((await update())?.error).toBeUndefined();
      expect(existsSync(join(sandboxAppsDir, "mcp-counter", "lib/helper.atl"))).toBe(false);
      expect((await update())?.error?.message).toContain("revision conflict");
      const versionTool = (name:string, args:Record<string,unknown>) => handleWebosMcpRequest({
        jsonrpc:"2.0",id:15,method:"tools/call",params:{name,arguments:{id:"mcp-counter",...args}},
      }, {publicAppsDir:sandboxAppsDir});
      const versions = (await versionTool("list_app_versions",{}))?.result as ToolCallEnvelope;
      expect(versions.structuredContent.versions).toMatchObject([{revision:okResult.structuredContent.revision}]);
      const restored = await versionTool("rollback_app",{
        expectedRevision:versions.structuredContent.currentRevision,revision:okResult.structuredContent.revision,
      });
      expect(restored?.result).toMatchObject({structuredContent:{ok:true}});
      expect((await loadApp("mcp-counter")).modules?.["lib/helper.atl"]).toContain("fun helper");
    } finally {
      vi.unstubAllGlobals();
      rmSync(sandboxAppsDir, { recursive: true, force: true });
    }
  }, 120_000);
});
