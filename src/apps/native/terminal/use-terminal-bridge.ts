"use client";

import { useEffect } from "react";
import { notifySystem } from "@/components/notifications/notify";
import { HOME, normalizeFsPath } from "@/lib/path";
import { closeApp, openApp, requestCloseApp, openFileWithApp, openFileWithDefault } from "@/runtime/shell/app-host-manager";
import { useClipboardStore } from "@/store/clipboard-store";
import { useSettingsStore } from "@/store/settings-store";
import { useShellStore } from "@/store/shell-store";

interface BridgeRequest {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
}

function linuxPathToWebos(input: string, cwd?: string): string {
  const base = cwd && cwd.startsWith("/home/webos")
    ? `${HOME}${cwd.slice("/home/webos".length)}`
    : HOME;
  if (input.startsWith("/home/webos")) {
    return normalizeFsPath(`${HOME}${input.slice("/home/webos".length)}`, base);
  }
  return normalizeFsPath(input, base);
}

async function executeBridgeCommand(req: BridgeRequest): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const { command, args, cwd } = req;

  try {
    switch (command) {
      case "notify": {
        const message = args.join(" ").trim();
        if (!message) return { ok: false, error: "Thiếu nội dung thông báo." };
        notifySystem("info", message);
        return { ok: true, result: { notified: true } };
      }

      case "clipboard": {
        const store = useClipboardStore.getState();
        if (args[0] === "write") {
          const text = args.slice(1).join(" ");
          store.setText(text);
          return { ok: true, result: { written: true } };
        }
        if (args[0] === "read") {
          return { ok: true, result: { text: store.text } };
        }
        return { ok: false, error: "Dùng: webos clipboard <read|write>" };
      }

      case "window": {
        const shell = useShellStore.getState();
        const windows = shell.order
          .map((id) => shell.windows[id])
          .filter((win): win is NonNullable<typeof win> => Boolean(win))
          .map((win) => ({
            instanceId: win.instanceId,
            appId: win.appId,
            title: win.title,
            minimized: win.minimized,
            maximized: win.maximized,
          }));
        return { ok: true, result: windows };
      }

      case "settings": {
        const settings = useSettingsStore.getState();
        if (args[0] === "get" && args[1]) {
          const key = args[1] as keyof typeof settings;
          const val = settings[key];
          if (typeof val === "function") return { ok: false, error: `Khóa cài đặt không hợp lệ: ${args[1]}` };
          return { ok: true, result: { key: args[1], value: val } };
        }
        return { ok: false, error: "Dùng: webos settings get <key>" };
      }

      case "app": {
        const shell = useShellStore.getState();
        const sub = args[0];
        if (sub === "list") {
          const runningOnly = args.includes("--running");
          const apps = Object.values(shell.apps).map((m) => ({
            id: m.id,
            name: m.name,
            version: m.version,
            engine: m.engine,
          }));
          if (runningOnly) {
            const runningIds = new Set(Object.values(shell.windows).map((w) => w.appId));
            return { ok: true, result: apps.filter((a) => runningIds.has(a.id)) };
          }
          return { ok: true, result: apps };
        }
        if (sub === "info" && args[1]) {
          const manifest = shell.apps[args[1]];
          if (!manifest) return { ok: false, error: `Không tìm thấy ứng dụng: ${args[1]}` };
          return { ok: true, result: manifest };
        }
        if (sub === "open" && args[1]) {
          await openApp(args[1], { newWindow: true });
          return { ok: true, result: { opened: args[1] } };
        }
        if (sub === "close" && args[1]) {
          const target = shell.order.find((id) => shell.windows[id]?.appId === args[1]);
          if (target && shell.windows[target]?.dirty) {
            requestCloseApp(target);
            return { ok: false, error: "Ứng dụng có thay đổi chưa lưu. Hãy xác nhận trong hộp thoại vừa mở." };
          }
          if (target) closeApp(target);
          return { ok: true, result: { closed: Boolean(target) } };
        }
        return { ok: false, error: "Dùng: webos app <list|info|open|close>" };
      }

      case "studio": {
        const target = args[0] ? linuxPathToWebos(args[0], cwd) : undefined;
        await openApp("app-studio", target ? { filePath: target } : undefined);
        return { ok: true, result: { opened: "app-studio", path: target } };
      }

      case "open": {
        const raw = args[0] ?? ".";
        const target = linuxPathToWebos(raw, cwd);
        const opened = await openFileWithDefault(target);
        if (!opened) {
          await openFileWithApp(target, "editor");
        }
        return { ok: true, result: { opened: target } };
      }

      case "run": {
        const raw = args[0] ?? ".";
        const target = linuxPathToWebos(raw, cwd);
        const slug = target.split("/").filter(Boolean).pop() ?? "";
        if (!slug) return { ok: false, error: "Không xác định được mã ứng dụng cần chạy." };
        await openApp(slug, { newWindow: true });
        return { ok: true, result: { launched: slug } };
      }

      default:
        return { ok: false, error: `Lệnh cầu nối không được hỗ trợ: ${command}` };
    }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** Subscribes the active WebOS Desktop window to CLI commands sent by `webos` inside the container. */
export function useTerminalBridge(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/terminal/bridge");
    source.onmessage = (event) => {
      try {
        const req = JSON.parse(event.data) as BridgeRequest;
        if (!req?.id || !req.command) return;
        void executeBridgeCommand(req).then((response) =>
          fetch("/api/terminal/bridge", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: req.id, response }),
          }).catch(() => undefined),
        );
      } catch {
        // Ignore malformed messages
      }
    };
    return () => {
      source.close();
    };
  }, [enabled]);
}
