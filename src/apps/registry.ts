import { loadCustomApp } from "@/apps/custom-apps";
import { parseManifest, type FileAssociation, type ManifestIntent, type ToolManifest } from "@/runtime/contracts/manifest";

export const APP_ICONS = [
  "notebook",
  "plug",
  "folder",
  "editor",
  "terminal",
  "store",
  "settings",
  "monitor",
  "calculator",
  "timer",
  "code",
  "calendar",
  "activity",
] as const;
export type AppIcon = (typeof APP_ICONS)[number];

export function isAppIcon(value: unknown): value is AppIcon {
  return (APP_ICONS as readonly unknown[]).includes(value);
}

export type AppKind = "native" | "sandbox";
export type AppEngine = "autolang" | "quickjs";

export interface AppDescriptor {
  id: string;
  icon: AppIcon;
  accent: string;
  label: string;
  description: string;
  kind: AppKind;
  /** Sandbox engine for package apps; native apps omit it. */
  engine?: AppEngine;
  multiInstance?: boolean;
  /** Ứng dụng hỗ trợ giao diện điện thoại; thiếu = không hỗ trợ. */
  supportsMobile?: boolean;
  fileAssociations?: FileAssociation[];
  intents?: ManifestIntent[];
  width: number;
  height: number;
}

/**
 * Built-in apps come in two flavours: sandboxed packages (versioned files under
 * /apps/*) and trusted system apps built into the shell. Both share this
 * descriptor list, so desktop shortcuts, launcher, dock and store treat them uniformly.
 */
const DESCRIPTORS: readonly AppDescriptor[] = [
  {
    id: "files",
    icon: "folder",
    accent: "blue",
    label: "Tệp tin",
    description: "Duyệt thư mục, sao chép, di chuyển và mở tệp",
    kind: "native",
    multiInstance: true,
    supportsMobile: true,
    width: 760,
    height: 520,
  },
  {
    id: "editor",
    icon: "editor",
    accent: "violet",
    label: "Editor",
    description: "Soạn thảo nhiều tab, xem Markdown, định dạng mã và tìm trong thư mục",
    kind: "native",
    multiInstance: true,
    supportsMobile: true,
    fileAssociations: [
      {
        extensions: ["text/*", "*"],
        label: "Mở trong Editor",
        role: "editor",
      },
    ],
    intents: [{ action: "text.edit", label: "Viết văn bản" }],
    width: 940,
    height: 640,
  },
  {
    id: "terminal",
    icon: "terminal",
    accent: "green",
    label: "Terminal",
    description: "Thực thi lệnh trực tiếp trên thư mục cá nhân",
    kind: "native",
    multiInstance: true,
    supportsMobile: true,
    width: 820,
    height: 520,
  },
  {
    id: "app-studio",
    icon: "code",
    accent: "cyan",
    label: "App Studio",
    description: "Soạn thảo dự án, dòng lệnh tích hợp và chạy thử ứng dụng",
    kind: "native",
    multiInstance: false,
    supportsMobile: false,
    fileAssociations: [
      {
        extensions: ["atl", "js", "json"],
        label: "Mở trong App Studio",
        role: "editor",
      },
    ],
    width: 980,
    height: 660,
  },
  {
    id: "store",
    icon: "store",
    accent: "rose",
    label: "Kho ứng dụng",
    description: "Cài đặt và quản lý ứng dụng",
    kind: "native",
    multiInstance: false,
    supportsMobile: true,
    width: 860,
    height: 600,
  },
  {
    id: "settings",
    icon: "settings",
    accent: "slate",
    label: "Cài đặt",
    description: "Giao diện, không gian làm việc và phân quyền",
    kind: "native",
    multiInstance: false,
    supportsMobile: true,
    width: 720,
    height: 640,
  },
  {
    id: "system-log",
    icon: "activity",
    accent: "slate",
    label: "Nhật ký hệ thống",
    description: "Xem lỗi và sự kiện của WebOS để tìm nguyên nhân",
    kind: "native",
    multiInstance: false,
    supportsMobile: true,
    width: 860,
    height: 600,
  },
  {
    id: "schedules",
    icon: "timer",
    accent: "blue",
    label: "Lịch chạy",
    description: "Xem và điều khiển mọi lịch tự động",
    kind: "native",
    multiInstance: false,
    supportsMobile: true,
    width: 900,
    height: 620,
  },
] as const;

