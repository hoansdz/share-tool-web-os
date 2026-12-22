import { expect, it } from "vitest";
import {
  listInstalls,
  listSyncableInstalls,
  mergeRemoteInstalls,
  recordInstall,
  recordLaunch,
  removeInstall,
} from "./install-repository";

const find = async (appId: string) => (await listInstalls()).find((record) => record.appId === appId);

it("keeps the install record when an app is opened", async () => {
  const installed = { appId: "calculator", version: "1.0.0", installedAt: 5, templateHash: "abc", source: "studio-template" };
  await recordInstall(installed);
  await recordLaunch("calculator", "1.0.0");
  expect(await find("calculator")).toEqual(installed);

  await recordLaunch("calculator", "1.1.0");
  expect(await find("calculator")).toMatchObject({ version: "1.1.0", templateHash: "abc", source: "studio-template" });

  await recordLaunch("files", "1.0.0");
  expect(await find("files")).toMatchObject({ version: "1.0.0" });
});

it("does not let an older cloud record bring an uninstalled app back", async () => {
  const cloud = { appId: "notes-demo", version: "1.0.0", installedAt: 100 };
  await recordInstall(cloud);
  await removeInstall("notes-demo", "user-a");
  expect(await find("notes-demo")).toBeUndefined();

  await mergeRemoteInstalls([cloud], "user-a");
  expect(await find("notes-demo")).toBeUndefined();
  // The removal is sent to the cloud for the account that made it, and only that one.
  expect((await listSyncableInstalls("user-a")).find((r) => r.appId === "notes-demo")).toMatchObject({ removed: true });
  expect((await listSyncableInstalls("user-b")).find((r) => r.appId === "notes-demo")).toBeUndefined();
  // Another account on this browser still has the app in its own cloud list.
  await mergeRemoteInstalls([cloud], "user-b");
  expect(await find("notes-demo")).toMatchObject({ installedAt: 100 });
});

it("applies a removal from another device unless the app is still on this one", async () => {
  await recordInstall({ appId: "gone", version: "1.0.0", installedAt: 100, templateHash: "h" });
  const removal = { appId: "gone", version: "1.0.0", installedAt: 200, removed: true, removedBy: "user-a" };
  await mergeRemoteInstalls([removal], "user-a", async () => true);
  expect(await find("gone")).toMatchObject({ templateHash: "h" });
  await mergeRemoteInstalls([removal], "user-a");
  expect(await find("gone")).toBeUndefined();

  await recordInstall({ appId: "gone", version: "1.1.0", installedAt: 300 });
  await mergeRemoteInstalls([removal], "user-a");
  expect(await find("gone")).toMatchObject({ version: "1.1.0" });
});
