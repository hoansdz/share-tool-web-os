"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Search, Trash2 } from "lucide-react";
import { resolveAppVisual } from "@/apps/app-visual";
import { isBuiltInDefaultApp, listBuiltInApps, type AppIcon as AppIconName } from "@/apps/registry";
import { AppIcon } from "@/components/shell/AppIcon";
import { notifySystem } from "@/components/notifications/notify";
import { MOBILE_MEDIA_QUERY, manifestSupportsMobile } from "@/lib/mobile-support";
import { osFs } from "@/lib/os-fs";
import { HOME, displayPath } from "@/lib/path";
import { useMediaQuery } from "@/lib/use-media-query";
import { minimizeAllWindows, openApp, openFileWithDefault, requestUninstallApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useOpenWithStore } from "@/store/open-with-store";
import { useShellStore } from "@/store/shell-store";
import { cn } from "@/lib/cn";
import { foldSearchText } from "@/lib/search-text";
import { findMatchRange, rankApp } from "./search-rank";

function renderHighlighted(text: string, needle: string) {
  const range = findMatchRange(text, needle);
  if (!range) return text;
  return (
    <>
      {text.slice(0, range.start)}
      <mark className="bg-transparent font-bold text-inherit underline">
        {text.slice(range.start, range.end)}
      </mark>
      {text.slice(range.end)}
    </>
  );
}

type SpotlightEntry =
  | {
      kind: "app";
      key: string;
      id: string;
      icon: AppIconName;
      accent: string;
      title: string;
      subtitle: string;
      badge: string;
    }
  | {
      kind: "file";
      key: string;
      path: string;
      title: string;
      subtitle: string;
      badge: string;
    }
  | {
      kind: "math";
      key: string;
      title: string;
      subtitle: string;
      badge: string;
    }
  | {
      kind: "action";
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      run(): void;
    };

async function collectHomeFiles(): Promise<Array<{ name: string; path: string }>> {
  const out: Array<{ name: string; path: string }> = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 3 || out.length >= 120) return;
    const entries = await osFs.list(dir).catch(() => []);
    for (const entry of entries) {
      if (entry.kind === "file") out.push({ name: entry.name, path: entry.path });
      else await walk(entry.path, depth + 1);
      if (out.length >= 120) break;
    }
  };
  await walk(HOME, 0);
  return out;
}

function tryEvaluateMath(raw: string): string | null {
  const trimmed = raw.trim();
  const expr = trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
  if (!expr || !/[+\-*/%()]/.test(expr)) return null;
  if (!/^[0-9+\-*/().%\s]+$/.test(expr)) return null;
  try {
    const fn = new Function(`return (${expr})`);
    const val = fn();
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(Math.round(val * 1e10) / 1e10);
    }
    return null;
  } catch {
    return null;
  }
}

