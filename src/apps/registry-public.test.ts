import { afterEach, expect, it, vi } from "vitest";
import { installedPublicIds } from "./registry";
import { GET } from "@/app/api/apps/public-ids/route";

vi.mock("./custom-apps", () => ({ loadCustomApp: async () => null }));
afterEach(() => vi.unstubAllGlobals());

it("does not probe public URLs for missing projects from installation history", async () => {
  const fetchMock = vi.fn(GET);
  vi.stubGlobal("fetch", fetchMock);
  expect(await installedPublicIds(["browser", "my-app", "note"])).toEqual(["note"]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith("/api/apps/public-ids", { cache: "no-store" });
});

it("accepts newly created public packages without a hardcoded list", async () => {
  vi.stubGlobal("fetch", async () => Response.json(["mcp-counter"]));
  expect(await installedPublicIds(["mcp-counter"])).toEqual(["mcp-counter"]);
});
