import { describe, expect, it } from "vitest";
import { discoverScheduleProject } from "@/runtime/autolang/scheduler/manifest/discovery";
import {
  SchedulerHttpTransport,
  type ScheduleExportInfo,
} from "@/runtime/autolang/scheduler/transport/http-transport";
import {
  callExportLink,
  curlExportSample,
  EXPORT_MANIFEST_SNIPPET,
  exportLinkStatus,
  flutterExportSample,
  sampleExportInput,
} from "./export-link";

function schedule(manifest: string) {
  const found = discoverScheduleProject({
    "schedule/save.atl": "setOutput(true)",
    "schedule/save.manifest.json": manifest,
  });
  expect(found.errors).toEqual([]);
  return found.schedules[0];
}

const info = (state: ScheduleExportInfo["state"]) => ({ state }) as ScheduleExportInfo;

describe("export link", () => {
  it("offers a manifest snippet the parser accepts", () => {
    expect(schedule(`{ "version": 1, ${EXPORT_MANIFEST_SNIPPET} }`).manifest?.export).toEqual({
      rateLimitPerMinute: 30,
    });
  });

  it("follows the server, and the manifest only when the server has no link to offer", () => {
    const plain = schedule(`{ "version": 1 }`);
    const declared = schedule(`{ "version": 1, ${EXPORT_MANIFEST_SNIPPET} }`);
    expect(exportLinkStatus(plain, undefined)).toBe("undeclared");
    expect(exportLinkStatus(plain, info("removed"))).toBe("undeclared");
    expect(exportLinkStatus(plain, info("open"))).toBe("open");
    expect(exportLinkStatus(declared, undefined)).toBe("undeployed");
    expect(exportLinkStatus(declared, info("removed"))).toBe("undeployed");
    expect(exportLinkStatus(declared, info("off"))).toBe("off");
  });

  it("starts from the trial input, else from the declared fields", () => {
    const input = `"input": { "type": "object", "properties": {
      "player": { "type": "string" }, "level": { "type": "integer", "minimum": 1 },
      "mode": { "type": "string", "enum": ["easy", "hard"] } } }`;
    expect(sampleExportInput(schedule(`{ "version": 1, ${input} }`))).toEqual({
      player: "",
      level: 1,
      mode: "easy",
    });
    expect(
      sampleExportInput(
        schedule(`{ "version": 1, ${input}, "test": { "input": { "player": "a", "level": 2, "mode": "hard" } } }`),
      ),
    ).toEqual({ player: "a", level: 2, mode: "hard" });
  });

  it("escapes what Dart and the shell would read as code", () => {
    const options = {
      schedule: "saveGame",
      url: "https://api.test/v1/public/x",
      key: "k",
      input: { note: "it's $5" },
    };
    const dart = flutterExportSample(options);
    expect(dart).toContain("callSaveGame(Map<String, dynamic> input)");
    expect(dart).toContain(String.raw`"note": "it's \$5"`);
    expect(dart).toContain("'${data['code']}: ${data['error']}'");
    expect(curlExportSample(options)).toContain(String.raw`-d '{"note":"it'\''s $5"}'`);
  });

  it("calls the link with its key and keeps error answers readable", async () => {
    let seen: [string, RequestInit] | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = [url, init];
      return new Response(`{"code":"RATE_LIMITED","error":"x"}`, { status: 429 });
    }) as unknown as typeof fetch;
    const res = await callExportLink({ url: "https://api.test/x", key: "k" }, { a: 1 }, fake);
    expect(seen?.[0]).toBe("https://api.test/x");
    expect(seen?.[1].headers).toMatchObject({ Authorization: "Bearer k" });
    expect(seen?.[1].body).toBe(`{"a":1}`);
    expect(res).toMatchObject({ ok: false, status: 429 });
    expect(res.body).toContain("RATE_LIMITED");
  });

  it("lists and changes links through the owner gateway", async () => {
    const calls: string[] = [];
    const transport = new SchedulerHttpTransport({
      baseUrl: "/api/scheduler",
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push(`${init.method ?? "GET"} ${url} ${init.body ?? ""}`.trim());
        return Response.json([]);
      }) as unknown as typeof fetch,
    });
    await transport.listExports("my app");
    await transport.changeExport("rotate", "game", "save");
    expect(calls).toEqual([
      "GET /api/scheduler/v1/exports?projectId=my%20app",
      `POST /api/scheduler/v1/exports/rotate {"projectId":"game","schedule":"save"}`,
    ]);
  });
});
