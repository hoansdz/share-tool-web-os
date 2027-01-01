"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus,
  History,
  Minus,
  Plus,
  Replace,
  Save,
  Search,
  Sparkles,
  WrapText,
  X,
} from "lucide-react";
import {
  CodeSurface,
  lineColumnToOffset,
  type CodeLineDiagnostic,
  type CodeRevealTarget,
  type CodeSurfaceHandle,
} from "@/components/editor/CodeSurface";
import { cn } from "@/lib/cn";
import { detectLanguage, formatCode } from "@/lib/code-formatter";
import { basename, displayPath } from "@/lib/path";
import { useSettingsStore } from "@/store/settings-store";
import { ToolButton } from "../ui";
import type { ACompletionItem, AScriptSymbols, ASignatureHelp, ATypeMeta, AVarMeta } from "autolang-compiler";
import {
  formatAutolangInWorker,
  getAutolangCompletionsInWorker,
  getAutolangScopeInWorker,
  getAutolangSignatureHelpInWorker,
  getAutolangSymbolsInWorker,
  getAutolangTypeInWorker,
} from "./autolang-check-client";
import {
  canCompleteAt,
  completionInsertText,
  getCompletions,
  getHoverInfo,
  getSignatureHelp,
  type CompletionItem,
  type HoverInfo,
  type SignatureHelpInfo,
} from "./autolang-language-service";
import { LanguageRequestManager, resolveVirtualProjectPath } from "./language-request-manager";
import { getManifestCompletions, type ManifestCompletionKind } from "./manifest-intelligence";
import { findMatchesInText, replaceAllMatchesInText, replaceMatchAt, type SearchOptions } from "./studio-search";
import { languageLabel, type ProjectDiagnostic } from "./templates";

/** Without `line`, only focuses the editor and leaves the caret where it is. */
export type StudioRevealTarget = Omit<CodeRevealTarget, "line"> & { path: string; line?: number };

interface StudioEditorTabsProps {
  openTabs: readonly string[];
  activeTab: string | null;
  dirtyFiles: ReadonlySet<string>;
  getFileText(path: string): string;
  getSavedText(path: string): string;
  getProjectFiles?(): Record<string, string>;
  canWrite: boolean;
  bufferRevision: number;
  autoSaveHint?: string;
  diagnostics?: readonly ProjectDiagnostic[];
  revealTarget?: StudioRevealTarget | null;
  findCommand?: { mode: "find" | "replace"; seq: number } | null;
  onSelectTab(path: string): void;
  onCloseTab(path: string): void;
  onSyncText(path: string, nextText: string): void;
  onDirtyChange(path: string, dirty: boolean): void;
  onReplaceText(path: string, nextText: string): void;
  onJumpToIssue?(issue: ProjectDiagnostic): void;
  onGoToDefinition?(path: string, text: string, offset: number): void;
  onFindReferences?(path: string, text: string, offset: number): void;
  onRenameSymbol?(path: string, text: string, offset: number): void;
  onSymbolsChange?(path: string | null, symbols: AScriptSymbols | null): void;
  onCursorLineChange?(line: number): void;
  onOpenHistory?(path: string): void;
  onSaveFile(): void;
  onNewFile(): void;
}

function resolveEntryRelPath(activeTab: string, projectFiles: Record<string, string>): string {
  return resolveVirtualProjectPath(activeTab, projectFiles);
}

function mapCompilerCompletionKind(rawKind: string): CompletionItem["kind"] {
  const k = rawKind.toLowerCase();
  if (k === "class") return "class";
  if (k === "enum") return "enum";
  if (k === "function") return "function";
  if (k === "method") return "method";
  if (k === "property" || k === "field") return "property";
  if (k === "parameter" || k === "param") return "parameter";
  if (k === "keyword") return "keyword";
  return "variable";
}

function findActiveBreadcrumb(
  symbols: AScriptSymbols | null,
  activeTab: string | null,
  cursorLine: number,
): string[] {
  if (!symbols || !activeTab) return [];
  const crumbs: string[] = [];
  const normActive = activeTab.replace(/\\/g, "/").replace(/^\/+/, "");
  const fileMatches = (mod?: string) => {
    if (!mod) return true;
    const normMod = mod.replace(/\\/g, "/").replace(/^\/+/, "");
    return normActive === normMod || normActive.endsWith(`/${normMod}`);
  };
  for (const cls of symbols.classes ?? []) {
    if (cls.library || !fileMatches(cls.module)) continue;
    const cr = cls.range;
    if (cr && cr.line > 0 && cursorLine >= cr.line && cursorLine <= Math.max(cr.line, cr.endLine)) {
      crumbs.push(cls.name);
      for (const overloads of Object.values(cls.functions ?? {})) {
        for (const fn of overloads ?? []) {
          const fr = fn.range;
          if (fr && fr.line > 0 && cursorLine >= fr.line && cursorLine <= Math.max(fr.line, fr.endLine)) {
            crumbs.push(fn.name);
            return crumbs;
          }
        }
      }
      return crumbs;
    }
  }
  for (const fn of symbols.functions ?? []) {
    if (fn.library || fn.ownerClassId !== null || !fileMatches(fn.module)) continue;
    const fr = fn.range;
    if (fr && fr.line > 0 && cursorLine >= fr.line && cursorLine <= Math.max(fr.line, fr.endLine)) {
      crumbs.push(fn.name);
      return crumbs;
    }
  }
  return crumbs;
}

