"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { foldSearchText } from "@/lib/search-text";
import { Dialog } from "../../ui";

interface StudioCommandPaletteProps {
  canWrite: boolean;
  canRun: boolean;
  autoSave: boolean;
  autoCompile: boolean;
  onNewFile(): void;
  onNewFolder(): void;
  onOpenFolder(): void;
  onQuickOpen(): void;
  onSearch(): void;
  onCheckErrors(): void;
  onRun(): void;
  onToggleAutoSave(): void;
  onToggleAutoCompile(): void;
  onOpenSettings(): void;
  onOpenDocs(): void;
  onNewApp(): void;
  onSaveAll(): void;
  onExportProject(): void;
  onImportProject(): void;
  onClose(): void;
}

interface PaletteCommand {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  run(): void;
}

export function StudioCommandPalette({
  canWrite,
  canRun,
  autoSave,
  autoCompile,
  onNewFile,
  onNewFolder,
  onOpenFolder,
  onQuickOpen,
  onSearch,
  onCheckErrors,
  onRun,
  onToggleAutoSave,
  onToggleAutoCompile,
  onOpenSettings,
  onOpenDocs,
  onNewApp,
  onSaveAll,
  onExportProject,
  onImportProject,
  onClose,
}: StudioCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const commands = useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [
      {
        id: "new-file",
        label: "Tệp mới",
        hint: "Tạo tệp trống trong thư mục làm việc",
        keywords: "new file create tao tep",
        run: onNewFile,
      },
      {
        id: "new-folder",
        label: "Thư mục mới",
        hint: "Tạo thư mục con trong thư mục làm việc",
        keywords: "new folder dir create tao thu muc",
        run: onNewFolder,
      },
      {
        id: "open-folder",
        label: "Mở thư mục làm việc",
        hint: "Chọn thư mục dự án khác",
        keywords: "open workspace folder mo thu muc",
        run: onOpenFolder,
      },
      {
        id: "quick-open",
        label: "Mở nhanh tệp",
        hint: "Ctrl+P",
        keywords: "quick open file go to mo nhanh tep",
        run: onQuickOpen,
      },
      {
        id: "search",
        label: "Tìm kiếm trong dự án",
        hint: "Ctrl+Shift+F",
        keywords: "search find grep tim kiem du an",
        run: onSearch,
      },
      {
        id: "check-errors",
        label: "Kiểm tra lỗi dự án",
        hint: "Xác định trạng thái dự án và đánh dấu tệp lỗi",
        keywords: "check error diagnostics kiem tra loi du an",
        run: onCheckErrors,
      },
      {
        id: "save-all",
        label: "Lưu tất cả tệp",
        hint: "Ctrl+Shift+S",
        keywords: "save all luu tat ca",
        run: onSaveAll,
      },
      {
        id: "toggle-autosave",
        label: autoSave ? "Tắt tự động lưu" : "Bật tự động lưu",
        hint: "Đổi thiết lập tự lưu khi ngừng gõ",
        keywords: "autosave auto save tu dong luu",
        run: onToggleAutoSave,
      },
      {
        id: "toggle-autocompile",
        label: autoCompile ? "Tắt tự biên dịch Autolang" : "Bật tự biên dịch Autolang",
        hint: "Đổi thiết lập kiểm tra lỗi khi gõ",
        keywords: "autocompile compile autolang tu bien dich",
        run: onToggleAutoCompile,
      },
      {
        id: "docs",
        label: "Tài liệu Autolang",
        hint: "Hướng dẫn viết app, API os.*, chia sẻ và giới hạn C5",
        keywords: "docs documentation autolang huong dan tai lieu",
        run: onOpenDocs,
      },
      {
        id: "settings",
        label: "Cài đặt App Studio",
        hint: "Tự lưu, cỡ chữ, ngắt dòng",
        keywords: "settings preferences cai dat",
        run: onOpenSettings,
      },
      ...(canWrite
        ? [
            {
              id: "new-app",
              label: "Tạo ứng dụng mẫu",
              hint: "Sinh dự án mới từ mẫu có sẵn",
              keywords: "new app template scaffold tao ung dung mau",
              run: onNewApp,
            } satisfies PaletteCommand,
            {
              id: "import-project",
              label: "Nhập gói dự án",
              hint: "Khôi phục ứng dụng từ tệp .webos-project.json",
              keywords: "import project bundle nhap goi du an",
              run: onImportProject,
            } satisfies PaletteCommand,
          ]
        : []),
      ...(canRun
        ? [
            {
              id: "run-app",
              label: "Chạy ứng dụng hiện tại",
              hint: "Lưu, kiểm tra lỗi rồi mở app",
              keywords: "run app launch chay ung dung",
              run: onRun,
            } satisfies PaletteCommand,
            {
              id: "export-project",
              label: "Xuất gói dự án",
              hint: "Tải ứng dụng đang mở thành tệp JSON",
              keywords: "export project bundle xuat goi du an",
              run: onExportProject,
            } satisfies PaletteCommand,
          ]
        : []),
    ];
    return list;
  }, [
    autoCompile,
    autoSave,
    canRun,
    canWrite,
    onExportProject,
    onImportProject,
    onNewApp,
    onNewFile,
    onNewFolder,
    onOpenFolder,
    onOpenDocs,
    onOpenSettings,
    onQuickOpen,
    onRun,
    onSaveAll,
    onSearch,
    onCheckErrors,
    onToggleAutoCompile,
    onToggleAutoSave,
  ]);

  const ranked = useMemo(() => {
    const tokens = foldSearchText(query.trim()).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return commands;
    return commands.filter((cmd) => {
      const hay = foldSearchText(`${cmd.label} ${cmd.hint} ${cmd.keywords}`);
      return tokens.every((token) => hay.includes(token));
    });
  }, [commands, query]);

  const safeIndex = ranked.length > 0 ? Math.min(selectedIndex, ranked.length - 1) : -1;

  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [safeIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const runCommand = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    cmd.run();
  };

  return (
    <Dialog title="Bảng lệnh (Ctrl+Shift+P)" onClose={onClose} width="max-w-lg">
      <div className="space-y-2">
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (ranked.length > 0) setSelectedIndex((prev) => (prev + 1) % ranked.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (ranked.length > 0) setSelectedIndex((prev) => (prev - 1 + ranked.length) % ranked.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              runCommand(ranked[safeIndex]);
            }
          }}
          placeholder="Nhập tên lệnh..."
          aria-label="Tìm lệnh App Studio"
          spellCheck={false}
          className="os-field w-full rounded-md px-2.5 py-1.5 font-mono text-[12px] text-[var(--os-fg)]"
        />

        <div className="os-scroll max-h-64 overflow-auto rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)] p-1">
          {ranked.length === 0 ? (
            <p className="px-2 py-4 text-center text-[11px] text-[var(--os-muted)]">
              Không tìm thấy lệnh phù hợp.
            </p>
          ) : (
            ranked.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                onClick={() => runCommand(cmd)}
                ref={idx === safeIndex ? selectedRef : undefined}
                onMouseMove={(event) => {
                  // The list scrolling under a still pointer must not steal the selection.
                  if (event.movementX || event.movementY) setSelectedIndex(idx);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px]",
                  idx === safeIndex
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                )}
              >
                <span className="shrink-0 font-medium">{cmd.label}</span>
                <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--os-muted)]">
                  {cmd.hint}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </Dialog>
  );
}
