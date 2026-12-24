"use client";

import {
  Activity,
  Calculator,
  CalendarClock,
  Code2,
  FilePenLine,
  FolderOpen,
  LayoutGrid,
  NotebookPen,
  PlugZap,
  Settings2,
  SquareTerminal,
  Store,
  Timer,
} from "lucide-react";
import type { AppIcon as AppIconName } from "@/apps/registry";
import { cn } from "@/lib/cn";

const ICONS = {
  notebook: NotebookPen,
  plug: PlugZap,
  folder: FolderOpen,
  editor: FilePenLine,
  terminal: SquareTerminal,
  store: Store,
  settings: Settings2,
  monitor: Activity,
  calculator: Calculator,
  timer: Timer,
  code: Code2,
  calendar: CalendarClock,
  activity: Activity,
} satisfies Record<AppIconName, typeof LayoutGrid>;

const GRADIENTS: Record<string, string> = {
  amber: "linear-gradient(145deg, #ffd75e 0%, #ff9f0a 100%)",
  cyan: "linear-gradient(145deg, #5ad7ff 0%, #0a84ff 100%)",
  blue: "linear-gradient(145deg, #77b9ff 0%, #2f6fed 100%)",
  violet: "linear-gradient(145deg, #c4a8ff 0%, #7b4dea 100%)",
  green: "linear-gradient(145deg, #8ce99a 0%, #17a86a 100%)",
  rose: "linear-gradient(145deg, #ff9db5 0%, #e8446f 100%)",
  slate: "linear-gradient(145deg, #b6c2d4 0%, #52627c 100%)",
};

/** macOS-style app tile: the glyph scales with the tile, including in the dock. */
export function AppIcon({
  icon,
  accent = "cyan",
  className,
}: {
  icon: AppIconName;
  accent?: string;
  className?: string;
}) {
  const Icon = ICONS[icon] ?? LayoutGrid;
  return (
    <span
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-[22%] text-white shadow-[inset_0_1px_0_rgb(255_255_255_/_0.35),0_2px_6px_rgb(0_0_0_/_0.3)]",
        className,
      )}
      style={{ backgroundImage: GRADIENTS[accent] ?? GRADIENTS.cyan }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
      <Icon className="relative h-[46%] w-[46%]" strokeWidth={2.2} aria-hidden />
    </span>
  );
}
