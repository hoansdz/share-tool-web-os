export type UserRole = "admin" | "editor" | "viewer";

export type PermissionKey =
  | "fs.read"
  | "fs.write"
  | "fs.delete"
  | "apps.install"
  | "apps.uninstall"
  | "apps.runSandbox"
  | "settings.manage"
  | "storage.sync"
  | "storage.clear";

export type PermissionMap = Record<PermissionKey, boolean>;

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  storageBucket: "users";
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Quản trị viên",
  editor: "Biên tập viên",
  viewer: "Người xem",
};

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  "fs.read": "Đọc tệp và thư mục",
  "fs.write": "Tạo và chỉnh sửa tệp",
  "fs.delete": "Xóa tệp và thư mục",
  "apps.install": "Cài đặt ứng dụng mới",
  "apps.uninstall": "Gỡ bỏ ứng dụng",
  "apps.runSandbox": "Chạy công cụ trong môi trường cách ly",
  "settings.manage": "Thay đổi cài đặt hệ thống",
  "storage.sync": "Đồng bộ bộ nhớ đám mây",
  "storage.clear": "Đặt lại toàn bộ bộ nhớ cá nhân",
};

export const ROLE_PERMISSIONS: Record<UserRole, PermissionMap> = {
  admin: {
    "fs.read": true,
    "fs.write": true,
    "fs.delete": true,
    "apps.install": true,
    "apps.uninstall": true,
    "apps.runSandbox": true,
    "settings.manage": true,
    "storage.sync": true,
    "storage.clear": true,
  },
  editor: {
    "fs.read": true,
    "fs.write": true,
    "fs.delete": true,
    "apps.install": true,
    "apps.uninstall": false,
    "apps.runSandbox": true,
    "settings.manage": true,
    "storage.sync": true,
    "storage.clear": false,
  },
  viewer: {
    "fs.read": true,
    "fs.write": false,
    "fs.delete": false,
    "apps.install": false,
    "apps.uninstall": false,
    "apps.runSandbox": true,
    "settings.manage": false,
    "storage.sync": false,
    "storage.clear": false,
  },
};

export function resolvePermissions(
  role: UserRole,
  overrides?: Partial<Record<PermissionKey, boolean>>,
): PermissionMap {
  return {
    ...ROLE_PERMISSIONS[role],
    ...(overrides ?? {}),
  };
}

export const LOCAL_SCOPE = "local";

export function sanitizeUserScopeId(rawId: string): string {
  const cleaned = rawId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
  return cleaned || LOCAL_SCOPE;
}

export function userStorageRoot(userId: string): string {
  return `users/${sanitizeUserScopeId(userId)}/home`;
}
