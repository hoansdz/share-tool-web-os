"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  PanelLeft,
  Columns2,
  Braces,
  FilePlus,
  FileText,
  FolderOpen,
  Minus,
  Play,
  Plus,
  Replace,
  Save,
  Search,
  WrapText,
  X,
} from "lucide-react";
import { CodeSurface, type CodeSurfaceHandle } from "@/components/editor/CodeSurface";
import { toEditorText } from "@/components/editor/line-endings";
import { MarkdownNode } from "@/components/editor/MarkdownNode";
import { SystemFilePicker } from "./SystemFilePicker";
import { EditorExplorer } from "./EditorExplorer";
import { detectLanguage, SUPPORTED_LANGUAGES, type CodeLanguage } from "@/lib/code-formatter";
import { osFs } from "@/lib/os-fs";
import { basename, extension, isInside } from "@/lib/path";
import { cn } from "@/lib/cn";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { useOpenWithStore } from "@/store/open-with-store";
import { useHandledIntent } from "@/store/intent-store";
import styles from "./workspace-tools.module.css";
import type { NativeAppProps } from "./index";
import { IntentEditor } from "./intent-editor";
import { ToolButton, Toolbar } from "./ui";

import {
  activeAfterClose,
  closeAction,
  displayCode,
  editorView,
  findTextMatches,
  followMove,
  reconcileTab,
  recoverTabs,
  type EditorTab as Tab,
} from "./editor-model";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { AppDataStorage } from "@/runtime/worker/host/AppDataStorage";

interface EditorSession {
  tabs: Tab[];
  active: number;
}

const sessionByInstance = new Map<string, EditorSession>();
const handledLaunchByInstance = new Set<string>();
let untitledCounter = 0;

function getSession(instanceId: string): EditorSession {
  const existing = sessionByInstance.get(instanceId);
  if (existing) return existing;
  const fresh: EditorSession = { tabs: [], active: 0 };
  sessionByInstance.set(instanceId, fresh);
  // Drop stale tab caches from closed windows.
  const openWindows = useShellStore.getState().windows;
  for (const id of sessionByInstance.keys()) {
    if (id !== instanceId && !openWindows[id]) {
      sessionByInstance.delete(id);
      handledLaunchByInstance.delete(id);
    }
  }
  return fresh;
}

const LANGUAGES: Record<string, string> = {
  atl: "Autolang",
  js: "JavaScript",
  mjs: "JavaScript",
  ts: "TypeScript",
  tsx: "TypeScript React",
  jsx: "JavaScript React",
  json: "JSON",
  css: "CSS",
  html: "HTML",
  md: "Markdown",
  py: "Python",
  sh: "Shell",
  sql: "SQL",
  rs: "Rust",
  go: "Go",
  yaml: "YAML",
  yml: "YAML",
};

function languageOf(path: string): string {
  return LANGUAGES[extension(path)] ?? "Plain text";
}

