"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export const FIELD = "w-full rounded-lg border border-[var(--os-line)] bg-white px-3 text-[13px]";

export function Button({
  children,
  onClick,
  disabled,
  tone = "plain",
}: {
  children: ReactNode;
  onClick(): void;
  disabled?: boolean;
  tone?: "plain" | "primary" | "danger";
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11",
        tone === "primary"
          ? "border-transparent bg-[var(--os-accent)] text-white hover:opacity-90"
          : "border-[var(--os-line)] bg-white hover:bg-[var(--os-line-soft)]",
        tone === "danger" ? "text-red-700" : tone === "plain" && "text-[var(--os-fg)]",
      )}
    >
      {children}
    </button>
  );
}

export function CopyButton({ text, label = "Sao chép", tone }: { text: string; label?: string; tone?: "primary" }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      tone={tone}
      onClick={() => {
        // `clipboard` is missing on pages served without HTTPS.
        const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));
        write.then(() => setState("done"), () => setState("failed"));
      }}
    >
      <span aria-live="polite">
        {state === "done" ? "Đã sao chép" : state === "failed" ? "Không sao chép được" : label}
      </span>
    </Button>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-600">{label}</span>
      <span className="flex gap-2">
        <input readOnly value={value} onFocus={(e) => e.target.select()} className={cn(FIELD, "h-8 font-mono max-md:h-11")} />
        <CopyButton text={value} />
      </span>
    </label>
  );
}

export const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
