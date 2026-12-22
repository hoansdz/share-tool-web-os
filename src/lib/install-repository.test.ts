import { expect, it } from "vitest";
import { listInstalls, recordInstall, recordLaunch } from "./install-repository";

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
