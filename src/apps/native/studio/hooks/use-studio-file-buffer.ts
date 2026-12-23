import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { notifySystem } from "@/components/notifications/notify";
import { detectLanguage, formatCode } from "@/lib/code-formatter";
import { osFs } from "@/lib/os-fs";
import { basename, dirname, displayPath, extension } from "@/lib/path";
import { parseManifest } from "@/runtime/contracts/manifest";
import { hasUnsavedDraft, warnBeforeUnload } from "@/runtime/shell/unsaved-guard";
import { useShellStore } from "@/store/shell-store";
import type { ProjectDiagnostic } from "../templates";
import {
  assertInsideStudioHome,
  assertStudioFileReadable,
  assertStudioTextSize,
  isInsideStudioHome,
} from "../studio-limits";
import { cleanBuffersUnder, decideSave, moveOpenBuffers } from "../studio-state";

export interface ExternalFileConflict {
  path: string;
  baseText: string;
  draftText: string;
  diskText: string;
}

interface SaveOptions {
  silent?: boolean;
  skipDiagnostics?: boolean;
  /** Started by the timer, so it must not bring back a file deleted elsewhere. */
  autoSave?: boolean;
  /** Leaves an error reported by another file of the same batch on screen. */
  keepError?: boolean;
}

interface UseStudioFileBufferOptions {
  activeTab: string | null;
  canWrite: boolean;
  studioAutoSave: boolean;
  studioAutoSaveSeconds: number;
  draftFilesRef: MutableRefObject<Record<string, string>>;
  savedFilesRef: MutableRefObject<Record<string, string>>;
  setActiveTab: Dispatch<SetStateAction<string | null>>;
  setOpenTabs: Dispatch<SetStateAction<string[]>>;
  setBufferRevision: Dispatch<SetStateAction<number>>;
  setError: Dispatch<SetStateAction<string | null>>;
  appendOutput: (line: string) => void;
  runDiagnostics: (options?: { forceCompile?: boolean }) => Promise<ProjectDiagnostic[]>;
  scheduleCompileCheck: () => void;
  onExternalConflict?: (conflict: ExternalFileConflict) => void;
  onFileSaved?: (info: { path: string; content: string; previousContent: string | undefined }) => void;
}

/**
 * Owns open tab buffers, dirty tracking, save/autosave and formatting.
 * The refs are created by the caller so the compiler hook can read the same
 * in-memory buffers without re-rendering.
 */
