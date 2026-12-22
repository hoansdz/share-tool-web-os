import { afterEach, expect, it } from "vitest";
import { buildProjectManifest } from "@/apps/native/studio/templates";
import { CUSTOM_APPS_DIR, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { osFs } from "@/lib/os-fs";
import { useAuthStore } from "@/store/auth-store";
import { useSystemDialogStore } from "@/store/dialog-store";
import { requestUninstallApp } from "./app-host-manager";

const id = "uninstall-confirm-test";
const answer = (value: string) => {
  const dialog = useSystemDialogStore.getState().queue[0];
  useSystemDialogStore.getState().dismiss(dialog.instanceId, dialog.requestId);
  dialog.onResolve?.(value);
};

afterEach(async () => {
  useAuthStore.getState().resetPermissions();
  await removeCustomApp(id);
});

it("deletes an app only after the user confirms", async () => {
  useAuthStore.getState().setPermissionOverride("apps.uninstall", true);
  await saveCustomApp(buildProjectManifest({ id, name: "Test", engine: "autolang" }), "Text(\"hi\")");
  const dir = `${CUSTOM_APPS_DIR}/${id}`;

  const refused = requestUninstallApp(id);
  expect(useSystemDialogStore.getState().queue).toHaveLength(1);
  answer("0");
  expect(await refused).toBe(false);
  expect(await osFs.exists(dir)).toBe(true);

  const accepted = requestUninstallApp(id);
  answer("1");
  expect(await accepted).toBe(true);
  expect(await osFs.exists(dir)).toBe(false);
});
