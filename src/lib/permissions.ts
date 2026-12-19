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
  isMock: boolean;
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

export const MOCK_USERS: readonly UserProfile[] = [
  {
    id: "usr_admin_01",
    name: "Nguyễn Minh Quân",
    email: "quan.nguyen@webos.local",
    role: "admin",
    department: "Điều hành hệ thống",
    storageBucket: "users",
    isMock: true,
  },
  {
    id: "usr_editor_02",
    name: "Trần Thảo Vy",
    email: "vy.tran@webos.local",
    role: "editor",
    department: "Nội dung & Tài liệu",
    storageBucket: "users",
    isMock: true,
  },
  {
    id: "usr_viewer_03",
    name: "Lê Hoàng Nam",
    email: "nam.le@webos.local",
    role: "viewer",
    department: "Kiểm duyệt chỉ đọc",
    storageBucket: "users",
    isMock: true,
  },
];

export function resolvePermissions(
  role: UserRole,
  overrides?: Partial<Record<PermissionKey, boolean>>,
): PermissionMap {
  return {
    ...ROLE_PERMISSIONS[role],
    ...(overrides ?? {}),
  };
}

export function sanitizeUserScopeId(rawId: string): string {
  const cleaned = rawId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
  return cleaned || "usr_admin_01";
}

export function userStorageRoot(userId: string): string {
  return `users/${sanitizeUserScopeId(userId)}/home`;
}

export function seedFilesForUser(user: UserProfile): Record<string, string> {
  const roleLabel = ROLE_LABELS[user.role];
  return {
    "/home/Documents/ho-so-ca-nhan.md": `# Hồ sơ người dùng

- Tên hiển thị: ${user.name}
- Mã tài khoản: ${user.id}
- Vai trò: ${roleLabel}
- Bộ phận: ${user.department}
- Kho lưu trữ riêng: users/${sanitizeUserScopeId(user.id)}/home
`,
    "/home/Projects/ghi-chu-quyen.txt": `Phân quyền hiện tại (${roleLabel})
- Đọc tệp: ${ROLE_PERMISSIONS[user.role]["fs.read"] ? "Cho phép" : "Hạn chế"}
- Tạo / sửa tệp: ${ROLE_PERMISSIONS[user.role]["fs.write"] ? "Cho phép" : "Hạn chế"}
- Xóa tệp: ${ROLE_PERMISSIONS[user.role]["fs.delete"] ? "Cho phép" : "Hạn chế"}
- Cài đặt ứng dụng: ${ROLE_PERMISSIONS[user.role]["apps.install"] ? "Cho phép" : "Hạn chế"}
`,
  };
}
