"use client";

import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useShellStore } from "@/store/shell-store";
import { WindowFrame } from "./WindowFrame";

export const DesktopWindows = memo(function DesktopWindows() {
  const order = useShellStore(useShallow((state) => state.order));
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {order.map((instanceId) => (
        <WindowFrame key={instanceId} instanceId={instanceId} />
      ))}
    </div>
  );
});
