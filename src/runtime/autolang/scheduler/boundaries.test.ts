import { describe, expect, it } from "vitest";
import { discoverScheduleProject } from "./manifest/discovery";
import { validateScheduleBoundaries } from "./manifest/boundaries";
import { getSchedulerCompletions } from "../../../apps/native/studio/scheduler/autocomplete";

describe("Import Boundary & Environment Isolation (ENV001-ENV007)", () => {
  it("allows valid client, shared, schedule, and server lib structure", () => {
    const files = {
      "main.atl": `@import("shared/models")\n@import("components/Header")\nval ok = OsCloud.get("k")`,
      "components/Header.atl": `@import("shared/models")\nfun header(): String { return "hi" }`,
      "shared/models.atl": `fun modelName(): String { return "m" }`,
      "schedule/syncData.atl": `@import("shared/models")\n@import("schedule/libs/DataProcessor")\nval x = OsTemp.readText("a")\nval y = OsCache.get("k")\nval z = OsCloud.get("k")\nval i = getInput()`,
      "schedule/libs/DataProcessor.atl": `@import("shared/models")\nfun process(): String { return "ok" }`,
    };
    const discovery = discoverScheduleProject(files);
    expect(discovery.errors).toHaveLength(0);
    expect(Object.keys(discovery.serverModules)).toEqual(["schedule/libs/DataProcessor"]);
    expect(discovery.schedules.map((s) => s.name)).toEqual(["syncData"]);
    const diags = validateScheduleBoundaries(discovery);
    expect(diags).toHaveLength(0);
  });

  it("reports ENV001, ENV002, ENV003, ENV004, ENV005, ENV006, ENV007", () => {
    const files = {
      "main.atl": `@import("schedule/syncData")\n@import("missing/mod")\n@import("../outside")\nval x = OsTemp.readText("a")`,
      "shared/bad.atl": `@import("schedule/libs/DataProcessor")\n@import("shared/cycle")\nval y = OsCloud.get("a")`,
      "shared/cycle.atl": `@import("shared/bad")`,
      "schedule/syncData.atl": `@import("schedule/other")\nval s = OsState.get("k")`,
      "schedule/other.atl": `// @import("ui/basic")\nval text = "@import(\\"main\\")"`,
      "schedule/libs/DataProcessor.atl": `val inp = getInput()`,
    };
    const discovery = discoverScheduleProject(files);
    const diags = validateScheduleBoundaries(discovery);
    const codes = new Set(diags.map((d) => d.code));
    expect(codes.has("ENV001")).toBe(true);
    expect(codes.has("ENV002")).toBe(true);
    expect(codes.has("ENV003")).toBe(true);
    expect(codes.has("ENV004")).toBe(true);
    expect(codes.has("ENV005")).toBe(true);
    expect(codes.has("ENV006")).toBe(true);
    expect(codes.has("ENV007")).toBe(true);
  });

  it("provides environment-aware autocomplete", () => {
    const files = {
      "main.atl": "",
      "shared/utils.atl": "",
      "schedule/sync.atl": "",
      "schedule/libs/helper.atl": "",
    };
    expect(getSchedulerCompletions(files, "main.atl", "OsCloud.").length).toBeGreaterThan(0);
    expect(getSchedulerCompletions(files, "shared/utils.atl", "OsCloud.")).toHaveLength(0);
    expect(getSchedulerCompletions(files, "schedule/sync.atl", "OsTemp.").length).toBeGreaterThan(0);
    expect(getSchedulerCompletions(files, "schedule/libs/helper.atl", "OsCache.").length).toBeGreaterThan(0);
  });
});
