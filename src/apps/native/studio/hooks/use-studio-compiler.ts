import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { readProjectFiles } from "@/apps/custom-apps";
import { osFs } from "@/lib/os-fs";
import { basename, dirname, extension, HOME, joinPath } from "@/lib/path";
import { parseManifest } from "@/runtime/contracts/manifest";
import { adaptLintDiagnostic, type AutolangCompileMetrics } from "../autolang-check";
import {
  checkAutolangInWorker,
  lintAutolangInWorker,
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

/** Overlays open buffers (full paths) on disk files (paths relative to appDir). */
export function mergeProjectDrafts(
  appDir: string,
  diskFiles: Record<string, string>,
  drafts: Record<string, string>,
): Record<string, string> {
  const merged = { ...diskFiles };
  const prefix = `${appDir}/`;
  for (const [fullPath, text] of Object.entries(drafts)) {
    if (fullPath.startsWith(prefix)) merged[fullPath.slice(prefix.length)] = text;
  }
  return merged;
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
      // Run and Build act on the returned list: a forced check never gives up halfway
      // with an empty one, even when a newer background check has started.
      const forced = options?.forceCompile === true;
      const lane = forced ? undefined : "live";
      const ctx = await resolveAppFolderForContext(activeTab, workspaceRoot);
      if (seq === checkSeqRef.current) setActiveAppContext(ctx);
      else if (!forced) return [];

      const issues: ProjectDiagnostic[] = [];
      let mergedFiles: Record<string, string> = {};
      let entryRel: string | null = null;
      let isAutolangEntry = false;
      let cacheHit: boolean | undefined;
      let diskReads: number | undefined;

      if (ctx) {
        try {
          const cached = await projectCacheRef.current!.getFiles(ctx.appId, ctx.appDir);
          if (seq !== checkSeqRef.current && !forced) return [];
          cacheHit = cached.cacheHit;
          diskReads = cached.readCount;
          mergedFiles = mergeProjectDrafts(ctx.appDir, cached.files, draftFilesRef.current);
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

      const shouldCompileAutolang = forced || studioAutoCompile;
      let nextMetrics: AutolangCompileMetrics | null = null;
      if (shouldCompileAutolang) {
        if (ctx && isAutolangEntry && entryRel && mergedFiles[entryRel] !== undefined) {
          const result = await checkAutolangInWorker({
            entryFile: entryRel,
            files: mergedFiles,
            lane,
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
          if (!result.metrics.superseded && !result.diagnostics.some((d) => d.severity === "error")) {
            const lintItems = await lintAutolangInWorker({
              entryFile: entryRel,
              files: mergedFiles,
            });
            for (let i = 0; i < lintItems.length; i += 1) {
              const adapted = adaptLintDiagnostic(lintItems[i], entryRel, mergedFiles, i);
              issues.push({
                ...adapted,
                file: adapted.file.startsWith("/") ? adapted.file : joinPath(ctx.appDir, adapted.file),
              });
            }
          }
        } else if (activeTab && extension(activeTab) === "atl" && draftFilesRef.current[activeTab] !== undefined) {
          const standaloneRel = activeTab.replace(/\\/g, "/").replace(/^\/+/, "");
          const result = await checkAutolangInWorker({
            entryFile: standaloneRel,
            files: { [standaloneRel]: draftFilesRef.current[activeTab] },
            lane,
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

  const getProjectSnapshot = useCallback(async (): Promise<Record<string, string>> => {
    if (!activeAppContext) return {};
    const { appId, appDir } = activeAppContext;
    const cached = await projectCacheRef.current!.getFiles(appId, appDir);
    return mergeProjectDrafts(appDir, cached.files, draftFilesRef.current);
  }, [activeAppContext, draftFilesRef]);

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

  return { activeAppContext, diagnostics, lastCompileMetrics, runDiagnostics, scheduleCompileCheck, getProjectSnapshot };
}
