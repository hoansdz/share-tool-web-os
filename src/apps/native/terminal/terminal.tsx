"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import "@xterm/xterm/css/xterm.css";
import { HOME, displayPath } from "@/lib/path";
import { useAuthStore } from "@/store/auth-store";
import { useSettingsStore } from "@/store/settings-store";
import {
  buildTerminalWsUrl,
  createRemoteSession,
  deleteRemoteSession,
  requestTerminalAuth,
  type TerminalAuthResponse,
  type TerminalControlMessage,
} from "./client";
import { useTerminalBridge } from "./use-terminal-bridge";
import { LocalTerminalPane } from "./LocalTerminalPane";

type ConnectionState = "idle" | "connecting" | "connected" | "disconnected" | "error";

export interface AgentLaunchRequest {
  nonce: number;
  agentId: string;
  label: string;
  projectRoot: string;
  cwd: string;
  command: string;
  contextFile?: string;
}

interface TerminalTab {
  id: string;
  title: string;
  remoteId?: string;
  kind: "shell" | "agent";
  agentId?: string;
  projectRoot: string;
  cwd: string;
  pendingCommand?: string;
  status: ConnectionState;
  error?: string;
  cols: number;
  rows: number;
}

interface TerminalProps {
  instanceId?: string;
  cliAppId?: string;
  directory?: string;
  agentLaunchRequest?: AgentLaunchRequest | null;
  onDirectory?(cwd: string): void;
  onOpenFile?(path: string): void;
}

const MOBILE_KEYS: ReadonlyArray<{ label: string; data: string; isMod?: "ctrl" | "alt" }> = [
  { label: "ESC", data: "\x1b" },
  { label: "CTRL", data: "", isMod: "ctrl" },
  { label: "ALT", data: "", isMod: "alt" },
  { label: "TAB", data: "\t" },
  { label: "↑", data: "\x1b[A" },
  { label: "↓", data: "\x1b[B" },
  { label: "←", data: "\x1b[D" },
  { label: "→", data: "\x1b[C" },
  { label: "|", data: "|" },
  { label: "/", data: "/" },
  { label: "~", data: "~" },
];

function mapWebosPathToLinux(path?: string): string {
  if (!path || path === HOME || path === "~") return "/home/webos";
  if (path === "/home/webos" || path.startsWith("/home/webos/")) return path;
  if (path.startsWith(`${HOME}/`)) return `/home/webos${path.slice(HOME.length)}`;
  if (path.startsWith("~/")) return `/home/webos${path.slice(1)}`;
  return "/home/webos";
}

function makeLocalTab(index: number, cwd: string, extra?: Partial<TerminalTab>): TerminalTab {
  return {
    id: `local-${Date.now()}-${index}`,
    title: "Bash",
    kind: "shell",
    projectRoot: cwd,
    cwd,
    status: "connecting",
    cols: 120,
    rows: 32,
    ...extra,
  };
}

interface XtermHandle {
  write(data: string | Uint8Array): void;
  clear(): void;
  focus(): void;
  dispose(): void;
  fit(): { cols: number; rows: number };
  findNext(term: string): void;
}

