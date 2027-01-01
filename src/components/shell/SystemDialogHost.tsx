"use client";

import { useCallback } from "react";
import { SystemFilePicker } from "@/apps/native/SystemFilePicker";
import { Dialog, ToolButton } from "@/apps/native/ui";
import { HOME, isInside, normalizeFsPath } from "@/lib/path";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { isPathAllowed, normalizeVirtualPath } from "@/runtime/worker/host/PathSandbox";
import { useSystemDialogStore } from "@/store/dialog-store";
import { IntentChooserDialog } from "./IntentChooserDialog";

function toHomeRelative(absPath: string): string {
  if (absPath === HOME) return "";
  return absPath.startsWith(`${HOME}/`) ? absPath.slice(HOME.length + 1) : "";
}

function resolveHomePath(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const resolved = normalizeFsPath(trimmed, HOME);
  return isInside(resolved, HOME) ? resolved : undefined;
}

export function SystemDialogHost() {
  const active = useSystemDialogStore((state) => state.queue[0] ?? null);
  const dismiss = useSystemDialogStore((state) => state.dismiss);

  const allowed = useCallback(
    (path: string, navigating: boolean) => {
      if (!active) return false;
      const perm = active.fsPermission;
      if (!perm) return false;
      const hasRight = active.mode === "saveFile" ? perm.write : perm.read;
      if (!hasRight) return false;
      try {
        const rel = normalizeVirtualPath(toHomeRelative(path), { allowEmpty: true });
        return (
          isPathAllowed(rel, perm.paths) ||
          (navigating && (!rel || perm.paths.some((p) => p.startsWith(`${rel}/`))))
        );
      } catch {
        return false;
      }
    },
    [active],
  );

  if (!active) return <IntentChooserDialog />;

  // `change` reaches handlers bound to the request id; `dialogresult` reaches `onDialogResult`.
  const answer = (value: string) => {
    dispatchToolEvent(active.instanceId, "change", active.requestId, value);
    dispatchToolEvent(active.instanceId, "dialogresult", active.requestId, value);
  };

  if (active.mode === "confirm") {
    const closeConfirm = (accepted: boolean) => {
      dismiss(active.instanceId, active.requestId);
      const val = accepted ? "1" : "0";
      if (active.onResolve) active.onResolve(val);
      else answer(val);
    };
    return (
      <div className="fixed inset-0 z-[9800]">
        <Dialog title={active.title || `${active.appName} — Xác nhận`} onClose={() => closeConfirm(false)}>
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--os-fg)]">
            {active.message || "Bạn có chắc chắn muốn thực hiện thao tác này?"}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <ToolButton onClick={() => closeConfirm(false)}>{active.cancelLabel || "Hủy"}</ToolButton>
            <ToolButton tone={active.danger ? "danger" : "primary"} onClick={() => closeConfirm(true)}>
              {active.confirmLabel || "Xác nhận"}
            </ToolButton>
          </div>
        </Dialog>
      </div>
    );
  }

  const startDir = resolveHomePath(active.startDir);
  const initialPath = resolveHomePath(active.initialPath);

  const closePicker = () => {
    dismiss(active.instanceId, active.requestId);
    answer("");
  };

  return (
    <div className="fixed inset-0 z-[9800]">
      <SystemFilePicker
        saving={active.mode === "saveFile"}
        folder={active.mode === "selectFolder"}
        startDir={startDir}
        initialPath={initialPath}
        title={active.title}
        allowed={allowed}
        close={closePicker}
        onPick={async (path) => {
          if (!allowed(path, false)) return false;
          const rel = toHomeRelative(path);
          dismiss(active.instanceId, active.requestId);
          answer(rel);
          return true;
        }}
      />
    </div>
  );
}