export const StudioEditorTabs = memo(function StudioEditorTabs({
  openTabs,
  activeTab,
  dirtyFiles,
  getFileText,
  getSavedText,
  getProjectFiles,
  canWrite,
  bufferRevision,
  autoSaveHint,
  diagnostics = [],
  revealTarget,
  findCommand,
  onSelectTab,
  onCloseTab,
  onSyncText,
  onDirtyChange,
  onReplaceText,
  onJumpToIssue,
  onGoToDefinition,
  onFindReferences,
  onRenameSymbol,
  onSymbolsChange,
  onCursorLineChange,
  onOpenHistory,
  onSaveFile,
  onNewFile,
}: StudioEditorTabsProps) {
  const [cursor, setCursor] = useState({ line: 1, col: 1, lineCount: 1 });
  const wrap = useSettingsStore((state) => state.studioWordWrap);
  const setWrap = useSettingsStore((state) => state.setStudioWordWrap);
  const fontSize = useSettingsStore((state) => state.editorFontSize);
  const setFontSize = useSettingsStore((state) => state.setEditorFontSize);

  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [localDirty, setLocalDirty] = useState(false);
  const [activeReveal, setActiveReveal] = useState<CodeRevealTarget | null>(null);
  const [completion, setCompletion] = useState<{
    items: CompletionItem[];
    replaceStart: number;
    replaceEnd: number;
    activeIndex: number;
    topPx: number;
    leftPx: number;
  } | null>(null);
  const [signatureHelp, setSignatureHelp] = useState<SignatureHelpInfo | null>(null);
  const [compilerSignatureHelp, setCompilerSignatureHelp] = useState<ASignatureHelp | null>(null);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [compilerSymbols, setCompilerSymbols] = useState<AScriptSymbols | null>(null);
  const reqManagerRef = useRef<LanguageRequestManager | null>(null);
  if (!reqManagerRef.current) {
    reqManagerRef.current = new LanguageRequestManager();
  }
  const typeHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const symbolsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signatureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const editorInputRef = useRef<HTMLTextAreaElement>(null);
  const codeSurfaceRef = useRef<CodeSurfaceHandle>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const completionListRef = useRef<HTMLDivElement>(null);
  const revealSeqRef = useRef(0);
  const lastExternalRevealSeqRef = useRef(-1);
  const lastFindCmdSeqRef = useRef(-1);
  const isAutolangActive = Boolean(activeTab && detectLanguage(activeTab) === "atl");
  const isManifestActive = Boolean(activeTab && basename(activeTab).toLowerCase() === "manifest.json");

  useEffect(() => {
    const manager = reqManagerRef.current!;
    return () => {
      manager.dispose();
      if (typeHoverTimerRef.current) clearTimeout(typeHoverTimerRef.current);
      if (symbolsTimerRef.current) clearTimeout(symbolsTimerRef.current);
      if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
      if (signatureTimerRef.current) clearTimeout(signatureTimerRef.current);
    };
  }, []);

  useEffect(() => {
    onCursorLineChange?.(cursor.line);
  }, [cursor.line, onCursorLineChange]);

  useEffect(() => {
    onSymbolsChange?.(activeTab, compilerSymbols);
  }, [activeTab, compilerSymbols, onSymbolsChange]);

  useEffect(() => {
    setCompletion(null);
    setSignatureHelp(null);
    setCompilerSignatureHelp(null);
    setHoverInfo(null);
    setCompilerSymbols(null);
    reqManagerRef.current?.setActiveFile(activeTab ?? "");
    if (typeHoverTimerRef.current) clearTimeout(typeHoverTimerRef.current);
    if (symbolsTimerRef.current) clearTimeout(symbolsTimerRef.current);
    if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
    if (signatureTimerRef.current) clearTimeout(signatureTimerRef.current);
  }, [activeTab]);

  useEffect(() => {
    if (!activeTab || !isAutolangActive) return;
    if (symbolsTimerRef.current) clearTimeout(symbolsTimerRef.current);
    const token = reqManagerRef.current!.begin("symbols");
    symbolsTimerRef.current = setTimeout(() => {
      const files = { ...(getProjectFiles?.() ?? {}) };
      const currentText = getFileText(activeTab);
      const entryFile = resolveEntryRelPath(activeTab, files);
      const relFiles: Record<string, string> = {};
      for (const [k, v] of Object.entries(files)) {
        relFiles[k.replace(/\\/g, "/").replace(/^\/+/, "")] = v;
      }
      relFiles[entryFile] = currentText;
      void getAutolangSymbolsInWorker({ entryFile, files: relFiles }).then((syms) => {
        if (reqManagerRef.current?.isCurrent(token) && syms) {
          setCompilerSymbols(syms);
        }
      });
    }, 600);
    return () => {
      if (symbolsTimerRef.current) clearTimeout(symbolsTimerRef.current);
    };
  }, [activeTab, getFileText, getProjectFiles, isAutolangActive]);

  useEffect(() => {
    if (!completion) return;
    const list = completionListRef.current;
    if (!list) return;
    const activeEl = list.querySelector<HTMLElement>('[aria-selected="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [completion]);

  useEffect(() => {
    if (!activeTab) {
      setLocalDirty(false);
      return;
    }
    if (!dirtyFiles.has(activeTab)) {
      setLocalDirty(false);
    }
  }, [activeTab, dirtyFiles]);

  const currentText = activeTab ? getFileText(activeTab) : "";
  const savedText = activeTab ? getSavedText(activeTab) : "";

  const searchOptions: SearchOptions = useMemo(
    () => ({ caseSensitive, wholeWord, useRegex }),
    [caseSensitive, useRegex, wholeWord],
  );

  const searchResult = useMemo(() => {
    if (!findOpen || !findQuery || !activeTab) {
      return { matches: [], error: null, truncated: false };
    }
    return findMatchesInText(currentText, findQuery, searchOptions);
  }, [activeTab, currentText, findOpen, findQuery, searchOptions]);

  const safeMatchIndex =
    searchResult.matches.length > 0 ? Math.min(activeMatchIndex, searchResult.matches.length - 1) : -1;

  const focusFindInput = useCallback(() => {
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const openFindWidget = useCallback(
    (mode: "find" | "replace", selectedText?: string) => {
      if (selectedText) setFindQuery(selectedText);
      setFindOpen(true);
      if (mode === "replace") setReplaceOpen(true);
      focusFindInput();
    },
    [focusFindInput],
  );

  useEffect(() => {
    if (!findCommand || findCommand.seq === lastFindCmdSeqRef.current) return;
    lastFindCmdSeqRef.current = findCommand.seq;
    if (!activeTab) return;
    openFindWidget(findCommand.mode);
  }, [activeTab, findCommand, openFindWidget]);

  useEffect(() => {
    if (!revealTarget || !activeTab || revealTarget.path !== activeTab) return;
    if (revealTarget.seq === lastExternalRevealSeqRef.current) return;
    lastExternalRevealSeqRef.current = revealTarget.seq;
    if (revealTarget.line === undefined) {
      if (revealTarget.focus) editorInputRef.current?.focus({ preventScroll: true });
      return;
    }
    setActiveReveal({
      line: revealTarget.line,
      column: revealTarget.column,
      length: revealTarget.length,
      focus: revealTarget.focus,
      seq: ++revealSeqRef.current,
    });
  }, [activeTab, revealTarget]);

  const jumpToMatch = useCallback(
    (index: number, focusEditor = false) => {
      const list = searchResult.matches;
      if (list.length === 0) return;
      const normalized = ((index % list.length) + list.length) % list.length;
      const target = list[normalized];
      setActiveMatchIndex(normalized);
      setActiveReveal({
        line: target.line,
        column: target.column,
        length: target.end - target.start,
        focus: focusEditor,
        seq: ++revealSeqRef.current,
      });
    },
    [searchResult.matches],
  );

  useEffect(() => {
    if (!findOpen || !findQuery || searchResult.matches.length === 0) return;
    const caretOffset = lineColumnToOffset(currentText, cursor.line, cursor.col);
    const nearestIdx = searchResult.matches.findIndex((m) => m.start >= caretOffset);
    const idx = nearestIdx >= 0 ? nearestIdx : 0;
    setActiveMatchIndex(idx);
    const target = searchResult.matches[idx];
    setActiveReveal({
      line: target.line,
      column: target.column,
      length: target.end - target.start,
      focus: false,
      seq: ++revealSeqRef.current,
    });
    // Jump only when search query/options/tab change, not on every character typed in the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, findOpen, findQuery, searchOptions]);

  const diagnosticsByFile = useMemo(() => {
    const map = new Map<string, { errors: number; warns: number; list: ProjectDiagnostic[] }>();
    for (const issue of diagnostics) {
      const bucket = map.get(issue.file) ?? { errors: 0, warns: 0, list: [] };
      if (issue.severity === "error") bucket.errors += 1;
      else bucket.warns += 1;
      bucket.list.push(issue);
      map.set(issue.file, bucket);
    }
    return map;
  }, [diagnostics]);

  const activeLineDiagnostics = useMemo<CodeLineDiagnostic[]>(() => {
    if (!activeTab) return [];
    const list = diagnosticsByFile.get(activeTab)?.list ?? [];
    return list
      .filter((item): item is ProjectDiagnostic & { line: number } => item.line !== undefined)
      .map((item) => ({
        line: item.line,
        ...(item.column !== undefined ? { column: item.column } : {}),
        ...(item.endLine !== undefined ? { endLine: item.endLine } : {}),
        ...(item.endColumn !== undefined ? { endColumn: item.endColumn } : {}),
        ...(item.code ? { code: item.code } : {}),
        severity: item.severity,
        message: item.message,
      }));
  }, [activeTab, diagnosticsByFile]);

  const activeIssueBanner = useMemo(() => {
    if (!activeTab) return null;
    const list = diagnosticsByFile.get(activeTab)?.list ?? [];
    if (list.length === 0) return null;
    return list.find((item) => item.line === cursor.line) ?? list[0];
  }, [activeTab, cursor.line, diagnosticsByFile]);

  const handleChangeText = useCallback(
    (next: string) => {
      if (!activeTab) return;
      reqManagerRef.current?.bumpSourceRevision();
      onSyncText(activeTab, next);
      const nextDirty = next !== savedText;
      setLocalDirty(nextDirty);
      onDirtyChange(activeTab, nextDirty);
      if (isAutolangActive) {
        if (symbolsTimerRef.current) clearTimeout(symbolsTimerRef.current);
        const token = reqManagerRef.current!.begin("symbols");
        symbolsTimerRef.current = setTimeout(() => {
          const files = { ...(getProjectFiles?.() ?? {}) };
          const entryFile = resolveEntryRelPath(activeTab, files);
          const relFiles: Record<string, string> = {};
          for (const [k, v] of Object.entries(files)) {
            relFiles[k.replace(/\\/g, "/").replace(/^\/+/, "")] = v;
          }
          relFiles[entryFile] = next;
          void getAutolangSymbolsInWorker({ entryFile, files: relFiles }).then((syms) => {
            if (reqManagerRef.current?.isCurrent(token) && syms) {
              setCompilerSymbols(syms);
            }
          });
        }, 700);
      }
    },
    [activeTab, getProjectFiles, isAutolangActive, onDirtyChange, onSyncText, savedText],
  );

  const applyCompletionItem = useCallback(
    (item: CompletionItem) => {
      if (!activeTab || !completion || !canWrite) return;
      const surface = codeSurfaceRef.current;
      const source = getFileText(activeTab);
      const insertText = completionInsertText(item.insertText, source, completion.replaceEnd);
      if (surface) {
        const next =
          source.slice(0, completion.replaceStart) + insertText + source.slice(completion.replaceEnd);
        surface.replaceRange(completion.replaceStart, completion.replaceEnd, insertText);
        const nextDirty = next !== savedText;
        setLocalDirty(nextDirty);
        onDirtyChange(activeTab, nextDirty);
        if (!insertText.endsWith(".")) {
          setCompletion(null);
        }
      } else {
        const next =
          source.slice(0, completion.replaceStart) + insertText + source.slice(completion.replaceEnd);
        onReplaceText(activeTab, next);
        setCompletion(null);
      }
    },
    [activeTab, canWrite, completion, getFileText, onDirtyChange, onReplaceText, savedText],
  );

  const updateLanguageAssist = useCallback(
    (
      info: {
        text: string;
        offset: number;
        line: number;
        col: number;
        topPx: number;
        leftPx: number;
        reason?: "edit" | "select";
      },
      force = false,
    ) => {
      if (!activeTab || (!isAutolangActive && !isManifestActive)) {
        setCompletion(null);
        setSignatureHelp(null);
        setCompilerSignatureHelp(null);
        setHoverInfo(null);
        return;
      }
      const allowCompletion = force || info.reason === "edit";
      if (!allowCompletion) {
        setCompletion(null);
      }
      const projectFiles = getProjectFiles?.() ?? {};
      if (isManifestActive) {
        setSignatureHelp(null);
        setCompilerSignatureHelp(null);
        setHoverInfo(null);
        if (!allowCompletion) return;
        const manifestKindMap: Record<ManifestCompletionKind, CompletionItem["kind"]> = {
          property: "property",
          enum: "enum-member",
          value: "variable",
          file: "variable",
          boolean: "keyword",
        };
        const projectPaths = Object.keys(projectFiles).map((k) => k.replace(/\\/g, "/").replace(/^\/+/, ""));
        const rawItems = getManifestCompletions(info.text, info.offset, { projectFiles: projectPaths });
        if (rawItems.length === 0) {
          setCompletion(null);
          return;
        }
        const wordMatch = info.text.slice(0, info.offset).match(/[A-Za-z0-9_./-]+$/);
        const replaceStart = wordMatch ? info.offset - wordMatch[0].length : info.offset;
        const rect = editorInputRef.current?.getBoundingClientRect();
        const popupWidth = 320;
        const popupMaxHeight = 240;
        const lineStep = Math.round(fontSize * 1.6 * 10) / 10;
        let nextTop = info.topPx;
        let nextLeft = info.leftPx;
        if (rect) {
          const belowTop = rect.top + info.topPx;
          const aboveTop = belowTop - lineStep - popupMaxHeight;
          nextTop =
            belowTop + popupMaxHeight > window.innerHeight - 12 && aboveTop >= 8
              ? aboveTop
              : Math.max(8, Math.min(belowTop, window.innerHeight - popupMaxHeight - 12));
          nextLeft = Math.max(8, Math.min(rect.left + info.leftPx, window.innerWidth - popupWidth - 8));
        }
        setCompletion({
          items: rawItems.map((it, idx) => ({
            label: it.label,
            insertText: it.insertText,
            kind: manifestKindMap[it.kind],
            detail: it.detail,
            documentation: it.documentation,
            sortKey: `${String(idx).padStart(3, "0")}-${it.label}`,
          })),
          replaceStart,
          replaceEnd: info.offset,
          activeIndex: 0,
          topPx: nextTop,
          leftPx: nextLeft,
        });
        return;
      }
      const sig = getSignatureHelp(info.text, info.offset, projectFiles, activeTab);
      setSignatureHelp(sig);
      const hover = getHoverInfo(info.text, info.offset, projectFiles, activeTab);
      setHoverInfo(hover);

      const relFiles: Record<string, string> = {};
      const entryFile = resolveEntryRelPath(activeTab, projectFiles);
      for (const [k, v] of Object.entries(projectFiles)) {
        relFiles[k.replace(/\\/g, "/").replace(/^\/+/, "")] = v;
      }
      relFiles[entryFile] = info.text;

      if (signatureTimerRef.current) clearTimeout(signatureTimerRef.current);
      if (sig || force || info.text[info.offset - 1] === "(" || info.text[info.offset - 1] === ",") {
        const sigToken = reqManagerRef.current!.begin("signature");
        signatureTimerRef.current = setTimeout(() => {
          void getAutolangSignatureHelpInWorker({
            entryFile,
            files: relFiles,
            line: info.line,
            column: info.col,
          }).then((sh: ASignatureHelp | null) => {
            if (!reqManagerRef.current?.isCurrent(sigToken)) return;
            setCompilerSignatureHelp(sh && sh.signatures.length > 0 ? sh : null);
          });
        }, 120);
      } else {
        setCompilerSignatureHelp(null);
      }

      if (typeHoverTimerRef.current) clearTimeout(typeHoverTimerRef.current);
      if (hover) {
        const hoverToken = reqManagerRef.current!.begin("hover");
        typeHoverTimerRef.current = setTimeout(() => {
          void getAutolangTypeInWorker({
            entryFile,
            files: relFiles,
            line: info.line,
            column: info.col,
          }).then((meta: ATypeMeta | null) => {
            if (!reqManagerRef.current?.isCurrent(hoverToken) || !meta?.name) return;
            setHoverInfo((prev) =>
              prev && prev.symbol === hover.symbol && !prev.signature.includes(meta.name)
                ? { ...prev, signature: `${prev.signature} (kiểu: ${meta.name}${meta.nullable ? "?" : ""})` }
                : prev,
            );
          });
        }, 350);
      }

      if (!allowCompletion) {
        return;
      }
      const charBefore = info.offset > 0 ? info.text[info.offset - 1] : "";
      const wordMatch = info.text.slice(0, info.offset).match(/[A-Za-z0-9_@]+$/);
      const isMember = wordMatch !== null && info.text[info.offset - wordMatch[0].length - 1] === ".";
      const shouldShow =
        force || charBefore === "." || isMember || (wordMatch !== null && wordMatch[0].length >= 2);
      if (!shouldShow || !canCompleteAt(info.text, info.offset)) {
        setCompletion(null);
        return;
      }
      const prefix = (wordMatch?.[0] ?? "").toLowerCase();
      const result = getCompletions(info.text, info.offset, projectFiles, activeTab);
      const mergedItems: CompletionItem[] = [...result.items];
      const seenLabels = new Set(mergedItems.map((it) => it.label));
      if (compilerSymbols && charBefore !== ".") {
        for (const cls of compilerSymbols.classes) {
          if (!seenLabels.has(cls.name) && (!prefix || cls.name.toLowerCase().startsWith(prefix))) {
            seenLabels.add(cls.name);
            mergedItems.push({
              label: cls.name,
              insertText: cls.name,
              kind: "class",
              detail: cls.library || "compiler",
              documentation: cls.description || undefined,
              sortKey: `1-cls-${cls.name}`,
            });
          }
        }
        for (const fn of compilerSymbols.functions) {
          if (fn.ownerClassId === null && !seenLabels.has(fn.name) && (!prefix || fn.name.toLowerCase().startsWith(prefix))) {
            seenLabels.add(fn.name);
            mergedItems.push({
              label: fn.name,
              insertText: `${fn.name}()`,
              kind: "function",
              detail: fn.returnType?.name || "Void",
              documentation: fn.description || undefined,
              sortKey: `2-fn-${fn.name}`,
            });
          }
        }
      }
      if (mergedItems.length === 0) {
        setCompletion(null);
        return;
      }
      const rect = editorInputRef.current?.getBoundingClientRect();
      const popupWidth = 320;
      const popupMaxHeight = 240;
      const lineStep = Math.round(fontSize * 1.6 * 10) / 10;
      let nextTop = info.topPx;
      let nextLeft = info.leftPx;
      if (rect) {
        const belowTop = rect.top + info.topPx;
        const aboveTop = belowTop - lineStep - popupMaxHeight;
        nextTop =
          belowTop + popupMaxHeight > window.innerHeight - 12 && aboveTop >= 8
            ? aboveTop
            : Math.max(8, Math.min(belowTop, window.innerHeight - popupMaxHeight - 12));
        nextLeft = Math.max(8, Math.min(rect.left + info.leftPx, window.innerWidth - popupWidth - 8));
      }
      setCompletion({
        items: mergedItems,
        replaceStart: result.replaceStart,
        replaceEnd: result.replaceEnd,
        activeIndex: 0,
        topPx: nextTop,
        leftPx: nextLeft,
      });
      if (charBefore !== ".") {
        const scopeToken = reqManagerRef.current!.begin("scope");
        void getAutolangScopeInWorker({
          entryFile,
          files: relFiles,
          line: info.line,
          column: info.col,
        }).then((scopeVars: AVarMeta[]) => {
          if (!reqManagerRef.current?.isCurrent(scopeToken) || scopeVars.length === 0) return;
          setCompletion((prev) => {
            if (!prev) return prev;
            const existing = new Set(prev.items.map((it) => it.label));
            const extra: CompletionItem[] = [];
            for (const v of scopeVars) {
              if (!existing.has(v.name) && (!prefix || v.name.toLowerCase().startsWith(prefix))) {
                existing.add(v.name);
                extra.push({
                  label: v.name,
                  insertText: v.name,
                  kind: "variable",
                  detail: v.type?.name ? `${v.type.name}${v.type.nullable ? "?" : ""}` : "scope",
                  sortKey: `0-scope-${v.name}`,
                });
              }
            }
            if (extra.length === 0) return prev;
            return { ...prev, items: [...extra, ...prev.items] };
          });
        });
      }
      if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
      const compToken = reqManagerRef.current!.begin("completion");
      completionTimerRef.current = setTimeout(() => {
        void getAutolangCompletionsInWorker({
          entryFile,
          files: relFiles,
          line: info.line,
          column: info.col,
        }).then((semanticItems: ACompletionItem[]) => {
          if (!reqManagerRef.current?.isCurrent(compToken) || semanticItems.length === 0) return;
          setCompletion((prev) => {
            if (!prev) return prev;
            const existingKeys = new Set(prev.items.map((it) => `${it.label}:${it.detail}`));
            const added: CompletionItem[] = [];
            for (const item of semanticItems) {
              if (prefix && !item.label.toLowerCase().startsWith(prefix)) continue;
              const detail = item.detail || item.kind || "compiler";
              const key = `${item.label}:${detail}`;
              if (existingKeys.has(key)) continue;
              existingKeys.add(key);
              added.push({
                label: item.label,
                insertText: item.insertText || item.label,
                kind: mapCompilerCompletionKind(item.kind),
                detail,
                documentation: item.documentation || undefined,
                sortKey: `0-sem-${item.label}`,
              });
            }
            if (added.length === 0) return prev;
            return { ...prev, items: [...added, ...prev.items] };
          });
        });
      }, 90);
    },
    [activeTab, compilerSymbols, fontSize, getProjectFiles, isAutolangActive, isManifestActive],
  );

  const handleEditorKeyIntercept = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (event.key === "Escape" && (completion || signatureHelp || compilerSignatureHelp)) {
        event.preventDefault();
        setCompletion(null);
        setSignatureHelp(null);
        setCompilerSignatureHelp(null);
        return true;
      }
      if (!completion) return false;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setCompletion((prev) =>
          prev ? { ...prev, activeIndex: (prev.activeIndex + 1) % prev.items.length } : null,
        );
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setCompletion((prev) =>
          prev ? { ...prev, activeIndex: (prev.activeIndex - 1 + prev.items.length) % prev.items.length } : null,
        );
        return true;
      }
      if (event.key === "Enter" || (event.key === "Tab" && !event.altKey)) {
        const picked = completion.items[completion.activeIndex];
        if (picked) {
          event.preventDefault();
          applyCompletionItem(picked);
          return true;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setCompletion(null);
        return true;
      }
      return false;
    },
    [applyCompletionItem, compilerSignatureHelp, completion, signatureHelp],
  );

  const formatActive = useCallback(() => {
    if (!activeTab || !canWrite) return;
    const tab = activeTab;
    const source = getFileText(tab);
    const lang = detectLanguage(tab);
    if (lang !== "atl") {
      onReplaceText(tab, formatCode(source, lang));
      return;
    }
    void formatAutolangInWorker({ source }).then((official) => {
      if (getFileText(tab) !== source) return;
      onReplaceText(tab, official ?? formatCode(source, lang));
    });
  }, [activeTab, canWrite, getFileText, onReplaceText]);

  const replaceCurrentMatch = useCallback(() => {
    if (!activeTab || !findQuery || !canWrite || safeMatchIndex < 0) return;
    const match = searchResult.matches[safeMatchIndex];
    if (!match) return;
    const next = replaceMatchAt(getFileText(activeTab), match, findQuery, replaceQuery, searchOptions);
    onReplaceText(activeTab, next);
    const remainingCount = searchResult.matches.length - 1;
    if (remainingCount > 0) {
      setActiveMatchIndex(safeMatchIndex % remainingCount);
    }
  }, [activeTab, canWrite, findQuery, getFileText, onReplaceText, replaceQuery, safeMatchIndex, searchOptions, searchResult.matches]);

  const replaceAllMatches = useCallback(() => {
    if (!activeTab || !findQuery || !canWrite) return;
    const res = replaceAllMatchesInText(getFileText(activeTab), findQuery, replaceQuery, searchOptions);
    if (!res.error && res.count > 0) {
      onReplaceText(activeTab, res.nextText);
      setActiveMatchIndex(0);
    }
  }, [activeTab, canWrite, findQuery, getFileText, onReplaceText, replaceQuery, searchOptions]);

  const searchRanges = useMemo(
    () => (findOpen ? searchResult.matches.map((m) => ({ start: m.start, end: m.end })) : undefined),
    [findOpen, searchResult.matches],
  );

  const activeBreadcrumbs = useMemo(
    () => (isAutolangActive ? findActiveBreadcrumb(compilerSymbols, activeTab, cursor.line) : []),
    [activeTab, compilerSymbols, cursor.line, isAutolangActive],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--os-surface-strong)]">
      {openTabs.length > 0 ? (
        <div className="@container flex shrink-0 flex-wrap items-center border-b border-[var(--os-line)] bg-slate-50 pr-1">
          <div
            role="tablist"
            aria-label="Các tệp đang mở"
            className="os-scroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1 @max-xl:basis-full"
          >
            {openTabs.map((path) => {
              const active = path === activeTab;
              const dirty = dirtyFiles.has(path);
              return (
                <div
                  key={path}
                  role="tab"
                  aria-selected={active}
                  title={displayPath(path)}
                  onMouseDown={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      onCloseTab(path);
                    }
                  }}
                  className={cn(
                    "group flex max-w-44 shrink-0 items-center gap-1.5 border-t-2 px-3 py-2 text-xs",
                    active
                      ? "border-[var(--os-accent)] bg-white font-medium text-[var(--os-fg)]"
                      : "border-transparent text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTab(path)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <FileCode2 className="size-3 shrink-0 text-[var(--os-accent)]" aria-hidden />
                    <span
                      className={cn(
                        "truncate",
                        dirty && "italic",
                        (diagnosticsByFile.get(path)?.errors ?? 0) > 0 && "text-[#be123c]",
                      )}
                    >
                      {basename(path)}
                    </span>
                    {(diagnosticsByFile.get(path)?.errors ?? 0) > 0 ? (
                      <span
                        title={`${diagnosticsByFile.get(path)!.errors} lỗi`}
                        className="rounded-full bg-[#e11d48] px-1 text-[9px] font-semibold text-white"
                      >
                        {diagnosticsByFile.get(path)!.errors}
                      </span>
                    ) : (diagnosticsByFile.get(path)?.warns ?? 0) > 0 ? (
                      <span
                        title={`${diagnosticsByFile.get(path)!.warns} cảnh báo`}
                        className="rounded-full bg-[#d97706] px-1 text-[9px] font-semibold text-white"
                      >
                        {diagnosticsByFile.get(path)!.warns}
                      </span>
                    ) : dirty ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-[#b45309]" />
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label={`Đóng tab ${basename(path)}`}
                    onClick={() => onCloseTab(path)}
                    className="grid size-5 shrink-0 place-items-center rounded text-slate-500 opacity-100 md:opacity-60 focus-visible:opacity-100 hover:bg-[var(--os-line)] group-hover:opacity-100"
                  >
                    <X className="size-2.5" aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>

          {activeTab ? (
            <div className="os-scroll flex max-w-full shrink-0 items-center gap-1 overflow-x-auto p-1 @max-xl:w-full @max-xl:border-t @max-xl:border-slate-200">
              <ToolButton title="Lưu tệp (Ctrl+S)" disabled={!canWrite || !dirtyFiles.has(activeTab)} onClick={onSaveFile}>
                <Save className="size-3" aria-hidden />
              </ToolButton>
              <ToolButton title="Định dạng mã nguồn (Shift+Alt+F)" disabled={!canWrite} onClick={formatActive}>
                <Sparkles className="size-3" aria-hidden /> <span className="@max-md:hidden">Định dạng</span>
              </ToolButton>
              {onOpenHistory ? (
                <ToolButton title="Lịch sử phiên bản cục bộ" onClick={() => onOpenHistory(activeTab)}>
                  <History className="size-3" aria-hidden /> <span className="@max-md:hidden">Lịch sử</span>
                </ToolButton>
              ) : null}
              <ToolButton
                title="Tìm & thay thế trong tệp (Ctrl+F / Ctrl+H)"
                active={findOpen}
                onClick={() => {
                  if (findOpen) setFindOpen(false);
                  else openFindWidget("find");
                }}
              >
                <Search className="size-3" aria-hidden />
              </ToolButton>
              <ToolButton title="Ngắt dòng" active={wrap} onClick={() => setWrap(!wrap)}>
                <WrapText className="size-3" aria-hidden />
              </ToolButton>
              <ToolButton title="Giảm cỡ chữ" onClick={() => setFontSize(fontSize - 1)}>
                <Minus className="size-3" aria-hidden />
              </ToolButton>
              <span className="min-w-4 text-center font-mono text-[10px] text-[var(--os-muted)]">{fontSize}</span>
              <ToolButton title="Tăng cỡ chữ" onClick={() => setFontSize(fontSize + 1)}>
                <Plus className="size-3" aria-hidden />
              </ToolButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {findOpen && activeTab ? (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              title={replaceOpen ? "Thu gọn thay thế" : "Mở rộng thay thế (Ctrl+H)"}
              aria-label={replaceOpen ? "Thu gọn thay thế" : "Mở rộng thay thế"}
              onClick={() => setReplaceOpen((v) => !v)}
              className="grid size-6 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
            >
              {replaceOpen ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
            </button>

            <input
              ref={findInputRef}
              value={findQuery}
              onChange={(event) => setFindQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  jumpToMatch(safeMatchIndex + (event.shiftKey ? -1 : 1), false);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setFindOpen(false);
                }
              }}
              placeholder="Tìm trong tệp..."
              aria-label="Tìm trong tệp"
              spellCheck={false}
              className="os-field w-52! max-w-full rounded px-2! py-1! font-mono"
            />

            <div className="flex items-center gap-0.5">
              <ToolButton
                title="Phân biệt chữ hoa/thường"
                active={caseSensitive}
                onClick={() => setCaseSensitive((v) => !v)}
              >
                <span className="font-mono text-[10px]">Aa</span>
              </ToolButton>
              <ToolButton
                title="Khớp toàn bộ từ"
                active={wholeWord}
                onClick={() => setWholeWord((v) => !v)}
              >
                <span className="font-mono text-[10px] underline decoration-dotted">ab</span>
              </ToolButton>
              <ToolButton
                title="Sử dụng biểu thức chính quy"
                active={useRegex}
                onClick={() => setUseRegex((v) => !v)}
              >
                <span className="font-mono text-[10px]">.*</span>
              </ToolButton>
            </div>

            <span
              className={cn(
                "min-w-20 font-mono text-[10px]",
                searchResult.error ? "text-[#be123c]" : "text-[var(--os-muted)]",
              )}
            >
              {searchResult.error
                ? searchResult.error
                : searchResult.matches.length > 0
                  ? `${safeMatchIndex + 1} / ${searchResult.matches.length}${searchResult.truncated ? "+" : ""}`
                  : findQuery
                    ? "Không có kết quả"
                    : "0 kết quả"}
            </span>

            <ToolButton
              title="Kết quả trước (Shift+Enter)"
              disabled={searchResult.matches.length === 0}
              onClick={() => jumpToMatch(safeMatchIndex - 1, false)}
            >
              <ArrowUp className="size-3" aria-hidden />
            </ToolButton>
            <ToolButton
              title="Kết quả tiếp theo (Enter)"
              disabled={searchResult.matches.length === 0}
              onClick={() => jumpToMatch(safeMatchIndex + 1, false)}
            >
              <ArrowDown className="size-3" aria-hidden />
            </ToolButton>

            <button
              type="button"
              aria-label="Đóng tìm kiếm"
              onClick={() => setFindOpen(false)}
              className="ml-auto grid size-6 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>

          {replaceOpen ? (
            <div className="flex flex-wrap items-center gap-1.5 pl-7.5">
              <input
                value={replaceQuery}
                onChange={(event) => setReplaceQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    replaceCurrentMatch();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setFindOpen(false);
                  }
                }}
                placeholder="Thay thế bằng..."
                aria-label="Thay thế bằng"
                spellCheck={false}
                className="os-field w-52! max-w-full rounded px-2! py-1! font-mono"
              />
              <ToolButton
                title="Thay thế vị trí hiện tại"
                disabled={!canWrite || safeMatchIndex < 0}
                onClick={replaceCurrentMatch}
              >
                <Replace className="size-3" aria-hidden /> Thay thế
              </ToolButton>
              <ToolButton
                title="Thay thế tất cả trong tệp"
                disabled={!canWrite || searchResult.matches.length === 0}
                onClick={replaceAllMatches}
              >
                Thay tất cả
              </ToolButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {isAutolangActive ? (
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-1 font-mono text-[10px] text-[var(--os-muted)]">
              <span className="truncate text-[var(--os-fg)]">{basename(activeTab)}</span>
              {activeBreadcrumbs.map((crumb, idx) => (
                <span key={`${crumb}-${idx}`} className="flex items-center gap-1">
                  <span>/</span>
                  <span className={idx === activeBreadcrumbs.length - 1 ? "font-semibold text-[var(--os-accent)]" : ""}>
                    {crumb}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
          <CodeSurface
            inputRef={editorInputRef}
            surfaceRef={codeSurfaceRef}
            bufferKey={`${activeTab}:${bufferRevision}`}
            initialText={currentText}
            language={detectLanguage(activeTab)}
            fontSize={fontSize}
            wrap={wrap}
            readOnly={!canWrite}
            ariaLabel={`Trình soạn thảo ${basename(activeTab)}`}
            lineDiagnostics={activeLineDiagnostics}
            revealTarget={activeReveal}
            searchMatches={searchRanges}
            activeSearchIndex={safeMatchIndex}
            onChangeText={handleChangeText}
            onCursorChange={setCursor}
            onCaretOffsetChange={(info) => updateLanguageAssist(info, false)}
            onBlur={() => setCompletion(null)}
            onKeyDownIntercept={handleEditorKeyIntercept}
            onCompleteShortcut={(info) => updateLanguageAssist(info, true)}
            onDefinitionShortcut={(offset) => onGoToDefinition?.(activeTab, getFileText(activeTab), offset)}
            onReferencesShortcut={(offset) => onFindReferences?.(activeTab, getFileText(activeTab), offset)}
            onRenameShortcut={(offset) => {
              // The hints describe the old name: do not leave them over the renamed code.
              if (signatureTimerRef.current) clearTimeout(signatureTimerRef.current);
              setCompletion(null);
              setSignatureHelp(null);
              setCompilerSignatureHelp(null);
              if (typeHoverTimerRef.current) clearTimeout(typeHoverTimerRef.current);
              setHoverInfo(null);
              onRenameSymbol?.(activeTab, getFileText(activeTab), offset);
            }}
            onSaveShortcut={onSaveFile}
            onFormatShortcut={formatActive}
            onFindShortcut={(selected) => openFindWidget("find", selected)}
            onReplaceShortcut={(selected) => openFindWidget("replace", selected)}
            overlay={
              (isAutolangActive || isManifestActive) && (completion || signatureHelp || compilerSignatureHelp) ? (
                <>
                  {compilerSignatureHelp && compilerSignatureHelp.signatures.length > 0 ? (() => {
                    const activeSig =
                      compilerSignatureHelp.signatures[
                        Math.min(compilerSignatureHelp.activeSignature, compilerSignatureHelp.signatures.length - 1)
                      ] ?? compilerSignatureHelp.signatures[0];
                    const paramIdx = Math.max(
                      0,
                      Math.min(compilerSignatureHelp.activeParameter, Math.max(0, activeSig.parameters.length - 1)),
                    );
                    const activeParam = activeSig.parameters[paramIdx];
                    return (
                      <div
                        className="pointer-events-none absolute right-4 top-2 z-20 max-w-[min(36rem,calc(100%-2rem))] rounded-md border border-[var(--os-line)] bg-white/95 px-2.5 py-1.5 font-mono text-[11px] text-[var(--os-fg)] shadow-sm backdrop-blur"
                        role="status"
                        aria-label="Chữ ký hàm"
                      >
                        <div className="truncate">{activeSig.label}</div>
                        {activeSig.parameters.length > 0 ? (
                          <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--os-muted)]">
                            <span>
                              Tham số {paramIdx + 1}/{activeSig.parameters.length}
                            </span>
                            {activeParam ? (
                              <span className="font-semibold text-[var(--os-accent)]">
                                {activeParam.label}: {activeParam.type}
                              </span>
                            ) : null}
                            {compilerSignatureHelp.signatures.length > 1 ? (
                              <span>
                                Overload {compilerSignatureHelp.activeSignature + 1}/
                                {compilerSignatureHelp.signatures.length}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })() : signatureHelp ? (
                    <div
                      className="pointer-events-none absolute right-4 top-2 z-20 max-w-[min(34rem,calc(100%-2rem))] rounded-md border border-[var(--os-line)] bg-white/95 px-2.5 py-1.5 font-mono text-[11px] text-[var(--os-fg)] shadow-sm backdrop-blur"
                      role="status"
                      aria-label="Chữ ký hàm"
                    >
                      <span className="font-semibold text-[var(--os-accent)]">
                        {signatureHelp.callable.owner ? `${signatureHelp.callable.owner}.` : ""}
                        {signatureHelp.callable.name}
                      </span>
                      <span>(</span>
                      {signatureHelp.callable.params.map((p, idx) => (
                        <span key={p.name}>
                          {idx > 0 ? ", " : ""}
                          <span
                            className={
                              idx === signatureHelp.activeParamIndex
                                ? "rounded bg-[var(--os-accent)]/15 px-0.5 font-semibold text-[var(--os-accent)]"
                                : "text-[var(--os-muted)]"
                            }
                          >
                            {p.name}: {p.type}
                            {p.defaultValue !== undefined ? ` = ${p.defaultValue}` : ""}
                          </span>
                        </span>
                      ))}
                      <span>): {signatureHelp.callable.returnType}</span>
                      {signatureHelp.callable.params.length > 0 ? (
                        <div className="mt-0.5 text-[10px] text-[var(--os-muted)]">
                          Tham số {Math.min(signatureHelp.activeParamIndex + 1, signatureHelp.callable.params.length)}/
                          {signatureHelp.callable.params.length}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {completion && typeof document !== "undefined"
                    ? createPortal(
                        <div
                          ref={completionListRef}
                          className="os-scroll fixed z-[1000] max-h-60 w-80 overflow-auto rounded-md border border-[var(--os-line)] bg-white py-1 shadow-xl"
                          style={{ top: completion.topPx, left: completion.leftPx }}
                          role="listbox"
                          aria-label="Gợi ý mã nguồn Autolang"
                        >
                          {completion.items.map((item, idx) => (
                            <button
                              key={`${item.kind}:${item.label}:${idx}`}
                              type="button"
                              role="option"
                              aria-selected={idx === completion.activeIndex}
                              onMouseDown={(event) => {
                                event.preventDefault();
                                applyCompletionItem(item);
                              }}
                              className={cn(
                                "flex w-full items-start justify-between gap-2 px-2.5 py-1.5 text-left text-[11px]",
                                idx === completion.activeIndex
                                  ? "bg-[var(--os-accent)]/14 text-[var(--os-fg)]"
                                  : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-mono font-medium">{item.label}</div>
                                <div className="truncate font-mono text-[10px] text-[var(--os-muted)]">{item.detail}</div>
                              </div>
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-slate-600">
                                {item.kind}
                              </span>
                            </button>
                          ))}
                        </div>,
                        document.body,
                      )
                    : null}
                </>
              ) : null
            }
          />
          {isAutolangActive && hoverInfo ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-1 text-[11px]">
              <span className="min-w-0 truncate font-mono text-[var(--os-fg)]">{hoverInfo.signature}</span>
              {hoverInfo.documentation ? (
                <span className="hidden shrink-0 truncate text-[var(--os-muted)] md:inline">
                  {hoverInfo.documentation}
                </span>
              ) : null}
            </div>
          ) : null}
          {activeIssueBanner ? (
            <button
              type="button"
              onClick={() => onJumpToIssue?.(activeIssueBanner)}
              className={cn(
                "flex shrink-0 items-center gap-2 border-t px-3 py-1 text-left text-[11px] transition-colors",
                activeIssueBanner.severity === "error"
                  ? "border-[#fb7185]/30 bg-[#fff1f2] text-[#9f1239] hover:bg-[#ffe4e6]"
                  : "border-[#f59e0b]/30 bg-[#fffbeb] text-[#92400e] hover:bg-[#fef3c7]",
              )}
            >
              <span className="shrink-0 font-mono font-semibold">
                {activeIssueBanner.line !== undefined ? `Dòng ${activeIssueBanner.line}` : "Lỗi"}
                {activeIssueBanner.column !== undefined ? `:${activeIssueBanner.column}` : ""}
              </span>
              <span className="min-w-0 flex-1 truncate">{activeIssueBanner.message}</span>
              {activeIssueBanner.line !== undefined ? (
                <span className="shrink-0 font-medium underline">Đi tới dòng</span>
              ) : null}
            </button>
          ) : null}
          <div className="@container shrink-0">
          <footer className="flex items-center gap-3 overflow-hidden whitespace-nowrap border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600 [&>span]:shrink-0">
            <span className="hidden min-w-0 max-w-44 shrink! truncate font-mono text-[var(--os-fg)] md:block">{displayPath(activeTab)}</span>
            <span>
              Dòng {cursor.line}, cột {cursor.col}
            </span>
            <span className="@max-md:hidden">{cursor.lineCount} dòng</span>
            <span>{languageLabel(activeTab)}</span>
            {autoSaveHint ? <span className="text-[var(--os-muted)] @max-lg:hidden">{autoSaveHint}</span> : null}
            <span className={cn("ml-auto", (dirtyFiles.has(activeTab) || localDirty) && "font-semibold text-[#b45309]")}>
              {dirtyFiles.has(activeTab) || localDirty ? "Chưa lưu" : "Đã lưu"}
            </span>
          </footer>
          </div>
        </div>
      ) : (
        <div className="os-scroll flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-2 overflow-y-auto p-5 text-center [&>*]:shrink-0">
          <FileCode2 className="mb-1 size-10 text-[var(--os-accent)]" aria-hidden />
          <p className="text-base font-semibold text-[var(--os-fg)]">Mở tệp để bắt đầu</p>
          <p className="mb-2 max-w-64 text-xs leading-relaxed text-slate-600">
            Chọn tệp trong cây thư mục hoặc nhấn Ctrl+P để tìm theo tên.
          </p>
          <ToolButton tone="primary" disabled={!canWrite} onClick={onNewFile}>
            <FilePlus className="size-3" aria-hidden /> Tạo tệp mới
          </ToolButton>
        </div>
      )}
    </div>
  );
});
