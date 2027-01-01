"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, History, Package, RefreshCw, RotateCcw, Search, Share2, Trash2 } from "lucide-react";
import {
  compareVersions,
  computeFilesHash,
  detectPublicBundleUpdates,
  fetchStoreReleaseBundle,
  listAppRegistryEntries,
  listLocalAppSnapshots,
  listPublicBundleIds,
  listStoreReleases,
  rollbackLocalApp,
  updateAppFromPublicBundle,
  updateAppFromStoreRelease,
  updateAppFromTemplate,
  type AppRegistryEntry,
  type AppVersionSnapshot,
  type PublicBundleDiff,
  type StoreReleaseEntry,
} from "@/apps/app-registry";
import { resolveAppVisual } from "@/apps/app-visual";
import { isBuiltInDefaultApp, loadManifest } from "@/apps/registry";
import { saveCustomApp } from "@/apps/custom-apps";
import { bundleToSavePayload, parseProjectBundle } from "@/apps/native/studio/studio-project-bundle";
import { seedStarterApp } from "@/apps/native/studio/templates";
import { AppIcon } from "@/components/shell/AppIcon";
import { notifySystem } from "@/components/notifications/notify";
import { listInstalls, recordInstall, subscribeInstalls } from "@/lib/install-repository";
import { MOBILE_MEDIA_QUERY, manifestSupportsMobile } from "@/lib/mobile-support";
import { useMediaQuery } from "@/lib/use-media-query";
import { buildSharedAppUrl, copySharedAppLink } from "@/runtime/shell/shared-app";
import { closeAllAppWindows, openApp, requestUninstallApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useShellStore } from "@/store/shell-store";
import { cn } from "@/lib/cn";
import { formatBytes } from "@/lib/format";
import { CATEGORIES, STORE_APPS, type StoreApp } from "./catalog";
import { ClearSearchButton, Dialog, ToolButton } from "../ui";

const FEATURED = STORE_APPS.find((app) => app.id === "editor") ?? STORE_APPS[0];

