import { describe, expect, it } from "vitest";
import { getSchedulerCompletions } from "@/apps/native/studio/scheduler/autocomplete";
import { compileScheduleEntry } from "./compiler/target-compiler";
import { parseScheduleManifest } from "./manifest/parser";

describe("OsNotify schedule support", () => {
  it("parses notify permission in schedule manifest", () => {
    const res = parseScheduleManifest(
      JSON.stringify({
        version: 1,
        permissions: ["notify"],
        execution: { timeoutSeconds: 30 },
      }),
      "alert",
    );
    expect(res.errors).toEqual([]);
    expect(res.manifest?.permissions).toEqual(["notify"]);
  });

  it("compiles a schedule script that explicitly imports os/notify", async () => {
    const res = await compileScheduleEntry(
      {
        name: "alert",
        sourcePath: "schedule/alert.atl",
        source: `
@import("os/notify")
val queued = OsNotify.send("Cảnh báo", "Hệ thống vừa khởi động lại", "restart-1")
val simple = OsNotify.send("Thông báo ngắn")
OsTask.log(queued.toString() + simple.toString())
`,
      },
      {},
      {},
    );
    expect(res.diagnostics).toEqual([]);
    expect(res.ok).toBe(true);
  });

  it("provides OsNotify autocomplete only in schedule/server targets", () => {
    const files = {
      "schedule/alert.atl": '@import("os/notify")\nOsNotify.',
      "main.atl": "OsNotify.",
    };
    const scheduleItems = getSchedulerCompletions(files, "schedule/alert.atl", "OsNotify.");
    expect(scheduleItems.some((item) => item.label === "send" && item.permission === "notify")).toBe(true);

    const clientItems = getSchedulerCompletions(files, "main.atl", "OsNotify.");
    expect(clientItems).toEqual([]);
  });
});