export function TerminalApp(props: TerminalProps) {
  const userId = useAuthStore((state) => state.user.id);
  const fontSize = useSettingsStore((state) => state.terminalFontSize);
  const isOwner = userId === TERMINAL_OWNER_ID;
  useTerminalBridge(isOwner);

  const [mode, setMode] = useState<"local" | "cloud">(() => (props.agentLaunchRequest && isOwner ? "cloud" : "local"));
  const [cloudActivated, setCloudActivated] = useState(() => Boolean(props.agentLaunchRequest && isOwner));
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);

  useEffect(() => {
    if (props.agentLaunchRequest && isOwner) {
      setCloudActivated(true);
      setMode("cloud");
    }
  }, [isOwner, props.agentLaunchRequest]);

  const openCloud = useCallback(() => {
    if (!isOwner) {
      setCloudNotice("Cloud Terminal chỉ dành cho chủ hệ thống.");
      return;
    }
    setCloudNotice(null);
    setCloudActivated(true);
    setMode("cloud");
  }, [isOwner]);

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col bg-[#0f172a]">
      {cloudNotice ? (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-950/60 px-3 py-1.5 text-[11px] text-amber-200">
          {cloudNotice}
        </div>
      ) : null}

      {mode === "cloud" && cloudActivated && isOwner ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900 px-3 py-1 text-[11px] text-slate-300">
            <span>Chế độ Cloud Terminal</span>
            <button
              type="button"
              onClick={() => {
                setCloudNotice(null);
                setMode("local");
              }}
              className="rounded px-2 py-0.5 text-[11px] hover:bg-slate-800 hover:text-white"
            >
              Về Local
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <TerminalWorkspace key={userId} {...props} />
          </div>
        </div>
      ) : (
        <LocalTerminalPane
          initialDir={props.directory}
          fontSize={fontSize}
          onDirectory={props.onDirectory}
          onOpenFile={props.onOpenFile}
          onOpenCloud={openCloud}
        />
      )}
    </div>
  );
}