export function StoreAppView() {
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  const [installsLoaded, setInstallsLoaded] = useState(false);
  const [registryById, setRegistryById] = useState<Record<string, AppRegistryEntry>>({});
  const [storeReleases, setStoreReleases] = useState<StoreReleaseEntry[]>([]);
  const [publicUpdates, setPublicUpdates] = useState<Record<string, PublicBundleDiff>>({});
  const [confirmUpdateApp, setConfirmUpdateApp] = useState<AppRegistryEntry | null>(null);
  const [historyApp, setHistoryApp] = useState<AppRegistryEntry | null>(null);
  const [snapshots, setSnapshots] = useState<AppVersionSnapshot[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const historyRequest = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("all");
  const [sharing, setSharing] = useState<StoreApp | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const mobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const shellApps = useShellStore((state) => state.apps);

  const refreshStore = () => {
    void Promise.all([
      listInstalls().catch(() => null),
      listAppRegistryEntries().catch(() => null),
      detectPublicBundleUpdates().catch(() => null),
      listStoreReleases().catch(() => null),
    ]).then(([records, entries, updates, releases]) => {
      // A failed list keeps what was on screen instead of looking empty.
      if (records) setInstalled(new Set(records.map((record) => record.appId)));
      if (entries) setRegistryById(Object.fromEntries(entries.map((entry) => [entry.id, entry])));
      if (updates) setPublicUpdates(Object.fromEntries(updates.map((item) => [item.appId, item])));
      if (releases) setStoreReleases(releases);
      setLoadFailed(!records || !entries || !updates || !releases);
      setInstallsLoaded(true);
    });
  };

  const handlePublicUpdate = async (diff: PublicBundleDiff) => {
    setBusy(diff.appId);
    try {
      const res =
        diff.source === "store-release"
          ? await updateAppFromStoreRelease(diff.appId, {
              version: diff.remoteVersion,
              closeWindows: closeAllAppWindows,
            })
          : await updateAppFromPublicBundle(diff.appId, { closeWindows: closeAllAppWindows });
      if (res.ok) {
        const versionLabel = res.manifest?.version ?? diff.remoteVersion;
        notifySystem("info", `Đã cập nhật ${diff.name} lên v${versionLabel} (đã sao lưu bản cũ).`);
        refreshStore();
      } else {
        notifySystem("error", res.error ?? `Không cập nhật được ${diff.name}.`);
      }
    } catch (cause) {
      notifySystem("error", `Không cập nhật được ${diff.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    refreshStore();
    return subscribeInstalls(refreshStore);
  }, []);

  const handleUpdate = async (entry: AppRegistryEntry, overwriteModified = false) => {
    setBusy(entry.id);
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
        notifySystem("info", `Đã cập nhật ${entry.name} lên v${res.manifest?.version ?? entry.latestVersion}`);
        refreshStore();
      }
    } catch (cause) {
      notifySystem("error", `Không cập nhật được ${entry.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  const openHistory = async (entry: AppRegistryEntry) => {
    setHistoryApp(entry);
    setSnapshots(null);
    setHistoryError(false);
    // The answer for an app opened earlier must not land in this dialog.
    const request = ++historyRequest.current;
    try {
      const found = await listLocalAppSnapshots(entry.id);
      if (request === historyRequest.current) setSnapshots(found);
    } catch {
      if (request === historyRequest.current) setHistoryError(true);
    }
  };

  const storeReleaseById = useMemo(
    () => new Map(storeReleases.map((item) => [item.id, item])),
    [storeReleases],
  );

  const { apps, installedCount, updateCount } = useMemo(() => {
    const catalogIds = new Set(STORE_APPS.map((item) => item.id));
    const releaseIds = new Set(storeReleases.map((item) => item.id));

    const catalogApps: StoreApp[] = STORE_APPS.map((item) => {
      const release = storeReleaseById.get(item.id);
      if (!release || compareVersions(release.latestVersion, item.version) <= 0) return item;
      return { ...item, version: release.latestVersion };
    });

    const releasedApps: StoreApp[] = storeReleases
      .filter((release) => !catalogIds.has(release.id) && !isBuiltInDefaultApp(release.id))
      .map((release) => {
        const manifest = shellApps[release.id];
        return {
          id: release.id,
          name: release.name || manifest?.name || release.id,
          author: manifest?.author?.name || "WebOS Store",
          version: release.latestVersion,
          tagline: manifest?.description ?? "Ứng dụng đã phát hành trên Kho ứng dụng",
          category: "utility",
          ...resolveAppVisual(release.id, manifest),
          available: true,
          builtIn: false,
          supportsMobile: manifest ? manifestSupportsMobile(manifest) : manifestSupportsMobile(release),
          badge: "Đã phát hành",
        };
      });

    const userApps: StoreApp[] = Object.values(shellApps)
      .filter(
        (manifest) =>
          !catalogIds.has(manifest.id) &&
          !releaseIds.has(manifest.id) &&
          !isBuiltInDefaultApp(manifest.id) &&
          manifest.engine !== "native",
      )
      .map((manifest) => ({
        id: manifest.id,
        name: manifest.name,
        author: manifest?.author?.name || "App Studio",
        version: manifest.version,
        tagline: manifest.description ?? "Ứng dụng tạo trong App Studio",
        category: "dev",
        ...resolveAppVisual(manifest.id, manifest),
        available: true,
        builtIn: false,
        supportsMobile: manifestSupportsMobile(manifest),
        badge: manifest.engine === "autolang" ? "Autolang" : "App Studio",
      }));

    const combined = [...catalogApps, ...releasedApps, ...userApps];
    const customInstalled = combined.filter(
      (app) => !app.builtIn && (installed.has(app.id) || Boolean(shellApps[app.id])),
    );
    const hasUpdate = (app: StoreApp) =>
      Boolean(publicUpdates[app.id] || registryById[app.id]?.updateAvailable);
    const updatesTotal = customInstalled.filter(hasUpdate).length;

    const needle = query.trim().toLowerCase();
    const filtered = combined.filter((app) => {
      // Trên điện thoại chỉ hiển thị ứng dụng có khai báo hỗ trợ mobile.
      if (mobile && !app.supportsMobile) return false;
      if (category === "installed") {
        if (app.builtIn || !(installed.has(app.id) || Boolean(shellApps[app.id]))) return false;
      } else if (category === "updates") {
        if (app.builtIn || !hasUpdate(app)) return false;
      } else if (category !== "all" && app.category !== category) {
        return false;
      }
      if (!needle) return true;
      return `${app.name} ${app.tagline} ${app.author}`.toLowerCase().includes(needle);
    });

    return { apps: filtered, installedCount: customInstalled.length, updateCount: updatesTotal };
  }, [category, installed, mobile, publicUpdates, query, registryById, shellApps, storeReleaseById, storeReleases]);

  const install = async (app: StoreApp) => {
    if (!app.available) return;
    if (!useAuthStore.getState().can("apps.install")) {
      notifySystem("error", "Tài khoản hiện tại không có quyền cài đặt ứng dụng.");
      return;
    }
    setBusy(app.id);
    try {
      const release = storeReleaseById.get(app.id);
      if (release) {
        const parsed = await fetchStoreReleaseBundle(app.id, release.latestVersion);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const payload = bundleToSavePayload(parsed.bundle);
        await saveCustomApp(payload.manifest, payload.source, payload.extraFiles, {
          replace: true,
          templateHash: computeFilesHash(parsed.bundle.files),
          source: "store-release",
        });
      } else {
        const seeded = await seedStarterApp(app.id, { force: true }).catch(() => null);
        if (seeded) {
          useShellStore.getState().registerApp(seeded);
        } else {
          if ((await listPublicBundleIds()).has(app.id)) {
            const bundleRes = await fetch(`/apps/${app.id}/${app.id}.webos-project.json`, { cache: "no-store" });
            if (!bundleRes.ok) throw new Error(`Không tải được gói (${bundleRes.status}).`);
            const parsed = parseProjectBundle(await bundleRes.text());
            if (!parsed.ok) {
              throw new Error(parsed.error);
            }
            const payload = bundleToSavePayload(parsed.bundle);
            await saveCustomApp(payload.manifest, payload.source, payload.extraFiles, {
              replace: true,
              source: "store-bundle",
            });
          } else {
            await recordInstall({ appId: app.id, version: app.version, installedAt: Date.now() });
            const manifest = await loadManifest(app.id).catch(() => null);
            if (manifest) useShellStore.getState().registerApp(manifest);
          }
        }
      }
      setInstalled((current) => new Set(current).add(app.id));
      notifySystem("info", `Đã cài đặt ${app.name}`);
    } catch (cause) {
      notifySystem("error", `Không cài được ${app.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  const uninstall = async (app: StoreApp) => {
    if (app.builtIn) return;
    if (!useAuthStore.getState().can("apps.uninstall")) {
      notifySystem("error", "Tài khoản hiện tại không có quyền gỡ ứng dụng.");
      return;
    }
    setBusy(app.id);
    try {
      const removed = await requestUninstallApp(app.id);
      if (removed) {
        setInstalled((current) => {
          const next = new Set(current);
          next.delete(app.id);
          return next;
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const share = async (app: StoreApp) => {
    try {
      await copySharedAppLink(app.id);
      setCopyStatus("Đã sao chép liên kết.");
    } catch {
      setCopyStatus("Hãy chọn và sao chép đường dẫn ở trên.");
    }
  };

  return (
    <div className="@container relative flex h-full min-h-0 flex-col bg-white text-slate-900">
      <div className="shrink-0 border-b border-slate-200 px-4 pt-4 @min-[600px]:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--os-fg)]">Kho ứng dụng</h1>

          </div>
          <div className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 focus-within:ring-2 focus-within:ring-[var(--os-accent)] @min-[460px]:ml-auto @min-[460px]:w-56">
            <Search className="size-3.5 text-[var(--os-muted)]" aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm ứng dụng"
              aria-label="Tìm ứng dụng"
              className="min-w-0 flex-1 bg-transparent py-2 text-sm text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)]"
            />
            {query ? (
              <ClearSearchButton onClick={() => setQuery("")} />
            ) : null}
          </div>
        </div>

        {loadFailed ? (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="min-w-0 flex-1">Không tải được đủ thông tin ứng dụng. Danh sách có thể thiếu.</span>
            <ToolButton onClick={refreshStore}>Thử lại</ToolButton>
          </div>
        ) : null}

        <div className="os-scroll mt-2 flex gap-4 overflow-x-auto">
          {CATEGORIES.map((item) => {
            const count =
              item.id === "installed" ? installedCount : item.id === "updates" ? updateCount : 0;
            return (
            <button
              key={item.id}
              type="button"
              aria-pressed={category === item.id}
              onClick={() => setCategory(item.id)}
              className={cn(
                "shrink-0 border-b-2 px-0.5 py-2.5 text-[13px] font-medium transition-colors",
                category === item.id
                  ? "border-[var(--os-accent)] text-[var(--os-accent)]"
                  : "border-transparent text-slate-600 hover:text-slate-950",
              )}
            >
              {item.label}
              {count > 0 ? (
                <span className={cn(
                  "ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  item.id === "updates"
                    ? "bg-blue-100 text-blue-800"
                    : "bg-slate-200/80 text-slate-700",
                )}>
                  {count}
                </span>
              ) : null}
            </button>
            );
          })}
        </div>
      </div>

      <div key={category + ":" + query} className="os-scroll min-h-0 flex-1 overflow-auto px-4 py-4 @min-[600px]:px-6">
        {category === "all" && !query ? (
          <section className="relative mb-5 flex items-center gap-4 overflow-hidden rounded-2xl bg-[#123469] px-5 py-5 text-white @min-[540px]:px-7">
            <div className="relative z-10 @min-[540px]:w-[53%]">
              <div className="flex items-center gap-2 text-xs font-medium text-blue-100">
                <AppIcon icon={FEATURED.icon} accent={FEATURED.accent} className="size-7 rounded-lg" />
                Nổi bật · {FEATURED.author}
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight">{FEATURED.name}</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-blue-100">{FEATURED.tagline}</p>
              <button type="button" onClick={() => void openApp(FEATURED.id)}
                className="mt-4 rounded-full bg-white px-4 py-2 text-xs font-semibold text-blue-950 hover:bg-blue-50">
                Mở ngay
              </button>
              <span className="ml-3 text-xs text-blue-100">v{FEATURED.version}</span>
            </div>
            <div aria-hidden className="absolute top-9 left-[58%] hidden h-full w-[55%] -rotate-3 overflow-hidden rounded-xl border border-white/25 bg-[#0c1c39] font-mono text-xs shadow-xl @min-[540px]:block">
              <div className="flex items-center gap-1.5 border-b border-white/10 bg-white/10 px-3 py-2 text-blue-100">
                <span className="size-2 rounded-full bg-rose-300" /><span className="size-2 rounded-full bg-amber-200" /><span className="size-2 rounded-full bg-teal-300" />
                <span className="ml-3">main.atl</span>
              </div>
              <pre className="p-4 leading-6 text-blue-100"><span className="text-fuchsia-300">fun</span> onBuild(): Widget {"{"}{"\n"}  <span className="text-fuchsia-300">return</span> Text({"\n"}    <span className="text-teal-200">"Xin chào WebOS!"</span>{"\n"}  ){"\n"}{"}"}</pre>
            </div>
          </section>
        ) : null}
        <h2 className="mb-1 text-base font-semibold" aria-live="polite">{query ? "Kết quả tìm kiếm" : "Danh sách ứng dụng"} <span className="ml-1 text-sm font-normal text-slate-500">{apps.length}</span></h2>
        <div className="grid gap-x-6 @min-[650px]:grid-cols-2 @min-[1050px]:grid-cols-3">
          {apps.map((app) => {
            const isInstalled = app.builtIn || installed.has(app.id) || Boolean(shellApps[app.id]);
            const regEntry = registryById[app.id];
            return (
              <article
                key={app.id}
                className="flex min-w-0 gap-3 border-b border-slate-200 py-4"
              >
                <AppIcon icon={app.icon} accent={app.accent} className="size-12 rounded-xl" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate text-sm font-semibold text-[var(--os-fg)]">{app.name}</h3>
                    {app.badge ? (
                      <span className="shrink-0 rounded-full bg-[var(--os-accent)]/10 px-1.5 py-0.5 text-[10px] font-medium text-[var(--os-accent)]">
                        {app.badge}
                      </span>
                    ) : null}
                    {storeReleaseById.get(app.id) ? (
                      <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        v{storeReleaseById.get(app.id)!.latestVersion}
                      </span>
                    ) : null}
                    {regEntry?.updateAvailable && !publicUpdates[app.id] ? (
                      <span className="shrink-0 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-800">
                        Có bản mới
                      </span>
                    ) : null}
                    {publicUpdates[app.id] ? (
                      <span
                        title={`Chênh lệch ${publicUpdates[app.id].byteDiff > 0 ? "+" : ""}${publicUpdates[app.id].byteDiff} B (${publicUpdates[app.id].changedFiles.join(", ")})`}
                        className="shrink-0 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800"
                      >
                        {publicUpdates[app.id].source === "store-release"
                          ? `Có bản mới v${publicUpdates[app.id].remoteVersion}`
                          : `Có cập nhật (${publicUpdates[app.id].byteDiff > 0 ? "+" : ""}${publicUpdates[app.id].byteDiff} B)`}
                      </span>
                    ) : regEntry?.modified ? (
                      <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        Đã chỉnh sửa
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-slate-600">{app.tagline}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 pb-3 text-[11px] text-slate-500">
                    <span>v{regEntry?.installedVersion ?? app.version}</span>
                    {app.builtIn ? (
                      <span>Tích hợp</span>
                    ) : regEntry?.sizeBytes ? (
                      <span>{formatBytes(regEntry.sizeBytes)}</span>
                    ) : null}
                    <span className="truncate">{app.author}</span>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-1.5 [&>button]:rounded-full [&>button]:px-3 [&>button]:text-xs">
                    {app.builtIn ? (
                      <ToolButton onClick={() => void openApp(app.id)}>
                        <Package className="size-3" aria-hidden /> Mở
                      </ToolButton>
                    ) : isInstalled ? (
                      <>
                        <ToolButton tone="primary" onClick={() => void openApp(app.id)}>
                          <Package className="size-3" aria-hidden /> Mở
                        </ToolButton>
                        {publicUpdates[app.id] ? (
                          <ToolButton
                            disabled={busy === app.id}
                            onClick={() => void handlePublicUpdate(publicUpdates[app.id])}
                          >
                            <RefreshCw className="size-3" aria-hidden /> Cập nhật
                          </ToolButton>
                        ) : regEntry?.updateAvailable ? (
                          <ToolButton
                            disabled={busy === app.id}
                            onClick={() => void handleUpdate(regEntry)}
                          >
                            <RefreshCw className="size-3" aria-hidden /> Cập nhật
                          </ToolButton>
                        ) : null}
                        {regEntry && regEntry.snapshotCount > 0 ? (
                          <ToolButton onClick={() => void openHistory(regEntry)} title={`Phiên bản ${app.name}`}>
                            <History className="size-3" aria-hidden />
                          </ToolButton>
                        ) : null}
                        <ToolButton onClick={() => void uninstall(app)} title={`Gỡ ${app.name}`}>
                          <Trash2 className="size-3" aria-hidden />
                        </ToolButton>
                      </>
                    ) : !installsLoaded ? (
                      <ToolButton tone="ghost" disabled>
                        Đang kiểm tra…
                      </ToolButton>
                    ) : (
                      <ToolButton
                        tone={app.available ? "primary" : "ghost"}
                        disabled={!app.available || busy === app.id}
                        onClick={() => void install(app)}
                      >
                        <Download className="size-3" aria-hidden />
                        {app.available ? (busy === app.id ? "Đang cài..." : "Cài đặt") : "Sắp có"}
                      </ToolButton>
                    )}
                    {!mobile || app.supportsMobile ? (
                      <ToolButton onClick={() => { setCopyStatus(""); setSharing(app); }} title={`Chia sẻ ${app.name}`}>
                        <Share2 className="size-3" aria-hidden /> Chia sẻ
                      </ToolButton>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {apps.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-600">Không tìm thấy ứng dụng. Thử tên khác hoặc chọn Tất cả.</p>
        ) : null}
      </div>
      {confirmUpdateApp && (
        <Dialog title={`Cập nhật ${confirmUpdateApp.name}?`} onClose={() => setConfirmUpdateApp(null)}>
          <div className="space-y-3 text-xs text-[var(--os-fg)]">
            <p>
              Ứng dụng có chỉnh sửa cục bộ. Bản hiện tại sẽ được sao lưu trước khi cập nhật, và toàn bộ dữ liệu người
              dùng của bạn vẫn được giữ nguyên.
            </p>
            <div className="flex justify-end gap-2">
              <ToolButton onClick={() => setConfirmUpdateApp(null)}>Huỷ</ToolButton>
              <ToolButton
                tone="primary"
                onClick={() => {
                  const target = confirmUpdateApp;
                  setConfirmUpdateApp(null);
                  void handleUpdate(target, true);
                }}
              >
                Sao lưu & Cập nhật
              </ToolButton>
            </div>
          </div>
        </Dialog>
      )}
      {historyApp && (
        <Dialog title={`Lịch sử phiên bản — ${historyApp.name}`} onClose={() => setHistoryApp(null)}>
          <div className="space-y-2 text-xs text-[var(--os-fg)]">
            {historyError ? (
              <p role="alert" className="text-[#b91c1c]">Không đọc được lịch sử phiên bản. Đóng rồi mở lại để thử lại.</p>
            ) : snapshots === null ? (
              <p role="status" className="text-slate-600">Đang đọc lịch sử…</p>
            ) : snapshots.length === 0 ? (
              <p className="text-slate-600">Chưa có bản sao lưu trước đó.</p>
            ) : (
              snapshots.map((snap) => {
                const isCurrent = snap.version === (historyApp.installedVersion ?? historyApp.version);
                return (
                <div
                  key={snap.savedAt}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--os-line)] p-2"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-medium">
                      <span>v{snap.version}</span>
                      {isCurrent ? (
                        <span className="rounded bg-[var(--os-accent)]/10 px-1.5 py-0.5 text-[10px] font-medium text-[var(--os-accent)]">
                          Hiện tại
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {new Date(snap.savedAt).toLocaleString("vi-VN")}
                    </div>
                  </div>
                  <ToolButton
                    tone={isCurrent ? "ghost" : "primary"}
                    disabled={isCurrent}
                    onClick={() => {
                      void rollbackLocalApp(historyApp.id, snap.savedAt, {
                        closeWindows: closeAllAppWindows,
                      }).then(async (res) => {
                        if (!res.ok) {
                          notifySystem("error", res.error ?? "Khôi phục thất bại.");
                          return;
                        }
                        notifySystem("info", `Đã khôi phục ${historyApp.name} về v${snap.version}. App mẫu và app từ Kho ứng dụng sẽ tự lên bản mới nhất khi mở lại WebOS.`);
                        setHistoryApp(null);
                        refreshStore();
                      });
                    }}
                  >
                    <RotateCcw className="size-3" aria-hidden /> Khôi phục
                  </ToolButton>
                </div>
                );
              })
            )}
          </div>
        </Dialog>
      )}
      {sharing && (
        <Dialog title={`Chia sẻ ${sharing.name}`} onClose={() => setSharing(null)}>
          <div className="space-y-3 text-xs text-[var(--os-fg)]">
            <p>Liên kết mở riêng ứng dụng. Mỗi người dùng dữ liệu của mình.</p>
            {!STORE_APPS.some((app) => app.id === sharing.id) && (
              <p>Với dự án riêng, người nhận cần cài cùng ứng dụng trước. Liên kết không chứa mã nguồn.</p>
            )}
            <input readOnly aria-label="Liên kết ứng dụng" value={buildSharedAppUrl(sharing.id)}
              onFocus={(event) => event.target.select()}
              className="os-field w-full rounded-md border border-[var(--os-line)] p-2" />
            <div className="flex flex-wrap items-center gap-3">
              <ToolButton tone="primary" onClick={() => void share(sharing)}>Sao chép liên kết</ToolButton>
              <a className="text-[var(--os-accent)] underline" href={buildSharedAppUrl(sharing.id)}
                target="_blank" rel="noopener noreferrer">Mở thử</a>
            </div>
            <p role="status">{copyStatus}</p>
          </div>
        </Dialog>
      )}
    </div>
  );
}
