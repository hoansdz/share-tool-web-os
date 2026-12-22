import { describe, expect, it } from "vitest";
import { CUSTOM_APPS_DIR, loadCustomApp, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import {
  computeFilesHash,
  createManualAppSnapshot,
  listAppRegistryEntries,
  listLocalAppSnapshots,
  rollbackLocalApp,
  updateAppFromTemplate,
} from "@/apps/app-registry";
import { buildProjectManifest, PROJECT_TEMPLATES, seedStarterApp } from "@/apps/native/studio/templates";
import { osFs } from "@/lib/os-fs";
import { joinPath } from "@/lib/path";

describe("Unified Client App Registry, Updates & Rollback", () => {
  it("lists system apps with aliases alongside Studio templates and tracks modified/update status", async () => {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === "calculator");
    if (!tpl) throw new Error("missing calculator template");

    try {
      await seedStarterApp(tpl.id, { force: true });
      const initialRegistry = await listAppRegistryEntries();
      const editorEntry = initialRegistry.find((e) => e.id === "editor");
      expect(editorEntry).toMatchObject({
        source: "system",
        aliases: ["notepad-pro", "markdown-preview"],
        installed: true,
      });

      const calcEntry = initialRegistry.find((e) => e.id === "calculator");
      expect(calcEntry).toMatchObject({
        source: "studio-template",
        installed: true,
        modified: false,
        updateAvailable: false,
      });

      // Simulate an older installed version without user modifications
      const oldManifest = buildProjectManifest({
        id: tpl.id,
        name: tpl.name,
        authorName: tpl.author,
        version: "0.9.0",
        engine: tpl.engine,
        entry: tpl.entry,
      });
      await saveCustomApp(oldManifest, tpl.files[tpl.entry], {}, {
        replace: true,
        templateHash: computeFilesHash(tpl.files),
        source: "studio-template",
      });
      const outdatedRegistry = await listAppRegistryEntries();
      expect(outdatedRegistry.find((e) => e.id === "calculator")).toMatchObject({
        installedVersion: "0.9.0",
        modified: false,
        updateAvailable: true,
      });

      // Clean update succeeds automatically and creates a pre-update snapshot
      const cleanUpdate = await updateAppFromTemplate("calculator");
      expect(cleanUpdate.ok).toBe(true);
      expect(cleanUpdate.status).toBe("updated");
      expect(cleanUpdate.manifest?.version).toBe(tpl.version);

      const snapsAfterClean = await listLocalAppSnapshots("calculator");
      expect(snapsAfterClean.length).toBeGreaterThanOrEqual(1);
      expect(snapsAfterClean[0].version).toBe("0.9.0");
      expect(snapsAfterClean[0].reason).toBe("pre-update");
    } finally {
      await removeCustomApp("calculator");
      await osFs.remove(joinPath(joinPath(CUSTOM_APPS_DIR, ".history"), "calculator"), { recursive: true }).catch(() => undefined);
    }
  });

  it("refuses to overwrite modified apps unless confirmed, and rolls back while preserving user data", async () => {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === "focus-clock");
    if (!tpl) throw new Error("missing focus-clock template");

    try {
      await seedStarterApp("focus-clock", { force: true });
      const pkg = await loadCustomApp("focus-clock");
      if (!pkg) throw new Error("failed to load focus-clock");

      const customSource = pkg.source + "\n// user-customization-marker";
      await saveCustomApp(pkg.manifest, customSource, pkg.modules ?? {});

      const registry = await listAppRegistryEntries();
      expect(registry.find((e) => e.id === "focus-clock")?.modified).toBe(true);

      const manualSnap = await createManualAppSnapshot("focus-clock");
      expect(manualSnap).not.toBeNull();

      // Update without overwriteModified asks for confirmation
      const blocked = await updateAppFromTemplate("focus-clock");
      expect(blocked.ok).toBe(false);
      expect(blocked.status).toBe("modified-confirm-needed");

      // Update with overwriteModified backs up modified code and replaces with template
      const updated = await updateAppFromTemplate("focus-clock", { overwriteModified: true });
      expect(updated.ok).toBe(true);
      expect(updated.status).toBe("updated");
      const afterUpdate = await loadCustomApp("focus-clock");
      expect(afterUpdate?.source).not.toContain("user-customization-marker");

      // Rollback to snapshot containing the custom marker
      const snaps = await listLocalAppSnapshots("focus-clock");
      const preUpdateSnap = snaps.find((s) => s.source.includes("user-customization-marker"));
      if (!preUpdateSnap) throw new Error("missing pre-update snapshot");

      const rolled = await rollbackLocalApp("focus-clock", preUpdateSnap.savedAt);
      expect(rolled.ok).toBe(true);
      const restored = await loadCustomApp("focus-clock");
      expect(restored?.source).toContain("user-customization-marker");
    } finally {
      await removeCustomApp("focus-clock");
      await osFs.remove(joinPath(joinPath(CUSTOM_APPS_DIR, ".history"), "focus-clock"), { recursive: true }).catch(() => undefined);
    }
  });
});
