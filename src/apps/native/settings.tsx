"use client";

import packageInfo from "../../../package.json";
import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  Check,
  Database,
  Download,
  HardDrive,
  History,
  Info,
  Minus,
  Package,
  Palette,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import {
  createManualAppSnapshot,
  listAppRegistryEntries,
  listLocalAppSnapshots,
  rollbackLocalApp,
  updateAppFromTemplate,
  type AppRegistryEntry,
  type AppVersionSnapshot,
} from "@/apps/app-registry";
import { listBuiltInApps, type AppDescriptor } from "@/apps/registry";
import { AppIcon } from "@/components/shell/AppIcon";
import { notifySystem } from "@/components/notifications/notify";
import { CloudSyncStatusBadge } from "@/components/cloud-sync-status";
import { listInstalls, subscribeInstalls } from "@/lib/install-repository";
import { downloadExport, exportAllData, type ExportProblem } from "@/lib/data-export";
import { osFs, PERSONAL_STORAGE_BYTES, type FsStats } from "@/lib/os-fs";
import {
  PERMISSION_LABELS,
  ROLE_LABELS,
  type PermissionKey,
  type UserRole,
} from "@/lib/permissions";
import {
  getCloudStorageStatus,
  subscribeCloudStorageStatus,
  type CloudStorageStatus,
} from "@/lib/supabase-storage";
import { formatBytes } from "@/lib/format";
import {
  NotifyApiError,
  checkPushSupport,
  getCurrentPushSubscription,
  getNotifyConfig,
  removeNotifyDevice,
  sendTestNotification,
  subscribeThisDevice,
  syncPushSubscriptionIfKeyChanged,
  unsubscribeThisDevice,
  type NotifyConfig,
  type PushSupportState,
} from "@/lib/push";
import {
  closeAllAppWindows,
  getBackgroundServicesSnapshot,
  openApp,
  requestUninstallApp,
  runBackgroundServiceNow,
  stopBackgroundService,
  subscribeBackgroundServices,
} from "@/runtime/shell/app-host-manager";
import type { BackgroundCoordinatorSnapshot, BackgroundServiceStatus } from "@/runtime/shell/background-services";
import { useAuthStore } from "@/store/auth-store";
import { ACCENTS, WALLPAPERS, useSettingsStore } from "@/store/settings-store";
import { cn } from "@/lib/cn";
import { Dialog, ToolButton } from "./ui";

type Section = "appearance" | "account" | "notifications" | "apps" | "storage" | "about";

const SECTIONS: ReadonlyArray<{ id: Section; label: string; icon: typeof Palette }> = [
  { id: "appearance", label: "Giao diện", icon: Palette },
  { id: "account", label: "Tài khoản", icon: UserRound },
  { id: "notifications", label: "Thông báo", icon: Bell },
  { id: "apps", label: "Ứng dụng", icon: Package },
  { id: "storage", label: "Bộ nhớ", icon: HardDrive },
  { id: "about", label: "Hệ thống", icon: Info },
];

const ROLES: readonly UserRole[] = ["admin", "editor", "viewer"];
const PERMISSION_KEYS = Object.keys(PERMISSION_LABELS) as PermissionKey[];

const WALLPAPER_PREVIEW: Record<string, string> = {
  aurora: "linear-gradient(135deg,#e7e9ff,#f5f0ff 45%,#e4f4ff)",
  daylight: "linear-gradient(135deg,#ffffff,#eef4ff 55%,#e6edfb)",
  mint: "linear-gradient(135deg,#eafff4,#e8f7ee 55%,#e2f1f6)",
  sand: "linear-gradient(135deg,#fff8ec,#f8efe2 55%,#f3e8db)",
};

function engineLabel(app: AppDescriptor): string {
  return app.engine === "quickjs" ? "QuickJS" : "Autolang";
}

function notifyFailure(action: string) {
  return (cause: unknown) =>
    notifySystem("error", `${action}: ${cause instanceof Error ? cause.message : String(cause)}`);
}

