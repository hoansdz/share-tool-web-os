import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { osFs } from "@/lib/os-fs";
import { HOME } from "@/lib/path";
import type { BottomTab } from "../StudioBottomPanel";
import { loadStudioState, movedPath, saveStudioState, type StudioSidebarTab } from "../studio-state";
import { isInsideStudioHome, MAX_STUDIO_FILE_BYTES } from "../studio-limits";

interface UseStudioPersistedStateOptions {
  userId: string;
  draftFilesRef: MutableRefObject<Record<string, string>>;
  savedFilesRef: MutableRefObject<Record<string, string>>;
  setBufferRevision: Dispatch<SetStateAction<number>>;
}

/**
 * Owns the parts of Studio state that survive a reload (workspace, tabs,
 * panel layout) and rehydrates the buffers for tabs that still exist on disk.
 */
export function useStudioPersistedState({
  userId,
  draftFilesRef,
  savedFilesRef,
  setBufferRevision,
}: UseStudioPersistedStateOptions) {
  const [initialSaved] = useState(() => loadStudioState(userId));
  const [workspaceRoot, setWorkspaceRoot] = useState(initialSaved.workspaceRoot);
  const [terminalCwd, setTerminalCwd] = useState(initialSaved.terminalCwd);
  const [openTabs, setOpenTabs] = useState<string[]>(initialSaved.openTabs);
  const [activeTab, setActiveTab] = useState<string | null>(initialSaved.activeTab);
  const [explorerOpen, setExplorerOpen] = useState(initialSaved.explorerOpen);
  const [sidebarTab, setSidebarTab] = useState<StudioSidebarTab>(initialSaved.sidebarTab ?? "explorer");
  const [panelOpen, setPanelOpen] = useState(initialSaved.panelOpen);
  const [bottomTab, setBottomTab] = useState<BottomTab>(initialSaved.bottomTab);
  const hydratedTabsRef = useRef(false);

  useEffect(() => {
    saveStudioState(userId, {
      workspaceRoot,
      terminalCwd,
      openTabs,
      activeTab,
      explorerOpen,
      sidebarTab,
      panelOpen,
      bottomTab,
    });
  }, [
    activeTab,
    bottomTab,
    explorerOpen,
    openTabs,
    panelOpen,
    sidebarTab,
    terminalCwd,
    userId,
    workspaceRoot,
  ]);

  useEffect(() => {
    if (hydratedTabsRef.current) return;
    hydratedTabsRef.current = true;

    let cancelled = false;
    void (async () => {
      try {
        if (
          initialSaved.workspaceRoot !== HOME &&
          (!isInsideStudioHome(initialSaved.workspaceRoot) || !(await osFs.exists(initialSaved.workspaceRoot)))
        ) {
          if (!cancelled) setWorkspaceRoot(HOME);
        }
        if (
          initialSaved.terminalCwd !== HOME &&
          (!isInsideStudioHome(initialSaved.terminalCwd) || !(await osFs.exists(initialSaved.terminalCwd)))
        ) {
          if (!cancelled) setTerminalCwd(HOME);
        }
        if (initialSaved.openTabs.length === 0) return;

        const validTabs: string[] = [];
        for (const path of initialSaved.openTabs) {
          if (!isInsideStudioHome(path)) continue;
          try {
            const stat = await osFs.stat(path);
            if (!stat || stat.kind !== "file" || stat.size > MAX_STUDIO_FILE_BYTES) continue;
            const text = await osFs.readText(path);
            if (draftFilesRef.current[path] === undefined) {
              draftFilesRef.current[path] = text;
              savedFilesRef.current[path] = text;
            }
            validTabs.push(path);
          } catch {
            /* skip files removed while Studio was closed */
          }
        }
        if (cancelled) return;
        setOpenTabs((prev) => [
          ...new Set([...validTabs, ...prev.filter((p) => draftFilesRef.current[p] !== undefined)]),
        ]);
        setActiveTab((curr) => {
          if (curr && isInsideStudioHome(curr) && (validTabs.includes(curr) || draftFilesRef.current[curr] !== undefined)) {
            return curr;
          }
          return validTabs[0] ?? null;
        });
        setBufferRevision((v) => v + 1);
      } catch {
        if (!cancelled) {
          setWorkspaceRoot(HOME);
          setTerminalCwd(HOME);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [draftFilesRef, initialSaved, savedFilesRef, setBufferRevision]);

  // Renaming the open folder, or one above it, must not leave Studio in a folder that is gone.
  useEffect(
    () =>
      osFs.subscribe(({ path: from, movedTo }) => {
        if (movedTo === undefined || !isInsideStudioHome(movedTo)) return;
        setWorkspaceRoot((dir) => movedPath(dir, from, movedTo));
        setTerminalCwd((dir) => movedPath(dir, from, movedTo));
      }),
    [],
  );

  return {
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
  };
}
