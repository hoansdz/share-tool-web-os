"use client";

export function BootScreen() {
  return (
    <div className="flex h-dvh w-screen items-center justify-center bg-[var(--os-bg)]" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-5">
        <div className="grid size-16 place-items-center rounded-[20px] bg-gradient-to-br from-[#5e5ce6] to-[#0a84ff] text-2xl font-semibold text-white shadow-[0_16px_50px_-12px_rgba(10,132,255,0.8)]">
          W
        </div>
        <div className="text-center">
          <div className="text-[17px] font-semibold tracking-tight text-[var(--os-fg)]">WebOS Tool Hub</div>
          <div className="mt-1 text-[11px] text-[var(--os-muted)]">Không gian làm việc trên trình duyệt</div>
        </div>
        <div className="os-boot-track" aria-hidden />
        <span className="text-[10px] text-[var(--os-muted)]">Đang khởi động…</span>
      </div>
    </div>
  );
}