export function SettingsApp() {
  const [section, setSection] = useState<Section>("appearance");
  const [stats, setStats] = useState<FsStats | null>(null);
  const [installs, setInstalls] = useState<string[]>([]);
  const [registry, setRegistry] = useState<AppRegistryEntry[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmUpdateApp, setConfirmUpdateApp] = useState<AppRegistryEntry | null>(null);
  const [historyApp, setHistoryApp] = useState<AppRegistryEntry | null>(null);
  const [snapshots, setSnapshots] = useState<AppVersionSnapshot[]>([]);
  const [appBusyId, setAppBusyId] = useState<string | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [exportStep, setExportStep] = useState<string | null>(null);
  const [exportProblems, setExportProblems] = useState<ExportProblem[]>([]);
  const settings = useSettingsStore();
  const auth = useAuthStore();
  const [cloudStatus, setCloudStatus] = useState<CloudStorageStatus>(() => getCloudStorageStatus(auth.user.id));

  const refresh = useCallback(async () => {
    const [usage, records, registryEntries] = await Promise.all([
      osFs.stats().catch(() => null),
      listInstalls().catch(() => []),
      listAppRegistryEntries().catch(() => []),
    ]);
    setStats(usage);
    setInstalls(records.map((record) => record.appId));
    setRegistry(registryEntries);
  }, []);

  const handleExport = async () => {
    setExportProblems([]);
    setExportStep("Đang chuẩn bị…");
    const userId = auth.user.id;
    try {
      const result = await exportAllData({
        userId,
        includeCloud: auth.hydratedFromSupabase && auth.cloudSyncEnabled,
        onProgress: setExportStep,
      });
      // A half-switched account would mix two people's data in one file.
      if (useAuthStore.getState().user.id !== userId) throw new Error("Tài khoản đã đổi trong lúc xuất. Hãy thử lại.");
      downloadExport(result);
      setExportProblems(result.problems);
      notifySystem(
        "info",
        `Đã xuất ${result.files} tệp (${formatBytes(result.blob.size)}).${
          result.problems.length > 0 ? ` Thiếu ${result.problems.length} mục, xem trong Bộ nhớ.` : ""
        }`,
      );
    } catch (cause) {
      notifyFailure("Không xuất được dữ liệu")(cause);
    } finally {
      setExportStep(null);
    }
  };

  const openVersionHistory = async (entry: AppRegistryEntry) => {
    setHistoryApp(entry);
    setSnapshots(await listLocalAppSnapshots(entry.id));
  };

  const handleUpdateApp = async (entry: AppRegistryEntry, overwriteModified = false) => {
    setAppBusyId(entry.id);
    try {
      const res = await updateAppFromTemplate(entry.id, {
        overwriteModified,
        closeWindows: closeAllAppWindows,
      });
      if (res.status === "modified-confirm-needed") {
        setConfirmUpdateApp(entry);
        return;
      }
      if (res.status === "updated") {
        notifySystem("info", `Đã cập nhật ${entry.name} lên phiên bản ${res.manifest?.version ?? entry.latestVersion}`);
        await refresh();
      } else if (res.status === "up-to-date") {
        notifySystem("info", `${entry.name} đang ở phiên bản mới nhất.`);
      }
    } catch (cause) {
      notifySystem("error", `Không cập nhật được ${entry.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setAppBusyId(null);
    }
  };

  useEffect(() => {
    void refresh();
    setCloudStatus(getCloudStorageStatus(auth.user.id));
    // A sync or a folder copy emits one event per file: refresh once they settle.
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribeTree = osFs.subscribe(() => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refresh(), 300);
    });
    const unsubscribeInstalls = subscribeInstalls(() => void refresh());
    const unsubscribeCloud = subscribeCloudStorageStatus(() =>
      setCloudStatus(getCloudStorageStatus(useAuthStore.getState().user.id)),
    );
    return () => {
      clearTimeout(refreshTimer);
      unsubscribeTree();
      unsubscribeInstalls();
      unsubscribeCloud();
    };
  }, [auth.user.id, refresh]);

  return (
    <div className="@container flex h-full min-h-0 flex-col bg-[#f6f8fb] text-slate-900">
      <div className="flex min-h-0 flex-1 flex-col @min-[580px]:flex-row">
      <aside aria-label="Danh mục cài đặt" className="os-scroll flex shrink-0 gap-1 overflow-auto border-b border-slate-200 bg-white p-2 @min-[580px]:w-40 @min-[580px]:flex-col @min-[580px]:border-r @min-[580px]:border-b-0 @min-[580px]:p-3">
        <div className="mb-3 hidden px-2 pt-2 text-base font-semibold tracking-tight @min-[580px]:block">Cài đặt</div>
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            aria-current={section === item.id ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13px] transition-colors",
              section === item.id
                ? "bg-[var(--os-accent)]/10 font-semibold text-[var(--os-accent)]"
                : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
            )}
          >
            <item.icon className="size-4 shrink-0" aria-hidden />
            {item.label}
          </button>
        ))}
        <div className="mt-auto hidden px-2 pt-4 text-xs text-slate-500 @min-[580px]:block">
          WebOS {packageInfo.version}
        </div>
      </aside>

      <div key={section} className="os-scroll min-h-0 min-w-0 flex-1 overflow-auto p-4 @min-[700px]:p-6">
        <div className="mx-auto max-w-3xl">
        {section === "appearance" ? (
          <div className="space-y-4">
            <header>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Giao diện</h1>
              <p className="text-[13px] text-slate-600">Nền, màu nhấn và cỡ chữ được lưu trên máy bạn.</p>
            </header>

            <section>
              <h2 className="mb-1.5 text-[13px] font-semibold text-[var(--os-fg)]">Hình nền</h2>
              <div className="grid grid-cols-2 gap-2 @min-[720px]:grid-cols-4">
                {WALLPAPERS.map((wallpaper) => (
                  <button
                    key={wallpaper.id}
                    type="button"
                    onClick={() => settings.setWallpaper(wallpaper.id)}
                    aria-pressed={settings.wallpaper === wallpaper.id}
                    className={cn(
                      "overflow-hidden rounded-xl border bg-white text-left transition-shadow",
                      settings.wallpaper === wallpaper.id
                        ? "border-[var(--os-accent)] shadow-[0_0_0_2px_rgb(10_108_240_/_0.18)]"
                        : "border-[var(--os-line)] hover:shadow-sm",
                    )}
                  >
                    <span className="block h-16 w-full @min-[720px]:h-20" style={{ backgroundImage: WALLPAPER_PREVIEW[wallpaper.id] }} />
                    <span className="flex items-center justify-between px-2 py-2">
                      <span className="text-xs font-medium text-[var(--os-fg)]">{wallpaper.label}</span>
                      {settings.wallpaper === wallpaper.id ? (
                        <Check className="size-3 text-[var(--os-accent)]" aria-hidden />
                      ) : null}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <section>
              <h2 className="mb-1.5 text-[13px] font-semibold text-[var(--os-fg)]">Màu nhấn</h2>
              <div className="flex flex-wrap gap-1.5">
                {ACCENTS.map((accent) => (
                  <button
                    key={accent.id}
                    type="button"
                    onClick={() => settings.setAccent(accent.id)}
                    aria-pressed={settings.accent === accent.id}
                    title={accent.label}
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border bg-white px-3 py-2 text-xs",
                      settings.accent === accent.id
                        ? "border-[var(--os-accent)] text-[var(--os-fg)]"
                        : "border-[var(--os-line)] text-slate-600",
                    )}
                  >
                    <span className="size-4 rounded-full" style={{ background: accent.hex }} aria-hidden />
                    {accent.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4 [&>*]:py-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Cỡ chữ Editor</span>
                <div className="flex items-center gap-1">
                  <ToolButton onClick={() => settings.setEditorFontSize(settings.editorFontSize - 1)} title="Giảm">
                    <Minus className="size-3" aria-hidden />
                  </ToolButton>
                  <span className="w-6 text-center font-mono text-[13px]">{settings.editorFontSize}</span>
                  <ToolButton onClick={() => settings.setEditorFontSize(settings.editorFontSize + 1)} title="Tăng">
                    <Plus className="size-3" aria-hidden />
                  </ToolButton>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Cỡ chữ Terminal</span>
                <div className="flex items-center gap-1">
                  <ToolButton onClick={() => settings.setTerminalFontSize(settings.terminalFontSize - 1)} title="Giảm">
                    <Minus className="size-3" aria-hidden />
                  </ToolButton>
                  <span className="w-6 text-center font-mono text-[13px]">{settings.terminalFontSize}</span>
                  <ToolButton onClick={() => settings.setTerminalFontSize(settings.terminalFontSize + 1)} title="Tăng">
                    <Plus className="size-3" aria-hidden />
                  </ToolButton>
                </div>
              </div>
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Hiện biểu tượng ứng dụng trên desktop</span>
                <input
                  type="checkbox"
                  checked={settings.showDesktopIcons}
                  onChange={(event) => settings.setShowDesktopIcons(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Hiện tiện ích trên màn hình chính</span>
                <input
                  type="checkbox"
                  checked={settings.showWidgets}
                  onChange={(event) => settings.setShowWidgets(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Chế độ thu gọn</span>
                <input
                  type="checkbox"
                  checked={settings.compact}
                  onChange={(event) => settings.setCompact(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Tự ẩn thanh tác vụ dưới đáy</span>
                <input
                  type="checkbox"
                  checked={settings.autoHideTaskbar}
                  onChange={(event) => settings.setAutoHideTaskbar(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-[var(--os-fg)]">Chế độ tối giản hiệu ứng (tăng độ mượt)</span>
                <input
                  type="checkbox"
                  checked={settings.reducedEffects}
                  onChange={(event) => settings.setReducedEffects(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </label>
            </section>

            <ToolButton onClick={() => settings.reset()}>
              <RefreshCw className="size-3" aria-hidden /> Khôi phục mặc định
            </ToolButton>
          </div>
        ) : null}

        {section === "account" ? (
          <div className="space-y-4">
            <header>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Tài khoản & Phân quyền</h1>
              <p className="text-[13px] text-slate-600">
                Xem hồ sơ, điều chỉnh quyền ứng dụng và quản lý đồng bộ dữ liệu.
              </p>
            </header>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
              <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Tài khoản đang sử dụng</h2>
              {auth.hydratedFromSupabase ? (
                <div className="space-y-1">
                  <p className="truncate text-[13px] font-semibold">{auth.user.name}</p>
                  {auth.user.email && <p className="truncate text-xs text-slate-600">{auth.user.email}</p>}
                  <p className="text-xs text-slate-600">{ROLE_LABELS[auth.user.role]}</p>
                </div>
              ) : (
                <p className="text-[13px] text-slate-600">Chưa đăng nhập. Tệp được lưu trên thiết bị này.</p>
              )}
            </section>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Vai trò & Quyền chi tiết</h2>
                <div className="flex flex-wrap items-center gap-1">
                  {ROLES.map((role) => (
                    <ToolButton
                      key={role}
                      active={auth.user.role === role}
                      onClick={() => auth.setUserRole(role)}
                    >
                      {ROLE_LABELS[role]}
                    </ToolButton>
                  ))}
                  <ToolButton onClick={() => auth.resetPermissions()} title="Khôi phục quyền theo vai trò">
                    <RefreshCw className="size-3" aria-hidden />
                  </ToolButton>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                {PERMISSION_KEYS.map((key) => (
                  <label key={key} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="text-[var(--os-fg)]">{PERMISSION_LABELS[key]}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(auth.permissions[key])}
                      onChange={(event) => auth.setPermissionOverride(key, event.target.checked)}
                      className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                    />
                  </label>
                ))}
              </div>
            </section>

            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Đồng bộ Supabase Storage (users)</h2>
                  <p className="text-xs text-slate-600">{cloudStatus.message}</p>
                  {auth.hydratedFromSupabase ? (
                    <CloudSyncStatusBadge userId={auth.user.id} className="mt-1.5" />
                  ) : null}
                </div>
                <input
                  type="checkbox"
                  aria-label="Bật đồng bộ Supabase Storage"
                  disabled={!auth.hydratedFromSupabase}
                  checked={auth.hydratedFromSupabase && auth.cloudSyncEnabled}
                  onChange={(event) => auth.setCloudSyncEnabled(event.target.checked)}
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </div>
              <div className="flex items-center gap-2">
                <ToolButton
                  disabled={!auth.hydratedFromSupabase || syncingCloud || !auth.can("storage.sync")}
                  onClick={() => {
                    setSyncingCloud(true);
                    void osFs
                      .syncWithSupabaseUsers()
                      .then(({ pulled }) => {
                        notifySystem("info", pulled > 0 ? `Đã tải về ${pulled} tệp từ bucket users.` : "Đã kiểm tra đồng bộ bucket users.");
                      })
                      .catch(notifyFailure("Không đồng bộ được"))
                      .finally(() => setSyncingCloud(false));
                  }}
                >
                  <RefreshCw className="size-3" aria-hidden />
                  {syncingCloud ? "Đang đồng bộ..." : "Đồng bộ ngay"}
                </ToolButton>
              </div>
            </section>
          </div>
        ) : null}

        {section === "notifications" ? <NotificationsSettings /> : null}

        {section === "apps" ? (
          <div className="space-y-3">
            <header>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Ứng dụng</h1>
              <p className="text-[13px] text-slate-600">
                {listBuiltInApps().length} ứng dụng hệ thống · {installs.length} ứng dụng đã cài thêm
              </p>
            </header>

            <div className="space-y-1.5">
              {listBuiltInApps().map((app) => (
                <div
                  key={app.id}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2"
                >
                  <AppIcon icon={app.icon} accent={app.accent} className="size-8 rounded-[8px]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-[var(--os-fg)]">{app.label}</p>
                    <p className="truncate text-xs text-slate-600">{app.description}</p>
                  </div>
                  <ToolButton
                     title={settings.pinnedApps.includes(app.id) ? "Bỏ ghim khỏi Dock" : "Ghim vào Dock"}
                     active={settings.pinnedApps.includes(app.id)}
                     onClick={() => settings.togglePinnedApp(app.id)}
                   >
                     {settings.pinnedApps.includes(app.id) ? (
                       <PinOff className="size-3" aria-hidden />
                     ) : (
                       <Pin className="size-3" aria-hidden />
                     )}
                   </ToolButton>
                   <ToolButton onClick={() => void openApp(app.id)}>Mở</ToolButton>
                </div>
              ))}
            </div>

            <section className="rounded-xl border border-slate-200 bg-white p-2.5">
              <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Ứng dụng đã cài đặt và mẫu cục bộ</h2>
              {registry.filter((entry) => entry.source !== "system" && entry.installed).length === 0 ? (
                <p className="mt-1 text-xs text-slate-600">Chưa có ứng dụng cài thêm.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {registry
                    .filter((entry) => entry.source !== "system" && entry.installed)
                    .map((entry) => (
                      <li
                        key={entry.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2 text-[13px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[var(--os-fg)]">{entry.name}</span>
                            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                              v{entry.installedVersion ?? entry.version}
                            </span>
                            <span className="rounded bg-slate-200/60 px-1.5 py-0.5 text-[10px] text-slate-600">
                              {entry.engine === "quickjs" ? "QuickJS" : "Autolang"}
                            </span>
                            {entry.modified ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                Đã chỉnh sửa
                              </span>
                            ) : null}
                            {entry.updateAvailable ? (
                              <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-800">
                                Có bản {entry.latestVersion}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                            {entry.id} · {entry.snapshotCount} bản sao lưu
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ToolButton onClick={() => void openApp(entry.id)}>Mở</ToolButton>
                          {entry.source === "studio-template" ? (
                            <ToolButton
                              tone={entry.updateAvailable ? "primary" : "ghost"}
                              disabled={appBusyId === entry.id}
                              onClick={() => void handleUpdateApp(entry)}
                            >
                              <RefreshCw className="size-3" aria-hidden />
                              {appBusyId === entry.id ? "Đang cập nhật..." : "Cập nhật"}
                            </ToolButton>
                          ) : null}
                          <ToolButton onClick={() => void openVersionHistory(entry)}>
                            <History className="size-3" aria-hidden />
                            Phiên bản
                          </ToolButton>
                          <ToolButton
                            tone="danger"
                            disabled={appBusyId === entry.id}
                            onClick={() =>
                              void requestUninstallApp(entry.id).then((removed) => (removed ? refresh() : undefined))
                            }
                          >
                            <Trash2 className="size-3" aria-hidden />
                            Gỡ
                          </ToolButton>
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </section>

            <BackgroundServicesSection />
          </div>
        ) : null}

        {section === "storage" ? (
          <div className="space-y-3">
            <header>
              <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Bộ nhớ</h1>
              <p className="text-[13px] text-slate-600">Cây thư mục chung nằm trong OPFS của trình duyệt.</p>
            </header>

            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-[13px] text-slate-600">Đã dùng</p>
                  <p className="text-[22px] font-semibold leading-tight text-[var(--os-fg)]">
                    {formatBytes(stats?.bytes ?? 0)} / {formatBytes(PERSONAL_STORAGE_BYTES)}
                  </p>
                </div>
                <p className="text-xs text-slate-600">
                  {stats?.files ?? 0} tệp · {stats?.dirs ?? 0} thư mục
                </p>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--os-line)]">
                <span
                  className="block h-full rounded-full bg-[var(--os-accent)]"
                  style={{ width: `${Math.min(100, ((stats?.bytes ?? 0) / PERSONAL_STORAGE_BYTES) * 100)}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-600">Giới hạn mềm: {formatBytes(PERSONAL_STORAGE_BYTES)} · mỗi tệp tối đa 10 MB</p>
            </section>

            <div className="flex flex-wrap gap-1.5">
              <ToolButton onClick={() => void refresh()}>
                <RefreshCw className="size-3" aria-hidden /> Tính lại
              </ToolButton>
              <ToolButton onClick={() => void openApp("files")}>Mở Tệp tin</ToolButton>
              <ToolButton
                tone="danger"
                disabled={!auth.can("storage.clear")}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 className="size-3" aria-hidden /> Xoá toàn bộ tệp
              </ToolButton>
            </div>

            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Xuất toàn bộ dữ liệu</h2>
              <p className="text-xs leading-relaxed text-slate-600">
                Tải về một tệp ZIP gồm tệp của bạn, dữ liệu ứng dụng trên máy này và dữ liệu ứng dụng trên đám mây. Tệp
                không được mã hóa, hãy cất ở nơi an toàn.
              </p>
              <ToolButton
                tone="primary"
                disabled={exportStep !== null || !auth.can("fs.read")}
                onClick={() => void handleExport()}
              >
                <Download className="size-3" aria-hidden /> {exportStep ?? "Xuất dữ liệu"}
              </ToolButton>
              {exportProblems.length > 0 ? (
                <div role="status" className="text-xs leading-relaxed text-slate-700">
                  <p className="font-medium">Tệp vừa xuất thiếu {exportProblems.length} mục:</p>
                  <ul className="mt-1 max-h-40 list-disc os-scroll overflow-auto break-words pl-4">
                    {exportProblems.slice(0, 50).map((problem, index) => (
                      <li key={`${problem.path}-${index}`}>
                        {problem.path}: {problem.message}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">Danh sách đầy đủ nằm trong THIEU-DU-LIEU.txt.</p>
                </div>
              ) : null}
            </section>

            <p className="text-xs leading-relaxed text-slate-600">
              Kho riêng của tài khoản hiện tại nằm tại <code className="font-mono">{cloudStatus.bucket}/{cloudStatus.prefix}</code>.
            </p>
          </div>
        ) : null}

        {section === "about" ? (
          <div className="space-y-3">
            <SystemInfo />
            <section className="rounded-lg border border-[#0f9d63]/25 bg-[#f0fdf4] p-3 text-[13px] leading-relaxed text-[#14532d]">
              <p className="mb-1 font-semibold">Mô hình bảo mật</p>
              Mỗi ứng dụng chạy trong không gian tách biệt, kiểm soát quyền truy cập tệp, mạng và bộ nhớ theo vai trò tài khoản.
            </section>
          </div>
        ) : null}
      </div>

      </div>
    </div>

      {confirmUpdateApp ? (
        <Dialog title={`Cập nhật ${confirmUpdateApp.name}?`} onClose={() => setConfirmUpdateApp(null)}>
          <p className="text-[13px] leading-relaxed text-[var(--os-fg)]">
            Ứng dụng này có chỉnh sửa cục bộ. Hệ thống sẽ tạo bản sao lưu trước khi cập nhật lên mẫu mới và giữ nguyên
            toàn bộ dữ liệu người dùng của ứng dụng.
          </p>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={() => setConfirmUpdateApp(null)}>Huỷ</ToolButton>
            <ToolButton
              tone="primary"
              onClick={() => {
                const target = confirmUpdateApp;
                setConfirmUpdateApp(null);
                void handleUpdateApp(target, true);
              }}
            >
              Sao lưu & Cập nhật
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {historyApp ? (
        <Dialog title={`Phiên bản — ${historyApp.name}`} onClose={() => setHistoryApp(null)} width="max-w-lg">
          <div className="space-y-3 text-xs text-[var(--os-fg)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">
                Hiện tại: v{historyApp.installedVersion ?? historyApp.version} · Dữ liệu người dùng luôn được giữ nguyên
              </span>
              <ToolButton
                onClick={() => {
                  void createManualAppSnapshot(historyApp.id).then(async (snap) => {
                    if (!snap) {
                      notifySystem("error", "Không sao lưu được: không đọc được mã nguồn của ứng dụng trên thiết bị này.");
                      return;
                    }
                    notifySystem("info", `Đã sao lưu phiên bản ${snap.version}`);
                    setSnapshots(await listLocalAppSnapshots(historyApp.id));
                    await refresh();
                  }).catch(notifyFailure("Không sao lưu được"));
                }}
              >
                Sao lưu bản hiện tại
              </ToolButton>
            </div>
            {snapshots.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-600">
                Chưa có bản sao lưu lịch sử nào. Bạn có thể tạo bản sao lưu thủ công hoặc cập nhật từ mẫu để tự động lưu.
              </p>
            ) : (
              <ul className="space-y-2">
                {snapshots.map((snap) => (
                  <li
                    key={snap.savedAt}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                  >
                    <div>
                      <div className="font-medium">
                        v{snap.version} ·{" "}
                        {snap.reason === "manual"
                          ? "Sao lưu thủ công"
                          : snap.reason === "pre-rollback"
                            ? "Trước khi khôi phục"
                            : "Trước khi cập nhật"}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {new Date(snap.savedAt).toLocaleString("vi-VN")}
                      </div>
                    </div>
                    <ToolButton
                      tone="primary"
                      onClick={() => {
                        void rollbackLocalApp(historyApp.id, snap.savedAt, {
                          closeWindows: closeAllAppWindows,
                        }).then(async (res) => {
                          if (!res.ok) {
                            notifySystem("error", res.error ?? "Khôi phục thất bại.");
                            return;
                          }
                          notifySystem("info", `Đã khôi phục ${historyApp.name} về v${snap.version}. App mẫu và app từ Kho ứng dụng sẽ tự lên bản mới nhất khi mở lại WebOS.`);
                          setSnapshots(await listLocalAppSnapshots(historyApp.id));
                          await refresh();
                        }).catch(notifyFailure("Không khôi phục được"));
                      }}
                    >
                      <RotateCcw className="size-3" aria-hidden /> Khôi phục
                    </ToolButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Dialog>
      ) : null}

      {confirmClear ? (
        <Dialog title="Xoá toàn bộ tệp?" onClose={() => setConfirmClear(false)}>
          <p className="text-[13px] leading-relaxed text-[var(--os-fg)]">
            Toàn bộ tệp trong <code className="font-mono">~/</code> trên thiết bị này sẽ bị xoá và cây mẫu được tạo lại.
            Không thể hoàn tác.
          </p>
          {auth.hydratedFromSupabase ? (
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Bản lưu trên đám mây không bị xoá và sẽ được tải về lại ở lần đồng bộ sau. Thay đổi chưa đồng bộ sẽ mất
              trên thiết bị này.
            </p>
          ) : null}
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={() => setConfirmClear(false)}>Huỷ</ToolButton>
            <ToolButton
              tone="danger"
              onClick={() => {
                void osFs
                  .clear()
                  .then(() => {
                    setConfirmClear(false);
                    notifySystem("info", "Đã đặt lại cây thư mục mẫu");
                  })
                  .catch(notifyFailure("Không xoá được"));
              }}
            >
              Xoá
            </ToolButton>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

function NotificationsSettings() {
  const [support] = useState<PushSupportState>(() => checkPushSupport());
  const [permission, setPermission] = useState<NotificationPermission | "unknown">(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unknown",
  );
  const [config, setConfig] = useState<NotifyConfig | null>(null);
  const [subscribedHere, setSubscribedHere] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (typeof Notification !== "undefined") {
      setPermission(Notification.permission);
    }
    try {
      const data = await getNotifyConfig();
      if (data.publicKey && support === "supported" && Notification.permission === "granted") {
        await syncPushSubscriptionIfKeyChanged(data.publicKey).catch(() => false);
      }
      const sub = await getCurrentPushSubscription().catch(() => null);
      setConfig(data);
      // A device removed on the server must be able to turn notifications on again.
      setSubscribedHere(Boolean(sub) && data.devices.length > 0);
    } catch (cause) {
      if (cause instanceof NotifyApiError && (cause.status === 401 || cause.status === 403)) {
        setError("Hãy đăng nhập bằng tài khoản chủ sở hữu để dùng thông báo thiết bị.");
      } else if (cause instanceof NotifyApiError && (cause.status === 404 || cause.status === 503)) {
        setError("Máy chủ chưa bật dịch vụ thông báo.");
      } else {
        setError(cause instanceof Error ? cause.message : "Không thể kết nối tới máy chủ thông báo.");
      }
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, [support]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleEnable = async () => {
    if (!config?.publicKey) return;
    setBusy(true);
    setEnabling(true);
    setError(null);
    setStatusMessage(null);
    try {
      await subscribeThisDevice(config.publicKey);
      if (typeof Notification !== "undefined") setPermission(Notification.permission);
      setStatusMessage("Đã bật thông báo trên thiết bị này.");
      await loadState();
    } catch (cause) {
      if (typeof Notification !== "undefined") setPermission(Notification.permission);
      setError(cause instanceof Error ? cause.message : "Không bật được thông báo.");
    } finally {
      setBusy(false);
      setEnabling(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      await unsubscribeThisDevice();
      setSubscribedHere(false);
      setStatusMessage("Đã tắt thông báo trên thiết bị này.");
      await loadState();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tắt được thông báo.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDevice = async (id: string) => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      await removeNotifyDevice(id);
      setStatusMessage("Đã xóa thiết bị.");
      await loadState();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không xóa được thiết bị.");
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await sendTestNotification();
      setStatusMessage(`Đã xếp hàng gửi thử tới ${res.queued} thiết bị.`);
      await loadState();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không gửi được thông báo thử.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Thông báo</h1>
        <p className="text-[13px] text-slate-600">
          Nhận thông báo từ các lịch chạy nền trên thiết bị này, kể cả khi đóng WebOS.
        </p>
      </header>

      {support === "ios-needs-install" ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
          Trên iPhone/iPad, hãy mở menu Chia sẻ rồi chọn “Thêm vào Màn hình chính” trước khi bật thông báo.
        </section>
      ) : null}

      {support === "unsupported" ? (
        <section className="rounded-xl border border-slate-200 bg-white p-3 text-[13px] text-slate-700">
          Trình duyệt này không hỗ trợ thông báo đẩy.
        </section>
      ) : null}

      {support === "supported" && permission === "denied" ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
          Quyền thông báo đang bị trình duyệt chặn. Hãy mở cài đặt trang web trên trình duyệt để cho phép lại.
        </section>
      ) : null}

      {error ? (
        <section role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[13px] text-rose-900">
          {error}
        </section>
      ) : null}

      {enabling ? (
        <section role="status" className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-[13px] text-sky-900">
          Hãy chọn Cho phép nếu trình duyệt hỏi, rồi giữ trang này mở. Lần đầu có thể mất vài phút trên mạng chậm.
        </section>
      ) : null}

      {statusMessage ? (
        <section role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[13px] text-emerald-900">
          {statusMessage}
        </section>
      ) : null}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Thiết bị này</h2>
            <p className="text-xs text-slate-600">
              {subscribedHere ? "Đang bật thông báo đẩy." : "Chưa bật thông báo đẩy."}
              {config ? ` · Hôm nay: ${config.usedToday}/${config.dailyLimit}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ToolButton disabled={loading || busy} onClick={() => void loadState()}>
              <RefreshCw className="size-3" aria-hidden /> Tải lại
            </ToolButton>
            {subscribedHere ? (
              <ToolButton disabled={loading || busy} onClick={() => void handleDisable()}>
                Tắt trên thiết bị này
              </ToolButton>
            ) : (
              <ToolButton
                tone="primary"
                disabled={loading || busy || support !== "supported" || !config?.publicKey || permission === "denied"}
                onClick={() => void handleEnable()}
              >
                {enabling ? "Đang bật…" : "Bật thông báo"}
              </ToolButton>
            )}
            <ToolButton
              disabled={loading || busy || !config || config.devices.length === 0}
              onClick={() => void handleTest()}
            >
              Gửi thử
            </ToolButton>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3">
        <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">
          Thiết bị đã đăng ký ({config?.devices.length ?? 0})
        </h2>
        {loading ? (
          <p className="mt-2 text-xs text-slate-600">Đang tải…</p>
        ) : !config || config.devices.length === 0 ? (
          <p className="mt-2 text-xs text-slate-600">Chưa có thiết bị nào đăng ký nhận thông báo.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {config.devices.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2 text-[13px]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[var(--os-fg)]">{device.name || "Thiết bị"}</p>
                  <p className="text-[11px] text-slate-500">
                    Thêm lúc {new Date(device.createdAt).toLocaleString("vi-VN")}
                    {device.lastAcceptedAt
                      ? ` · Gần nhất ${new Date(device.lastAcceptedAt).toLocaleString("vi-VN")}`
                      : ""}
                    {device.lastError ? ` · Lỗi ${device.lastError}` : ""}
                  </p>
                </div>
                <ToolButton
                  tone="danger"
                  disabled={busy}
                  onClick={() => void handleRemoveDevice(device.id)}
                >
                  <Trash2 className="size-3" aria-hidden /> Xóa
                </ToolButton>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const BG_PHASE_LABEL: Record<BackgroundCoordinatorSnapshot["phase"], string> = {
  idle: "Chưa khởi chạy",
  syncing: "Đang hoàn tất đồng bộ khởi động",
  waiting: "Đã đồng bộ xong, đang chờ ổn định 3 giây",
  running: "Đang lần lượt khởi chạy dịch vụ nền",
  ready: "Sẵn sàng",
};

const BG_STATUS_LABEL: Record<BackgroundServiceStatus, string> = {
  idle: "Sẵn sàng",
  waiting: "Đang chờ",
  running: "Đang chạy",
  stopped: "Đã dừng",
  error: "Lỗi",
  disabled: "Đã tắt",
};

function BackgroundServicesSection() {
  const settings = useSettingsStore();
  const [snapshot, setSnapshot] = useState<BackgroundCoordinatorSnapshot>(() => getBackgroundServicesSnapshot());

  useEffect(() => {
    setSnapshot(getBackgroundServicesSnapshot());
    return subscribeBackgroundServices(() => {
      setSnapshot(getBackgroundServicesSnapshot());
    });
  }, []);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-[var(--os-fg)]">Dịch vụ nền &amp; khởi động cùng</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Chỉ bắt đầu sau khi toàn bộ tác vụ đồng bộ khởi động kết thúc và chờ 3 giây để thiết bị ổn định.
          </p>
        </div>
        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
          {BG_PHASE_LABEL[snapshot.phase]}
        </span>
      </div>

      {snapshot.services.length === 0 ? (
        <p className="mt-2 text-xs text-slate-600">Chưa có dịch vụ nền nào được đăng ký.</p>
      ) : (
        <ul className="mt-2.5 space-y-2">
          {snapshot.services.map((service) => (
            <li
              key={service.key}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-[13px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-[var(--os-fg)]">{service.name}</span>
                  <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-700">
                    {service.source === "system" ? "Hệ thống" : service.appName}
                  </span>
                  <span className="rounded bg-slate-200/60 px-1.5 py-0.5 text-[10px] text-slate-600">
                    {service.mode === "interval" && service.intervalMinutes
                      ? `Định kỳ ${service.intervalMinutes} phút`
                      : "Chạy một lần"}
                  </span>
                  <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                    {BG_STATUS_LABEL[service.status]}
                  </span>
                </div>
                {service.description ? (
                  <p className="mt-0.5 text-xs text-slate-600">{service.description}</p>
                ) : null}
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {service.lastFinishedAt
                    ? `Lần chạy cuối: ${new Date(service.lastFinishedAt).toLocaleTimeString("vi-VN")}`
                    : "Chưa chạy trong phiên này"}
                  {service.lastDurationMs !== null ? ` · ${service.lastDurationMs} ms` : ""}
                  {service.runCount > 0 ? ` · ${service.runCount} lượt` : ""}
                </p>
                {service.lastError ? (
                  <p className="mt-0.5 text-[11px] text-rose-700">{service.lastError}</p>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                {service.status === "running" ? (
                  <ToolButton onClick={() => stopBackgroundService(service.key)}>Dừng</ToolButton>
                ) : (
                  <ToolButton
                    disabled={!service.enabled || !snapshot.userId}
                    onClick={() => void runBackgroundServiceNow(service.key)}
                  >
                    Chạy ngay
                  </ToolButton>
                )}
                <input
                  type="checkbox"
                  aria-label={`Khởi động cùng: ${service.name}`}
                  checked={service.enabled}
                  onChange={(event) =>
                    settings.setBackgroundServiceEnabled(service.appId, service.id, event.target.checked)
                  }
                  className="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-300 p-0.5 transition-colors before:block before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-[var(--os-accent)] checked:before:translate-x-4 forced-colors:appearance-auto"
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SystemInfo() {
  const [size, setSize] = useState("");
  useEffect(() => {
    const update = () => setSize(`${window.innerWidth} × ${window.innerHeight} px`);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const rows = [
    ["Chế độ", window.matchMedia("(display-mode: standalone)").matches ? "Ứng dụng độc lập" : "Trình duyệt"],
    ["Kích thước cửa sổ", size],
    ["Luồng xử lý khả dụng", navigator.hardwareConcurrency || "Không rõ"],
    ["Ngôn ngữ trình duyệt", navigator.language],
    ["Múi giờ", Intl.DateTimeFormat().resolvedOptions().timeZone],
    ["Môi trường chạy ứng dụng", "Native, AutoLang, QuickJS"],
  ];
  return (
    <section className="space-y-3 text-[var(--os-fg)]">
      <h1 className="text-xl font-semibold tracking-tight">Thông tin hệ thống</h1>
      <div className="flex items-center gap-3">
        <AppIcon icon="monitor" className="size-11 rounded-xl" />
        <div>
          <h2 className="text-sm font-semibold">WebOS Tool Hub</h2>
          <p className="text-xs text-slate-600">Phiên bản {packageInfo.version}</p>
        </div>
      </div>
      <dl className="divide-y divide-[var(--os-line-soft)] rounded-xl border border-slate-200 bg-white px-3 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
