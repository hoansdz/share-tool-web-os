import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { CUSTOM_APPS_DIR, saveCustomApp } from "@/apps/custom-apps";
import { isBuiltInDefaultApp } from "@/apps/registry";
import { notifySystem } from "@/components/notifications/notify";
import { osFs, type FsEntry } from "@/lib/os-fs";
import { basename, dirname, joinPath, uniqueCopyPath } from "@/lib/path";
import { uninstallApp } from "@/runtime/shell/app-host-manager";
import { buildProjectManifest, markStarterAppRemoved, PROJECT_TEMPLATES } from "../templates";
import { createDefaultScheduleManifest, createDefaultScheduleScript } from "../scheduler";
import { assertInsideStudioHome, isInsideStudioHome, studioPathError } from "../studio-limits";

export type ModalState =
  | { kind: "open-folder"; path: string; entries: FsEntry[] }
  | { kind: "quick-open" }
  | { kind: "command-palette" }
  | { kind: "new-app"; templateId: string; slug: string; name: string; version: string; netOrigins: string; supportsMobile: boolean }
  | { kind: "docs" }
  | { kind: "new-file"; parentDir: string; value: string }
  | { kind: "new-folder"; parentDir: string; value: string }
  | { kind: "new-schedule"; targetDir: string; value: string }
  | { kind: "rename"; entry: FsEntry; value: string }
  | { kind: "delete"; entry: FsEntry }
  | { kind: "settings" }
  | null;

interface UseStudioModalsOptions {
  workspaceRoot: string;
  openTabs: readonly string[];
  canWrite: boolean;
  setWorkspaceRoot: Dispatch<SetStateAction<string>>;
  setTerminalCwd: Dispatch<SetStateAction<string>>;
  setError: Dispatch<SetStateAction<string | null>>;
  openFile: (path: string) => Promise<void>;
  closeTab: (path: string) => void;
}

function validateName(name: string): string | null {
  if (!name) return "Tên không được để trống";
  if (name === "." || name === "..") return "Tên không hợp lệ";
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return "Tên chứa ký tự không hợp lệ";
  return null;
}

