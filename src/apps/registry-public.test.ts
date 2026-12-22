import { afterEach, expect, it, vi } from "vitest";
import { installedPublicIds } from "./registry";
import { listPublicBundleIds } from "./app-registry";
import { GET } from "@/app/api/apps/public-ids/route";
import { GET as GET_BUNDLES } from "@/app/api/apps/public-bundles/route";

vi.mock("./custom-apps", () => ({ CUSTOM_APPS_DIR: "/home/Apps", loadCustomApp: async () => null }));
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

it("lists only the apps that ship an installable bundle", async () => {
  vi.stubGlobal("fetch", vi.fn(GET_BUNDLES));
  const ids = await listPublicBundleIds();
  expect(ids.has("uptime-monitor")).toBe(true);
  expect(ids.has("note")).toBe(false);
});
