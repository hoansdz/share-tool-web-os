"use client";

import { FolderOpen } from "lucide-react";
import { HOME, dirname, displayPath } from "@/lib/path";
import { useSettingsStore } from "@/store/settings-store";
import { StudioQuickOpen } from "../StudioQuickOpen";
import type { ModalState } from "../hooks/use-studio-modals";
import { PROJECT_TEMPLATES } from "../templates";
import { AutolangDocsDialog } from "./AutolangDocsDialog";
import { Dialog, TextField, ToolButton } from "../../ui";

interface StudioDialogsProps {
  modal: ModalState;
  modalError: string | null;
  workspaceRoot: string;
  openTabs: readonly string[];
  onClose(): void;
  onConfirm(): void;
  onOpenFolderPicker(path: string): void;
  onSetWorkspace(path: string): void;
  onSelectFile(path: string): void;
  setModal(next: ModalState): void;
}

export function StudioDialogs({
  modal,
  modalError,
  workspaceRoot,
  openTabs,
  onClose,
  onConfirm,
  onOpenFolderPicker,
  onSetWorkspace,
  onSelectFile,
  setModal,
}: StudioDialogsProps) {
  const studioAutoSave = useSettingsStore((state) => state.studioAutoSave);
  const studioAutoSaveSeconds = useSettingsStore((state) => state.studioAutoSaveSeconds);
  const studioAutoCompile = useSettingsStore((state) => state.studioAutoCompile);
  const studioWordWrap = useSettingsStore((state) => state.studioWordWrap);
  const editorFontSize = useSettingsStore((state) => state.editorFontSize);

  return (
    <>
      {modal?.kind === "quick-open" ? (
        <StudioQuickOpen
          workspaceRoot={workspaceRoot}
          openTabs={openTabs}
          onSelectFile={onSelectFile}
          onClose={onClose}
        />
      ) : null}

      {modal?.kind === "open-folder" ? (
        <Dialog title="Mở thư mục làm việc" onClose={onClose} width="max-w-md">
          <div className="mb-2 flex items-center gap-1.5">
            <ToolButton
              disabled={modal.path === HOME}
              onClick={() => onOpenFolderPicker(dirname(modal.path))}
            >
              Lên
            </ToolButton>
            <span className="truncate font-mono text-[11px] text-[var(--os-muted)]">
              {displayPath(modal.path)}
            </span>
          </div>
          <div className="os-scroll max-h-56 overflow-auto rounded-md border border-[var(--os-line)]">
            {modal.entries.length === 0 ? (
              <p className="p-3 text-[11px] text-[var(--os-muted)]">Không có thư mục con.</p>
            ) : (
              modal.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => onOpenFolderPicker(entry.path)}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-[var(--os-line-soft)]"
                >
                  <FolderOpen className="size-3.5 shrink-0 text-[var(--os-accent)]" aria-hidden />
                  <span className="truncate">{entry.name}</span>
                </button>
              ))
            )}
          </div>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={onClose}>Huỷ</ToolButton>
            <ToolButton
              tone="primary"
              onClick={() => {
                onSetWorkspace(modal.path);
                setModal(null);
              }}
            >
              Mở thư mục này
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === "new-app" ? (
        <Dialog
          title="Tạo ứng dụng mẫu"
          onClose={onClose}
          width="max-w-lg"
          className="bg-[var(--os-theme-surface)]"
          footer={
            <>
              {modalError ? <p role="alert" className="mb-2 text-[11px] text-[var(--os-theme-danger)]">{modalError}</p> : null}
              <div className="flex justify-end gap-1.5">
                <ToolButton onClick={onClose}>Huỷ</ToolButton>
                <ToolButton tone="primary" onClick={onConfirm}>
                  Tạo ứng dụng
                </ToolButton>
              </div>
            </>
          }
        >
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <TextField
                label="Mã thư mục (~/Apps/...)"
                value={modal.slug}
                onChange={(slug) => setModal({ ...modal, slug })}
                mono
              />
              <TextField
                label="Tên hiển thị"
                value={modal.name}
                onChange={(name) => setModal({ ...modal, name })}
                onEnter={onConfirm}
              />
            </div>
            <div className="os-scroll grid max-h-44 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {PROJECT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setModal({ ...modal, templateId: tpl.id })}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    modal.templateId === tpl.id
                      ? "border-[var(--os-accent)] bg-[var(--os-accent)]/10"
                      : "border-[var(--os-line)] bg-[var(--os-card-bg)] hover:bg-[var(--os-line-soft)]"
                  }`}
                >
                  <div className="text-[11px] font-semibold text-[var(--os-fg)]">{tpl.name}</div>
                  <div className="mt-0.5 line-clamp-2 text-[10px] text-[var(--os-muted)]">
                    {tpl.description}
                  </div>
                </button>
              ))}
            </div>
            <TextField
              label="Phiên bản"
              value={modal.version}
              onChange={(version) => setModal({ ...modal, version })}
              onEnter={onConfirm}
              mono
            />
            <TextField
              label="Tên miền mạng cho phép (cách nhau bởi dấu phẩy)"
              value={modal.netOrigins}
              onChange={(netOrigins) => setModal({ ...modal, netOrigins })}
              onEnter={onConfirm}
              mono
            />
            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <div>
                <div className="text-[11px] font-medium text-[var(--os-fg)]">Hỗ trợ giao diện điện thoại</div>
                <div className="text-[10px] text-[var(--os-muted)]">
                  Ghi rõ supportsMobile vào manifest.json; bỏ chọn nếu app chỉ dành cho màn hình lớn.
                </div>
              </div>
              <input
                type="checkbox"
                checked={modal.supportsMobile}
                onChange={(event) => setModal({ ...modal, supportsMobile: event.target.checked })}
                className="size-3.5 accent-[var(--os-accent)]"
              />
            </label>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === "new-schedule" ? (
        <Dialog title="Tạo Schedule mới" onClose={onClose}>
          <p className="mb-2 text-[11px] leading-relaxed text-[var(--os-muted)]">
            Tự động tạo 2 tệp mẫu: <strong>{modal.value.trim() || "name"}.atl</strong> và{" "}
            <strong>{modal.value.trim() || "name"}.manifest.json</strong>.
          </p>
          <TextField
            autoFocus
            label="Tên Schedule"
            value={modal.value}
            onChange={(value) => setModal({ ...modal, value })}
            onEnter={onConfirm}
            mono
          />
          {modalError ? <p role="alert" className="mt-2 text-[11px] text-[var(--os-theme-danger)]">{modalError}</p> : null}
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={onClose}>Huỷ</ToolButton>
            <ToolButton tone="primary" onClick={onConfirm}>
              Tạo 2 tệp
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === "new-file" || modal?.kind === "new-folder" || modal?.kind === "rename" ? (
        <Dialog
          title={
            modal.kind === "new-file"
              ? "Tệp mới"
              : modal.kind === "new-folder"
                ? "Thư mục mới"
                : `Đổi tên ${modal.entry.name}`
          }
          onClose={onClose}
        >
          <TextField
            autoFocus
            label="Tên"
            value={modal.value}
            onChange={(value) => setModal({ ...modal, value })}
            onEnter={onConfirm}
            mono
          />
          {modalError ? <p role="alert" className="mt-2 text-[11px] text-[var(--os-theme-danger)]">{modalError}</p> : null}
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={onClose}>Huỷ</ToolButton>
            <ToolButton tone="primary" onClick={onConfirm}>
              Xác nhận
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === "delete" ? (
        <Dialog title="Xác nhận xóa" onClose={onClose}>
          <p className="text-[12px] leading-relaxed text-[var(--os-fg)]">
            Xóa <strong>{modal.entry.path}</strong>
            {modal.entry.kind === "dir" ? " và toàn bộ nội dung bên trong" : ""}? Không thể hoàn tác.
          </p>
          {modalError ? <p role="alert" className="mt-2 text-[11px] text-[var(--os-theme-danger)]">{modalError}</p> : null}
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={onClose}>Huỷ</ToolButton>
            <ToolButton tone="danger" onClick={onConfirm}>
              Xóa
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === "docs" ? <AutolangDocsDialog onClose={onClose} /> : null}

      {modal?.kind === "settings" ? (
        <Dialog title="Cài đặt App Studio" onClose={onClose} width="max-w-md">
          <div className="space-y-3 text-[12px] text-[var(--os-fg)]">
            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <div>
                <div className="font-medium">Tự động lưu khi ngừng gõ</div>
                <div className="text-[10px] text-[var(--os-muted)]">Mặc định tự động lưu sau 5 giây</div>
              </div>
              <input
                type="checkbox"
                checked={studioAutoSave}
                onChange={(event) => useSettingsStore.getState().setStudioAutoSave(event.target.checked)}
                className="size-3.5 accent-[var(--os-accent)]"
              />
            </label>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <span className="font-medium">Thời gian chờ tự lưu</span>
              <div className="flex gap-1">
                {[2, 5, 10, 30].map((sec) => (
                  <ToolButton
                    key={sec}
                    active={studioAutoSaveSeconds === sec}
                    disabled={!studioAutoSave}
                    onClick={() => useSettingsStore.getState().setStudioAutoSaveSeconds(sec)}
                  >
                    {sec}s
                  </ToolButton>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <div>
                <div className="font-medium">Tự biên dịch kiểm tra Autolang</div>
                <div className="text-[10px] text-[var(--os-muted)]">
                  Báo chính xác tên tệp và số dòng lỗi ngay khi gõ
                </div>
              </div>
              <input
                type="checkbox"
                checked={studioAutoCompile}
                onChange={(event) => useSettingsStore.getState().setStudioAutoCompile(event.target.checked)}
                className="size-3.5 accent-[var(--os-accent)]"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <span className="font-medium">Ngắt dòng tự động</span>
              <input
                type="checkbox"
                checked={studioWordWrap}
                onChange={(event) => useSettingsStore.getState().setStudioWordWrap(event.target.checked)}
                className="size-3.5 accent-[var(--os-accent)]"
              />
            </label>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2">
              <span className="font-medium">Cỡ chữ soạn thảo</span>
              <div className="flex items-center gap-1.5">
                <ToolButton onClick={() => useSettingsStore.getState().setEditorFontSize(editorFontSize - 1)}>
                  -
                </ToolButton>
                <span className="min-w-8 text-center font-mono text-[11px]">{editorFontSize}px</span>
                <ToolButton onClick={() => useSettingsStore.getState().setEditorFontSize(editorFontSize + 1)}>
                  +
                </ToolButton>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <ToolButton tone="primary" onClick={onClose}>
                Đóng
              </ToolButton>
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