/** Dialog state and every filesystem mutation initiated from a dialog. */
export function useStudioModals({
  workspaceRoot,
  openTabs,
  canWrite,
  setWorkspaceRoot,
  setTerminalCwd,
  setError,
  openFile,
  closeTab,
}: UseStudioModalsOptions) {
  const [modal, setModalState] = useState<ModalState>(null);
  // Shown inside the dialog: Studio's own error bar is covered while one is open.
  const [modalError, setModalError] = useState<string | null>(null);
  const confirming = useRef(false);
  const setModal = useCallback((next: ModalState) => {
    setModalError(null);
    setModalState(next);
  }, []);

  const openFolderPicker = useCallback(
    async (dir = workspaceRoot) => {
      try {
        assertInsideStudioHome(dir);
        const list = await osFs.list(dir);
        setModal({
          kind: "open-folder",
          path: dir,
          entries: list.filter((e) => e.kind === "dir"),
        });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [setError, setModal, workspaceRoot],
  );

  const confirmModal = useCallback(async () => {
    // A second Enter while the first is still writing would fail with "already exists".
    if (!modal || confirming.current) return;
    confirming.current = true;
    setModalError(null);
    try {
      if (modal.kind === "new-file") {
        const name = modal.value.trim();
        const invalid = validateName(name);
        if (invalid) return setModalError(invalid);
        const target = joinPath(modal.parentDir, name);
        assertInsideStudioHome(target);
        if (await osFs.exists(target)) return setModalError(`Đã tồn tại: ${name}`);
        await osFs.writeText(target, "");
        await openFile(target);
      } else if (modal.kind === "new-folder") {
        const name = modal.value.trim();
        const invalid = validateName(name);
        if (invalid) return setModalError(invalid);
        const target = joinPath(modal.parentDir, name);
        assertInsideStudioHome(target);
        if (await osFs.exists(target)) return setModalError(`Đã tồn tại: ${name}`);
        await osFs.mkdir(target);
      } else if (modal.kind === "new-schedule") {
        const name = modal.value.trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          return setModalError("Tên Schedule phải là định danh Autolang hợp lệ (ví dụ: syncData)");
        }
        const scheduleDir = basename(modal.targetDir).toLowerCase() === "schedule"
          ? modal.targetDir
          : joinPath(modal.targetDir, "schedule");
        assertInsideStudioHome(scheduleDir);
        const scriptPath = joinPath(scheduleDir, `${name}.atl`);
        const manifestPath = joinPath(scheduleDir, `${name}.manifest.json`);
        if (await osFs.exists(scriptPath)) return setModalError(`Đã tồn tại: ${name}.atl`);
        if (await osFs.exists(manifestPath)) return setModalError(`Đã tồn tại: ${name}.manifest.json`);
        if (!(await osFs.exists(scheduleDir))) {
          await osFs.mkdir(scheduleDir);
        }
        await osFs.writeText(scriptPath, createDefaultScheduleScript(name));
        await osFs.writeText(
          manifestPath,
          JSON.stringify(createDefaultScheduleManifest(name), null, 2),
        );
        await openFile(scriptPath);
        notifySystem("info", `Đã tạo Schedule ${name} (${name}.atl & ${name}.manifest.json)`);
      } else if (modal.kind === "rename") {
        const name = modal.value.trim();
        const invalid = validateName(name);
        if (invalid) return setModalError(invalid);
        assertInsideStudioHome(modal.entry.path);
        const target = joinPath(dirname(modal.entry.path), name);
        assertInsideStudioHome(target);
        if (target === modal.entry.path) return setModal(null);
        if (await osFs.exists(target)) return setModalError(`Đích đã tồn tại: ${name}`);
        await osFs.move(modal.entry.path, target);
      } else if (modal.kind === "delete") {
        assertInsideStudioHome(modal.entry.path);
        const isRootAppFolder =
          modal.entry.kind === "dir" && dirname(modal.entry.path) === CUSTOM_APPS_DIR;
        if (isRootAppFolder) {
          await uninstallApp(basename(modal.entry.path));
        } else {
          await osFs.remove(modal.entry.path, { recursive: true });
        }
        const prefix = `${modal.entry.path}/`;
        for (const tabPath of [...openTabs]) {
          if (tabPath === modal.entry.path || tabPath.startsWith(prefix)) {
            closeTab(tabPath);
          }
        }
      } else if (modal.kind === "new-app") {
        const tpl = PROJECT_TEMPLATES.find((t) => t.id === modal.templateId) ?? PROJECT_TEMPLATES[0];
        const cleanSlug = modal.slug
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .replace(/^-+|-+$/g, "");
        if (!cleanSlug || cleanSlug.length < 2) {
          return setModalError("Mã ứng dụng phải từ 2 ký tự trở lên.");
        }
        if (isBuiltInDefaultApp(cleanSlug) || (await osFs.exists(joinPath(CUSTOM_APPS_DIR, cleanSlug)))) {
          return setModalError(`Đã có ứng dụng ${cleanSlug}. Hãy chọn mã thư mục khác.`);
        }
        const manifestObj = buildProjectManifest({
          id: cleanSlug,
          name: modal.name.trim() || tpl.name,
          version: modal.version,
          engine: tpl.engine,
          entry: tpl.entry,
          description: tpl.description,
          fsPaths: tpl.fsPaths,
          netOrigins: modal.netOrigins
            .split(/[\s,]+/)
            .map((item) => item.trim())
            .filter(Boolean),
          multiInstance: tpl.multiInstance,
          supportsMobile: modal.supportsMobile,
          mode: tpl.mode, terminal: tpl.terminal,
          fileAssociations: tpl.fileAssociations,
          ui: tpl.ui,
        });
        const entryRel = manifestObj.entry;
        const entrySource = tpl.files[entryRel] ?? "";
        const extra: Record<string, string> = {};
        for (const [k, v] of Object.entries(tpl.files)) {
          if (k !== "manifest.json" && k !== entryRel) extra[k] = v;
        }
        const saved = await saveCustomApp(manifestObj, entrySource, extra);
        markStarterAppRemoved(saved.id, false);
        const appFolder = joinPath(CUSTOM_APPS_DIR, saved.id);
        setWorkspaceRoot(appFolder);
        setTerminalCwd(appFolder);
        await openFile(joinPath(appFolder, saved.entry));
        notifySystem("info", `Đã tạo ứng dụng ${saved.name} tại ~/Apps/${saved.id}`);
      }
      setModal(null);
      setError(null);
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      confirming.current = false;
    }
  }, [
    closeTab,
    modal,
    openFile,
    openTabs,
    setError,
    setModal,
    setTerminalCwd,
    setWorkspaceRoot,
  ]);

  const duplicateEntry = useCallback(
    async (entry: FsEntry) => {
      if (entry.kind !== "file" || !canWrite) return;
      if (!isInsideStudioHome(entry.path)) {
        setError(studioPathError(entry.path));
        return;
      }
      try {
        const dest = await uniqueCopyPath(dirname(entry.path), entry.name, (path) => osFs.exists(path));
        assertInsideStudioHome(dest);
        await osFs.copy(entry.path, dest);
        await openFile(dest);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [canWrite, openFile, setError],
  );

  return { modal, modalError, setModal, openFolderPicker, confirmModal, duplicateEntry };
}
