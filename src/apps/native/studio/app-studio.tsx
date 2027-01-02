"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CUSTOM_APPS_DIR, readProjectFiles, readProjectFilesWithDrafts, removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { isBuiltInDefaultApp } from "@/apps/registry";
import { notifySystem } from "@/components/notifications/notify";
import { osFs } from "@/lib/os-fs";
import { basename, dirname, joinPath } from "@/lib/path";
import { parseManifest } from "@/runtime/contracts/manifest";
import { closeAllAppWindows, openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useOpenWithStore } from "@/store/open-with-store";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import type { NativeAppProps } from "../index";
import { Dialog, Spinner } from "../ui";
import { deployProjectSchedules } from "./scheduler/deploy-service";
import { ExportLinkDialog } from "./scheduler/ExportLinkDialog";
import { RunScheduleDialog } from "./scheduler/RunScheduleDialog";
import { discoverScheduleProject } from "@/runtime/autolang/scheduler/manifest/discovery";
import { SchedulerHttpTransport } from "@/runtime/autolang/scheduler/transport/http-transport";
import type { JsonSchemaObject, ScheduleEntry, ScheduleTriggerConfig } from "@/runtime/autolang/scheduler/contracts/types";
import { StudioBottomPanel } from "./StudioBottomPanel";
import { StudioCommandPalette } from "./components/StudioCommandPalette";
import { StudioDialogs } from "./components/StudioDialogs";
import {
  StudioConflictDialog,
  StudioLocalHistoryDialog,
  StudioReferencesDialog,
  StudioRenameSymbolDialog,
} from "./components/StudioIdeDialogs";
import { StudioEditorTabs, type StudioRevealTarget } from "./StudioEditorTabs";
import { StudioExplorer } from "./StudioExplorer";
import { StudioHeader } from "./components/StudioHeader";
import { StudioGitPanel } from "./components/StudioGitPanel";
import type { AScriptSymbols } from "autolang-compiler";
import {
  findAutolangReferencesInWorker,
  getAutolangDefinitionInWorker,
  getAutolangRenameEditsInWorker,
  prepareAutolangRenameInWorker,
} from "./autolang-check-client";
import {
  applyNonOverlappingTextEdits,
  resolveVirtualProjectPath,
} from "./language-request-manager";
import { autolangRangeToUtf16Range, utf16OffsetToAutolangPosition } from "./source-range";
import { StudioOutline } from "./components/StudioOutline";
import { StudioLivePreview } from "./components/StudioLivePreview";
import { StudioSearchPanel } from "./StudioSearchPanel";
import { parseRuntimeErrorDiagnostic } from "./runtime-error-parser";
import {
  findAllReferences,
  findDefinition,
  getWordAtOffset,
  renameSymbolAcrossFiles,
  type ReferenceLocation,
} from "./autolang-language-service";
import { useBuildNotes } from "./hooks/use-build-notes";
import { resolveAppFolderForContext, useStudioCompiler, type ActiveAppContext } from "./hooks/use-studio-compiler";
import { useStudioFileBuffer, type ExternalFileConflict } from "./hooks/use-studio-file-buffer";
import { useStudioModals } from "./hooks/use-studio-modals";
import { useStudioPersistedState } from "./hooks/use-studio-persisted-state";
import { ensureProjectAgentDocs } from "./agent-docs-generator";
import { useWorkspaceSync } from "../terminal/use-workspace-sync";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import type { AgentLaunchRequest } from "../terminal/terminal";
import { recordFileSnapshot } from "./studio-local-history";
import { validateManifestText } from "./manifest-intelligence";
import { PROJECT_TEMPLATES, markStarterAppRemoved, type ProjectDiagnostic } from "./templates";
import { isInsideStudioHome } from "./studio-limits";
import { compactProjectFiles } from "./studio-build";
import {
  MAX_BUNDLE_JSON_BYTES,
  bundleToSavePayload,
  downloadProjectBundle,
  parseProjectBundle,
  serializeProjectBundle,
} from "./studio-project-bundle";

