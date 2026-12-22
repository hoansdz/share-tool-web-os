import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { readProjectFiles } from "@/apps/custom-apps";
import { osFs } from "@/lib/os-fs";
import { basename, dirname, extension, HOME, joinPath } from "@/lib/path";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { AutolangCompileMetrics } from "../autolang-check";
import {
  checkAutolangInWorker,
  releaseAutolangCheckWorker,
  retainAutolangCheckWorker,
} from "../autolang-check-client";
import { ProjectFilesCache } from "../project-files-cache";
import { validateProjectFiles, type ProjectDiagnostic } from "../templates";

export interface ActiveAppContext {
  appDir: string;
  appId: string;
}

interface UseStudioCompilerOptions {
  activeTab: string | null;
  workspaceRoot: string;
  studioAutoCompile: boolean;
  draftFilesRef: MutableRefObject<Record<string, string>>;
}

export async function resolveAppFolderForContext(
  activeFile: string | null,
  workspaceRoot: string,
): Promise<ActiveAppContext | null> {
  const candidates: string[] = [];
  if (activeFile) {
    let dir = dirname(activeFile);
    while (dir.startsWith(HOME)) {
      candidates.push(dir);
      if (dir === HOME) break;
      dir = dirname(dir);
    }
  }
  if (!candidates.includes(workspaceRoot)) candidates.push(workspaceRoot);

  for (const dir of candidates) {
    if (await osFs.exists(joinPath(dir, "manifest.json"))) {
      return { appDir: dir, appId: basename(dir) };
    }
  }
  return null;
}

/**
 * Runs manifest/module validation plus the Autolang compiler against the
 * current project snapshot (open buffers win over what is on disk).
 */
export function useStudioCompiler({
  activeTab,
  workspaceRoot,
  studioAutoCompile,
  draftFilesRef,
}: UseStudioCompilerOptions) {
  const [activeAppContext, setActiveAppContext] = useState<ActiveAppContext | null>(null);
  const [diagnostics, setDiagnostics] = useState<ProjectDiagnostic[]>([]);
  const [lastCompileMetrics, setLastCompileMetrics] = useState<AutolangCompileMetrics | null>(null);
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkSeqRef = useRef(0);
  const projectCacheRef = useRef<ProjectFilesCache | null>(null);

  if (!projectCacheRef.current) {
    projectCacheRef.current = new ProjectFilesCache({
      readAll: readProjectFiles,
      readFile: (fullPath) => osFs.readText(fullPath),
    });
  }

  useEffect(() => {
    retainAutolangCheckWorker();
    const unsubscribe = osFs.subscribe((change) => {
      projectCacheRef.current?.handleFsChange(change);
    });
    return () => {
      unsubscribe();
      projectCacheRef.current?.clear();
      releaseAutolangCheckWorker();
    };
  }, []);

  const runDiagnostics = useCallback(
    async (options?: { forceCompile?: boolean }) => {
      const seq = ++checkSeqRef.current;
      const ctx = await resolveAppFolderForContext(activeTab, workspaceRoot);
      if (seq !== checkSeqRef.current) return [];
      setActiveAppContext(ctx);

      const issues: ProjectDiagnostic[] = [];
      let mergedFiles: Record<string, string> = {};
      let entryRel: string | null = null;
      let isAutolangEntry = false;
      let cacheHit: boolean | undefined;
      let diskReads: number | undefined;

      if (ctx) {
        try {
          const cached = await projectCacheRef.current!.getFiles(ctx.appId, ctx.appDir);
          if (seq !== checkSeqRef.current) return [];
          cacheHit = cached.cacheHit;
          diskReads = cached.readCount;
          for (const [rel, text] of Object.entries(cached.files)) {
            const full = joinPath(ctx.appDir, rel);
            mergedFiles[rel] = draftFilesRef.current[full] ?? text;
          }
          for (const openPath of Object.keys(draftFilesRef.current)) {
            const prefix = `${ctx.appDir}/`;
            if (openPath.startsWith(prefix)) {
              const rel = openPath.slice(prefix.length);
              if (mergedFiles[rel] === undefined) {
                mergedFiles[rel] = draftFilesRef.current[openPath];
              }
            }
          }
          for (const item of validateProjectFiles(mergedFiles)) {
            issues.push({ ...item, file: joinPath(ctx.appDir, item.file) });
          }
          try {
            const parsed = parseManifest(JSON.parse(mergedFiles["manifest.json"] ?? "{}"), ctx.appId);
            if (parsed.engine === "autolang") {
              isAutolangEntry = true;
              entryRel = parsed.entry.replace(/^\/+/, "");
            }
          } catch {
            /* manifest syntax error already recorded */
          }
        } catch {
          mergedFiles = {};
        }
      }

      const shouldCompileAutolang = Boolean(options?.forceCompile || studioAutoCompile);
      let nextMetrics: AutolangCompileMetrics | null = null;
      if (shouldCompileAutolang) {
        if (ctx && isAutolangEntry && entryRel && mergedFiles[entryRel] !== undefined) {
          const result = await checkAutolangInWorker({
            entryFile: entryRel,
            files: mergedFiles,
          });
          if (!result.metrics.superseded) {
            nextMetrics = { ...result.metrics, cacheHit, diskReads };
          }
          for (const issue of result.diagnostics) {
            issues.push({
              ...issue,
              file: issue.file.startsWith("/") ? issue.file : joinPath(ctx.appDir, issue.file),
            });
          }
        } else if (activeTab && extension(activeTab) === "atl" && draftFilesRef.current[activeTab] !== undefined) {
          const standaloneRel = activeTab.replace(/\\/g, "/").replace(/^\/+/, "");
          const result = await checkAutolangInWorker({
            entryFile: standaloneRel,
            files: { [standaloneRel]: draftFilesRef.current[activeTab] },
          });
          if (!result.metrics.superseded) {
            nextMetrics = { ...result.metrics, cacheHit: false, diskReads: 0 };
          }
          for (const issue of result.diagnostics) {
            issues.push({
              ...issue,
              file: activeTab,
            });
          }
        }
      }

      if (seq === checkSeqRef.current) {
        setDiagnostics(issues);
        if (nextMetrics) {
          setLastCompileMetrics(nextMetrics);
        }
      }
      return issues;
    },
    [activeTab, draftFilesRef, studioAutoCompile, workspaceRoot],
  );

  const scheduleCompileCheck = useCallback(() => {
    if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
    if (!studioAutoCompile) return;
    compileTimerRef.current = setTimeout(() => {
      compileTimerRef.current = null;
      void runDiagnostics();
    }, 500);
  }, [runDiagnostics, studioAutoCompile]);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  useEffect(
    () => () => {
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
    },
    [],
  );

  return { activeAppContext, diagnostics, lastCompileMetrics, runDiagnostics, scheduleCompileCheck };
}
