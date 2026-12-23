"use client";

import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useShellStore } from "@/store/shell-store";
import { WindowFrame } from "./WindowFrame";

export const DesktopWindows = memo(function DesktopWindows() {
  const order = useShellStore(useShallow((state) => state.order));
  return (
    // z-[2] makes this its own layer: a window's z only ranks it among windows, so none can rise
    // above the taskbar, the launcher or a system dialog.
    <div className="pointer-events-none absolute inset-0 z-[2] overflow-hidden">
      {order.map((instanceId) => (
        <WindowFrame key={instanceId} instanceId={instanceId} />
      ))}
    </div>
  );
});
