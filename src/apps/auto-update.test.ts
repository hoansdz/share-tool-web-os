import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { autoUpdateApps, computeFilesHash, listLocalAppSnapshots, packageFilesMap } from "@/apps/app-registry";
import { loadCustomApp, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { buildProjectManifest, PROJECT_TEMPLATES, RELEASED_STARTER_HASHES } from "@/apps/native/studio/templates";

const BUNDLE_APP = "uptime-monitor";
const bundle = JSON.parse(
  fs.readFileSync(path.resolve(`public/apps/${BUNDLE_APP}/${BUNDLE_APP}.webos-project.json`), "utf8"),
) as { manifest: { version: string; entry: string }; files: Record<string, string> };
const latestHash = computeFilesHash(bundle.files);

/** Installs the bundle app the way the store does, with a changed entry file. */
async function installBundle(suffix: string, options: { source?: string; version?: string; pristine?: boolean } = {}) {
  const entry = bundle.manifest.entry;
  const files: Record<string, string> = { ...bundle.files, [entry]: bundle.files[entry] + suffix };
  const { [entry]: source, ...rest } = files;
  await saveCustomApp({ ...bundle.manifest, version: options.version ?? bundle.manifest.version }, source, rest, {
    replace: true,
    source: options.source ?? "store-bundle",
    ...(options.pristine ? { templateHash: computeFilesHash(files) } : {}),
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
  expect(await autoUpdateApps()).toMatchObject({ updated: ["Uptime Monitor"], overwritten: [], failed: [] });
  expect(await hashOf(BUNDLE_APP)).toBe(latestHash);
  expect(await autoUpdateApps()).toEqual({ updated: [], overwritten: [], failed: [], skipped: [] });
});

it("updates a store app when a release changes only the manifest", async () => {
  await installBundle("", { version: "0.0.1" });
  expect(await autoUpdateApps()).toMatchObject({ updated: ["Uptime Monitor"], overwritten: [], failed: [] });
  expect((await loadCustomApp(BUNDLE_APP))!.manifest.version).toBe(bundle.manifest.version);
  expect(await autoUpdateApps()).toEqual({ updated: [], overwritten: [], failed: [], skipped: [] });
});

it("replaces an edited or rolled back store app and keeps the old code in the history", async () => {
  for (const source of ["store-bundle", "rollback"]) {
    const edited = await installBundle(`\n// người dùng sửa ${source}`, { source });
    expect(await autoUpdateApps()).toEqual({ updated: ["Uptime Monitor"], overwritten: ["Uptime Monitor"], failed: [], skipped: [] });
    expect(await hashOf(BUNDLE_APP)).toBe(latestHash);
    const [saved] = await listLocalAppSnapshots(BUNDLE_APP);
    expect(computeFilesHash({ [saved.manifest.entry]: saved.source, ...saved.modules })).toBe(edited);
  }
});

it("does not downgrade a store app released after this server", async () => {
  const higher = await installBundle("\n// bản sau", { version: "99.0.0" });
  expect((await autoUpdateApps()).updated).toEqual([]);
  expect(await hashOf(BUNDLE_APP)).toBe(higher);

  const sameVersion = await installBundle("\n// bản sau", { pristine: true });
  expect((await autoUpdateApps()).updated).toEqual([]);
  expect(await hashOf(BUNDLE_APP)).toBe(sameVersion);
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

it("updates starter apps, edited ones included, but never newer ones", async () => {
  const tpl = PROJECT_TEMPLATES.find((item) => item.id === "calculator")!;
  const source = "class App extends Application {}";
  const hash = computeFilesHash({ [tpl.entry]: source });
  const install = (version: string, options: { templateHash?: string; source?: string } = {}) =>
    saveCustomApp(buildProjectManifest({ ...tpl, version, authorName: tpl.author }), source, {}, { replace: true, ...options });

  await install("99.0.0", { templateHash: hash }); // installed by a newer page
  expect((await autoUpdateApps()).updated).toEqual([]);
  await install(tpl.version ?? "1.0.0", { templateHash: hash }); // same version, not a known release
  expect((await autoUpdateApps()).updated).toEqual([]);
  expect(await hashOf("calculator")).toBe(hash);

  await install("0.9.0", { templateHash: hash });
  expect((await autoUpdateApps()).updated).toEqual([tpl.name]);
  expect(await hashOf("calculator")).toBe(computeFilesHash(tpl.files));

  await install(tpl.version ?? "1.0.0"); // edited, same version
  expect(await autoUpdateApps()).toMatchObject({ updated: [tpl.name], overwritten: [tpl.name] });
  await install("0.9.0", { source: "rollback" });
  expect((await autoUpdateApps()).updated).toEqual([tpl.name]);
  expect((await autoUpdateApps()).updated).toEqual([]);

  const released = RELEASED_STARTER_HASHES.calculator;
  vi.spyOn(released, "includes").mockImplementation((value) => value === hash);
  await install(tpl.version ?? "1.0.0");
  expect((await autoUpdateApps()).updated).toEqual([tpl.name]);
});
