import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { autoUpdateApps, computeFilesHash, detectPublicBundleUpdates, listLocalAppSnapshots, packageFilesMap, repairIncompleteApp } from "@/apps/app-registry";
import { loadCustomApp, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { buildProjectManifest, PROJECT_TEMPLATES, RELEASED_STARTER_HASHES } from "@/apps/native/studio/templates";
import { osFs } from "@/lib/os-fs";

const BUNDLE_APP = "uptime-monitor";
const bundle = JSON.parse(
  fs.readFileSync(path.resolve(`public/apps/${BUNDLE_APP}/${BUNDLE_APP}.webos-project.json`), "utf8"),
) as { manifest: { version: string; entry: string; permissions: Record<string, unknown> }; files: Record<string, string> };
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
    if (url === `/apps/${BUNDLE_APP}/manifest.json`) return Response.json(bundle.manifest);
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

it("downloads an app again when its entry file or manifest is gone", async () => {
  for (const missing of [bundle.manifest.entry, "manifest.json"]) {
    await installBundle("");
    await osFs.remove(`/home/Apps/${BUNDLE_APP}/${missing}`);
    expect(await autoUpdateApps()).toEqual({ updated: ["Uptime Monitor"], overwritten: [], failed: [], skipped: [] });
    expect(await hashOf(BUNDLE_APP)).toBe(latestHash);
  }
});

it("does not repair a complete app, an app that is not installed or a newer copy", async () => {
  expect(await repairIncompleteApp(BUNDLE_APP)).toBe(false);
  await installBundle("\n// sửa");
  expect(await repairIncompleteApp(BUNDLE_APP)).toBe(false);
  await installBundle("", { version: "99.0.0" });
  await osFs.remove(`/home/Apps/${BUNDLE_APP}/${bundle.manifest.entry}`);
  expect(await repairIncompleteApp(BUNDLE_APP)).toBe(false);
});

it("still has a complete app after an update stops at any file", async () => {
  const write = osFs.writeText.bind(osFs);
  for (let stopAt = 0; ; stopAt += 1) {
    await installBundle("\n// bản cũ", { version: "0.0.1" });
    await osFs.writeText(`/home/Apps/${BUNDLE_APP}/lib/old-only.atl`, "// cũ");
    let writes = 0;
    const spy = vi.spyOn(osFs, "writeText").mockImplementation(async (target, text) => {
      if (target.startsWith(`/home/Apps/${BUNDLE_APP}/`) && writes++ === stopAt) throw new Error("đóng tab");
      return write(target, text);
    });
    const { updated } = await autoUpdateApps();
    spy.mockRestore();
    expect(await loadCustomApp(BUNDLE_APP)).not.toBeNull();
    if (updated.length > 0) break;
    expect((await autoUpdateApps()).updated).toEqual(["Uptime Monitor"]);
    expect(await hashOf(BUNDLE_APP)).toBe(latestHash);
  }
  expect(await osFs.exists(`/home/Apps/${BUNDLE_APP}/lib/old-only.atl`)).toBe(false);
});

it("replaces a file with a folder of the same name and the other way round", async () => {
  const save = (extra: Record<string, string>) =>
    saveCustomApp({ ...bundle.manifest }, "// main", extra, { replace: true });
  await save({ "a": "file", "b/x.atl": "x" });
  await save({ "a/y.atl": "y", "b": "file" });
  expect((await loadCustomApp(BUNDLE_APP))!.modules).toEqual({ "a/y.atl": "y", "b": "file" });
});

it("updates an installed app from a newer published store release", async () => {
  const releaseVersion = "2.5.0";
  const releaseEntry = {
    id: BUNDLE_APP,
    name: "Uptime Monitor",
    latestVersion: releaseVersion,
    sha256: "sha-demo",
    publishedAt: "2026-12-30T00:00:00.000Z",
    fileName: `${BUNDLE_APP}.webos-project.json`,
    rawBytes: 100,
    compactBytes: 90,
    savedBytes: 10,
    excludedPaths: [],
    testsPassed: 1,
    versions: [releaseVersion],
  };
  const releaseBundle = {
    format: "webos-project",
    formatVersion: 1,
    exportedAt: "2026-12-30T00:00:00.000Z",
    manifest: { ...bundle.manifest, version: releaseVersion },
    files: { ...bundle.files, [bundle.manifest.entry]: `${bundle.files[bundle.manifest.entry]}\n// release ${releaseVersion}` },
  };
  const releaseHash = computeFilesHash(releaseBundle.files);

  await installBundle("", { version: bundle.manifest.version });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/apps/store-releases") return Response.json({ apps: [releaseEntry] });
    if (url === `/api/apps/store-releases?id=${BUNDLE_APP}&version=${releaseVersion}`) {
      return Response.json(releaseBundle);
    }
    if (url === "/api/apps/public-bundles") return Response.json([BUNDLE_APP]);
    if (url === "/apps/bundle-history.json") return Response.json({ [BUNDLE_APP]: history });
    if (url.endsWith(`${BUNDLE_APP}.webos-project.json`)) return Response.json(bundle);
    if (url === `/apps/${BUNDLE_APP}/manifest.json`) return Response.json(bundle.manifest);
    return new Response("", { status: 404 });
  });

  const diffs = await detectPublicBundleUpdates([BUNDLE_APP]);
  expect(diffs).toHaveLength(1);
  expect(diffs[0]).toMatchObject({
    appId: BUNDLE_APP,
    remoteVersion: releaseVersion,
    source: "store-release",
  });

  expect(await autoUpdateApps()).toMatchObject({ updated: ["Uptime Monitor"], failed: [], skipped: [] });
  expect((await loadCustomApp(BUNDLE_APP))!.manifest.version).toBe(releaseVersion);
  expect(await hashOf(BUNDLE_APP)).toBe(releaseHash);
  expect(await autoUpdateApps()).toEqual({ updated: [], overwritten: [], failed: [], skipped: [] });
});

