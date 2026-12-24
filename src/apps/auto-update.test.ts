import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { autoUpdateApps, computeFilesHash, packageFilesMap } from "@/apps/app-registry";
import { loadCustomApp, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { buildProjectManifest, PROJECT_TEMPLATES, RELEASED_STARTER_HASHES } from "@/apps/native/studio/templates";

const BUNDLE_APP = "uptime-monitor";
const bundle = JSON.parse(
  fs.readFileSync(path.resolve(`public/apps/${BUNDLE_APP}/${BUNDLE_APP}.webos-project.json`), "utf8"),
) as { manifest: { version: string; entry: string }; files: Record<string, string> };
const latestHash = computeFilesHash(bundle.files);

/** Installs the bundle app the way the store does, with a changed entry file. */
async function installBundle(suffix: string, options: { source?: string; version?: string } = {}) {
  const entry = bundle.manifest.entry;
  const files: Record<string, string> = { ...bundle.files, [entry]: bundle.files[entry] + suffix };
  const { [entry]: source, ...rest } = files;
  await saveCustomApp({ ...bundle.manifest, version: options.version ?? bundle.manifest.version }, source, rest, {
    replace: true,
    source: options.source ?? "store-bundle",
  });
  return computeFilesHash(files);
}

const hashOf = async (id: string) => computeFilesHash(packageFilesMap((await loadCustomApp(id))!));
let history: string[];

beforeEach(() => {
  history = [latestHash];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/apps/public-bundles") return Response.json([BUNDLE_APP]);
    if (url === "/apps/bundle-history.json") return Response.json({ [BUNDLE_APP]: history });
    if (url.endsWith(`${BUNDLE_APP}.webos-project.json`)) return Response.json(bundle);
    return new Response("", { status: 404 });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await removeCustomApp(BUNDLE_APP);
  await removeCustomApp("calculator");
});

it("updates an unedited store app once, even at the same version", async () => {
  history.unshift(await installBundle("\n// bản cũ"));
  expect(await autoUpdateApps()).toMatchObject({ updated: ["Uptime Monitor"], skipped: [], failed: [] });
  expect(await hashOf(BUNDLE_APP)).toBe(latestHash);
  expect(await autoUpdateApps()).toEqual({ updated: [], skipped: [], failed: [] });
});

it("keeps a store app that was edited, rolled back or is newer than this server", async () => {
  const edited = await installBundle("\n// người dùng sửa");
  expect(await autoUpdateApps()).toMatchObject({ updated: [], skipped: [{ appId: BUNDLE_APP }] });
  expect(await hashOf(BUNDLE_APP)).toBe(edited);

  const old = await installBundle("\n// bản cũ", { source: "rollback" });
  history.unshift(old);
  expect(await autoUpdateApps()).toMatchObject({ updated: [], skipped: [{ appId: BUNDLE_APP }] });
  expect(await hashOf(BUNDLE_APP)).toBe(old);
});

it("reports an update that fails without stopping startup", async () => {
  const old = await installBundle("\n// bản cũ");
  history.unshift(old);
  const working = fetch;
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith(".webos-project.json") && ++reads > 1 ? new Response("", { status: 503 }) : working(url));
  expect(await autoUpdateApps()).toMatchObject({ updated: [], failed: [{ name: "Uptime Monitor" }] });
  expect(await hashOf(BUNDLE_APP)).toBe(old);
});

it("updates unedited starter apps but never edited or newer ones", async () => {
  const tpl = PROJECT_TEMPLATES.find((item) => item.id === "calculator")!;
  const source = "class App extends Application {}";
  const hash = computeFilesHash({ [tpl.entry]: source });
  const install = (version: string, options: { templateHash?: string; source?: string } = {}) =>
    saveCustomApp(buildProjectManifest({ ...tpl, version, authorName: tpl.author }), source, {}, { replace: true, ...options });

  await install("0.9.0"); // unknown code: may be the user's
  expect((await autoUpdateApps()).updated).toEqual([]);
  await install("99.0.0", { templateHash: hash }); // installed by a newer page
  expect((await autoUpdateApps()).updated).toEqual([]);
  await install(tpl.version ?? "1.0.0", { templateHash: hash }); // same version, not a known release
  expect((await autoUpdateApps()).updated).toEqual([]);
  await install("0.9.0", { templateHash: hash, source: "rollback" });
  expect((await autoUpdateApps()).updated).toEqual([]);
  expect(await hashOf("calculator")).toBe(hash);

  await install("0.9.0", { templateHash: hash });
  expect((await autoUpdateApps()).updated).toEqual([tpl.name]);
  expect(await hashOf("calculator")).toBe(computeFilesHash(tpl.files));

  const released = RELEASED_STARTER_HASHES.calculator;
  vi.spyOn(released, "includes").mockImplementation((value) => value === hash);
  await install(tpl.version ?? "1.0.0");
  expect((await autoUpdateApps()).updated).toEqual([tpl.name]);
});