export function useStudioFileBuffer({
  activeTab,
  canWrite,
  studioAutoSave,
  studioAutoSaveSeconds,
  draftFilesRef,
  savedFilesRef,
  setActiveTab,
  setOpenTabs,
  setBufferRevision,
  setError,
  appendOutput,
  runDiagnostics,
  scheduleCompileCheck,
  onExternalConflict,
  onFileSaved,
}: UseStudioFileBufferOptions) {
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(() => new Set());
  const dirtyFilesRef = useRef<Set<string>>(dirtyFiles);
  dirtyFilesRef.current = dirtyFiles;
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selfWriteCountRef = useRef<Map<string, number>>(new Map());
  const scheduleAutoSaveRef = useRef<() => void>(() => {});
  const onExternalConflictRef = useRef(onExternalConflict);
  onExternalConflictRef.current = onExternalConflict;
  const onFileSavedRef = useRef(onFileSaved);
  onFileSavedRef.current = onFileSaved;

  const openFile = useCallback(
    async (filePath: string) => {
      if (draftFilesRef.current[filePath] !== undefined) {
        if (!isInsideStudioHome(filePath)) {
          setError("Đường dẫn nằm ngoài thư mục ~");
          return;
        }
        setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
        setActiveTab(filePath);
        return;
      }
      try {
        await assertStudioFileReadable(filePath);
        const text = await osFs.readText(filePath);
        assertStudioTextSize(text);
        // A second open of the same file may have finished first and been edited since.
        if (draftFilesRef.current[filePath] === undefined) {
          draftFilesRef.current[filePath] = text;
          savedFilesRef.current[filePath] = text;
        }
        setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
        setActiveTab(filePath);
        setBufferRevision((v) => v + 1);
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [draftFilesRef, savedFilesRef, setActiveTab, setBufferRevision, setError, setOpenTabs],
  );

  const closeTab = useCallback(
    (path: string) => {
      delete draftFilesRef.current[path];
      delete savedFilesRef.current[path];
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      setOpenTabs((prev) => {
        const next = prev.filter((item) => item !== path);
        setActiveTab((curr) => {
          if (curr !== path) return curr;
          const oldIdx = prev.indexOf(path);
          return next[Math.min(oldIdx, next.length - 1)] ?? null;
        });
        return next;
      });
    },
    [draftFilesRef, savedFilesRef, setActiveTab, setOpenTabs],
  );

  const saveFile = useCallback(
    async (path = activeTab, options?: SaveOptions): Promise<boolean> => {
      if (!path) return false;
      if (!canWrite) {
        if (!options?.silent) {
          setError("Tài khoản hiện tại chỉ có quyền xem, không thể lưu tệp.");
        }
        return false;
      }
      const content = draftFilesRef.current[path] ?? "";
      const previousContent = savedFilesRef.current[path];
      try {
        assertInsideStudioHome(path);
        assertStudioTextSize(content);
        if (previousContent !== undefined) {
          const diskText = (await osFs.exists(path)) ? await osFs.readText(path) : null;
          const decision = decideSave({
            base: previousContent,
            draft: content,
            disk: diskText,
            autoSave: Boolean(options?.autoSave),
          });
          if (decision === "missing") {
            setError(`${basename(path)} đã bị xóa ở nơi khác. Nhấn Ctrl+S trong tab đó để tạo lại tệp từ bản nháp.`);
            return false;
          }
          if (decision === "conflict" && diskText !== null) {
            onExternalConflictRef.current?.({ path, baseText: previousContent, draftText: content, diskText });
            return false;
          }
          if (draftFilesRef.current[path] !== content) return false;
        }
        selfWriteCountRef.current.set(path, (selfWriteCountRef.current.get(path) ?? 0) + 1);
        try {
          await osFs.writeText(path, content);
        } finally {
          const remaining = (selfWriteCountRef.current.get(path) ?? 1) - 1;
          if (remaining <= 0) selfWriteCountRef.current.delete(path);
          else selfWriteCountRef.current.set(path, remaining);
        }
        savedFilesRef.current[path] = content;
        const stillSameDraft = draftFilesRef.current[path] === content;
        setDirtyFiles((prev) => {
          const next = new Set(prev);
          if (stillSameDraft) next.delete(path);
          else next.add(path);
          return next;
        });
        if (!stillSameDraft) {
          scheduleAutoSaveRef.current();
        }
        onFileSavedRef.current?.({ path, content, previousContent });
        const isManifest = basename(path) === "manifest.json";
        const isAutolang = extension(path) === "atl";
        if (isManifest) {
          try {
            const manifest = parseManifest(JSON.parse(content), basename(dirname(path)));
            useShellStore.getState().registerApp(manifest);
          } catch {
            /* errors reported in Problems panel */
          }
        }
        if (!options?.skipDiagnostics && (isManifest || isAutolang)) {
          void runDiagnostics();
        }
        if (!options?.silent) {
          appendOutput(`Đã lưu ${displayPath(path)}`);
        }
        if (!options?.keepError) setError(null);
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      }
    },
    [activeTab, appendOutput, canWrite, draftFilesRef, runDiagnostics, savedFilesRef, setError],
  );

  const saveAllFiles = useCallback(
    async (options?: SaveOptions): Promise<boolean> => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const dirtyList = [...dirtyFilesRef.current];
      let needsDiagnostics = false;
      let allSaved = true;
      for (const path of dirtyList) {
        const ok = await saveFile(path, { ...options, skipDiagnostics: true, keepError: true });
        // One file that cannot be saved must not hold back the others.
        if (!ok) {
          allSaved = false;
          continue;
        }
        if (basename(path) === "manifest.json" || extension(path) === "atl") {
          needsDiagnostics = true;
        }
      }
      if (needsDiagnostics && !options?.skipDiagnostics) {
        void runDiagnostics();
      }
      if (allSaved && dirtyList.length > 0) setError(null);
      return allSaved;
    },
    [runDiagnostics, saveFile, setError],
  );

  /** Closes a tab from the UI. Unsaved text is saved first; the tab stays open if that fails. */
  const saveAndCloseTab = useCallback(
    async (path: string): Promise<void> => {
      const draft = draftFilesRef.current[path];
      if (canWrite && draft !== undefined && draft !== savedFilesRef.current[path]) {
        const saved = await saveFile(path, { silent: true });
        // Typing may have continued while the save was in flight.
        if (!saved || draftFilesRef.current[path] !== savedFilesRef.current[path]) return;
      }
      closeTab(path);
    },
    [canWrite, closeTab, draftFilesRef, saveFile, savedFilesRef],
  );

  const scheduleAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (!studioAutoSave || !canWrite) return;
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (dirtyFilesRef.current.size > 0) {
        void saveAllFiles({ silent: true, autoSave: true });
      }
    }, studioAutoSaveSeconds * 1000);
  }, [canWrite, saveAllFiles, studioAutoSave, studioAutoSaveSeconds]);

  scheduleAutoSaveRef.current = scheduleAutoSave;

  const syncBufferText = useCallback(
    (path: string, nextText: string) => {
      draftFilesRef.current[path] = nextText;
      scheduleAutoSave();
      if (extension(path) === "atl" || basename(path) === "manifest.json") {
        scheduleCompileCheck();
      }
    },
    [draftFilesRef, scheduleAutoSave, scheduleCompileCheck],
  );

  const replaceFileText = useCallback(
    (path: string, nextText: string) => {
      draftFilesRef.current[path] = nextText;
      setBufferRevision((v) => v + 1);
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        if (nextText !== (savedFilesRef.current[path] ?? "")) next.add(path);
        else next.delete(path);
        return next;
      });
      scheduleAutoSave();
      if (basename(path) === "manifest.json" || extension(path) === "atl") {
        void runDiagnostics();
      }
    },
    [draftFilesRef, runDiagnostics, savedFilesRef, scheduleAutoSave, setBufferRevision],
  );

  const handleDirtyChange = useCallback((path: string, dirty: boolean) => {
    setDirtyFiles((prev) => {
      const next = new Set(prev);
      if (dirty) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);

  const formatFileOnDiskOrTab = useCallback(
    async (path: string) => {
      if (!canWrite) return;
      try {
        assertInsideStudioHome(path);
        const raw =
          draftFilesRef.current[path] !== undefined ? draftFilesRef.current[path] : await osFs.readText(path);
        if (draftFilesRef.current[path] === undefined) {
          await assertStudioFileReadable(path);
        }
        const formatted = formatCode(raw, detectLanguage(path));
        assertStudioTextSize(formatted);
        if (draftFilesRef.current[path] !== undefined) {
          replaceFileText(path, formatted);
        } else {
          await osFs.writeText(path, formatted);
          appendOutput(`Đã định dạng ${displayPath(path)}`);
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [appendOutput, canWrite, draftFilesRef, replaceFileText, setError],
  );

  const resolveConflictKeepMine = useCallback(
    (path: string, diskText: string) => {
      savedFilesRef.current[path] = diskText;
      const draftText = draftFilesRef.current[path] ?? "";
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        if (draftText !== diskText) next.add(path);
        else next.delete(path);
        return next;
      });
      appendOutput(`Giữ bản nháp cục bộ cho ${displayPath(path)}`);
      if (draftText !== diskText) scheduleAutoSave();
    },
    [appendOutput, draftFilesRef, savedFilesRef, scheduleAutoSave],
  );

  const resolveConflictReload = useCallback(
    (path: string, diskText: string) => {
      draftFilesRef.current[path] = diskText;
      savedFilesRef.current[path] = diskText;
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      setBufferRevision((v) => v + 1);
      appendOutput(`Đã nạp lại phiên bản bên ngoài của ${displayPath(path)}`);
      if (basename(path) === "manifest.json" || extension(path) === "atl") {
        void runDiagnostics();
      }
    },
    [appendOutput, draftFilesRef, runDiagnostics, savedFilesRef, setBufferRevision],
  );

  useEffect(() => {
    if (!studioAutoSave && autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, [studioAutoSave]);

  // Closing the window saves drafts below, but a page reload never runs that cleanup.
  useEffect(
    () => warnBeforeUnload(() => canWrite && hasUnsavedDraft(draftFilesRef.current, savedFilesRef.current)),
    [canWrite, draftFilesRef, savedFilesRef],
  );

  useEffect(
    () => () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      if (canWrite) {
        for (const path of dirtyFilesRef.current) {
          const content = draftFilesRef.current[path];
          if (content === undefined) continue;
          if (!isInsideStudioHome(path)) continue;
          try {
            assertStudioTextSize(content);
          } catch (cause) {
            notifySystem(
              "error",
              `Không thể tự lưu ${basename(path)} khi đóng: ${cause instanceof Error ? cause.message : String(cause)}`,
            );
            continue;
          }
          const base = savedFilesRef.current[path];
          const owner = osFs.getUserScope();
          void osFs.readText(path).catch(() => undefined).then(async disk => {
            if (owner !== osFs.getUserScope() || disk === content) return;
            if (disk !== base) {
              const backup = "/home/Documents/" + basename(path) + "." + crypto.randomUUID() + ".draft.txt";
              await osFs.writeText(backup, content);
              notifySystem("info", "Tệp đã thay đổi bên ngoài. Bản nháp được lưu tại " + displayPath(backup));
              return;
            }
            await osFs.writeText(path, content);
          }).catch((cause) => {
            notifySystem(
              "error",
              `Lỗi lưu ${basename(path)} khi đóng App Studio: ${cause instanceof Error ? cause.message : String(cause)}`,
            );
          });
        }
      }
    },
    [canWrite, draftFilesRef, savedFilesRef],
  );

  useEffect(() => {
    const refresh = (path: string) => {
      if (draftFilesRef.current[path] === undefined) return;
      if ((selfWriteCountRef.current.get(path) ?? 0) > 0) return;
      void osFs
        .readText(path)
        .then((diskText) => {
          const currentDraft = draftFilesRef.current[path];
          const currentBase = savedFilesRef.current[path];
          if (currentDraft === undefined) return;
          if (diskText === currentDraft) {
            savedFilesRef.current[path] = diskText;
            setDirtyFiles((prev) => {
              if (!prev.has(path)) return prev;
              const next = new Set(prev);
              next.delete(path);
              return next;
            });
            return;
          }
          if (currentDraft === currentBase) {
            draftFilesRef.current[path] = diskText;
            savedFilesRef.current[path] = diskText;
            setBufferRevision((v) => v + 1);
            return;
          }
          if (diskText !== currentBase) {
            onExternalConflictRef.current?.({
              path,
              baseText: currentBase ?? "",
              draftText: currentDraft,
              diskText,
            });
          }
        })
        .catch(() => undefined);
    };
    const refreshAll = () => Object.keys(draftFilesRef.current).forEach(refresh);
    const followMove = (from: string, to: string) => {
      const moved = moveOpenBuffers(draftFilesRef.current, savedFilesRef.current, from, to);
      if (moved.size === 0) return;
      const rename = (path: string) => moved.get(path) ?? path;
      // Autosave may run before the next render, so the ref cannot wait for it.
      dirtyFilesRef.current = new Set([...dirtyFilesRef.current].map(rename));
      setDirtyFiles((prev) => new Set([...prev].map(rename)));
      setOpenTabs((prev) => prev.map(rename));
      setActiveTab((curr) => (curr === null ? curr : rename(curr)));
      setBufferRevision((v) => v + 1);
    };
    // Deleted elsewhere: nothing to lose in a saved tab. One with unsaved text stays open.
    const closeRemoved = async (removed: string) => {
      for (const path of cleanBuffersUnder(draftFilesRef.current, savedFilesRef.current, removed)) {
        if (await osFs.exists(path)) continue;
        if (draftFilesRef.current[path] === savedFilesRef.current[path]) closeTab(path);
      }
    };
    const unsub = osFs.subscribe((change) => {
      if (change.movedTo !== undefined) followMove(change.path, change.movedTo);
      else if (change.path === "/home") refreshAll();
      else if (change.kind === "remove") void closeRemoved(change.path).catch(() => undefined);
      else refresh(change.path);
    });
    window.addEventListener("focus", refreshAll);
    return () => {
      window.removeEventListener("focus", refreshAll);
      unsub();
    };
  }, [closeTab, draftFilesRef, savedFilesRef, setActiveTab, setBufferRevision, setOpenTabs]);

  return {
    dirtyFiles,
    openFile,
    closeTab,
    saveAndCloseTab,
    saveFile,
    saveAllFiles,
    syncBufferText,
    replaceFileText,
    handleDirtyChange,
    formatFileOnDiskOrTab,
    scheduleAutoSave,
    resolveConflictKeepMine,
    resolveConflictReload,
  };
}
