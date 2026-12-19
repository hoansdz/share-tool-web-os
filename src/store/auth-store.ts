import { create } from "zustand";
import {
  MOCK_USERS,
  PERMISSION_LABELS,
  resolvePermissions,
  sanitizeUserScopeId,
  type PermissionKey,
  type PermissionMap,
  type UserProfile,
  type UserRole,
} from "@/lib/permissions";

const AUTH_STORAGE_KEY = "webos:auth";

interface PersistedAuth {
  userId: string;
  cloudSyncEnabled: boolean;
  overridesByUser: Record<string, Partial<Record<PermissionKey, boolean>>>;
}

export interface AuthState {
  user: UserProfile;
  users: UserProfile[];
  permissions: PermissionMap;
  overridesByUser: Record<string, Partial<Record<PermissionKey, boolean>>>;
  cloudSyncEnabled: boolean;
  hydratedFromSupabase: boolean;

  switchMockUser(userId: string): void;
  setUserRole(role: UserRole): void;
  setPermissionOverride(key: PermissionKey, allowed: boolean): void;
  resetPermissions(): void;
  setCloudSyncEnabled(enabled: boolean): void;
  setSupabaseUser(user: { id: string; email?: string | null; name?: string | null; role?: UserRole } | null): void;
  can(key: PermissionKey): boolean;
  assertPermission(key: PermissionKey): void;
}

function loadPersisted(): PersistedAuth {
  const fallback: PersistedAuth = {
    userId: MOCK_USERS[0].id,
    cloudSyncEnabled: true,
    overridesByUser: {},
  };
  if (typeof localStorage === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedAuth>;
    return {
      userId: typeof parsed.userId === "string" && parsed.userId ? parsed.userId : fallback.userId,
      cloudSyncEnabled:
        typeof parsed.cloudSyncEnabled === "boolean" ? parsed.cloudSyncEnabled : fallback.cloudSyncEnabled,
      overridesByUser:
        parsed.overridesByUser && typeof parsed.overridesByUser === "object" ? parsed.overridesByUser : {},
    };
  } catch {
    return fallback;
  }
}

function savePersisted(state: AuthState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({
        userId: state.user.id,
        cloudSyncEnabled: state.cloudSyncEnabled,
        overridesByUser: state.overridesByUser,
      } satisfies PersistedAuth),
    );
  } catch {
    /* private browsing */
  }
}

const persisted = loadPersisted();
const initialUsers = MOCK_USERS.map((item) => ({ ...item }));
const initialUser = initialUsers.find((item) => item.id === persisted.userId) ?? initialUsers[0];
const initialPermissions = resolvePermissions(initialUser.role, persisted.overridesByUser[initialUser.id]);

export const useAuthStore = create<AuthState>()((set, get) => ({
  user: initialUser,
  users: initialUsers,
  permissions: initialPermissions,
  overridesByUser: persisted.overridesByUser,
  cloudSyncEnabled: persisted.cloudSyncEnabled,
  hydratedFromSupabase: false,

  switchMockUser(userId) {
    const target = get().users.find((item) => item.id === userId);
    if (!target) return;
    const overrides = get().overridesByUser[target.id];
    set({
      user: target,
      permissions: resolvePermissions(target.role, overrides),
      hydratedFromSupabase: !target.isMock,
    });
    savePersisted(get());
  },

  setUserRole(role) {
    const current = get().user;
    const updatedUser: UserProfile = { ...current, role };
    const users = get().users.map((item) => (item.id === current.id ? updatedUser : item));
    const nextOverrides = { ...get().overridesByUser };
    delete nextOverrides[current.id];
    set({
      user: updatedUser,
      users,
      overridesByUser: nextOverrides,
      permissions: resolvePermissions(role),
    });
    savePersisted(get());
  },

  setPermissionOverride(key, allowed) {
    const current = get().user;
    const currentOverrides = get().overridesByUser[current.id] ?? {};
    const nextUserOverrides = { ...currentOverrides, [key]: allowed };
    const overridesByUser = { ...get().overridesByUser, [current.id]: nextUserOverrides };
    set({
      overridesByUser,
      permissions: resolvePermissions(current.role, nextUserOverrides),
    });
    savePersisted(get());
  },

  resetPermissions() {
    const current = get().user;
    const overridesByUser = { ...get().overridesByUser };
    delete overridesByUser[current.id];
    set({
      overridesByUser,
      permissions: resolvePermissions(current.role),
    });
    savePersisted(get());
  },

  setCloudSyncEnabled(enabled) {
    set({ cloudSyncEnabled: enabled });
    savePersisted(get());
  },

  setSupabaseUser(remote) {
    if (!remote) {
      set({ hydratedFromSupabase: false });
      return;
    }
    const id = sanitizeUserScopeId(remote.id);
    const role: UserRole = remote.role ?? "editor";
    const profile: UserProfile = {
      id,
      name: remote.name?.trim() || remote.email?.split("@")[0] || "Người dùng Supabase",
      email: remote.email || `${id}@supabase.local`,
      role,
      department: "Tài khoản Supabase",
      storageBucket: "users",
      isMock: false,
    };

    const overrides = get().overridesByUser[id];
    set({
      user: profile,
      users: [profile],
      permissions: resolvePermissions(role, overrides),
      hydratedFromSupabase: true,
    });
    savePersisted(get());
  },

  can(key) {
    return Boolean(get().permissions[key]);
  },

  assertPermission(key) {
    if (!get().permissions[key]) {
      throw new Error(`Tài khoản hiện tại không có quyền: ${PERMISSION_LABELS[key]}`);
    }
  },
}));
