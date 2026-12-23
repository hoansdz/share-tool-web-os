"use client";

import { useEffect, useMemo, useState } from "react";
import { basename, displayPath } from "@/lib/path";
import { Dialog, TextField, ToolButton } from "../../ui";
import { identifierProblem, type ReferenceLocation } from "../autolang-language-service";
import type { ExternalFileConflict } from "../hooks/use-studio-file-buffer";
import {
  clearFileHistory,
  formatSnapshotTime,
  listFileHistory,
  type HistorySnapshot,
} from "../studio-local-history";
import { StudioDiffView } from "./StudioDiffView";

interface ConflictDialogProps {
  conflict: ExternalFileConflict;
  onKeepMine(): void;
  onReload(): void;
  onClose(): void;
}

export function StudioConflictDialog({ conflict, onKeepMine, onReload, onClose }: ConflictDialogProps) {
  const [showDiff, setShowDiff] = useState(false);

  return (
    <Dialog
      title={`Xung đột tệp ${basename(conflict.path)}`}
      onClose={onClose}
      width={showDiff ? "max-w-3xl" : "max-w-md"}
    >
      <div className="space-y-3 text-[12px] text-[var(--os-fg)]">
        <p className="leading-relaxed">
          Tệp <span className="font-mono font-medium">{displayPath(conflict.path)}</span> đã được thay đổi từ bên ngoài
          trong khi bạn đang có chỉnh sửa chưa lưu.
        </p>

        {showDiff ? (
          <StudioDiffView
            beforeLabel="Bản bên ngoài"
            afterLabel="Bản của tôi"
            beforeText={conflict.diskText}
            afterText={conflict.draftText}
          />
        ) : null}

        <div className="flex flex-wrap justify-end gap-1.5 pt-1">
          <ToolButton onClick={() => setShowDiff((v) => !v)}>
            {showDiff ? "Ẩn so sánh" : "So sánh"}
          </ToolButton>
          <ToolButton onClick={onKeepMine}>Giữ bản của tôi</ToolButton>
          <ToolButton tone="primary" onClick={onReload}>
            Nạp lại
          </ToolButton>
        </div>
      </div>
    </Dialog>
  );
}

interface LocalHistoryDialogProps {
  userId: string;
  filePath: string;
  currentText: string;
  canWrite: boolean;
  onRestore(content: string): void;
  onClose(): void;
}

