"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronRight, SquareTerminal, Trash2 } from "lucide-react";
import { HOME, displayPath } from "@/lib/path";
import { useAuthStore } from "@/store/auth-store";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";
import { cn } from "@/lib/cn";
import { completeCommand, runCommand, type TermLine } from "./commands";
import { createTerminalCommandContext } from "./context";

import { useCli } from "./use-cli";

const WELCOME: TermLine[] = [
  { text: "WebOS Terminal", tone: "accent" },
  { text: "Gõ help để xem lệnh hệ thống hoặc commands để xem lệnh ứng dụng.", tone: "muted" },
  { text: "" },
];

const TONE_CLASS: Record<NonNullable<TermLine["tone"]>, string> = {
  out: "text-[var(--os-fg)]",
  err: "text-[#c2410c]",
  muted: "text-[var(--os-muted)]",
  accent: "text-[var(--os-accent)]",
  warn: "text-[#b45309]",
};

/** Memoized history list: typing in the prompt never re-renders terminal output DOM. */
const TerminalLog = memo(function TerminalLog({
  lines,
  busy,
}: {
  lines: readonly TermLine[];
  busy: boolean;
}) {
  return (
    <>
      {lines.map((line, index) => (
        <div
          key={index}
          style={{ color: line.color, backgroundColor: line.background }}
          className={cn("whitespace-pre-wrap [overflow-wrap:anywhere] leading-[1.65]", TONE_CLASS[line.tone ?? "out"])}
        >
          {line.text || "\u00a0"}
        </div>
      ))}
      {busy ? <div className="text-[var(--os-muted)]">…</div> : null}
    </>
  );
});

const TerminalPrompt = memo(function TerminalPrompt({
  prompt, historyStore, interactive, password, waiting,
  fontSize,
  inputRef,
  onExecute,
  onClear,
  onInterrupt,
  onComplete,
}: {
  prompt: string;
  historyStore: string[];
  interactive: boolean;
  password: boolean;
  waiting: boolean;
  fontSize: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onExecute(command: string): void;
  onClear(): void;
  onInterrupt(currentInput: string): void;
  onComplete(currentInput: string): Promise<string | null>;
}) {
  const [input, setInput] = useState("");
  const [historyIndex, setHistoryIndex] = useState(-1);

  const submit = () => {
    if (!waiting) return;
    const value = input;
    setInput("");
    setHistoryIndex(-1);
    onExecute(value);
  };

  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 font-mono focus-within:border-[var(--os-accent)]">
      {!interactive && <ChevronRight className="size-4 shrink-0 text-[var(--os-accent)]" aria-hidden />}
      <span className={cn("os-scroll max-h-16 max-w-[45%] overflow-y-auto break-words whitespace-pre-wrap font-medium text-[var(--os-accent)]", !interactive && "hidden truncate @md:inline")} style={{ fontSize }}>
        {prompt}
      </span>
      <input
        ref={inputRef}
        enterKeyHint="send"
        type={password ? "password" : "text"}
        readOnly={!waiting}
        maxLength={16384}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && waiting) {
            event.preventDefault();
            submit();
          } else if (interactive && ["ArrowUp", "ArrowDown", "Tab"].includes(event.key)) {
            return;
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            if (historyStore.length === 0) return;
            const next = historyIndex < 0 ? historyStore.length - 1 : Math.max(0, historyIndex - 1);
            setHistoryIndex(next);
            setInput(historyStore[next] ?? "");
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            if (historyIndex < 0) return;
            const next = historyIndex + 1;
            if (next >= historyStore.length) {
              setHistoryIndex(-1);
              setInput("");
            } else {
              setHistoryIndex(next);
              setInput(historyStore[next] ?? "");
            }
          } else if (event.key === "Tab") {
            event.preventDefault();
            void onComplete(input).then((completed) => {
              if (completed) setInput(completed);
            });
          } else if (event.key === "l" && event.ctrlKey) {
            event.preventDefault();
            onClear();
          } else if (event.key === "c" && event.ctrlKey) {
            event.preventDefault();
            onInterrupt(input);
            setInput("");
          }
        }}
        placeholder={interactive ? "" : "Nhập lệnh hoặc gõ 'help'..."}
        className="min-w-0 flex-1 bg-transparent font-mono text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)]"
        style={{ fontSize }}
        aria-label={interactive ? prompt : "Lệnh terminal"}
        autoComplete={password ? "new-password" : "off"}
        autoCapitalize="off"
        spellCheck={false}
      />
      <button type="button" aria-label={interactive ? "Gửi câu trả lời" : "Chạy lệnh"} disabled={!waiting}
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--os-accent)] text-white disabled:opacity-40 hover:brightness-95"
        onMouseDown={(event) => event.preventDefault()} onClick={() => { submit(); inputRef.current?.focus(); }}>
        <ArrowUp className="size-4" aria-hidden />
      </button>
    </div>
  );
});

interface TerminalProps {
  instanceId?: string;
  cliAppId?: string;
  directory?: string;
  onDirectory?(cwd: string): void;
  onOpenFile?(path: string): void;
}

export function TerminalApp(props: TerminalProps) {
  const user = useAuthStore((state) => state.user.id);
  return <TerminalSession key={user} {...props} />;
}

