"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { displayPath } from "@/lib/path";
import { autocompleteLocalInput, executeLocalCommand, normalizeLocalStartDir } from "./local-shell";

interface HistoryEntry {
  id: number;
  prompt: string;
  command: string;
  output: string;
  error?: boolean;
}

export interface LocalTerminalPaneProps {
  initialDir?: string;
  fontSize?: number;
  onDirectory?(cwd: string): void;
  onOpenFile?(path: string): void;
  onOpenCloud(command?: string): void;
}

const CMD_HISTORY_STORAGE_KEY = "webos.terminal.history";

function readCmdHistory(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(CMD_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string").slice(-200);
  } catch {
    return [];
  }
}

function saveCmdHistory(history: string[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CMD_HISTORY_STORAGE_KEY, JSON.stringify(history.slice(-200)));
  } catch {
    /* ignore storage errors */
  }
}

export function LocalTerminalPane({
  initialDir,
  fontSize = 13,
  onDirectory,
  onOpenFile,
  onOpenCloud,
}: LocalTerminalPaneProps) {
  const [cwd, setCwd] = useState(() => normalizeLocalStartDir(initialDir));
  const [entries, setEntries] = useState<HistoryEntry[]>([
    {
      id: 0,
      prompt: "",
      command: "",
      output: "WebOS Terminal — gõ `help` để xem danh sách lệnh (gồm `atl build`, `atl check`, `terminal --cloud`).",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>(readCmdHistory);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [running, setRunning] = useState(false);

  const nextIdRef = useRef(1);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [entries, running]);

  const updateCwd = useCallback(
    (next: string) => {
      setCwd(next);
      onDirectory?.(next);
    },
    [onDirectory],
  );

  const runLine = useCallback(
    async (raw: string) => {
      const prompt = displayPath(cwd);
      const trimmed = raw.trim();
      setDraft("");
      setHistoryIdx(-1);

      if (trimmed) {
        setCmdHistory((prev) => {
          const next = [...prev.slice(-199), trimmed];
          saveCmdHistory(next);
          return next;
        });
      }

      const id = nextIdRef.current++;
      let cleared = false;
      setRunning(true);
      try {
        const res = await executeLocalCommand(raw, {
          cwd,
          history: trimmed ? [...cmdHistory, trimmed] : cmdHistory,
          setCwd: updateCwd,
          clear: () => {
            cleared = true;
            setEntries([]);
          },
          openCloud: onOpenCloud,
          openFile: onOpenFile,
        });
        if (!cleared) {
          setEntries((prev) => [
            ...prev,
            { id, prompt, command: raw, output: res.output, error: res.error },
          ]);
        }
      } finally {
        setRunning(false);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    },
    [cmdHistory, cwd, onOpenCloud, onOpenFile, updateCwd],
  );

  const promptLabel = `${displayPath(cwd)} $`;

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col bg-[#0c0e14] font-mono text-slate-100"
      style={{ fontSize }}
      onClick={() => {
        if (window.getSelection()?.toString()) return;
        inputRef.current?.focus();
      }}
    >
      <div ref={scrollRef} className="os-scroll min-h-0 flex-1 overflow-auto px-3 py-2.5 leading-relaxed">
        {entries.map((entry) => (
          <div key={entry.id} className="mb-1.5 whitespace-pre-wrap break-words">
            {entry.command || entry.prompt ? (
              <div>
                <span className="text-sky-400">{entry.prompt} $</span>{" "}
                <span className="text-white">{entry.command}</span>
              </div>
            ) : null}
            {entry.output ? (
              <div className={entry.error ? "text-rose-300" : "text-slate-300"}>{entry.output}</div>
            ) : null}
          </div>
        ))}

        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!running) void runLine(draft);
          }}
        >
          <span className="shrink-0 text-sky-400">{promptLabel}</span>
          <input
            ref={inputRef}
            autoFocus
            value={draft}
            disabled={running}
            spellCheck={false}
            autoComplete="off"
            aria-label="Nhập lệnh Local Terminal"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                if (cmdHistory.length === 0) return;
                const next = historyIdx < 0 ? cmdHistory.length - 1 : Math.max(0, historyIdx - 1);
                setHistoryIdx(next);
                setDraft(cmdHistory[next] ?? "");
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                if (historyIdx < 0) return;
                const next = historyIdx + 1;
                if (next >= cmdHistory.length) {
                  setHistoryIdx(-1);
                  setDraft("");
                } else {
                  setHistoryIdx(next);
                  setDraft(cmdHistory[next] ?? "");
                }
              } else if (event.key === "Tab" && !event.altKey) {
                event.preventDefault();
                void autocompleteLocalInput(draft, cwd).then((completed) => {
                  if (completed !== null) setDraft(completed);
                });
              } else if (event.ctrlKey && event.key.toLowerCase() === "l") {
                event.preventDefault();
                setEntries([]);
              } else if (event.ctrlKey && event.key.toLowerCase() === "c") {
                event.preventDefault();
                setEntries((prev) => [
                  ...prev,
                  { id: nextIdRef.current++, prompt: displayPath(cwd), command: `${draft}^C`, output: "" },
                ]);
                setDraft("");
                setHistoryIdx(-1);
              }
            }}
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-white caret-slate-200 shadow-none outline-none ring-0 focus:border-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 disabled:opacity-60"
            style={{ outline: "none", boxShadow: "none" }}
          />
        </form>
      </div>
    </div>
  );
}