export function StudioLocalHistoryDialog({
  userId,
  filePath,
  currentText,
  canWrite,
  onRestore,
  onClose,
}: LocalHistoryDialogProps) {
  const [revision, setRevision] = useState(0);
  const snapshots = useMemo<HistorySnapshot[]>(
    () => listFileHistory(userId, filePath),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filePath, revision, userId],
  );
  const [selectedId, setSelectedId] = useState<string | null>(snapshots[0]?.id ?? null);

  useEffect(() => {
    if (!selectedId && snapshots[0]) setSelectedId(snapshots[0].id);
  }, [selectedId, snapshots]);

  const selected = snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null;

  return (
    <Dialog title={`Lịch sử phiên bản — ${basename(filePath)}`} onClose={onClose} width="max-w-3xl">
      <div className="space-y-3 text-[12px]">
        {snapshots.length === 0 ? (
          <p className="rounded-md border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-4 text-[var(--os-muted)]">
            Chưa có bản lưu lịch sử cục bộ nào cho tệp này. Các phiên bản sẽ tự động được ghi lại mỗi khi bạn lưu tệp.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-[14rem_minmax(0,1fr)]">
            <div className="os-scroll max-h-80 space-y-1 overflow-auto rounded-md border border-[var(--os-line)] p-1.5">
              {snapshots.map((snap) => (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() => setSelectedId(snap.id)}
                  className={`w-full rounded px-2 py-1.5 text-left text-[11px] transition-colors ${
                    selected?.id === snap.id
                      ? "bg-[var(--os-accent)]/14 text-[var(--os-fg)]"
                      : "text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                  }`}
                >
                  <div className="font-medium">{snap.label}</div>
                  <div className="font-mono text-[10px] opacity-80">{formatSnapshotTime(snap.timestamp)}</div>
                </button>
              ))}
            </div>

            {selected ? (
              <StudioDiffView
                beforeLabel={`Bản ${formatSnapshotTime(selected.timestamp)}`}
                afterLabel="Bản hiện tại"
                beforeText={selected.content}
                afterText={currentText}
              />
            ) : null}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <ToolButton
            disabled={snapshots.length === 0}
            onClick={() => {
              clearFileHistory(userId, filePath);
              setSelectedId(null);
              setRevision((v) => v + 1);
            }}
          >
            Xóa lịch sử tệp
          </ToolButton>
          <div className="flex gap-1.5">
            <ToolButton onClick={onClose}>Đóng</ToolButton>
            <ToolButton
              tone="primary"
              disabled={!canWrite || !selected}
              onClick={() => {
                if (selected) onRestore(selected.content);
              }}
            >
              Khôi phục bản này
            </ToolButton>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

interface ReferencesDialogProps {
  symbol: string;
  references: ReferenceLocation[];
  onJump(ref: ReferenceLocation): void;
  onClose(): void;
}

export function StudioReferencesDialog({ symbol, references, onJump, onClose }: ReferencesDialogProps) {
  return (
    <Dialog title={`Tham chiếu: ${symbol} (${references.length})`} onClose={onClose} width="max-w-2xl">
      <div className="space-y-2 text-[12px]">
        {references.length === 0 ? (
          <p className="py-3 text-[var(--os-muted)]">Không tìm thấy tham chiếu nào trong dự án.</p>
        ) : (
          <div className="os-scroll max-h-80 divide-y divide-[var(--os-line-soft)] overflow-auto rounded-md border border-[var(--os-line)]">
            {references.map((ref, idx) => (
              <button
                key={`${ref.path}:${ref.line}:${ref.column}:${idx}`}
                type="button"
                onClick={() => {
                  onJump(ref);
                  onClose();
                }}
                className="flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-[var(--os-line-soft)]"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate font-medium text-[var(--os-fg)]">{displayPath(ref.path)}</span>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--os-muted)]">
                    Dòng {ref.line}:{ref.column}
                  </span>
                </div>
                <div className="truncate font-mono text-[11px] text-[var(--os-muted)]">{ref.lineText.trim()}</div>
              </button>
            ))}
          </div>
        )}
        <div className="flex justify-end pt-1">
          <ToolButton onClick={onClose}>Đóng</ToolButton>
        </div>
      </div>
    </Dialog>
  );
}

interface RenameSymbolDialogProps {
  symbol: string;
  matchCount: number;
  onConfirm(newName: string): void;
  onClose(): void;
}

export function StudioRenameSymbolDialog({ symbol, matchCount, onConfirm, onClose }: RenameSymbolDialogProps) {
  const [value, setValue] = useState(symbol);
  const problem = identifierProblem(value.trim());
  const valid = !problem && value.trim() !== symbol;

  return (
    <Dialog title={`Đổi tên biểu tượng "${symbol}"`} onClose={onClose} width="max-w-md">
      <div className="space-y-3 text-[12px]">
        <p className="text-[var(--os-muted)]">
          Tìm thấy {matchCount} vị trí trong dự án. Thay đổi sẽ được áp dụng cho các tệp tương ứng.
        </p>
        <TextField
          autoFocus
          label="Tên mới"
          value={value}
          onChange={setValue}
          onEnter={() => {
            if (valid) onConfirm(value.trim());
          }}
          mono
        />
        {problem && value.trim() ? (
          <p role="alert" className="text-[var(--os-theme-danger)]">{problem}</p>
        ) : null}
        <div className="flex justify-end gap-1.5">
          <ToolButton onClick={onClose}>Huỷ</ToolButton>
          <ToolButton
            tone="primary"
            disabled={!valid}
            onClick={() => {
              if (valid) onConfirm(value.trim());
            }}
          >
            Đổi tên
          </ToolButton>
        </div>
      </div>
    </Dialog>
  );
}