function TerminalSession({ cliAppId, directory, onDirectory, onOpenFile }: TerminalProps) {
  const [historyStore] = useState<string[]>([]);
  const [lines, setLines] = useState<TermLine[]>(cliAppId ? [] : directory ? [WELCOME[1]] : WELCOME);
  const [localCwd, setCwd] = useState(HOME);
  const cwd = directory ?? localCwd;
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fontSize = useSettingsStore((state) => state.terminalFontSize);
  const setFontSize = useSettingsStore((state) => state.setTerminalFontSize);
  const activeUser = useAuthStore((state) => state.user);
  const activeAppId = useShellStore((state) =>
    state.activeId ? (state.windows[state.activeId]?.appId ?? null) : null,
  );
  const { prompt: cli, send, start } = useCli(setLines, activeUser.id);
  const cliName = useShellStore((state) => cliAppId ? state.apps[cliAppId]?.terminal?.commands[0] : undefined);
  useEffect(() => {
    if (cliAppId && cliName) start({ appId: cliAppId, name: cliName, args: [] });
  }, [cliAppId, cliName, start]);
  useEffect(() => {
    if (!cli || cli.waiting) inputRef.current?.focus({ preventScroll: true });
  }, [cli]);
  const prompt = cli ? cli.text : directory ? displayPath(cwd) + "$" : `${activeUser.name}@webos:${displayPath(cwd)}$`;

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lines, busy]);

  useEffect(() => {
    if (!directory && activeAppId === "terminal") {
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }, [activeAppId, directory]);

  const append = useCallback((next: TermLine[]) => {
    setLines((current) => [...current.slice(-400), ...next]);
  }, []);

  const context = useCallback(
    () => createTerminalCommandContext({ cwd, history: historyStore, onOpenFile }),
    [cwd, historyStore, onOpenFile],
  );

  const execute = useCallback(
    async (raw: string) => {
      if (send(raw)) {
        if (cli?.waiting) append([{ text: prompt + (cli.password ? "" : " " + raw), tone: "muted" }]);
        return;
      }
      if (busy) return;
      const command = raw.trim();
      append([{ text: `${prompt} ${raw}`, tone: "accent" }]);
      if (!command) return;
      historyStore.push(command);
      if (historyStore.length > 200) historyStore.shift();
      setBusy(true);
      try {
        const result = await runCommand(raw, context());
        if (result.cli) return start(result.cli);
        if (result.clear) setLines([]);
        else append(result.lines.length > 0 ? result.lines : [{ text: "" }]);
        if (result.cwd) (onDirectory ?? setCwd)(result.cwd);
      } catch (cause) {
        append([{ text: cause instanceof Error ? cause.message : String(cause), tone: "err" }]);
      } finally {
        setBusy(false);
      }
    },
    [append, context, prompt, busy, send, start, cli, historyStore, onDirectory],
  );

  const handleComplete = useCallback(
    (currentInput: string) => completeCommand(currentInput, context()),
    [context],
  );

  const handleClear = useCallback(() => setLines([]), []);

  const handleInterrupt = (currentInput: string) => {
    send("", true);
    append([{ text: cli ? "^C" : prompt + " " + currentInput + "^C", tone: "muted" }]);
  };

  const focusPromptIfNotSelecting = (target: HTMLElement) => {
    if (target.closest("button, input, textarea, select")) return;
    const selection = typeof window === "undefined" ? "" : window.getSelection()?.toString() ?? "";
    if (selection) return;
    inputRef.current?.focus({ preventScroll: true });
  };

  return (
    <div
      className="@container flex h-full min-h-0 flex-col bg-white text-slate-800"
      onClick={(event) => focusPromptIfNotSelecting(event.target as HTMLElement)}
    >
      <div className={cn("flex shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1", directory && !cli && "hidden")}>
        <SquareTerminal className="size-4 shrink-0 text-[var(--os-accent)]" aria-hidden />
        <span className="max-w-[38%] truncate font-mono text-xs font-semibold">{cli ? "CLI · " + cli.owner : "atlsh"}</span>
        <span className="min-w-0 truncate font-mono text-xs text-slate-500" title={displayPath(cwd)}>{displayPath(cwd)}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {cli && <button type="button" className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700" onClick={() => handleInterrupt("")}>Dừng ^C</button>}
          <button
            type="button"
            onClick={() => setFontSize(fontSize - 1)}
            className="grid size-7 place-items-center rounded-md text-xs text-slate-600 hover:bg-slate-200 max-md:size-8"
            aria-label="Giảm cỡ chữ"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => setFontSize(fontSize + 1)}
            className="grid size-7 place-items-center rounded-md text-xs text-slate-600 hover:bg-slate-200 max-md:size-8"
            aria-label="Tăng cỡ chữ"
          >
            A+
          </button>
          <button
            type="button"
            onClick={() => setLines([])}
            title="Xóa màn hình (Ctrl+L)"
            aria-label="Xóa màn hình"
            className="grid size-7 place-items-center rounded-md text-slate-600 hover:bg-slate-200 max-md:size-8"
          >
            <Trash2 className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      <div ref={scrollRef} role="log" aria-label="Kết quả lệnh" className="os-scroll min-h-0 flex-1 overflow-auto px-4 py-3 font-mono" style={{ fontSize }}>
        <TerminalLog lines={lines} busy={busy} />
      </div>

      <TerminalPrompt
        key={cli ? (cli.waiting ? "answer" : "running") : "shell"}
        prompt={prompt}
        historyStore={historyStore}
        interactive={!!cli}
        password={!!cli?.password}
        waiting={cli ? cli.waiting : !busy}
        fontSize={fontSize}
        inputRef={inputRef}
        onExecute={(cmd) => void execute(cmd)}
        onClear={handleClear}
        onInterrupt={handleInterrupt}
        onComplete={handleComplete}
      />
    </div>
  );
}