export function AppStudioApp({ instanceId, launchPath }: NativeAppProps) {
  const auth = useAuthStore();
  const userId = auth.user.id;
  const canWrite = auth.can("fs.write");
  const canDelete = auth.can("fs.delete");
  const activeId = useShellStore((state) => state.activeId);
  const lastRequest = useOpenWithStore((state) => state.lastRequest);
  const studioAutoSave = useSettingsStore((state) => state.studioAutoSave);
  const studioAutoSaveSeconds = useSettingsStore((state) => state.studioAutoSaveSeconds);
  const studioAutoCompile = useSettingsStore((state) => state.studioAutoCompile);

  const draftFilesRef = useRef<Record<string, string>>({});
  const savedFilesRef = useRef<Record<string, string>>({});
  const autoDeployTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoDeployFnRef = useRef<(savedPath: string) => void>(() => {});
  const [bufferRevision, setBufferRevision] = useState(0);
  const [revealTarget, setRevealTarget] = useState<StudioRevealTarget | null>(null);
  const [findCommand, setFindCommand] = useState<{ mode: "find" | "replace"; seq: number } | null>(null);
  const [searchFocusSeq, setSearchFocusSeq] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [building, setBuilding] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployVersion, setDeployVersion] = useState<number | null>(null);
  const [exportLinkState, setExportLinkState] = useState<{
    projectId: string;
    appDir: string;
    schedules: ScheduleEntry[];
    initialSchedule: string;
  } | "loading" | null>(null);
  const [runScheduleState, setRunScheduleState] = useState<{
    open: boolean;
    scriptName: string;
    inputSchema?: JsonSchemaObject;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ExternalFileConflict | null>(null);
  const [historyPath, setHistoryPath] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSaveRevision, setPreviewSaveRevision] = useState(0);
  const [agentLaunchRequest, setAgentLaunchRequest] = useState<AgentLaunchRequest | null>(null);
  const agentLaunchSeqRef = useRef(0);
  const syncPushRef = useRef<(path: string, content: string) => void>(() => {});
  const [referencesState, setReferencesState] = useState<{
    symbol: string;
    references: ReferenceLocation[];
  } | null>(null);
  const [outlineSymbols, setOutlineSymbols] = useState<AScriptSymbols | null>(null);
  const [editorCursorLine, setEditorCursorLine] = useState(1);
  const [renameState, setRenameState] = useState<{
    symbol: string;
    matchCount: number;
    files: Record<string, string>;
    semantic?: {
      entryFile: string;
      relFiles: Record<string, string>;
      relToFull: Record<string, string>;
      line: number;
      column: number;
    };
  } | null>(null);
  const handledLaunchRef = useRef<string | null>(null);
  const handledSeqRef = useRef(0);
  const revealSeqRef = useRef(0);
  const findCmdSeqRef = useRef(0);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const { buildNotes, appendOutput, clearOutput } = useBuildNotes();

  const {
    workspaceRoot,
    setWorkspaceRoot,
    terminalCwd,
    setTerminalCwd,
    openTabs,
    setOpenTabs,
    activeTab,
    setActiveTab,
    explorerOpen,
    setExplorerOpen,
    sidebarTab,
    setSidebarTab,
    panelOpen,
    setPanelOpen,
    bottomTab,
    setBottomTab,
  } = useStudioPersistedState({
    userId,
    draftFilesRef,
    savedFilesRef,
    setBufferRevision,
  });

  const { activeAppContext, diagnostics, lastCompileMetrics, runDiagnostics, scheduleCompileCheck, getProjectSnapshot } =
    useStudioCompiler({
      activeTab,
      workspaceRoot,
      studioAutoCompile,
      draftFilesRef,
    });

  const {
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
    resolveConflictKeepMine,
    resolveConflictReload,
  } = useStudioFileBuffer({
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
    onExternalConflict: (nextConflict) => {
      // Never swap the file under an open dialog; the other one is reported again later.
      setConflict((open) => (open && open.path !== nextConflict.path ? open : nextConflict));
    },
    onFileSaved: ({ path, content }) => {
      recordFileSnapshot(userId, path, content, "Lưu tệp");
      syncPushRef.current(path, content);
      autoDeployFnRef.current(path);
    },
  });

  const { modal, modalError, setModal, openFolderPicker, confirmModal, duplicateEntry } = useStudioModals({
    workspaceRoot,
    openTabs,
    canWrite,
    setWorkspaceRoot,
    setTerminalCwd,
    setError,
    openFile,
    closeTab,
  });

  const runningInstanceError = useShellStore((state) => {
    if (!activeAppContext) return null;
    for (let i = state.order.length - 1; i >= 0; i -= 1) {
      const inst = state.instances[state.order[i]];
      if (inst?.appId === activeAppContext.appId && inst.status === "error" && inst.error) {
        return inst.error;
      }
    }
    return null;
  });

  const activeAppEntry = activeAppContext
    ? (useShellStore.getState().apps[activeAppContext.appId]?.entry ?? null)
    : null;

  const activeProjectRoot = activeAppContext?.appDir ?? workspaceRoot;
  const canUseCloudTerminal = userId === TERMINAL_OWNER_ID;
  const canSyncProject = canUseCloudTerminal && activeProjectRoot.startsWith(CUSTOM_APPS_DIR + "/");
  const workspaceSync = useWorkspaceSync({
    enabled: canSyncProject,
    projectRoot: activeProjectRoot,
    userId,
    isDirty: (path) => dirtyFiles.has(path),
    onFilesPulled: (paths) => {
      void runDiagnostics();
      for (const path of paths) {
        if (draftFilesRef.current[path] !== undefined && !dirtyFiles.has(path)) {
          void osFs
            .readText(path)
            .then((text) => {
              draftFilesRef.current[path] = text;
              savedFilesRef.current[path] = text;
              setBufferRevision((v) => v + 1);
            })
            .catch(() => undefined);
        }
      }
    },
  });
  syncPushRef.current = (path, content) => {
    workspaceSync.schedulePush(path, content);
    setPreviewSaveRevision((v) => v + 1);
  };

  useEffect(() => {
    if (!activeAppContext) return;
    const prefix = `${activeAppContext.appDir}/`;
    return osFs.subscribe((change) => {
      if (change.path === activeAppContext.appDir || change.path.startsWith(prefix)) {
        setPreviewSaveRevision((v) => v + 1);
      }
    });
  }, [activeAppContext]);

  const launchAgyForProject = useCallback(
    async (contextPath?: string) => {
      const projectRoot = activeAppContext?.appDir ?? workspaceRoot;
      const saved = await saveAllFiles({ silent: true });
      if (!saved) {
        setError("Hãy giải quyết xung đột hoặc lưu tệp trước khi khởi chạy AGY.");
        return;
      }
      if (canWrite && activeAppContext) {
        const engine =
          useShellStore.getState().apps[activeAppContext.appId]?.engine === "quickjs"
            ? "quickjs"
            : "autolang";
        await ensureProjectAgentDocs(projectRoot, engine).catch(() => undefined);
      }
      if (!(await workspaceSync.prepareAgent())) {
        setError("Chưa đồng bộ được dự án với Cloud Terminal. Kiểm tra kết nối và xung đột trước khi chạy AGY.");
        return;
      }
      setTerminalCwd(projectRoot);
      setPanelOpen(true);
      setBottomTab("terminal");
      const relativeContext =
        contextPath && contextPath.startsWith(`${projectRoot}/`)
          ? contextPath.slice(projectRoot.length + 1)
          : undefined;
      agentLaunchSeqRef.current += 1;
      setAgentLaunchRequest({
        nonce: agentLaunchSeqRef.current,
        agentId: "agy",
        label: "AGY",
        projectRoot,
        cwd: projectRoot,
        command: "agy",
        contextFile: relativeContext,
      });
    },
    [activeAppContext, canWrite, saveAllFiles, setBottomTab, setPanelOpen, setTerminalCwd, workspaceRoot, workspaceSync],
  );

  const readLocalProjectFilesRelative = useCallback(async (): Promise<Record<string, string>> => {
    if (!activeAppContext) return {};
    const onDisk = await readProjectFiles(activeAppContext.appId);
    const merged: Record<string, string> = { ...onDisk };
    const prefix = `${activeAppContext.appDir}/`;
    for (const [fullPath, content] of Object.entries(draftFilesRef.current)) {
      if (fullPath.startsWith(prefix)) {
        merged[fullPath.slice(prefix.length)] = content;
      }
    }
    return merged;
  }, [activeAppContext]);

  const applyRemoteGitPull = useCallback(
    async (remoteFiles: Record<string, string>) => {
      if (!activeAppContext) return;
      for (const relPath of Object.keys(remoteFiles)) {
        const path = joinPath(activeAppContext.appDir, relPath);
        if (draftFilesRef.current[path] !== savedFilesRef.current[path]) {
          throw new Error("Hãy lưu bản nháp trước khi kéo từ Git: " + path);
        }
      }
      // Read everything first: a file that exists but cannot be read stops the pull
      // before anything is replaced without a history entry.
      const changes: Array<{ fullPath: string; content: string; previous: string | null }> = [];
      for (const [relPath, content] of Object.entries(remoteFiles)) {
        const fullPath = joinPath(activeAppContext.appDir, relPath);
        if (!isInsideStudioHome(fullPath)) continue;
        const previous =
          draftFilesRef.current[fullPath] ??
          ((await osFs.exists(fullPath)) ? await osFs.readText(fullPath) : null);
        if (previous !== content) changes.push({ fullPath, content, previous });
      }
      for (const { fullPath, content, previous } of changes) {
        if (previous) {
          recordFileSnapshot(userId, fullPath, previous, "Trước khi kéo từ Git");
        }
        await osFs.writeText(fullPath, content);
        if (draftFilesRef.current[fullPath] !== undefined) {
          draftFilesRef.current[fullPath] = content;
          savedFilesRef.current[fullPath] = content;
          setBufferRevision((v) => v + 1);
        }
      }
      void runDiagnostics();
    },
    [activeAppContext, runDiagnostics, userId],
  );

  // Stable, or the search panel would search the whole project again on every Studio render.
  const getDraftText = useCallback((path: string): string | undefined => draftFilesRef.current[path], []);
  const isFileOpen = useCallback((path: string) => draftFilesRef.current[path] !== undefined, []);
  const dirtyKey = useMemo(() => [...dirtyFiles].sort().join("\n"), [dirtyFiles]);

  const openFileAt = useCallback(
    async (filePath: string, line?: number, column?: number, length?: number) => {
      await openFile(filePath);
      if (line !== undefined) {
        setRevealTarget({ path: filePath, line, column, length, focus: true, seq: ++revealSeqRef.current });
      }
    },
    [openFile],
  );

  const openWorkspaceSearch = useCallback(() => {
    setExplorerOpen(true);
    setSidebarTab("search");
    setSearchFocusSeq((v) => v + 1);
  }, [setExplorerOpen, setSidebarTab]);

  const openDiagnosticLocation = useCallback(
    (issue: ProjectDiagnostic) => {
      const targetPath = issue.file.startsWith("/")
        ? issue.file
        : joinPath(activeAppContext?.appDir ?? workspaceRoot, issue.file);
      if (!isInsideStudioHome(targetPath)) {
        setError("Vị trí lỗi nằm ngoài thư mục ~");
        return;
      }
      void openFileAt(targetPath, issue.line, issue.column);
    },
    [activeAppContext, openFileAt, setError, workspaceRoot],
  );

  const checkProjectErrors = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const ctx = await resolveAppFolderForContext(activeTab, workspaceRoot);
      const issues = await runDiagnostics({ forceCompile: true });
      const runtimeIssues =
        runningInstanceError && ctx
          ? [
              parseRuntimeErrorDiagnostic(runningInstanceError, {
                appId: ctx.appId,
                appDir: ctx.appDir,
                appEntry: useShellStore.getState().apps[ctx.appId]?.entry ?? null,
              }),
            ]
          : [];
      const allIssues = [...issues, ...runtimeIssues];
      const errors = allIssues.filter((item) => item.severity === "error");
      const errorFiles = new Set(errors.map((item) => item.file));

      setPanelOpen(true);
      setBottomTab("problems");

      if (!ctx) {
        if (errors.length > 0) {
          setError(`Không đang ở trong dự án. Tệp hiện tại có ${errors.length} lỗi.`);
        } else {
          const message = "Không đang ở trong dự án (không tìm thấy manifest.json trong thư mục hiện tại).";
          setError(message);
          appendOutput(message);
        }
        return;
      }

      if (errors.length > 0) {
        setError(
          `Dự án ${ctx.appId}: phát hiện ${errors.length} lỗi trong ${errorFiles.size} tệp. Các tệp lỗi đã được đánh dấu đỏ.`,
        );
        appendOutput(`Kiểm tra lỗi ${ctx.appId}: ${errors.length} lỗi trong ${errorFiles.size} tệp.`);
        const firstErr = errors[0];
        if (firstErr) {
          openDiagnosticLocation(firstErr);
        }
      } else {
        const warns = allIssues.filter((item) => item.severity !== "error");
        appendOutput(
          warns.length > 0
            ? `Kiểm tra lỗi ${ctx.appId}: không có lỗi, có ${warns.length} cảnh báo.`
            : `Kiểm tra lỗi ${ctx.appId}: không phát hiện lỗi nào.`,
        );
      }
    } finally {
      setChecking(false);
    }
  }, [
    activeTab,
    appendOutput,
    openDiagnosticLocation,
    runDiagnostics,
    runningInstanceError,
    setBottomTab,
    setPanelOpen,
    workspaceRoot,
  ]);

  useEffect(() => {
    if (!launchPath || handledLaunchRef.current === launchPath) return;
    handledLaunchRef.current = launchPath;
    if (!isInsideStudioHome(launchPath)) {
      setError("Đường dẫn mở ban đầu nằm ngoài thư mục ~");
      return;
    }
    void osFs
      .stat(launchPath)
      .then((stat) => {
        if (!stat) return;
        if (stat.kind === "dir") {
          setWorkspaceRoot(launchPath);
          setTerminalCwd(launchPath);
        } else {
          setWorkspaceRoot(dirname(launchPath));
          setTerminalCwd(dirname(launchPath));
          void openFile(launchPath);
        }
      })
      .catch(() => undefined);
  }, [launchPath, openFile, setTerminalCwd, setWorkspaceRoot]);

  const setValidatedWorkspace = useCallback(
    (dir: string) => {
      if (!isInsideStudioHome(dir)) {
        setError("Thư mục làm việc phải nằm trong ~");
        return;
      }
      setWorkspaceRoot(dir);
      setTerminalCwd(dir);
    },
    [setError, setTerminalCwd, setWorkspaceRoot],
  );

  const exportProjectBundle = useCallback(async () => {
    if (!activeAppContext) {
      setError("Hãy mở một ứng dụng trong thư mục ~/Apps trước khi xuất gói dự án.");
      return;
    }
    try {
      const projectFiles = await readProjectFiles(activeAppContext.appId);
      const files: Record<string, string> = { ...projectFiles };
      const prefix = `${activeAppContext.appDir}/`;
      for (const [path, text] of Object.entries(draftFilesRef.current)) {
        if (path.startsWith(prefix)) files[path.slice(prefix.length)] = text;
      }
      const rawManifest = files["manifest.json"];
      if (!rawManifest) throw new Error("Dự án thiếu tệp manifest.json.");
      const manifest = parseManifest(JSON.parse(rawManifest), activeAppContext.appId);
      if (manifest.id !== activeAppContext.appId) {
        throw new Error(`Manifest id '${manifest.id}' không khớp thư mục ứng dụng '${activeAppContext.appId}'.`);
      }
      const result = serializeProjectBundle({ manifest, files });
      if (!result.ok) throw new Error(result.error);
      downloadProjectBundle(result.suggestedFileName, result.json);
      notifySystem("info", `Đã xuất dự án ${manifest.name} (${result.suggestedFileName})`);
      setError(null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      notifySystem("error", `Không xuất được gói dự án: ${message}`);
    }
  }, [activeAppContext, draftFilesRef, setError]);

  const importProjectFile = useCallback(
    async (file: File) => {
      if (!canWrite) {
        setError("Tài khoản hiện tại chỉ có quyền xem, không thể nhập gói dự án.");
        return;
      }
      try {
        if (file.size > MAX_BUNDLE_JSON_BYTES) {
          throw new Error("Tệp gói dự án quá lớn để nhập.");
        }
        const raw = await file.text();
        const parsed = parseProjectBundle(raw);
        if (!parsed.ok) throw new Error(parsed.error);
        const { manifest, source, extraFiles } = bundleToSavePayload(parsed.bundle);
        if (isBuiltInDefaultApp(manifest.id)) {
          throw new Error("Không thể nhập đè lên ứng dụng mặc định của hệ thống.");
        }
        const appDir = joinPath(CUSTOM_APPS_DIR, manifest.id);
        const existed = await osFs.exists(appDir);
        if (existed) {
          if (Object.keys(draftFilesRef.current).some(path =>
            path.startsWith(appDir + "/") && draftFilesRef.current[path] !== savedFilesRef.current[path])) {
            throw new Error("Hãy lưu bản nháp trước khi nhập lại dự án.");
          }
          if (Object.values(useShellStore.getState().windows).some(win => win.appId === manifest.id && win.dirty)) {
            throw new Error("Hãy lưu thay đổi trong ứng dụng đang chạy trước khi nhập lại dự án.");
          }
          closeAllAppWindows(manifest.id);
          await removeCustomApp(manifest.id);
          for (const tab of [...openTabs]) {
            if (tab === appDir || tab.startsWith(`${appDir}/`)) closeTab(tab);
          }
        }
        const saved = await saveCustomApp(manifest, source, extraFiles);
        markStarterAppRemoved(saved.id, false);
        const savedDir = joinPath(CUSTOM_APPS_DIR, saved.id);
        setWorkspaceRoot(savedDir);
        setTerminalCwd(savedDir);
        await openFile(joinPath(savedDir, saved.entry));
        setError(null);
        notifySystem("info", `Đã nhập dự án ${saved.name} (${saved.id}) từ ${file.name || "gói dự án"}`);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(message);
        notifySystem("error", `Không nhập được gói dự án: ${message}`);
      }
    },
    [canWrite, closeTab, openFile, openTabs, setError, setTerminalCwd, setWorkspaceRoot],
  );

  useEffect(() => {
    if (!lastRequest || lastRequest.appId !== "app-studio") return;
    if (lastRequest.seq <= handledSeqRef.current) return;
    if (lastRequest.targetInstanceId && lastRequest.targetInstanceId !== instanceId) return;
    handledSeqRef.current = lastRequest.seq;
    void openFile(lastRequest.path);
  }, [instanceId, lastRequest, openFile]);

  const cachedProjectFilesRef = useRef<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const syncProjectFiles = async () => {
      if (!activeAppContext) {
        cachedProjectFilesRef.current = {};
        return;
      }
      try {
        const projectFiles = await readProjectFiles(activeAppContext.appId);
        if (cancelled) return;
        const mapped: Record<string, string> = {};
        for (const [rel, text] of Object.entries(projectFiles)) {
          mapped[joinPath(activeAppContext.appDir, rel)] = text;
        }
        cachedProjectFilesRef.current = mapped;
      } catch {
        if (!cancelled) cachedProjectFilesRef.current = {};
      }
    };
    void syncProjectFiles();
    const unsubscribe = osFs.subscribe(() => {
      void syncProjectFiles();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeAppContext]);

  const getOpenProjectFiles = useCallback((): Record<string, string> => {
    return { ...cachedProjectFilesRef.current, ...draftFilesRef.current };
  }, []);

  const mergedDiagnostics: ProjectDiagnostic[] = useMemo(() => {
    const base: ProjectDiagnostic[] =
      runningInstanceError && activeAppContext
        ? [
            ...diagnostics,
            parseRuntimeErrorDiagnostic(runningInstanceError, {
              appId: activeAppContext.appId,
              appDir: activeAppContext.appDir,
              appEntry: activeAppEntry,
            }),
          ]
        : diagnostics;

    if (!activeTab || basename(activeTab) !== "manifest.json") {
      return base;
    }

    const text = draftFilesRef.current[activeTab];
    if (text === undefined) {
      return base;
    }

    const dirPrefix = `${activeAppContext ? activeAppContext.appDir : dirname(activeTab)}/`;
    const allFiles = getOpenProjectFiles();
    const projectFiles = Object.keys(allFiles)
      .filter((fullPath) => fullPath.startsWith(dirPrefix))
      .map((fullPath) => fullPath.slice(dirPrefix.length));

    const manifestIssues = validateManifestText(
      text,
      projectFiles.length > 0 ? projectFiles : undefined,
    ).map((issue) => ({
      ...issue,
      file: activeTab,
    }));

    const filtered = base.filter(
      (item) =>
        !(
          item.file === activeTab &&
          (item.id === "manifest-invalid" || item.id === "entry-missing")
        ),
    );
    return [...filtered, ...manifestIssues];
  }, [activeAppContext, activeAppEntry, activeTab, bufferRevision, diagnostics, getOpenProjectFiles, runningInstanceError]);

  const errorCount = mergedDiagnostics.filter((item) => item.severity === "error").length;
  const warningCount = mergedDiagnostics.filter((item) => item.severity !== "error").length;

  const readAllContextFiles = useCallback(async (): Promise<Record<string, string>> => {
    const merged: Record<string, string> = { ...draftFilesRef.current };
    if (activeAppContext) {
      try {
        const projectFiles = await readProjectFiles(activeAppContext.appId);
        for (const [rel, text] of Object.entries(projectFiles)) {
          const fullPath = joinPath(activeAppContext.appDir, rel);
          if (merged[fullPath] === undefined) {
            merged[fullPath] = text;
          }
        }
      } catch {
        /* fallback to open buffers */
      }
    }
    return merged;
  }, [activeAppContext]);

  const buildRelativeProjectMaps = useCallback(
    (files: Record<string, string>, activePath: string) => {
      const relFiles: Record<string, string> = {};
      const relToFull: Record<string, string> = {};
      const prefix = activeAppContext ? `${activeAppContext.appDir}/` : "";
      for (const [fullPath, content] of Object.entries(files)) {
        const normFull = fullPath.replace(/\\/g, "/");
        if (prefix && normFull.startsWith(prefix)) {
          const rel = normFull.slice(prefix.length).replace(/^\/+/, "");
          relFiles[rel] = content;
          relToFull[rel] = fullPath;
        } else {
          const rel = normFull.replace(/^\/+/, "");
          relFiles[rel] = content;
          relToFull[rel] = fullPath;
        }
      }
      const entryFile = resolveVirtualProjectPath(activePath, relFiles);
      return { entryFile, relFiles, relToFull };
    },
    [activeAppContext],
  );

  const handleGoToDefinition = useCallback(
    async (path: string, text: string, offset: number) => {
      const files = await readAllContextFiles();
      if (path.toLowerCase().endsWith(".atl")) {
        const { entryFile, relFiles, relToFull } = buildRelativeProjectMaps(files, path);
        const pos = utf16OffsetToAutolangPosition(text, offset);
        const loc = await getAutolangDefinitionInWorker({
          entryFile,
          files: relFiles,
          line: pos.line,
          column: pos.column,
        });
        if (loc && !loc.isBuiltin) {
          const targetRange = loc.selectionRange ?? loc.range;
          if (targetRange && targetRange.line > 0) {
            const normTarget = targetRange.file.replace(/\\/g, "/").replace(/^\/+/, "");
            const fullPath =
              relToFull[normTarget] ??
              (activeAppContext ? joinPath(activeAppContext.appDir, normTarget) : path);
            const targetText = files[fullPath] ?? text;
            const utf16 = autolangRangeToUtf16Range(targetText, {
              startLine: targetRange.line,
              startColumn: targetRange.col,
              endLine: targetRange.endLine,
              endColumn: targetRange.endCol,
            });
            await openFileAt(fullPath, utf16.line, utf16.column, Math.max(0, utf16.end - utf16.start));
            return;
          }
        }
        if (loc?.isBuiltin) {
          const msg = `"${loc.name}" là biểu tượng tích hợp sẵn (${loc.module || loc.kind}).`;
          appendOutput(msg);
          notifySystem("info", msg);
          return;
        }
      }
      const target = findDefinition(text, offset, files, path);
      if (!target) {
        const msg = "Không tìm thấy định nghĩa cho biểu tượng đang chọn.";
        appendOutput(msg);
        notifySystem("info", msg);
        return;
      }
      await openFileAt(target.path, target.line, target.column, target.length);
    },
    [activeAppContext, appendOutput, buildRelativeProjectMaps, openFileAt, readAllContextFiles],
  );

  const handleFindReferences = useCallback(
    async (path: string, text: string, offset: number) => {
      const token = getWordAtOffset(text, offset);
      if (!token) return;
      const files = await readAllContextFiles();
      if (path.toLowerCase().endsWith(".atl")) {
        const { entryFile, relFiles, relToFull } = buildRelativeProjectMaps(files, path);
        const pos = utf16OffsetToAutolangPosition(text, offset);
        const semRefs = await findAutolangReferencesInWorker({
          entryFile,
          files: relFiles,
          line: pos.line,
          column: pos.column,
          includeDeclaration: true,
        });
        if (semRefs.length > 0) {
          const references: ReferenceLocation[] = semRefs.map((ref) => {
            const normFile = ref.range.file.replace(/\\/g, "/").replace(/^\/+/, "");
            const fullPath =
              relToFull[normFile] ??
              (activeAppContext ? joinPath(activeAppContext.appDir, normFile) : path);
            const targetText = files[fullPath] ?? "";
            const utf16 = autolangRangeToUtf16Range(targetText, {
              startLine: ref.range.line,
              startColumn: ref.range.col,
              endLine: ref.range.endLine,
              endColumn: ref.range.endCol,
            });
            const lines = targetText.split("\n");
            return {
              path: fullPath,
              line: utf16.line,
              column: utf16.column,
              length: Math.max(0, utf16.end - utf16.start),
              lineText: lines[utf16.line - 1] ?? "",
            };
          });
          setReferencesState({ symbol: token.word, references });
          return;
        }
      }
      const references = findAllReferences(token.word, files);
      setReferencesState({ symbol: token.word, references });
    },
    [activeAppContext, buildRelativeProjectMaps, readAllContextFiles],
  );

  const handleRenameSymbol = useCallback(
    async (path: string, text: string, offset: number) => {
      if (!canWrite) {
        setError("Tài khoản hiện tại chỉ có quyền xem, không thể đổi tên biểu tượng.");
        return;
      }
      const token = getWordAtOffset(text, offset);
      if (!token || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(token.word)) return;
      const files = await readAllContextFiles();
      if (path.toLowerCase().endsWith(".atl")) {
        const { entryFile, relFiles, relToFull } = buildRelativeProjectMaps(files, path);
        const pos = utf16OffsetToAutolangPosition(text, offset);
        const prep = await prepareAutolangRenameInWorker({
          entryFile,
          files: relFiles,
          line: pos.line,
          column: pos.column,
        });
        if (prep.canRename) {
          const semRefs = await findAutolangReferencesInWorker({
            entryFile,
            files: relFiles,
            line: pos.line,
            column: pos.column,
            includeDeclaration: true,
          });
          setRenameState({
            symbol: prep.placeholder || token.word,
            matchCount: Math.max(1, semRefs.length),
            files,
            semantic: {
              entryFile,
              relFiles,
              relToFull,
              line: pos.line,
              column: pos.column,
            },
          });
          return;
        }
        if (prep.reason) {
          const msg = `Không thể đổi tên "${token.word}": ${prep.reason}`;
          appendOutput(msg);
          notifySystem("error", msg);
          return;
        }
      }
      const references = findAllReferences(token.word, files);
      if (references.length === 0) return;
      setRenameState({ symbol: token.word, matchCount: references.length, files });
    },
    [appendOutput, buildRelativeProjectMaps, canWrite, readAllContextFiles],
  );

  const confirmRenameSymbol = useCallback(
    async (newName: string) => {
      if (!renameState) return;
      const current = renameState;
      setRenameState(null);

      if (current.semantic) {
        const editRes = await getAutolangRenameEditsInWorker({
          entryFile: current.semantic.entryFile,
          files: current.semantic.relFiles,
          line: current.semantic.line,
          column: current.semantic.column,
          newName,
        });
        if (!editRes.ok || editRes.edits.length === 0) {
          const msg = editRes.reason || `Không thể đổi tên "${current.symbol}".`;
          appendOutput(msg);
          notifySystem("error", msg);
          return;
        }
        const editsByFile = new Map<string, Array<{ start: number; end: number; newText: string }>>();
        for (const edit of editRes.edits) {
          const normFile = edit.range.file.replace(/\\/g, "/").replace(/^\/+/, "");
          const fullPath =
            current.semantic.relToFull[normFile] ??
            (activeAppContext ? joinPath(activeAppContext.appDir, normFile) : normFile);
          const original = current.files[fullPath];
          if (original === undefined) {
            const msg = `Hủy đổi tên: không tìm thấy tệp đích ${normFile}.`;
            appendOutput(msg);
            notifySystem("error", msg);
            return;
          }
          const utf16 = autolangRangeToUtf16Range(original, {
            startLine: edit.range.line,
            startColumn: edit.range.col,
            endLine: edit.range.endLine,
            endColumn: edit.range.endCol,
          });
          const bucket = editsByFile.get(fullPath) ?? [];
          bucket.push({ start: utf16.start, end: utf16.end, newText: edit.newText });
          editsByFile.set(fullPath, bucket);
        }

        const preparedUpdates: Array<{ fullPath: string; nextContent: string }> = [];
        for (const [fullPath, edits] of editsByFile.entries()) {
          const applied = applyNonOverlappingTextEdits(current.files[fullPath], edits);
          if (!applied.ok) {
            const msg = `Hủy đổi tên để bảo toàn mã nguồn: ${applied.reason}`;
            appendOutput(msg);
            notifySystem("error", msg);
            return;
          }
          preparedUpdates.push({ fullPath, nextContent: applied.text });
        }

        for (const { fullPath, nextContent } of preparedUpdates) {
          if (draftFilesRef.current[fullPath] !== undefined) {
            recordFileSnapshot(userId, fullPath, draftFilesRef.current[fullPath], `Trước khi đổi tên ${current.symbol}`);
            replaceFileText(fullPath, nextContent);
          } else if (isInsideStudioHome(fullPath)) {
            recordFileSnapshot(
              userId,
              fullPath,
              await osFs.readText(fullPath).catch(() => ""),
              `Trước khi đổi tên ${current.symbol}`,
            );
            await osFs.writeText(fullPath, nextContent);
          }
        }
        const okMsg = `Đã đổi tên "${current.symbol}" thành "${newName}" (${editRes.edits.length} vị trí, ${preparedUpdates.length} tệp).`;
        appendOutput(okMsg);
        notifySystem("info", okMsg);
        void runDiagnostics();
        return;
      }

      const { updatedFiles, changeCount, reason } = renameSymbolAcrossFiles(
        current.symbol,
        newName,
        current.files,
      );
      if (changeCount === 0) {
        const msg = `Không thể đổi tên "${current.symbol}": ${reason}`;
        appendOutput(msg);
        notifySystem("error", msg);
        return;
      }
      for (const [filePath, nextContent] of Object.entries(updatedFiles)) {
        if (draftFilesRef.current[filePath] !== undefined) {
          recordFileSnapshot(userId, filePath, draftFilesRef.current[filePath], `Trước khi đổi tên ${current.symbol}`);
          replaceFileText(filePath, nextContent);
        } else if (isInsideStudioHome(filePath)) {
          recordFileSnapshot(userId, filePath, await osFs.readText(filePath).catch(() => ""), `Trước khi đổi tên ${current.symbol}`);
          await osFs.writeText(filePath, nextContent);
        }
      }
      const fallbackMsg = `Đã đổi tên "${current.symbol}" thành "${newName}" (${changeCount} vị trí).`;
      appendOutput(fallbackMsg);
      notifySystem("info", fallbackMsg);
      void runDiagnostics();
    },
    [activeAppContext, appendOutput, renameState, replaceFileText, runDiagnostics, userId],
  );

  const runCurrentApp = useCallback(async () => {
    if (!activeAppContext) return;
    setBusy(true);
    setError(null);
    try {
      const savedOk = await saveAllFiles({ skipDiagnostics: true });
      if (!savedOk) return;
      const raw = await osFs.readText(joinPath(activeAppContext.appDir, "manifest.json"));
      const manifest = parseManifest(JSON.parse(raw), activeAppContext.appId);
      useShellStore.getState().registerApp(manifest);

      const issues = await runDiagnostics({ forceCompile: true });

      if (issues.some((i) => i.severity === "error")) {
        setPanelOpen(true);
        setBottomTab("problems");
        const firstErr = issues.find((i) => i.severity === "error");
        if (firstErr) {
          openDiagnosticLocation(firstErr);
        }
        setError("Cấu hình hoặc mã nguồn còn lỗi — xem mục Vấn đề.");
        return;
      }

      if (Object.values(useShellStore.getState().windows).some(win => win.appId === manifest.id && win.dirty)) {
        setError("Hãy lưu thay đổi trong ứng dụng đang chạy trước khi khởi động lại.");
        return;
      }
      closeAllAppWindows(manifest.id);
      setPanelOpen(true);
      setBottomTab("output");
      appendOutput(`Đang chạy ${manifest.name} (${manifest.id})...`);
      await openApp(manifest.id, { newWindow: true });
    } catch (cause) {
      setPanelOpen(true);
      setBottomTab("problems");
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [
    activeAppContext,
    appendOutput,
    openDiagnosticLocation,
    runDiagnostics,
    saveAllFiles,
    setBottomTab,
    setPanelOpen,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (activeId !== instanceId || event.defaultPrevented) return;
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      // Studio is covered while a dialog is open; only stop the browser's own Ctrl+S and friends.
      if (event.target instanceof Element && event.target.closest("[aria-modal='true']")) {
        if (["s", "b", "j", "p"].includes(key)) event.preventDefault();
        return;
      }
      if (key === "s") {
        event.preventDefault();
        if (event.shiftKey) void saveAllFiles();
        else void saveFile();
      } else if (key === "b") {
        event.preventDefault();
        setExplorerOpen((v) => !v);
      } else if (key === "j" || event.key === "`") {
        event.preventDefault();
        setPanelOpen((v) => !v);
      } else if (key === "f" && event.shiftKey) {
        event.preventDefault();
        openWorkspaceSearch();
      } else if (key === "e" && event.shiftKey) {
        event.preventDefault();
        setExplorerOpen(true);
        setSidebarTab("explorer");
      } else if (key === "p") {
        event.preventDefault();
        setModal({ kind: event.shiftKey ? "command-palette" : "quick-open" });
      } else if (!modal && activeTab && (key === "f" || key === "h")) {
        event.preventDefault();
        setFindCommand({ mode: key === "h" ? "replace" : "find", seq: ++findCmdSeqRef.current });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeId,
    activeTab,
    instanceId,
    modal,
    openWorkspaceSearch,
    saveAllFiles,
    saveFile,
    setExplorerOpen,
    setModal,
    setPanelOpen,
    setSidebarTab,
  ]);

  const handleBuildProject = useCallback(async () => {
    if (!activeAppContext) {
      setError("Hãy mở một ứng dụng trong thư mục ~/Apps trước khi Build.");
      return;
    }
    setBuilding(true);
    setError(null);
    setPanelOpen(true);
    try {
      appendOutput(`Bắt đầu Build dự án ${activeAppContext.appId}...`);
      const issues = await runDiagnostics({ forceCompile: true });
      const errors = issues.filter((item) => item.severity === "error");
      if (errors.length > 0) {
        setBottomTab("problems");
        const msg = `Build thất bại: còn ${errors.length} lỗi cần sửa trước khi xuất bản cuối.`;
        setError(msg);
        appendOutput(msg);
        notifySystem("error", msg);
        return;
      }

      const files = await readProjectFilesWithDrafts(activeAppContext.appId, draftFilesRef.current);
      const discovery = discoverScheduleProject(files);
      if (discovery.schedules.length > 0) {
        appendOutput(`Đang chạy thử và triển khai ${discovery.schedules.length} tác vụ Schedule...`);
        const deployRes = await deployProjectSchedules({
          projectId: activeAppContext.appId,
          files,
        });
        if (!deployRes.ok) {
          const msg = `Build dừng lại, Schedule chưa chạy được: ${deployRes.error ?? "Không thể triển khai."}`;
          setError(msg);
          appendOutput(msg);
          for (const d of deployRes.diagnostics) {
            appendOutput(`[${d.severity}] ${d.code} ${d.file}:${d.line}:${d.column} — ${d.message}`);
          }
          notifySystem("error", msg);
          return;
        }
        setDeployVersion(deployRes.version ?? null);
        appendOutput(`Schedule chạy thử đạt, mọi tác vụ đã chuyển sang v${deployRes.version ?? "?"}.`);
      }

      const rawManifest = files["manifest.json"];
      if (!rawManifest) {
        throw new Error("Không tìm thấy manifest.json trong dự án.");
      }
      const manifest = parseManifest(JSON.parse(rawManifest), activeAppContext.appId);
      const compacted = compactProjectFiles(files);
      const bundled = serializeProjectBundle({ manifest, files: compacted.files });
      if (!bundled.ok) {
        throw new Error(bundled.error);
      }

      const fileName = `${activeAppContext.appId}.build.webos-project.json`;
      downloadProjectBundle(fileName, bundled.json);
      appendOutput(
        `Build hoàn tất: ${fileName} (${compacted.rawBytes} B → ${compacted.compactBytes} B, tiết kiệm ${compacted.savedBytes} B).`,
      );
      notifySystem(
        "info",
        `Build xong ${manifest.name} (tiết kiệm ${compacted.savedBytes} B).`,
      );
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      setError(msg);
      appendOutput(`Build thất bại: ${msg}`);
      notifySystem("error", `Build thất bại: ${msg}`);
    } finally {
      setBuilding(false);
    }
  }, [activeAppContext, appendOutput, runDiagnostics, setBottomTab, setPanelOpen]);

  const handleDeploySchedule = useCallback(async (options?: { silent?: boolean }) => {
    if (!activeAppContext) return;
    const silent = options?.silent === true;
    setDeploying(true);
    if (!silent) {
      setError(null);
      setPanelOpen(true);
    }
    try {
      const files = await readProjectFilesWithDrafts(activeAppContext.appId, draftFilesRef.current);
      const discovery = discoverScheduleProject(files);
      if (silent && discovery.schedules.length === 0) {
        return;
      }
      appendOutput(
        silent
          ? `Tự động đồng bộ Schedule cho ${activeAppContext.appId}...`
          : `Đang kiểm tra và triển khai Schedule cho ${activeAppContext.appId}...`,
      );
      const res = await deployProjectSchedules({
        projectId: activeAppContext.appId,
        files,
      });
      if (!res.ok) {
        if (!silent) {
          setError(res.error ?? "Triển khai Schedule thất bại.");
          setBottomTab("output");
        }
        appendOutput(`Đồng bộ Schedule thất bại: ${res.error ?? "Có lỗi cấu hình."}`);
        for (const d of res.diagnostics) {
          appendOutput(`[${d.severity}] ${d.code} ${d.file}:${d.line}:${d.column} — ${d.message}`);
        }
        return;
      }
      setDeployVersion(res.version ?? null);
      appendOutput(
        `Đã đồng bộ Schedule ${activeAppContext.appId} (v${res.version ?? "?"}, ${res.scheduleCount} lịch chạy).`,
      );
      if (!silent) {
        notifySystem("info", `Đã triển khai Schedule v${res.version ?? "?"}`);
        setBottomTab("schedule");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không thể triển khai Schedule.";
      if (!silent) {
        setError(msg);
      }
      appendOutput(`Đồng bộ Schedule thất bại: ${msg}`);
    } finally {
      setDeploying(false);
    }
  }, [activeAppContext, appendOutput, setPanelOpen, setBottomTab]);

  useEffect(() => {
    autoDeployFnRef.current = (savedPath: string) => {
      if (!activeAppContext) return;
      const normDir = activeAppContext.appDir.endsWith("/")
        ? activeAppContext.appDir
        : `${activeAppContext.appDir}/`;
      if (!savedPath.startsWith(normDir)) return;
      const rel = savedPath.slice(normDir.length).replace(/\\/g, "/");
      if (!rel.startsWith("schedule/") && !rel.startsWith("shared/")) return;
      if (autoDeployTimerRef.current) {
        clearTimeout(autoDeployTimerRef.current);
      }
      autoDeployTimerRef.current = setTimeout(() => {
        autoDeployTimerRef.current = null;
        void handleDeploySchedule({ silent: true });
      }, 1200);
    };
    return () => {
      if (autoDeployTimerRef.current) {
        clearTimeout(autoDeployTimerRef.current);
        autoDeployTimerRef.current = null;
      }
    };
  }, [activeAppContext, handleDeploySchedule]);

  /** The project's schedules, and the one being edited (else the first). */
  const readProjectSchedules = useCallback(async (context: ActiveAppContext) => {
    const files = await readProjectFilesWithDrafts(context.appId, draftFilesRef.current);
    const { schedules } = discoverScheduleProject(files);
    const prefix = `${context.appDir.replace(/\/$/, "")}/schedule/`;
    const activeName = activeTab?.startsWith(prefix)
      ? activeTab.slice(prefix.length).replace(/\.(atl|manifest\.json)$/i, "")
      : null;
    return { schedules, target: schedules.find((s) => s.name === activeName) ?? schedules[0] };
  }, [activeTab]);

  const handleOpenExportLink = useCallback(async () => {
    if (!activeAppContext) return;
    setError(null);
    // A project that is still only in the cloud takes a while to read the first time.
    setExportLinkState("loading");
    try {
      const { schedules, target } = await readProjectSchedules(activeAppContext);
      if (!target) {
        setExportLinkState(null);
        setError("Dự án chưa có tệp lịch chạy nào trong thư mục schedule/.");
        return;
      }
      const ready = {
        projectId: activeAppContext.appId,
        appDir: activeAppContext.appDir,
        schedules,
        initialSchedule: target.name,
      };
      // Closed while it was loading: leave it closed.
      setExportLinkState((current) => (current === "loading" ? ready : current));
    } catch (err) {
      setExportLinkState(null);
      setError(err instanceof Error ? err.message : "Không thể đọc danh sách lịch chạy.");
    }
  }, [activeAppContext, readProjectSchedules]);

  const handleOpenRunSchedule = useCallback(async () => {
    if (!activeAppContext) return;
    setError(null);
    try {
      const { target } = await readProjectSchedules(activeAppContext);
      if (!target) {
        setError("Dự án chưa có tệp lịch chạy nào trong thư mục schedule/.");
        return;
      }
      setRunScheduleState({
        open: true,
        scriptName: target.name,
        inputSchema: target.manifest?.input,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể đọc danh sách lịch chạy.");
    }
  }, [activeAppContext, readProjectSchedules]);

  const handleSubmitRunSchedule = useCallback(
    async (payload: {
      environment: "local" | "server";
      taskName: string;
      input: Record<string, unknown>;
      trigger: ScheduleTriggerConfig;
      autoDelete: boolean;
    }) => {
      if (!activeAppContext || !runScheduleState) return;
      setError(null);
      setPanelOpen(true);
      try {
        if (payload.environment === "server") {
          const transport = new SchedulerHttpTransport({ baseUrl: "/api/scheduler" });
          const res = await transport.execute({
            projectId: activeAppContext.appId,
            script: runScheduleState.scriptName,
            operation: "start",
            taskName: payload.taskName,
            input: payload.input,
            trigger: payload.trigger,
            autoDelete: payload.autoDelete,
          });
          appendOutput(
            `Đã gửi tác vụ ${runScheduleState.scriptName}/${res.taskName} (trạng thái: ${res.status}).`,
          );
          setBottomTab("schedule");
        } else {
          appendOutput(
            `Đã nhận yêu cầu chạy cục bộ ${runScheduleState.scriptName} (chuyển sang môi trường máy chủ để chạy Go executor).`,
          );
          setBottomTab("output");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Không thể chạy lịch chạy.";
        setError(msg);
        appendOutput(`Lỗi chạy lịch chạy: ${msg}`);
      }
    },
    [activeAppContext, runScheduleState, appendOutput, setPanelOpen, setBottomTab],
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[var(--os-surface-strong)]">
      <StudioHeader
        explorerOpen={explorerOpen}
        sidebarTab={sidebarTab}
        panelOpen={panelOpen}
        previewOpen={previewOpen}
        workspaceRoot={workspaceRoot}
        canWrite={canWrite}
        dirtyCount={dirtyFiles.size}
        errorCount={errorCount}
        warningCount={warningCount}
        checking={checking}
        activeAppContext={activeAppContext}
        busy={busy}
        building={building}
        deploying={deploying}
        deployVersion={deployVersion}
        onToggleExplorer={() => setExplorerOpen((v) => !v)}
        onToggleSearch={() => {
          if (explorerOpen && sidebarTab === "search") {
            setExplorerOpen(false);
          } else {
            openWorkspaceSearch();
          }
        }}
        onTogglePanel={() => setPanelOpen((v) => !v)}
        onTogglePreview={() => setPreviewOpen((v) => !v)}
        onOpenFolder={() => void openFolderPicker()}
        onQuickOpen={() => setModal({ kind: "quick-open" })}
        onOpenSettings={() => setModal({ kind: "settings" })}
        onOpenDocs={() => setModal({ kind: "docs" })}
        onNewApp={() =>
          setModal({
            kind: "new-app",
            templateId: PROJECT_TEMPLATES[0].id,
            slug: "my-app",
            name: "Ứng dụng mới",
            version: "1.0.0",
            netOrigins: "https://api.demo.local",
            supportsMobile: true,
          })
        }
        onSaveAll={() => void saveAllFiles()}
        onCheckErrors={() => void checkProjectErrors()}
        onBuild={() => void handleBuildProject()}
        onDeploySchedule={() => void handleDeploySchedule()}
        onRunSchedule={() => void handleOpenRunSchedule()}
        onExportLink={() => void handleOpenExportLink()}
        onRun={() => void runCurrentApp()}
        onExportProject={() => void exportProjectBundle()}
        onImportProject={() => importInputRef.current?.click()}
      />

      <input
        ref={importInputRef}
        type="file"
        accept=".json,.webos-project.json,application/json"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importProjectFile(file);
        }}
      />

      {error ? (
        <div className="border-b border-[#fb7185]/30 bg-[#fff1f2] px-3 py-1.5 text-[11px] text-[#9f1239]">
          {error}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 max-md:flex-col">
        {explorerOpen ? (
          <aside className="flex w-64 shrink-0 flex-col max-md:h-2/5 max-md:w-full max-md:border-b border-r border-[var(--os-line-soft)] bg-[var(--os-card-bg)]">
            <div
              role="tablist"
              aria-label="Thanh công cụ bên trái"
              className="grid shrink-0 grid-cols-4 border-b border-[var(--os-line-soft)] p-1 gap-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "explorer"}
                onClick={() => setSidebarTab("explorer")}
                className={`rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                  sidebarTab === "explorer"
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                }`}
              >
                Tệp
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "outline"}
                onClick={() => setSidebarTab("outline")}
                className={`rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                  sidebarTab === "outline"
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                }`}
              >
                Cấu trúc
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "search"}
                onClick={openWorkspaceSearch}
                className={`rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                  sidebarTab === "search"
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                }`}
              >
                Tìm
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "git"}
                onClick={() => setSidebarTab("git")}
                className={`rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                  sidebarTab === "git"
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                }`}
              >
                Git
              </button>
            </div>

            {sidebarTab === "explorer" ? (
              <StudioExplorer
                workspaceRoot={workspaceRoot}
                activeFile={activeTab}
                dirtyFiles={dirtyFiles}
                diagnostics={mergedDiagnostics}
                activeAppContext={activeAppContext}
                canWrite={canWrite}
                canDelete={canDelete}
                onChangeWorkspace={() => void openFolderPicker()}
                onSetWorkspace={(dirPath) => setValidatedWorkspace(dirPath)}
                onOpenFile={(path) => { void openFile(path); if (window.matchMedia("(max-width: 767px)").matches) setExplorerOpen(false); }}
                onNewFile={(parentDir, defaultName) => setModal({ kind: "new-file", parentDir, value: defaultName ?? "untitled.txt" })}
                onNewFolder={(parentDir) => setModal({ kind: "new-folder", parentDir, value: "new-folder" })}
                onNewSchedule={(targetDir) => setModal({ kind: "new-schedule", targetDir, value: "syncData" })}
                onRenameEntry={(entry) => setModal({ kind: "rename", entry, value: entry.name })}
                onDuplicateFile={(entry) => void duplicateEntry(entry)}
                onDeleteEntry={(entry) => setModal({ kind: "delete", entry })}
                onFormatFile={(path) => void formatFileOnDiskOrTab(path)}
                onOpenInTerminal={(dirPath) => {
                  if (!isInsideStudioHome(dirPath)) {
                    setError("Thư mục terminal phải nằm trong ~");
                    return;
                  }
                  setTerminalCwd(dirPath);
                  setPanelOpen(true);
                  setBottomTab("terminal");
                }}
                onOpenWithAgy={canSyncProject ? (targetPath) => void launchAgyForProject(targetPath) : undefined}
              />
            ) : sidebarTab === "outline" ? (
              <StudioOutline
                activeFile={activeTab}
                symbols={outlineSymbols}
                cursorLine={editorCursorLine}
                onJumpToRange={(line, column, length) => {
                  if (!activeTab) return;
                  void openFileAt(activeTab, line, column, length);
                }}
              />
            ) : sidebarTab === "search" ? (
              <StudioSearchPanel
                workspaceRoot={workspaceRoot}
                canWrite={canWrite}
                focusSeq={searchFocusSeq}
                draftKey={dirtyKey}
                getDraftText={getDraftText}
                isFileOpen={isFileOpen}
                onReplaceOpenFileText={replaceFileText}
                onOpenMatch={openFileAt}
              />
            ) : (
              <StudioGitPanel
                activeAppId={activeAppContext?.appId ?? null}
                canWrite={canWrite}
                readLocalProjectFiles={readLocalProjectFilesRelative}
                applyRemotePull={applyRemoteGitPull}
                appendOutput={appendOutput}
              />
            )}
          </aside>
        ) : null}

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <StudioEditorTabs
            openTabs={openTabs}
            activeTab={activeTab}
            dirtyFiles={dirtyFiles}
            getFileText={(path) => draftFilesRef.current[path] ?? ""}
            getSavedText={(path) => savedFilesRef.current[path] ?? ""}
            getProjectFiles={getOpenProjectFiles}
            canWrite={canWrite}
            bufferRevision={bufferRevision}
            autoSaveHint={studioAutoSave ? `Tự lưu ${studioAutoSaveSeconds}s` : "Tự lưu: Tắt"}
            diagnostics={mergedDiagnostics}
            revealTarget={revealTarget}
            findCommand={findCommand}
            onSelectTab={setActiveTab}
            onCloseTab={(path) => void saveAndCloseTab(path)}
            onSyncText={syncBufferText}
            onDirtyChange={handleDirtyChange}
            onReplaceText={replaceFileText}
            onJumpToIssue={openDiagnosticLocation}
            onGoToDefinition={(path, text, offset) => void handleGoToDefinition(path, text, offset)}
            onFindReferences={(path, text, offset) => void handleFindReferences(path, text, offset)}
            onRenameSymbol={(path, text, offset) => void handleRenameSymbol(path, text, offset)}
            onSymbolsChange={(_path, syms) => setOutlineSymbols(syms)}
            onCursorLineChange={setEditorCursorLine}
            onOpenHistory={(path) => setHistoryPath(path)}
            onSaveFile={() => void saveFile()}
            onNewFile={() => setModal({ kind: "new-file", parentDir: workspaceRoot, value: "untitled.txt" })}
          />

          <StudioBottomPanel
            open={panelOpen}
            tab={bottomTab}
            terminalCwd={terminalCwd}
            activeAppId={activeAppContext?.appId ?? null}
            activeAppDir={activeAppContext?.appDir ?? null}
            activeAppEntry={useShellStore.getState().apps[activeAppContext?.appId ?? ""]?.entry ?? null}
            hasActiveProject={Boolean(activeAppContext)}
            diagnostics={mergedDiagnostics}
            buildNotes={buildNotes}
            lastCompileMetrics={lastCompileMetrics}
            syncStatus={workspaceSync.status}
            agentLaunchRequest={agentLaunchRequest}
            onLaunchAgy={canSyncProject ? () => void launchAgyForProject() : undefined}
            onRetrySync={() => void workspaceSync.syncNow()}
            onToggleOpen={() => setPanelOpen((v) => !v)}
            onChangeTab={setBottomTab}
            onChangeTerminalCwd={setTerminalCwd}
            onOpenFile={(path) => void openFile(path)}
            onOpenDiagnostic={openDiagnosticLocation}
            onClearOutput={clearOutput}
          />
        </section>

        {previewOpen ? (
          <StudioLivePreview
            activeAppContext={activeAppContext}
            saveRevision={previewSaveRevision}
            getProjectFiles={getProjectSnapshot}
            appendOutput={appendOutput}
            onOpenLocation={(file, line) =>
              openDiagnosticLocation({ id: "preview-error", severity: "error", file, line, message: "" })
            }
            onClose={() => setPreviewOpen(false)}
          />
        ) : null}
      </div>

      {modal?.kind === "command-palette" ? (
        <StudioCommandPalette
          canWrite={canWrite}
          canRun={Boolean(activeAppContext)}
          autoSave={studioAutoSave}
          autoCompile={studioAutoCompile}
          onNewFile={() => setModal({ kind: "new-file", parentDir: workspaceRoot, value: "untitled.txt" })}
          onNewFolder={() => setModal({ kind: "new-folder", parentDir: workspaceRoot, value: "new-folder" })}
          onOpenFolder={() => void openFolderPicker()}
          onQuickOpen={() => setModal({ kind: "quick-open" })}
          onSearch={() => {
            setModal(null);
            openWorkspaceSearch();
          }}
          onCheckErrors={() => {
            setModal(null);
            void checkProjectErrors();
          }}
          onRun={() => {
            setModal(null);
            void runCurrentApp();
          }}
          onToggleAutoSave={() => {
            setModal(null);
            useSettingsStore.getState().setStudioAutoSave(!studioAutoSave);
          }}
          onToggleAutoCompile={() => {
            setModal(null);
            useSettingsStore.getState().setStudioAutoCompile(!studioAutoCompile);
          }}
          onOpenSettings={() => setModal({ kind: "settings" })}
          onOpenDocs={() => setModal({ kind: "docs" })}
          onNewApp={() =>
            setModal({
              kind: "new-app",
              templateId: PROJECT_TEMPLATES[0].id,
              slug: "my-app",
              name: "Ứng dụng mới",
              version: "1.0.0",
              netOrigins: "https://api.demo.local",
              supportsMobile: true,
            })
          }
          onSaveAll={() => {
            setModal(null);
            void saveAllFiles();
          }}
          onExportProject={() => {
            setModal(null);
            void exportProjectBundle();
          }}
          onImportProject={() => {
            setModal(null);
            importInputRef.current?.click();
          }}
          onClose={() => setModal(null)}
        />
      ) : null}

      <StudioDialogs
        modal={modal}
        modalError={modalError}
        workspaceRoot={workspaceRoot}
        openTabs={openTabs}
        onClose={() => setModal(null)}
        onConfirm={() => void confirmModal()}
        onOpenFolderPicker={(path) => void openFolderPicker(path)}
        onSetWorkspace={(dir) => setValidatedWorkspace(dir)}
        onSelectFile={(path) => {
          // Quick open: carry on typing in the file, not on the header button.
          void openFile(path).then(() => setRevealTarget({ path, focus: true, seq: ++revealSeqRef.current }));
        }}
        setModal={setModal}
      />

      {conflict ? (
        <StudioConflictDialog
          conflict={conflict}
          onKeepMine={() => {
            resolveConflictKeepMine(conflict.path, conflict.diskText);
            setConflict(null);
          }}
          onReload={() => {
            resolveConflictReload(conflict.path, conflict.diskText);
            setConflict(null);
          }}
          onClose={() => setConflict(null)}
        />
      ) : null}

      {historyPath ? (
        <StudioLocalHistoryDialog
          userId={userId}
          filePath={historyPath}
          currentText={draftFilesRef.current[historyPath] ?? ""}
          canWrite={canWrite}
          onRestore={(content) => {
            replaceFileText(historyPath, content);
            setHistoryPath(null);
            appendOutput(`Đã khôi phục phiên bản trước cho ${historyPath}`);
          }}
          onClose={() => setHistoryPath(null)}
        />
      ) : null}

      {referencesState ? (
        <StudioReferencesDialog
          symbol={referencesState.symbol}
          references={referencesState.references}
          onJump={(ref) => void openFileAt(ref.path, ref.line, ref.column, ref.length)}
          onClose={() => setReferencesState(null)}
        />
      ) : null}

      {renameState ? (
        <StudioRenameSymbolDialog
          symbol={renameState.symbol}
          matchCount={renameState.matchCount}
          onConfirm={(newName) => void confirmRenameSymbol(newName)}
          onClose={() => setRenameState(null)}
        />
      ) : null}

      {exportLinkState === "loading" ? (
        <Dialog title="API cho chương trình ngoài" width="max-w-xl" className="rounded-2xl" onClose={() => setExportLinkState(null)}>
          <Spinner label="Đang đọc lịch chạy của dự án" />
        </Dialog>
      ) : exportLinkState ? (
        <ExportLinkDialog
          projectId={exportLinkState.projectId}
          schedules={exportLinkState.schedules}
          initialSchedule={exportLinkState.initialSchedule}
          onClose={() => setExportLinkState(null)}
          onDeploy={() => handleDeploySchedule()}
          onOpenManifest={(schedule) => {
            setExportLinkState(null);
            void openFile(joinPath(exportLinkState.appDir, schedule.manifestPath ?? ""));
          }}
        />
      ) : null}

      {runScheduleState ? (
        <RunScheduleDialog
          open={runScheduleState.open}
          scriptName={runScheduleState.scriptName}
          inputSchema={runScheduleState.inputSchema}
          onClose={() => setRunScheduleState(null)}
          onSubmit={handleSubmitRunSchedule}
        />
      ) : null}
    </div>
  );
}