/** Universal Spotlight launcher: apps, ~/home files, quick math and system actions. */
export function Launcher() {
  const open = useShellStore((state) => state.launcherOpen);
  const apps = useShellStore((state) => state.apps);
  const canUninstall = useAuthStore((state) => state.can("apps.uninstall"));
  const mobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [files, setFiles] = useState<Array<{ name: string; path: string }>>([]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelected(0);
      return;
    }
    void collectHomeFiles().then(setFiles);
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") useShellStore.getState().setLauncherOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  const results = useMemo<SpotlightEntry[]>(() => {
    const builtIns = listBuiltInApps().map((d) => ({
      id: d.id,
      kind: d.kind,
      icon: d.icon,
      accent: d.accent,
      label: apps[d.id]?.name ?? d.label,
      description: apps[d.id]?.description ?? d.description,
      supportsMobile: manifestSupportsMobile(
        apps[d.id] ?? { name: d.label, supportsMobile: d.supportsMobile === true },
      ),
    }));
    const builtInIds = new Set(builtIns.map((d) => d.id));
    const extras = Object.values(apps)
      .filter((manifest) => !builtInIds.has(manifest.id))
      .map((manifest) => ({
        id: manifest.id,
        kind: (manifest.engine === "native" ? "native" : "sandbox") as "native" | "sandbox",
        ...resolveAppVisual(manifest.id, manifest),
        label: manifest.name,
        description: manifest.description ?? `Ứng dụng ${manifest.engine}`,
        supportsMobile: manifestSupportsMobile(manifest),
      }));

    // Trên điện thoại chỉ hiện ứng dụng có khai báo hỗ trợ mobile trong manifest.
    const allApps = [...builtIns, ...extras].filter((app) => !mobile || app.supportsMobile);
    const needle = foldSearchText(query.trim());

    if (!needle) {
      return allApps.map((app) => ({
        kind: "app",
        key: `app:${app.id}`,
        id: app.id,
        icon: app.icon,
        accent: app.accent,
        title: app.label,
        subtitle: app.description,
        badge: "Ứng dụng",
      }));
    }

    const isCommandMode = needle.startsWith(">");
    const commandNeedle = isCommandMode ? needle.slice(1).trim() : needle;
    const matchNeedle = isCommandMode ? commandNeedle : needle;

    const mathEntries: SpotlightEntry[] = [];
    const mathResult = !isCommandMode ? tryEvaluateMath(query) : null;
    if (mathResult !== null) {
      mathEntries.push({
        kind: "math",
        key: "math:eval",
        title: `= ${mathResult}`,
        subtitle: `Kết quả phép tính: ${query.replace(/^=/, "").trim()}`,
        badge: "Tính nhanh",
      });
    }

    const systemActions: Array<{ id: string; title: string; subtitle: string; run(): void }> = [
      {
        id: "sync",
        title: "Đồng bộ kho lưu trữ Supabase users",
        subtitle: "Kiểm tra và tải các tệp từ xa về máy",
        run: () =>
          void osFs
            .syncWithSupabaseUsers()
            .then(({ pulled }) => notifySystem("info", `Đã đồng bộ (tải về ${pulled} tệp)`))
            .catch((cause) =>
              notifySystem("error", `Không đồng bộ được: ${cause instanceof Error ? cause.message : String(cause)}`),
            ),
      },
      {
        id: "minimize",
        title: "Thu nhỏ tất cả cửa sổ",
        subtitle: "Dọn gọn màn hình chính",
        run: () => minimizeAllWindows(),
      },
      {
        id: "studio",
        title: "Tạo ứng dụng mới trong App Studio",
        subtitle: "Mở công cụ viết và chạy thử ứng dụng",
        run: () => void openApp("app-studio"),
      },
    ];

    const actionEntries: SpotlightEntry[] = [];
    for (const action of systemActions) {
      if (
        isCommandMode ||
        foldSearchText(`${action.id} ${action.title} ${action.subtitle}`).includes(commandNeedle)
      ) {
        if (!commandNeedle || foldSearchText(`${action.id} ${action.title}`).includes(commandNeedle)) {
          actionEntries.push({
            kind: "action",
            key: `act:${action.id}`,
            title: action.title,
            subtitle: action.subtitle,
            badge: "Lệnh nhanh",
            run: action.run,
          });
        }
      }
    }

    const rankedApps = allApps
      .map((app, index) => ({
        app,
        index,
        score: rankApp(matchNeedle, { label: app.label, id: app.id, description: app.description }),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index);

    const toAppEntry = (item: (typeof rankedApps)[number]): SpotlightEntry => ({
      kind: "app",
      key: `app:${item.app.id}`,
      id: item.app.id,
      icon: item.app.icon,
      accent: item.app.accent,
      title: item.app.label,
      subtitle: item.app.description,
      badge: "Ứng dụng",
    });

    const primaryAppEntries = rankedApps.filter((item) => item.score >= 40).map(toAppEntry);
    const descriptionAppEntries = rankedApps.filter((item) => item.score === 10).map(toAppEntry);

    const fileNameMatches: SpotlightEntry[] = [];
    const filePathMatches: SpotlightEntry[] = [];
    if (matchNeedle) {
      for (const file of files) {
        const nameMatches = foldSearchText(file.name).includes(matchNeedle);
        const pathMatches = !nameMatches && foldSearchText(file.path).includes(matchNeedle);
        if (!nameMatches && !pathMatches) continue;
        const entry: SpotlightEntry = {
          kind: "file",
          key: `file:${file.path}`,
          path: file.path,
          title: file.name,
          subtitle: displayPath(file.path),
          badge: "Tệp",
        };
        if (nameMatches) fileNameMatches.push(entry);
        else filePathMatches.push(entry);
      }
    }
    const fileEntries = [...fileNameMatches, ...filePathMatches];

    const entries: SpotlightEntry[] = isCommandMode
      ? [...actionEntries, ...primaryAppEntries, ...fileEntries, ...descriptionAppEntries]
      : [...mathEntries, ...primaryAppEntries, ...fileEntries, ...actionEntries, ...descriptionAppEntries];

    return entries.slice(0, 24);
  }, [apps, files, mobile, query]);

  if (!open) return null;

  const activeIndex = Math.min(selected, Math.max(0, results.length - 1));

  const triggerEntry = (entry: SpotlightEntry) => {
    useShellStore.getState().setLauncherOpen(false);
    if (entry.kind === "app") {
      void openApp(entry.id, { newWindow: true });
    } else if (entry.kind === "file") {
      void openFileWithDefault(entry.path).then((opened) => {
        if (!opened) {
          useOpenWithStore.getState().requestEditor(entry.path);
          void openApp("editor");
        }
      });
    } else if (entry.kind === "action") {
      entry.run();
    } else if (entry.kind === "math") {
      void openApp("calculator");
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((current) => (current + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) => (current - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const entry = results[activeIndex];
      if (entry) triggerEntry(entry);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[9500] flex items-start justify-center os-overlay-surface px-4 pt-[11vh]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) useShellStore.getState().setLauncherOpen(false);
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="launcher-title"
        className="os-launcher-card w-full max-w-xl overflow-hidden rounded-2xl os-launcher-surface border"
      >
        <div className="flex items-center gap-3 border-b border-[var(--os-line-soft)] px-4 py-3.5">
          <Search className="size-5 shrink-0 text-[var(--os-muted)]" aria-hidden />
          <label htmlFor="launcher-search" className="sr-only">
            Tìm ứng dụng, tệp, phép tính hoặc lệnh
          </label>
          <input
            id="launcher-search"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Tìm ứng dụng, tệp, gõ phép tính (12*8) hoặc > lệnh..."
            className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)]"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="launcher-results"
            aria-activedescendant={results.length > 0 ? `launcher-option-${activeIndex}` : undefined}
          />
          <kbd className="hidden shrink-0 rounded border border-[var(--os-line)] bg-[var(--os-card-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--os-muted)] sm:block">
            Esc
          </kbd>
        </div>

        <div className="px-3 pb-3 pt-2">
          <h2 id="launcher-title" className="px-2 pb-1.5 text-[10px] font-medium text-[var(--os-muted)]">
            {query.trim() ? `Kết quả tìm kiếm (${results.length})` : "Ứng dụng"}
          </h2>

          {results.length === 0 ? (
            <p className="px-2 py-9 text-center text-xs text-[var(--os-muted)]">Không có kết quả nào khớp “{query}”.</p>
          ) : (
            <div
              id="launcher-results"
              role="listbox"
              aria-label="Kết quả tìm kiếm"
              className="os-scroll max-h-[52vh] space-y-1 overflow-y-auto"
            >
              {results.map((entry, index) => {
                const isSelected = index === activeIndex;
                const removable = entry.kind === "app" && canUninstall && !isBuiltInDefaultApp(entry.id);
                return (
                  <div
                    key={entry.key}
                    id={`launcher-option-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                      isSelected ? "bg-[var(--os-accent)] text-white" : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                    )}
                    onPointerMove={() => setSelected(index)}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => triggerEntry(entry)}
                    >
                      {entry.kind === "app" ? (
                        <AppIcon icon={entry.icon} accent={entry.accent} className="size-9 rounded-[8px] shadow-none" />
                      ) : (
                        <span
                          className={cn(
                            "grid size-9 shrink-0 place-items-center rounded-[8px] font-mono text-[11px] font-semibold",
                            isSelected ? "bg-white/20 text-white" : "bg-[var(--os-line-soft)] text-[var(--os-fg)]",
                          )}
                        >
                          {entry.kind === "math" ? "=" : entry.kind === "file" ? "F" : ">"}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {entry.kind === "math"
                            ? entry.title
                            : renderHighlighted(
                                entry.title,
                                query.trim().startsWith(">") ? query.trim().slice(1).trim() : query.trim(),
                              )}
                        </span>
                        <span
                          className={cn(
                            "block truncate text-[11px]",
                            isSelected ? "text-white/80" : "text-[var(--os-muted)]",
                          )}
                        >
                          {entry.subtitle}
                        </span>
                      </span>
                      {entry.kind !== "app" ? (
                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2 py-0.5 text-[10px]",
                            isSelected
                              ? "border-white/40 bg-white/20 text-white"
                              : "border-[var(--os-line)] bg-[var(--os-card-bg)] text-[var(--os-muted)]",
                          )}
                        >
                          {entry.badge}
                        </span>
                      ) : null}
                    </button>
                    {removable ? (
                      <button
                        type="button"
                        aria-label={`Xóa ${entry.title}`}
                        title={`Xóa ${entry.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void requestUninstallApp(entry.id);
                        }}
                        className={cn(
                          "grid size-7 shrink-0 place-items-center rounded-md transition-colors",
                          isSelected
                            ? "text-white/85 hover:bg-white/20 hover:text-white"
                            : "text-[var(--os-muted)] hover:bg-[#fee2e2] hover:text-[#dc2626]",
                        )}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className="flex items-center gap-3 border-t border-[var(--os-line-soft)] px-4 py-2 text-[10px] text-[var(--os-muted)]">
          <span>↑↓ Chọn</span>
          <span>↵ Mở</span>
          <span>Ctrl+K Tìm nhanh</span>
          <span className="ml-auto hidden sm:inline">Ứng dụng · Tệp · Phép tính</span>
        </footer>
      </section>
    </div>
  );
}
