import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { startTerminalApp } from "@/runtime/shell/app-host-manager";
import type { AppHost } from "@/runtime/shell/app-host";
import type { TerminalOutput } from "@/runtime/contracts/messages";
import type { CliRequest, TermLine } from "./commands";

type Prompt = { owner: string; text: string; password: boolean; waiting: boolean };
type Process = { stop: AbortController; host?: AppHost; seq: number; interrupt: boolean; waiting: boolean };

export function formatOutput(lines: TermLine[], op: TerminalOutput, color?: string, background?: string): TermLine[] {
  if (op.op === "clear") return [];
  const last = lines.at(-1);
  if (op.op === "progress") {
    const percent = Math.max(0, Math.min(100, op.value));
    const n = Math.round(percent / 5);
    const text = "[" + "█".repeat(n) + "·".repeat(20 - n) + "] " + percent + "%";
    return [...lines.slice(-399, last?.progress ? -1 : undefined), { text, color, background, progress: true }];
  }
  if (op.op !== "print" && op.op !== "println") return lines;
  const prior = last?.partial ? last.text : "";
  const text = (prior + op.text).slice(-32768);
  return [...lines.slice(-399, last?.partial ? -1 : undefined), { text, color, background, partial: op.op === "print" }];
}

export function useCli(setLines: Dispatch<SetStateAction<TermLine[]>>, userId: string) {
  const active = useRef<Process | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  useEffect(() => {
    setPrompt(null);
    return () => {
      active.current?.stop.abort();
      active.current = null;
    };
  }, [userId]);

  const start = useCallback(({ appId, name, args }: CliRequest) => {
    if (active.current) return;
    const proc: Process = { stop: new AbortController(), seq: 0, interrupt: false, waiting: false };
    active.current = proc;
    const busy = { owner: appId, text: "…", password: false, waiting: false };
    setPrompt(busy);
    let question: Prompt | null = null;
    let status: number | undefined;
    let fg: string | undefined;
    let bg: string | undefined;
    const finish = (error?: string) => {
      if (active.current !== proc) return;
      proc.stop.abort();
      active.current = null;
      setPrompt(null);
      if (error) setLines((prev) => [...prev.slice(-399), { text: error, tone: "err" }]);
    };
    const output = (op: TerminalOutput) => {
      if (proc.stop.signal.aborted || status !== undefined) return;
      if (op.op === "exit") { status = op.value; return; }
      if (op.op === "prompt" || op.op === "password") {
        question = { owner: appId, text: op.text.slice(0, 160) || ">", password: op.op === "password", waiting: true };
        return;
      }
      if (op.op === "color") {
        const valid = /^(?:#[a-f0-9]{3}|#[a-f0-9]{6}|red|green|blue|black|white|yellow|orange|purple|gray|cyan)$/i;
        const [a, b] = op.text.split(/\s+/);
        fg = valid.test(a) ? a : undefined;
        bg = b && valid.test(b) ? b : undefined;
        return;
      }
      const color = fg, background = bg;
      setLines((prev) => formatOutput(prev, op, color, background));
    };
    void startTerminalApp(appId, name, args, proc.stop.signal, {
      onTerminal: output,
      onLog: (text) => output({ op: "println", text }),
      onResult(result) {
        if (active.current !== proc) return;
        if (!result.ok) return finish(result.error?.message ?? "Lỗi chạy lệnh");
        if (proc.interrupt) return finish();
        if (status !== undefined || !question) return finish(status ? "Mã thoát " + status : undefined);
        proc.waiting = true;
        setPrompt(question);
        question = null;
      },
    }).then((host) => { proc.host = host; }).catch((error) => finish(String(error)));
  }, [setLines]);

  function send(value: string, interrupt = false) {
    const proc = active.current;
    if (!proc) return false;
    if (interrupt && (!proc.waiting || !proc.host)) {
      proc.stop.abort();
      active.current = null;
      setPrompt(null);
      return true;
    }
    if (!proc.waiting || !proc.host) return true;
    proc.waiting = false;
    proc.interrupt = interrupt;
    setPrompt((prev) => prev && { ...prev, text: "…", waiting: false, password: false });
    proc.host.sendEvent({ type: "change", nodeId: interrupt ? "interrupt" : "input", value, seq: ++proc.seq });
    return true;
  }
  return { prompt, start, send };
}
