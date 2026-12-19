import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryFs } from "@/lib/os-fs";
import { MOCK_USERS, ROLE_PERMISSIONS, sanitizeUserScopeId, userStorageRoot } from "@/lib/permissions";
import { toUsersBucketKey } from "@/lib/supabase-storage";
import { useAuthStore } from "@/store/auth-store";

describe("auth-store and permissions", () => {
  beforeEach(() => {
    useAuthStore.getState().switchMockUser(MOCK_USERS[0].id);
    useAuthStore.getState().setUserRole("admin");
    useAuthStore.getState().resetPermissions();
  });

  it("switches between mock users and applies role permissions", () => {
    expect(useAuthStore.getState().user.id).toBe("usr_admin_01");
    expect(useAuthStore.getState().can("fs.write")).toBe(true);
    expect(useAuthStore.getState().can("storage.clear")).toBe(true);

    useAuthStore.getState().switchMockUser("usr_viewer_03");
    expect(useAuthStore.getState().user.role).toBe("viewer");
    expect(useAuthStore.getState().can("fs.read")).toBe(true);
    expect(useAuthStore.getState().can("fs.write")).toBe(false);
    expect(useAuthStore.getState().can("fs.delete")).toBe(false);
    expect(() => useAuthStore.getState().assertPermission("fs.write")).toThrow();
  });

  it("supports permission overrides and resets cleanly", () => {
    useAuthStore.getState().switchMockUser("usr_viewer_03");
    useAuthStore.getState().setPermissionOverride("fs.write", true);
    expect(useAuthStore.getState().can("fs.write")).toBe(true);

    useAuthStore.getState().resetPermissions();
    expect(useAuthStore.getState().can("fs.write")).toBe(ROLE_PERMISSIONS.viewer["fs.write"]);
  });

  it("maps virtual paths into Supabase users bucket keys", () => {
    expect(sanitizeUserScopeId("usr/bad:id")).toBe("usr_bad_id");
    expect(userStorageRoot("usr_editor_02")).toBe("users/usr_editor_02/home");
    expect(toUsersBucketKey("usr_editor_02", "/home/Documents/note.md")).toBe("usr_editor_02/home/Documents/note.md");
  });

  it("isolates storage scope per user in memory fs", async () => {
    const fs = createMemoryFs();
    await fs.setUserScope("usr_admin_01");
    await fs.writeText("/home/Documents/admin.txt", "admin-only");

    await fs.setUserScope("usr_editor_02");
    expect(await fs.exists("/home/Documents/admin.txt")).toBe(false);

    await fs.setUserScope("usr_admin_01");
    expect(await fs.readText("/home/Documents/admin.txt")).toBe("admin-only");
  });
});
