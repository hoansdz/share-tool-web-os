import { describe, expect, it } from "vitest";
import { discoverScheduleProject } from "@/runtime/autolang/scheduler";
import { GET } from "./route";

const load = (appId: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ appId }) });

describe("built-in app sources", () => {
  it("returns every client file without server libraries or tests", async () => {
    const response = await load("uptime-monitor");
    const { files } = (await response.json()) as { files: Record<string, string> };
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["main.atl", "lib/store.atl"]));
    expect(Object.keys(files).filter((path) => /^(schedule\/libs|tests)\//.test(path) || !/\.(atl|js|manifest\.json)$/.test(path))).toEqual([]);
  });

  it("includes the schedules that the app's Scheduler SDK is built from", async () => {
    const { files } = (await (await load("uptime-monitor")).json()) as { files: Record<string, string> };
    const { schedules, errors } = discoverScheduleProject(files);
    expect(errors).toEqual([]);
    expect(schedules.map(({ name }) => name)).toEqual(expect.arrayContaining(["checkMonitor", "weeklyReport"]));
  });

  it("answers 404 for unknown apps and paths", async () => {
    for (const id of ["no-such-app", "..", "../apps/note", "%2e%2e", ""]) expect((await load(id)).status).toBe(404);
  });
});