it("does not downgrade an installed app from an older published store release", async () => {
  const olderVersion = "0.0.1";
  const releaseEntry = {
    id: BUNDLE_APP,
    name: "Uptime Monitor",
    latestVersion: olderVersion,
    sha256: "sha-old",
    publishedAt: "2026-12-30T00:00:00.000Z",
    fileName: `${BUNDLE_APP}.webos-project.json`,
    rawBytes: 100,
    compactBytes: 90,
    savedBytes: 10,
    excludedPaths: [],
    testsPassed: 1,
    versions: [olderVersion],
  };

  await installBundle("", { version: "99.0.0" });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/apps/store-releases") return Response.json({ apps: [releaseEntry] });
    if (url === "/api/apps/public-bundles") return Response.json([BUNDLE_APP]);
    if (url === "/apps/bundle-history.json") return Response.json({ [BUNDLE_APP]: history });
    if (url.endsWith(`${BUNDLE_APP}.webos-project.json`)) return Response.json(bundle);
    if (url === `/apps/${BUNDLE_APP}/manifest.json`) return Response.json(bundle.manifest);
    return new Response("", { status: 404 });
  });

  expect((await autoUpdateApps()).updated).toEqual([]);
  expect((await loadCustomApp(BUNDLE_APP))!.manifest.version).toBe("99.0.0");
});

it("updates an app when the same version adds manifest permissions, including store-release installs", async () => {
  const entry = bundle.manifest.entry;
  const { [entry]: source, ...rest } = bundle.files;
  const olderManifest = {
    ...bundle.manifest,
    permissions: {
      ...bundle.manifest.permissions,
      scheduler: undefined,
    },
  };
  await saveCustomApp(olderManifest, source, rest, {
    replace: true,
    source: "store-release",
    templateHash: latestHash,
  });

  const releaseEntry = {
    id: BUNDLE_APP,
    name: "Uptime Monitor",
    latestVersion: bundle.manifest.version,
    sha256: "sha-same-version",
    publishedAt: "2026-12-30T00:00:00.000Z",
    fileName: `${BUNDLE_APP}.webos-project.json`,
    rawBytes: 100,
    compactBytes: 90,
    savedBytes: 10,
    excludedPaths: [],
    testsPassed: 1,
    versions: [bundle.manifest.version],
  };

  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/apps/store-releases") return Response.json({ apps: [releaseEntry] });
    if (url === "/api/apps/public-bundles") return Response.json([BUNDLE_APP]);
    if (url === "/apps/bundle-history.json") return Response.json({ [BUNDLE_APP]: history });
    if (url.endsWith(`${BUNDLE_APP}.webos-project.json`)) return Response.json(bundle);
    if (url === `/apps/${BUNDLE_APP}/manifest.json`) return Response.json(bundle.manifest);
    return new Response("", { status: 404 });
  });

  expect((await loadCustomApp(BUNDLE_APP))!.manifest.permissions.scheduler).toBeUndefined();
  expect(await autoUpdateApps()).toEqual({ updated: ["Uptime Monitor"], overwritten: [], failed: [], skipped: [] });
  expect((await loadCustomApp(BUNDLE_APP))!.manifest.permissions.scheduler).toBe(true);
  expect(await autoUpdateApps()).toEqual({ updated: [], overwritten: [], failed: [], skipped: [] });
});

it("removes retired apps, edited ones included, and leaves other apps alone", async () => {
  await installBundle("", { pristine: true });
  const note = PROJECT_TEMPLATES.find((tpl) => tpl.id === "note")!;
  const { [note.entry]: source, ...rest } = note.files;
  const manifest = buildProjectManifest({ id: note.id, name: note.name, version: note.version, engine: note.engine, entry: note.entry });
  await saveCustomApp(manifest, `${source}\n// người dùng sửa`, rest);

  expect((await autoUpdateApps()).removed?.map((app) => app.id)).toEqual(["note"]);
  expect(await osFs.exists("~/Apps/note")).toBe(false);
  expect(await loadCustomApp(BUNDLE_APP)).not.toBeNull();
  expect((await autoUpdateApps()).removed).toBeUndefined();
});
