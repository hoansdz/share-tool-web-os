"use client";

import { cn } from "@/lib/cn";

/** The sliding track and thumb alone, for buttons that show their own on/off text. */
export function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors forced-colors:border",
        checked ? "bg-[var(--os-accent)]" : "bg-slate-400",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-white shadow-sm transition-transform forced-colors:bg-[CanvasText]",
          checked ? "translate-x-[1.125rem]" : "translate-x-0.5",
        )}
      />
    </span>
  );
}

/** On/off switch used by the shell, the built-in apps and sandboxed apps. Touch area is 36px tall on phones. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  id,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--os-accent)] max-md:min-h-9 disabled:cursor-not-allowed disabled:opacity-45"
    >
      <SwitchTrack checked={checked} />
    </button>
  );
}
