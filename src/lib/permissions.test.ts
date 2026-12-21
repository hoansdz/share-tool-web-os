import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryFs } from "@/lib/os-fs";
import { LOCAL_SCOPE, ROLE_PERMISSIONS, sanitizeUserScopeId, userStorageRoot } from "@/lib/permissions";
import { toUsersBucketKey } from "@/lib/supabase-storage";
import { useAuthStore } from "@/store/auth-store";

describe("auth-store and permissions", () => {
  beforeEach(() => {
    useAuthStore.getState().setSupabaseUser(null);
    useAuthStore.getState().resetPermissions();
  });

  it("ignores an account ID from a previous installation but keeps sync preferences", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => JSON.stringify({ userId: "legacy-admin", cloudSyncEnabled: false }),
    });
    try {
      vi.resetModules();
      const { useAuthStore: restored } = await import("@/store/auth-store");
      expect(restored.getState().user.id).toBe(LOCAL_SCOPE);
      expect(restored.getState().cloudSyncEnabled).toBe(false);
      expect(restored.getState().hydratedFromSupabase).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("starts locally and clears the signed-in identity on logout", () => {
    const auth = useAuthStore.getState();
    expect(auth.user.id).toBe(LOCAL_SCOPE);
    expect(auth.user.email).toBe("");
    expect(auth.hydratedFromSupabase).toBe(false);
    expect(sanitizeUserScopeId("")).toBe(LOCAL_SCOPE);
    auth.setSupabaseUser({ id: "owner", email: "owner@example.org", role: "admin" });
    expect(useAuthStore.getState().user.name).toBe("owner");
    expect(useAuthStore.getState().can("storage.clear")).toBe(true);
    auth.setSupabaseUser(null);
    expect(useAuthStore.getState().user).toEqual(auth.user);
    expect(useAuthStore.getState().can("storage.clear")).toBe(false);
  });

  it("applies permissions from the current session", () => {
    useAuthStore.getState().setSupabaseUser({ id: "reader", role: "viewer" });
    expect(useAuthStore.getState().user.role).toBe("viewer");
    expect(useAuthStore.getState().can("fs.read")).toBe(true);
    expect(useAuthStore.getState().can("fs.write")).toBe(false);
    expect(useAuthStore.getState().can("fs.delete")).toBe(false);
    expect(() => useAuthStore.getState().assertPermission("fs.write")).toThrow();
  });

  it("supports permission overrides and resets cleanly", () => {
    useAuthStore.getState().setSupabaseUser({ id: "reader", role: "viewer" });
    useAuthStore.getState().setPermissionOverride("fs.write", true);
    expect(useAuthStore.getState().can("fs.write")).toBe(true);

    useAuthStore.getState().resetPermissions();
    expect(useAuthStore.getState().can("fs.write")).toBe(ROLE_PERMISSIONS.viewer["fs.write"]);
  });

  it("maps virtual paths into Supabase users bucket keys", () => {
    expect(sanitizeUserScopeId("usr/bad:id")).toBe("usr_bad_id");
    expect(userStorageRoot("scope-b")).toBe("users/scope-b/home");
    expect(toUsersBucketKey("scope-b", "/home/Documents/note.md")).toBe("scope-b/home/Documents/note.md");
  });

  it("isolates storage scope per user in memory fs", async () => {
    const fs = createMemoryFs();
    await fs.setUserScope("scope-a");
    await fs.writeText("/home/Documents/admin.txt", "admin-only");

    await fs.setUserScope("scope-b");
    expect(await fs.exists("/home/Documents/admin.txt")).toBe(false);

    await fs.setUserScope("scope-a");
    expect(await fs.readText("/home/Documents/admin.txt")).toBe("admin-only");
  });
});