function TerminalWorkspace({ directory, agentLaunchRequest }: TerminalProps) {
  const initialCwd = mapWebosPathToLinux(directory);
  const authUser = useAuthStore((state) => state.user);
  const fontSize = useSettingsStore((state) => state.terminalFontSize);
  const setFontSize = useSettingsStore((state) => state.setTerminalFontSize);

  const [tabs, setTabs] = useState<TerminalTab[]>(() => [makeLocalTab(1, initialCwd)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0]?.id ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [ctrlArmed, setCtrlArmed] = useState(false);
  const [altArmed, setAltArmed] = useState(false);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const tabCounterRef = useRef(1);
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XtermHandle | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const authRef = useRef<TerminalAuthResponse | null>(null);
  const encoderRef = useRef(new TextEncoder());
  const modRef = useRef({ ctrl: false, alt: false });

  useEffect(() => {
    modRef.current = { ctrl: ctrlArmed, alt: altArmed };
  }, [ctrlArmed, altArmed]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const updateTab = useCallback((tabId: string, patch: Partial<TerminalTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
  }, []);

  const sendBytes = useCallback((data: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    let payload = data;
    if (modRef.current.ctrl && payload.length === 1) {
      const code = payload.toUpperCase().charCodeAt(0);
      if (code >= 64 && code <= 95) {
        payload = String.fromCharCode(code - 64);
      }
      setCtrlArmed(false);
    }
    if (modRef.current.alt) {
      payload = `\x1b${payload}`;
      setAltArmed(false);
    }
    ws.send(encoderRef.current.encode(payload));
  }, []);

  const createTab = useCallback(() => {
    tabCounterRef.current += 1;
    const next = makeLocalTab(tabCounterRef.current, activeTab?.cwd ?? initialCwd);
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
  }, [activeTab?.cwd, initialCwd]);

  // Open or focus an AI agent tab scoped to a specific project without spawning duplicates.
  const handledLaunchNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!agentLaunchRequest || agentLaunchRequest.nonce === handledLaunchNonceRef.current) return;
    handledLaunchNonceRef.current = agentLaunchRequest.nonce;
    const targetCwd = mapWebosPathToLinux(agentLaunchRequest.cwd);
    const targetRoot = mapWebosPathToLinux(agentLaunchRequest.projectRoot);
    const existing = tabs.find(
      (t) =>
        t.kind === "agent" &&
        t.agentId === agentLaunchRequest.agentId &&
        t.projectRoot === targetRoot &&
        t.status !== "error",
    );
    if (existing) {
      setActiveTabId(existing.id);
      xtermRef.current?.focus();
      return;
    }
    tabCounterRef.current += 1;
    const projectName = targetRoot.split("/").filter(Boolean).pop() ?? "";
    const title = projectName ? `${agentLaunchRequest.label} · ${projectName}` : agentLaunchRequest.label;
    const context = agentLaunchRequest.contextFile;
    const command = context && !/[\x00-\x1f\x7f]/.test(context)
      ? "agy './" + context.replaceAll("'", "'\\''") + "'"
      : "agy";
    const next = makeLocalTab(tabCounterRef.current, targetCwd, {
      title,
      kind: "agent",
      agentId: agentLaunchRequest.agentId,
      projectRoot: targetRoot,
      pendingCommand: command,
    });
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
  }, [agentLaunchRequest, tabs]);

  const closeTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (target?.remoteId && authRef.current) {
        void deleteRemoteSession(authRef.current, target.remoteId);
      }
      setTabs((prev) => {
        const remaining = prev.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          tabCounterRef.current += 1;
          const fresh = makeLocalTab(tabCounterRef.current, initialCwd);
          setActiveTabId(fresh.id);
          return [fresh];
        }
        if (activeTabId === tabId) {
          setActiveTabId(remaining[remaining.length - 1].id);
        }
        return remaining;
      });
    },
    [activeTabId, initialCwd, tabs],
  );

  // Keyboard shortcuts for tab management and search only; all other keys pass straight to PTY.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey) return;
      // Another window, or another terminal, owns these keys unless focus is in this one.
      if (!(event.target instanceof Node) || !rootRef.current?.contains(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "t") {
        event.preventDefault();
        createTab();
      } else if (key === "w" && activeTab) {
        event.preventDefault();
        closeTab(activeTab.id);
      } else if (key === "f") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, closeTab, createTab]);

  // Connect active tab to the real Go Terminal Service over WebSocket using xterm.js.
  useEffect(() => {
    if (!activeTab) return;
    const hostEl = containerRef.current;
    if (!hostEl) return;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    const tabId = activeTab.id;

    updateTab(tabId, { status: "connecting", error: undefined });
    hostEl.innerHTML = "";

    const connect = async () => {
      // Load xterm.js addons dynamically so missing packages fail with a clear message instead of crashing WebOS.
      let xtermMod: { Terminal: new (opts: Record<string, unknown>) => any };
      let fitMod: { FitAddon: new () => any };
      let searchMod: { SearchAddon: new () => any };

      try {
        xtermMod = await import("@xterm/xterm");
        fitMod = await import("@xterm/addon-fit");
        searchMod = await import("@xterm/addon-search");
      } catch {
        if (!disposed) {
          updateTab(tabId, {
            status: "error",
            error: "Chưa cài đặt @xterm/xterm, @xterm/addon-fit, @xterm/addon-search. Chạy npm install để kích hoạt Terminal Linux.",
          });
        }
        return;
      }

      if (disposed) return;

      const term = new xtermMod.Terminal({
        fontSize,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        cursorBlink: true,
        convertEol: false,
        scrollback: 5000,
        theme: {
          background: "#0f172a",
          foreground: "#e2e8f0",
          cursor: "#38bdf8",
        },
      });
      const fitAddon = new fitMod.FitAddon();
      const searchAddon = new searchMod.SearchAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);
      // xterm cancels every Tab it sees, which would block the desktop's Alt+Tab.
      term.attachCustomKeyEventHandler((event: KeyboardEvent) => !(event.altKey && event.key === "Tab"));
      term.open(hostEl);
      fitAddon.fit();

      const handle: XtermHandle = {
        write: (data) => term.write(data),
        clear: () => term.clear(),
        focus: () => term.focus(),
        dispose: () => term.dispose(),
        fit: () => {
          fitAddon.fit();
          return { cols: term.cols, rows: term.rows };
        },
        findNext: (q) => searchAddon.findNext(q),
      };
      xtermRef.current = handle;

      const dims = { cols: term.cols || 120, rows: term.rows || 32 };
      updateTab(tabId, dims);

      term.onData((data: string) => {
        sendBytes(data);
      });

      resizeObserver = new ResizeObserver(() => {
        // A minimized window measures 0; keep the shell's size instead of shrinking it.
        if (disposed || hostEl.clientWidth === 0 || hostEl.clientHeight === 0) return;
        const nextDims = handle.fit();
        updateTab(tabId, nextDims);
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          const msg: TerminalControlMessage = { type: "resize", cols: nextDims.cols, rows: nextDims.rows };
          ws.send(JSON.stringify(msg));
        }
      });
      resizeObserver.observe(hostEl);

      try {
        const auth = await requestTerminalAuth();
        if (disposed) return;
        authRef.current = auth;

        let sessionId = activeTab.remoteId;
        if (sessionId) {
          const response = await fetch(auth.serviceUrl + "/v1/terminal/sessions/" + encodeURIComponent(sessionId), {
            headers: { Authorization: "Bearer " + auth.token }, cache: "no-store",
          });
          if (response.status === 404) sessionId = undefined;
          else if (!response.ok) throw new Error("Terminal HTTP " + response.status);
          else if (["closed", "exited"].includes((await response.json()).state)) sessionId = undefined;
        }
        if (disposed) return;
        const fresh = !sessionId;
        sessionId ??= (await createRemoteSession(auth, {
            title: activeTab.title,
            cwd: activeTab.cwd,
            cols: dims.cols,
            rows: dims.rows,
          })).id;

        if (disposed) {
          if (fresh) void deleteRemoteSession(auth, sessionId);
          return;
        }
        updateTab(tabId, { remoteId: sessionId });

        const ws = new WebSocket(buildTerminalWsUrl(auth, sessionId));
        ws.binaryType = "arraybuffer";
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) return;
          const msg: TerminalControlMessage = { type: "resize", cols: dims.cols, rows: dims.rows };
          ws.send(JSON.stringify(msg));
          term.focus();
        };

        ws.onmessage = (event) => {
          if (disposed) return;
          if (event.data instanceof ArrayBuffer) {
            term.write(new Uint8Array(event.data));
            return;
          }
          if (typeof event.data === "string") {
            try {
              const ctrl = JSON.parse(event.data) as TerminalControlMessage;
              if (ctrl.type === "error" && ctrl.message) {
                updateTab(tabId, { status: "error", error: ctrl.message });
              } else if (ctrl.type === "exit") {
                updateTab(tabId, { status: "disconnected" });
              } else if (ctrl.type === "status" && ctrl.status === "connected") {
                const command = activeTab.pendingCommand ?? (fresh && activeTab.kind === "agent" ? "agy" : undefined);
                if (command) ws.send(encoderRef.current.encode(command + "\r"));
                updateTab(tabId, { status: "connected", error: undefined, pendingCommand: undefined });
              }
            } catch {
              term.write(event.data);
            }
          }
        };

        ws.onerror = () => {
          if (!disposed) {
            updateTab(tabId, {
              status: "error",
              error: "Không thể kết nối tới Go Terminal Service qua WebSocket.",
            });
          }
        };

        ws.onclose = () => {
          if (!disposed) {
            setTabs((prev) =>
              prev.map((t) => (t.id === tabId && t.status === "connected" ? { ...t, status: "disconnected" } : t)),
            );
          }
        };
      } catch (cause) {
        if (!disposed) {
          updateTab(tabId, {
            status: "error",
            error: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
    };

    void connect();

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      wsRef.current?.close();
      wsRef.current = null;
      xtermRef.current?.dispose();
      xtermRef.current = null;
    };
  }, [activeTab?.id, authUser.id, authUser.name, fontSize, reconnectNonce, sendBytes, updateTab]);

  const statusText: Record<ConnectionState, string> = {
    idle: "Sẵn sàng",
    connecting: "Đang kết nối",
    connected: "Đã kết nối",
    disconnected: "Đã ngắt kết nối",
    error: "Lỗi kết nối",
  };

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-[#0f172a] text-slate-200">
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-700 bg-slate-900 px-2 py-1">
        <div className="os-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs",
                tab.id === activeTab?.id
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200",
              )}
            >
              <span className="max-w-32 truncate font-mono">{tab.title}</span>
              <button
                type="button"
                aria-label={`Đóng tab ${tab.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  closeTab(tab.id);
                }}
                className="rounded p-0.5 hover:bg-slate-700"
              >
                <X className="size-3" aria-hidden />
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          aria-label="Mở tab mới"
          title="Tab mới (Ctrl+Shift+T)"
          onClick={createTab}
          className="grid size-7 shrink-0 place-items-center rounded text-slate-300 hover:bg-slate-800"
        >
          <Plus className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Tìm kiếm"
          title="Tìm kiếm (Ctrl+Shift+F)"
          onClick={() => setSearchOpen((open) => !open)}
          className="grid size-7 shrink-0 place-items-center rounded text-slate-300 hover:bg-slate-800"
        >
          <Search className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Giảm cỡ chữ"
          onClick={() => setFontSize(fontSize - 1)}
          className="grid size-7 shrink-0 place-items-center rounded text-xs text-slate-300 hover:bg-slate-800"
        >
          A-
        </button>
        <button
          type="button"
          aria-label="Tăng cỡ chữ"
          onClick={() => setFontSize(fontSize + 1)}
          className="grid size-7 shrink-0 place-items-center rounded text-xs text-slate-300 hover:bg-slate-800"
        >
          A+
        </button>
        <button
          type="button"
          aria-label="Xóa màn hình"
          onClick={() => xtermRef.current?.clear()}
          className="grid size-7 shrink-0 place-items-center rounded text-slate-300 hover:bg-slate-800"
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Kết nối lại"
          title="Kết nối lại"
          onClick={() => setReconnectNonce((n) => n + 1)}
          className="grid size-7 shrink-0 place-items-center rounded text-slate-300 hover:bg-slate-800"
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </button>
      </div>

      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-1.5">
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && searchQuery) {
                xtermRef.current?.findNext(searchQuery);
              }
            }}
            placeholder="Tìm trong terminal..."
            className="min-w-0 flex-1 rounded bg-slate-800 px-2 py-1 font-mono text-xs text-white outline-none"
          />
          <button
            type="button"
            onClick={() => searchQuery && xtermRef.current?.findNext(searchQuery)}
            className="rounded bg-slate-700 px-2 py-1 text-xs text-white hover:bg-slate-600"
          >
            Tìm
          </button>
          <button
            type="button"
            aria-label="Đóng tìm kiếm"
            onClick={() => setSearchOpen(false)}
            className="rounded p-1 text-slate-400 hover:text-white"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="h-full w-full" />
        {activeTab?.status === "error" || activeTab?.status === "disconnected" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f172a]/95 p-6 text-center">
            <p className="max-w-lg text-sm font-medium text-white">
              {activeTab.status === "error" ? "Không thể kết nối Linux Terminal" : "Phiên Terminal đã ngắt kết nối"}
            </p>
            {activeTab.error ? <p className="max-w-lg font-mono text-xs text-slate-300">{activeTab.error}</p> : null}
            <button
              type="button"
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="rounded bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              Kết nối lại
            </button>
          </div>
        ) : null}
      </div>

      {/* Mobile virtual helper key bar */}
      <div className="os-scroll flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-700 bg-slate-900 px-2 py-1 md:hidden">
        {MOBILE_KEYS.map((item) => {
          const active = (item.isMod === "ctrl" && ctrlArmed) || (item.isMod === "alt" && altArmed);
          return (
            <button
              key={item.label}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (item.isMod === "ctrl") setCtrlArmed((v) => !v);
                else if (item.isMod === "alt") setAltArmed((v) => !v);
                else sendBytes(item.data);
                xtermRef.current?.focus();
              }}
              className={cn(
                "shrink-0 rounded px-2 py-1 font-mono text-xs",
                active ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-200",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-slate-700 bg-slate-900 px-3 py-1 font-mono text-[11px] text-slate-400">
        <span>{activeTab ? statusText[activeTab.status] : "Sẵn sàng"}</span>
        <span className="truncate px-2">{displayPath(directory ?? HOME)}</span>
        <span>
          {activeTab ? `${activeTab.cols} × ${activeTab.rows}` : "120 × 32"} · UTF-8
        </span>
      </div>
    </div>
  );
}