async function fetchText(url: string, label: string): Promise<string> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Không tải được ${label} (${response.status})`);
  return response.text();
}

export function listBuiltInApps(): readonly AppDescriptor[] {
  return DESCRIPTORS;
}

export function getDescriptor(appId: string): AppDescriptor | undefined {
  return DESCRIPTORS.find((descriptor) => descriptor.id === appId);
}

/** Built-in default OS apps cannot be deleted by users. */
export function isBuiltInDefaultApp(appId: string): boolean {
  return DESCRIPTORS.some((descriptor) => descriptor.id === appId);
}

/** Trusted manifest for a system app; it never loads source from the network. */
export function nativeManifest(descriptor: AppDescriptor): ToolManifest {
  return {
    id: descriptor.id,
    name: descriptor.label,
    version: "1.0.0",
    author: { name: "WebOS" },
    engine: "native",
    entry: "built-in",
    description: descriptor.description,
    icon: descriptor.icon,
    multiInstance: descriptor.multiInstance ?? true,
    supportsMobile: descriptor.supportsMobile === true,
    ...(descriptor.fileAssociations ? { fileAssociations: descriptor.fileAssociations } : {}),
    ...(descriptor.intents ? { intents: descriptor.intents } : {}),
    permissions: { ui: true, notifications: true },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 5_000 },
    ui: {
      width: descriptor.width,
      height: descriptor.height,
      minWidth: 360,
      minHeight: 260,
    },
  };
}

export async function loadManifest(appId: string): Promise<ToolManifest> {
  const descriptor = getDescriptor(appId);
  if (descriptor?.kind === "native") return nativeManifest(descriptor);

  const custom = await loadCustomApp(appId, { strict: true });
  if (custom) return custom.manifest;

  return loadPublicManifest(appId);
}

// Install history may outlive a project or belong to an older WebOS release.
export async function installedPublicIds(ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const response = await fetch("/api/apps/public-ids", { cache: "no-store" });
  if (!response.ok) return [];
  const list: unknown = await response.json();
  if (!Array.isArray(list)) return [];
  const available = new Set(list);
  return ids.filter((id) => available.has(id));
}

async function loadPublicManifest(appId: string) {
  const raw = await fetchText(`/apps/${appId}/manifest.json`, appId);
  const manifest = parseManifest(JSON.parse(raw), `apps/${appId}`);
  if (manifest.id !== appId) throw new Error("Manifest id mismatch: " + appId);
  return manifest;
}

export async function loadApp(
  appId: string,
): Promise<{ manifest: ToolManifest; source: string; modules?: Record<string, string> }> {
  const descriptor = getDescriptor(appId);
  if (descriptor?.kind === "native") {
    return { manifest: nativeManifest(descriptor), source: "" };
  }

  const custom = await loadCustomApp(appId, { strict: true });
  if (custom) return custom;

  const manifest = await loadPublicManifest(appId);
  const source = await fetchText(`/apps/${appId}/${manifest.entry}`, appId);
  if (manifest.engine === "autolang" && manifest.modules?.length) {
    const entries = await Promise.all(manifest.modules.map(async path => {
      const text = await fetchText(`/apps/${appId}/${path}`, path);
      return [path, text] as const;
    }));
    return { manifest, source, modules: Object.fromEntries(entries) };
  }
  return { manifest, source };
}

/** Loads the entry source and modules for a declared background service of a sandbox app. */
export async function loadBackgroundService(
  appId: string,
  entry: string,
): Promise<{ manifest: ToolManifest; source: string; modules?: Record<string, string> }> {
  const custom = await loadCustomApp(appId, { strict: true });
  if (custom) {
    const source = entry === custom.manifest.entry ? custom.source : custom.modules?.[entry];
    if (typeof source !== "string") {
      throw new Error(`Không tìm thấy tệp dịch vụ nền "${entry}" trong ứng dụng ${appId}`);
    }
    return { manifest: custom.manifest, source, modules: custom.modules };
  }

  const manifest = await loadPublicManifest(appId);
  const source = await fetchText(`/apps/${appId}/${entry}`, `${appId}/${entry}`);
  if (manifest.engine === "autolang" && manifest.modules?.length) {
    const entries = await Promise.all(manifest.modules.map(async (path) => {
      const text = await fetchText(`/apps/${appId}/${path}`, path);
      return [path, text] as const;
    }));
    return { manifest, source, modules: Object.fromEntries(entries) };
  }
  return { manifest, source };
}