function countLines(text: string): number {
  let count = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

interface TabSummary {
  path: string;
  dirty: boolean;
}

const EditorTabsBar = memo(function EditorTabsBar({
  tabs,
  active,
  onSelect,
  onClose,
  onNew,
}: {
  tabs: readonly TabSummary[];
  active: number;
  onSelect(index: number): void;
  onClose(index: number): void;
  onNew(): void;
}) {
  return (
    <div className="os-scroll flex min-h-0 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-1.5 pt-1">
      {tabs.map((tab, index) => (
        <div
          key={`${tab.path}-${index}`}
          className={cn(
            "group flex h-9 max-w-52 shrink-0 items-center gap-2 rounded-t-lg border border-b-0 px-2.5 text-xs",
            index === active
              ? "border-[var(--os-line)] bg-[var(--os-surface-strong)] font-medium text-[var(--os-fg)] shadow-[inset_0_2px_var(--os-accent)]"
              : "border-transparent text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]",
          )}
        >
          <button
            type="button"
            className="flex h-full min-w-0 items-center gap-1.5"
            aria-pressed={index === active}
            onClick={() => onSelect(index)}
            title={tab.path}
          >
            <FileText className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{tab.path.split("/").pop()}</span>
            {tab.dirty ? <span className="size-1.5 shrink-0 rounded-full bg-[#d97706]" aria-label="Chưa lưu" /> : null}
          </button>
          <button
            type="button"
            aria-label={`Đóng ${tab.path}`}
            className="grid size-6 shrink-0 place-items-center rounded hover:bg-[var(--os-line)]"
            onClick={() => onClose(index)}
          >
            <X className="size-2.5" aria-hidden />
          </button>
        </div>
      ))}
      <button
        type="button"
        aria-label="Tệp mới"
        onClick={onNew}
        className="mb-1 grid size-7 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
      >
        <Plus className="size-3" aria-hidden />
      </button>
    </div>
  );
});

export function EditorApp(props: NativeAppProps) {
  const intent = useHandledIntent(props.instanceId);
  if (intent) return <IntentEditor instanceId={props.instanceId} intent={intent} />;
  return <StandardEditorApp {...props} />;
}

function StandardEditorApp({ instanceId, launchPath }: NativeAppProps) {
  const initialSession = getSession(instanceId);
  const [tabs, setTabs] = useState<Tab[]>(initialSession.tabs);
  const [active, setActive] = useState(initialSession.active);
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [wrap, setWrap] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState(false);
  const [saveAsDialog, setSaveAsDialog] = useState(false);
  /** Path of the tab whose closing waits for an answer about its unsaved text. */
  const [closing, setClosing] = useState<string | null>(null);
  const [explorer, setExplorer] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, col: 1, lineCount: 1 });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const surfaceRef = useRef<CodeSurfaceHandle>(null);
  const tabsRef = useRef<Tab[]>(initialSession.tabs);
  const activeRef = useRef(initialSession.active);
  const fontSize = useSettingsStore((state) => state.editorFontSize);
  const setFontSize = useSettingsStore((state) => state.setEditorFontSize);
  const lastRequest = useOpenWithStore((state) => state.lastRequest);
  const activeId = useShellStore((state) => state.activeId);
  const handledRequest = useRef(0);

  const current = tabs[active] ?? null;
  const language = current?.language ?? detectLanguage(current?.path ?? "");
  const view = editorView(current);
  const source = current?.text ?? "";
  const preview = useMemo(() => view === "source" ? source : displayCode(source, language), [source, language, view]);
  const [previous, setPrevious] = useState<Tab[]>([]);
  const userId = useAuthStore(state => state.user.id);
  useEffect(() => {
    if (launchPath || initialSession.tabs.length || !useAuthStore.getState().can("fs.read")) return;
    let live = true;
    const storage = new AppDataStorage({ userId: sanitizeUserScopeId(userId), appId: "notepad-pro" });
    void storage.init().then(async () => {
      if (!live || !storage.exists("npp_tabs.json")) return;
      const restored = await recoverTabs(storage.readText("npp_tabs.json"), path => osFs.readText(path));
      if (live) setPrevious(restored);
    }).catch(() => { if (live) setError("Không đọc được phiên Notepad++ cũ."); });
    return () => { live = false; };
  }, [userId, launchPath, initialSession.tabs.length]);
  const canWrite = useAuthStore((state) => state.can("fs.write"));
  const customAppMatch = current?.path.match(/^\/home\/Apps\/([^/]+)\//);
  const customAppId = customAppMatch?.[1] ?? null;

  const commitTabs = useCallback(
    (update: (current: Tab[]) => Tab[], focus?: number) => {
      const next = update(tabsRef.current);
      const nextActive =
        focus === undefined
          ? Math.max(0, Math.min(activeRef.current, next.length - 1))
          : Math.max(0, Math.min(focus, next.length - 1));
      tabsRef.current = next;
      activeRef.current = nextActive;
      sessionByInstance.set(instanceId, { tabs: next, active: nextActive });
      setTabs(next);
      setActive(nextActive);
    },
    [instanceId],
  );

  const updateTab = (patch: Partial<Tab>) => {
    commitTabs(list => list.map((tab,i) => i === active ? { ...tab, ...patch } : tab));
  };
  const changeView = (mode: Tab["view"]) => {
    if (mode === "formatted" && current && language === "json") {
      try {
        JSON.parse(current.text);
        setError(null);
      } catch (cause) {
        setError(`Lỗi cú pháp JSON: ${cause instanceof Error ? cause.message : String(cause)}`);
        return;
      }
    }
    if (mode === "formatted") setFindOpen(false);
    updateTab({ view: mode });
  };

  const openPath = useCallback(
    async (path: string) => {
      const currentTabs = tabsRef.current;
      const index = currentTabs.findIndex((tab) => tab.path === path);
      if (index >= 0) {
        activeRef.current = index;
        sessionByInstance.set(instanceId, { tabs: currentTabs, active: index });
        setActive(index);
        return true;
      }
      try {
        const text = await osFs.readText(path);
        commitTabs((latest) => {
          const existing = latest.findIndex((tab) => tab.path === path);
          if (existing >= 0) return latest;
          return [...latest, { path, text, saved: text }];
        }, tabsRef.current.length);
        setError(null);
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      }
    },
    [commitTabs, instanceId],
  );

  useEffect(() => {
    if (!launchPath || handledLaunchByInstance.has(instanceId)) return;
    handledLaunchByInstance.add(instanceId);
    void openPath(launchPath);
  }, [instanceId, launchPath, openPath]);

  useEffect(() => {
    if (!lastRequest || lastRequest.appId !== "editor") return;
    if (lastRequest.seq <= handledRequest.current) return;
    if (lastRequest.targetInstanceId && lastRequest.targetInstanceId !== instanceId) return;
    if (!lastRequest.targetInstanceId && activeId !== instanceId) return;
    handledRequest.current = lastRequest.seq;
    void openPath(lastRequest.path);
  }, [activeId, instanceId, lastRequest, openPath]);

  useEffect(() => {
    const label = current?.path ? `Editor — ${basename(current.path)}` : "Editor";
    useShellStore.getState().setWindowMeta(instanceId, { title: label });
  }, [current?.path, instanceId]);

  const currentDirty = Boolean(current && current.text !== current.saved);
  useEffect(() => {
    useShellStore.getState().setWindowMeta(instanceId, { dirty: currentDirty });
  }, [currentDirty, instanceId]);

  useEffect(() => {
    // Saves, moves, deletes and cloud pulls can all change a file under an open tab.
    // Folder-level events carry only the folder, so check every tab inside it.
    const unsubscribe = osFs.subscribe((change) => {
      if (change.movedTo) {
        const followed = followMove(tabsRef.current, change.path, change.movedTo);
        if (followed !== tabsRef.current) commitTabs(() => followed);
      }
      const affected = tabsRef.current.filter((tab) => !tab.fresh && isInside(tab.path, change.path));
      for (const { path } of affected) {
        void osFs
          .exists(path)
          .then((exists) => (exists ? osFs.readText(path) : null))
          .then((disk) => {
            const shown = tabsRef.current[activeRef.current];
            const next = tabsRef.current.map((tab) => (tab.path === path ? reconcileTab(tab, disk) : tab));
            if (next.every((tab, index) => tab === tabsRef.current[index])) return;
            commitTabs(() => next);
            if (next[activeRef.current]?.text !== shown?.text) setSurfaceVersion((v) => v + 1);
          })
          .catch(() => undefined);
      }
    });
    return unsubscribe;
  }, [commitTabs]);

  const reloadFromDisk = useCallback(async () => {
    const path = tabsRef.current[activeRef.current]?.path;
    if (!path) return;
    try {
      const text = await osFs.readText(path);
      commitTabs((latest) =>
        latest.map((tab) => (tab.path === path ? { ...tab, text, saved: text, disk: undefined } : tab)),
      );
      setSurfaceVersion((v) => v + 1);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [commitTabs]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2400);
    return () => clearTimeout(timer);
  }, [notice]);

  const syncLiveText = useCallback((text: string) => {
    commitTabs(list => list.map((tab,i) => i === activeRef.current ? { ...tab, text } : tab));
  }, [commitTabs]);

  const applyExternalText = useCallback(
    (text: string) => {
      const index = activeRef.current;
      const tab = tabsRef.current[index];
      if (!tab) return;
      commitTabs((currentTabs) => {
        const next = [...currentTabs];
        next[index] = { ...tab, text };
        return next;
      });
      setSurfaceVersion((v) => v + 1);
    },
    [commitTabs],
  );

  const save = useCallback(
    async (tabIndex = activeRef.current, path?: string, overwrite = false): Promise<boolean> => {
      const tab = tabsRef.current[tabIndex];
      if (!tab) return false;
      const originalPath = tab.path;
      const target = path ?? originalPath;
      if (!canWrite || tabsRef.current.some((other,i) => i !== tabIndex && other.path === target)) {
        setError("Không thể ghi vào tệp đang mở ở tab khác hoặc không có quyền ghi.");
        return false;
      }
      const snapshotText = tab.text;
      try {
        if (tab.fresh && !path && await osFs.exists(target)) {
          setError("Tên tệp đã tồn tại. Dùng Lưu thành để chọn tên khác.");
          return false;
        }
        if (tab.disk === "changed" && !path && !overwrite) {
          setError("Tệp đã bị thay đổi ở nơi khác. Chọn Tải lại, Ghi đè hoặc Lưu thành.");
          return false;
        }
        await osFs.writeText(target, snapshotText);
        commitTabs((latest) => {
          let index = latest.indexOf(tab);
          if (index < 0) index = latest.findIndex((item) => item.path === originalPath);
          if (index < 0) return latest;
          const next = [...latest];
          next[index] = { ...next[index], path: target, saved: snapshotText, fresh: false, disk: undefined };
          return next;
        });
        setNotice(`Đã lưu ${target}`);
        setError(null);
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      }
    },
    [commitTabs, canWrite],
  );

  const newTab = useCallback(() => {
    untitledCounter += 1;
    while (tabsRef.current.some(tab => tab.path === `/home/Documents/untitled-${untitledCounter}.txt`)) untitledCounter++;
    const path = `/home/Documents/untitled-${untitledCounter}.txt`;
    commitTabs((latest) => [...latest, { path, text: "", saved: "", fresh: true }], tabsRef.current.length);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [commitTabs]);

  const removeTab = useCallback(
    (path: string) => {
      const index = tabsRef.current.findIndex((item) => item.path === path);
      if (index < 0) return;
      commitTabs((latest) => latest.filter((_, i) => i !== index), activeAfterClose(activeRef.current, index));
      setClosing(null);
      setError(null);
    },
    [commitTabs],
  );

  const closeTab = useCallback(
    (index: number, overwrite = false) => {
      const tab = tabsRef.current[index];
      if (!tab) return;
      const ask = () => {
        const at = tabsRef.current.findIndex((item) => item.path === tab.path);
        if (at < 0) return;
        commitTabs((latest) => latest, at);
        setClosing(tab.path);
      };
      const action = overwrite ? "save" : closeAction(tab, canWrite);
      if (action === "ask") {
        ask();
        return;
      }
      if (action === "save") {
        void save(index, undefined, overwrite).then((ok) => {
          if (!ok) {
            ask();
            return;
          }
          const currentList = tabsRef.current;
          const stillOpen = currentList.some((item) => item === tab || item.path === tab.path);
          if (!stillOpen) return;
          const latest = currentList[currentList.indexOf(tab)] ?? currentList.find((item) => item.path === tab.path);
          if (latest && latest.text !== latest.saved) {
            setError("Tệp đã thay đổi trong lúc lưu — chưa đóng tab.");
            return;
          }
          removeTab(tab.path);
        });
        return;
      }
      removeTab(tab.path);
    },
    [commitTabs, removeTab, save, canWrite],
  );

  const closingTab = closing === null ? undefined : tabs.find((tab) => tab.path === closing);
  const askClose = Boolean(closingTab && closingTab.text !== closingTab.saved);
  // Saved, reloaded, moved or closed in the meantime: nothing left to ask.
  if (closing !== null && !askClose) setClosing(null);

  const findMatches = useMemo(() => {
    if (!findOpen || !current) return [];
    return findTextMatches(toEditorText(current.text), find);
  }, [current, find, findOpen]);

  const jumpTo = (position: number, length: number) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(position, position + length);
    const before = toEditorText(tabsRef.current[activeRef.current]?.text ?? "").slice(0, position);
    const line = countLines(before) - 1;
    const lineHeight = fontSize * 1.55;
    textarea.scrollTop = Math.max(0, line * lineHeight - textarea.clientHeight / 2);
  };

  const findNext = (direction: 1 | -1) => {
    if (findMatches.length === 0) return;
    const caretIndex = textareaRef.current?.selectionStart ?? 0;
    const next =
      direction === 1
        ? findMatches.find((position) => position > caretIndex) ?? findMatches[0]
        : [...findMatches].reverse().find((position) => position < caretIndex) ?? findMatches[findMatches.length - 1];
    jumpTo(next, find.length);
  };

  const replaceOne = () => {
    const tab = tabsRef.current[activeRef.current];
    if (!tab || findMatches.length === 0) return;
    const start = textareaRef.current?.selectionStart ?? 0;
    const match = findMatches.find((position) => position === start);
    if (match === undefined) {
      findNext(1);
      return;
    }
    surfaceRef.current?.replaceRange(match, match + find.length, replace);
  };

  const replaceAll = () => {
    const tab = tabsRef.current[activeRef.current];
    if (!tab || !find) return;
    const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const text = tab.text.replace(new RegExp(escaped, "gi"), () => replace);
    applyExternalText(text);
    setNotice(`Đã thay ${findMatches.length} lần`);
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (activeId !== instanceId || openDialog || saveAsDialog) return;
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        if (!canWrite) return;
        if (current && (event.shiftKey || current.fresh)) setSaveAsDialog(true);
        else void save();
      } else if (key === "f" || key === "h") {
        event.preventDefault();
        if (view === "formatted") changeView("source");
        setFindOpen(true);
      } else if (key === "n") {
        event.preventDefault();
        newTab();
      } else if (key === "o") {
        event.preventDefault();
        setOpenDialog(true);
      } else if (key === "w" && tabsRef.current.length > 0) {
        event.preventDefault();
        closeTab(activeRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeId, instanceId, view, current, canWrite, closeTab, newTab, openDialog, save, saveAsDialog]);

  const tabSummaries: TabSummary[] = tabs.map((tab) => ({
    path: tab.path,
    dirty: tab.text !== tab.saved,
  }));

  const selectTab = useCallback(
    (index: number) => {
      activeRef.current = index;
      sessionByInstance.set(instanceId, { tabs: tabsRef.current, active: index });
      setActive(index);
      setSurfaceVersion((v) => v + 1);
    },
    [instanceId],
  );

  return (
    <div className={cn(styles.workspace, "relative flex h-full min-h-0 flex-col bg-[var(--os-surface-strong)]")}>
      <Toolbar className={styles.editorTools}>
        <ToolButton title="Thư mục và tìm nội dung" active={explorer} onClick={() => setExplorer(!explorer)}><PanelLeft size={16}/></ToolButton>
        <ToolButton title="Tệp mới (Ctrl+N)" onClick={newTab}>
          <FilePlus className="size-3.5" aria-hidden />
        </ToolButton>
        <ToolButton title="Mở tệp (Ctrl+O)" onClick={() => setOpenDialog(true)}>
          <FolderOpen className="size-3.5" aria-hidden /> Mở
        </ToolButton>
        <ToolButton title="Lưu (Ctrl+S)" tone="primary" disabled={!current || !canWrite} onClick={() => current?.fresh ? setSaveAsDialog(true) : void save()}>
          <Save className="size-3.5" aria-hidden /> Lưu
        </ToolButton>
        <ToolButton
          title="Lưu thành..."
          disabled={!current || !canWrite}
          onClick={() => {
            setSaveAsDialog(true);
          }}
        >
          <FileText className="size-3.5" aria-hidden /> Lưu thành
        </ToolButton>
        <ToolButton disabled={!canWrite || !tabs.some(tab => tab.text !== tab.saved)} onClick={() => {
          void (async () => {
            for (const tab of tabs) {
              if (tab.text === tab.saved) continue;
              const index = tabsRef.current.findIndex(item => item.path === tab.path);
              if (index >= 0 && !(await save(index))) break;
            }
          })();
        }}>Lưu hết</ToolButton>
        <span className="mx-1 h-5 w-px bg-[var(--os-line)]"/>
        <ToolButton title="Bật hoặc tắt chế độ xem định dạng" active={view==="formatted"} disabled={!current}
          onClick={() => changeView(view === "formatted" ? "source" : "formatted")}>
          <Braces size={15}/> {view === "formatted" ? "Xem gốc" : "Định dạng"}
        </ToolButton>
        <ToolButton title="Chia đôi bản gốc và bản định dạng" active={view==="split"} disabled={!current}
          onClick={() => changeView(view === "split" ? "source" : "split")}><Columns2 size={15}/> Chia đôi</ToolButton>
        {customAppId ? (
          <ToolButton
            title={`Chạy ứng dụng ${customAppId}`}
            onClick={() => {
              // Nothing to save: run right away, so people without write access can run it too.
              if (current && !current.fresh && current.text === current.saved) void openApp(customAppId);
              else void save().then(ok => { if (ok) void openApp(customAppId); });
            }}
          >
            <Play className="size-3.5" aria-hidden /> Chạy app
          </ToolButton>
        ) : null}
        <span className="mx-1 h-4 w-px bg-[var(--os-line)]" aria-hidden />
        <ToolButton title="Tìm / thay thế (Ctrl+F)" active={findOpen} onClick={() => { if (view === "formatted") changeView("source"); setFindOpen(!findOpen); }}>
          <Search className="size-3.5" aria-hidden />
        </ToolButton>
        <ToolButton title="Ngắt dòng" active={wrap} onClick={() => setWrap((value) => !value)}>
          <WrapText className="size-3.5" aria-hidden />
        </ToolButton>
        <ToolButton title="Giảm cỡ chữ" onClick={() => setFontSize(fontSize - 1)}>
          <Minus className="size-3" aria-hidden />
        </ToolButton>
        <span className="min-w-5 text-center font-mono text-[10px] text-[var(--os-muted)]">{fontSize}</span>
        <ToolButton title="Tăng cỡ chữ" onClick={() => setFontSize(fontSize + 1)}>
          <Plus className="size-3" aria-hidden />
        </ToolButton>
      </Toolbar>

      <EditorTabsBar tabs={tabSummaries} active={active} onSelect={selectTab} onClose={(index) => closeTab(index)} onNew={newTab} />

      {findOpen && view !== "formatted" ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1.5 text-[11px]">
          <input
            value={find}
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") findNext(event.shiftKey ? -1 : 1);
              else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setFindOpen(false);
                textareaRef.current?.focus();
              }
            }}
            placeholder="Tìm..."
            aria-label="Tìm kiếm"
            className="os-field min-w-0 flex-1 basis-32 rounded-md px-2 py-1 font-mono"
          />
          <input
            value={replace}
            onChange={(event) => setReplace(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setFindOpen(false);
                textareaRef.current?.focus();
              }
            }}
            placeholder="Thay bằng..."
            aria-label="Thay bằng"
            className="os-field min-w-0 flex-1 basis-32 rounded-md px-2 py-1 font-mono"
          />
          <ToolButton onClick={() => findNext(1)}>Tìm tiếp</ToolButton>
          <ToolButton onClick={replaceOne} disabled={!canWrite || findMatches.length === 0}>
            Thay
          </ToolButton>
          <ToolButton onClick={replaceAll} disabled={!canWrite || findMatches.length === 0}>
            <Replace className="size-3" aria-hidden /> Tất cả
          </ToolButton>
          <span className="text-[10px] text-[var(--os-muted)]">{findMatches.length} kết quả</span>
          <button
            type="button"
            aria-label="Đóng tìm kiếm"
            onClick={() => setFindOpen(false)}
            className="ml-auto grid size-5 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="shrink-0 border-b border-[#dc2626]/20 bg-[#fef2f2] px-3 py-1.5 text-[13px] text-[#b91c1c]" role="alert">
          {error}
        </div>
      ) : null}

      {askClose && closingTab ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-[13px] text-amber-900" role="alert">
          <span className="min-w-0 flex-1 basis-48">
            <b>{basename(closingTab.path)}</b> còn thay đổi chưa lưu
            {closingTab.disk === "changed"
              ? ", và tệp đã bị thay đổi ở nơi khác."
              : closingTab.disk === "removed"
                ? ", và tệp đã bị xoá hoặc đổi tên."
                : "."}
          </span>
          {closingTab.disk ? (
            <ToolButton
              tone="primary"
              disabled={!canWrite}
              onClick={() => closeTab(tabsRef.current.findIndex((tab) => tab.path === closingTab.path), true)}
            >
              {closingTab.disk === "changed" ? "Ghi đè và đóng" : "Tạo lại và đóng"}
            </ToolButton>
          ) : (
            <ToolButton
              tone="primary"
              disabled={!canWrite}
              onClick={() => {
                const idx = tabsRef.current.findIndex((tab) => tab.path === closingTab.path);
                if (idx < 0) return;
                if (closingTab.fresh) {
                  selectTab(idx);
                  setSaveAsDialog(true);
                  return;
                }
                closeTab(idx, true);
              }}
            >
              Lưu và đóng
            </ToolButton>
          )}
          <ToolButton
            disabled={!canWrite}
            onClick={() => {
              selectTab(tabsRef.current.findIndex((tab) => tab.path === closingTab.path));
              setSaveAsDialog(true);
            }}
          >
            Lưu thành
          </ToolButton>
          <ToolButton tone="danger" onClick={() => removeTab(closingTab.path)}>Đóng, bỏ thay đổi</ToolButton>
          <ToolButton onClick={() => { setClosing(null); setError(null); }}>Huỷ</ToolButton>
        </div>
      ) : null}

      {current?.disk && !(askClose && closingTab === current) ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-[13px] text-amber-900" role="status">
          <span className="min-w-0 flex-1">
            {current.disk === "removed"
              ? "Tệp này đã bị xoá hoặc đổi tên. Bấm Lưu để tạo lại ở vị trí cũ."
              : "Tệp đã bị thay đổi ở nơi khác trong khi bạn đang sửa."}
          </span>
          {current.disk === "changed" ? (
            <>
              <ToolButton onClick={() => void reloadFromDisk()}>Tải lại</ToolButton>
              <ToolButton disabled={!canWrite} onClick={() => void save(active, undefined, true)}>Ghi đè</ToolButton>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
      {explorer && <EditorExplorer open={openPath} close={() => setExplorer(false)}/>}
      {current ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col @min-[580px]/workspace:flex-row">
            {view !== "formatted" && (
              <CodeSurface inputRef={textareaRef} surfaceRef={surfaceRef}
                bufferKey={`${current.path}:${surfaceVersion}`} initialText={current.text} language={language}
                className="min-w-0" readOnly={!canWrite} wrap={wrap} fontSize={fontSize}
                ariaLabel="Nội dung gốc" onChangeText={syncLiveText} onCursorChange={setCursor}
                onFormatShortcut={() => changeView("formatted")} />
            )}
            {view !== "source" && (
              <section aria-label="Bản định dạng" className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-[var(--os-line)] bg-[var(--os-field-bg)]">
                <div className="flex items-center gap-3 border-b border-[var(--os-line-soft)] px-3 py-1 text-[11px] text-[var(--os-muted)]">
                  {language === "md" ? "Markdown" : "Bản định dạng"} · Chỉ đọc
                  <button className="ml-auto font-medium text-[var(--os-accent)]" onClick={() => changeView("source")}>Sửa bản gốc</button>
                </div>
                {language === "md" ? <article className="os-scroll mx-auto w-full max-w-3xl flex-1 overflow-auto p-5 leading-relaxed" style={{ fontSize }}>
                  <MarkdownNode value={source} outline/>
                </article> : <CodeSurface bufferKey={current.path+":preview"} initialText={preview} language={language}
                  fontSize={fontSize} wrap={wrap} readOnly ariaLabel="Xem định dạng" onChangeText={() => {}}/>}
              </section>
            )}
          </div>
          <footer className="flex shrink-0 items-center gap-3 border-t border-[var(--os-line)] bg-[var(--os-card-bg)] px-2 py-1 text-[11px] text-[var(--os-muted)]">
            <span title={current.path} className="min-w-0 flex-1 truncate">{current.path.replace(/^\/home/, "~")}</span>
            <span role="status" className="inline-flex min-w-0 items-center gap-1 text-[#0f9d63]">
              {notice ? <><Check className="size-3 shrink-0" aria-hidden /> <span className="truncate">{notice}</span></> : null}
            </span>
            {current.text !== current.saved && <span className="text-amber-600">Chưa lưu</span>}
            {view !== "formatted" && <span>Dòng {cursor.line}, cột {cursor.col}</span>}
            <span>{source.length} ký tự</span>
            <select aria-label="Ngôn ngữ" className="max-w-28 bg-transparent py-1" value={current.language ?? ""}
              onChange={e => updateTab({language: (e.target.value || undefined) as CodeLanguage | undefined})}>
              <option value="">{languageOf(current.path)} (tự động)</option>
              {SUPPORTED_LANGUAGES.map(lang => <option key={lang.id} value={lang.id}>{lang.label}</option>)}
            </select>
          </footer>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-[var(--os-card-bg)] text-center">
          <FileText className="size-12 text-[var(--os-accent)]" aria-hidden />
          <p className="text-base font-semibold text-[var(--os-fg)]">Chưa có tệp nào mở</p>
          {previous.length > 0 && <ToolButton onClick={() => {
            commitTabs(() => previous, 0);
            setPrevious([]);
          }}>Khôi phục {previous.length} tab Notepad++</ToolButton>}
          <p className="max-w-xs text-[11px] text-[var(--os-muted)]">
            Ctrl+O để mở tệp từ thư mục cá nhân, hoặc Ctrl+N để tạo tệp mới.
          </p>
          <div className="mt-1 flex gap-1.5">
            <ToolButton onClick={() => setOpenDialog(true)}>Mở tệp</ToolButton>
            <ToolButton tone="primary" onClick={newTab}>
              Tệp mới
            </ToolButton>
          </div>
        </div>
      )}

      </div>
      {(openDialog || saveAsDialog) && <SystemFilePicker saving={saveAsDialog} initialPath={current?.path}
        close={() => { setOpenDialog(false); setSaveAsDialog(false); }}
        onPick={saveAsDialog ? path => save(active, path) : openPath}/>}
    </div>
  );
}
