import { describe, expect, it } from "vitest";
import { lineColumnToOffset } from "@/components/editor/CodeSurface";
import { HOME } from "@/lib/path";
import { cleanBuffersUnder, decideSave, loadStudioState, movedPath, moveOpenBuffers, saveStudioState } from "./studio-state";

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
}

describe("App Studio workspace state persistence", () => {
  it("saves and restores tabs, workspace folder, terminal cwd and panel state per user", () => {
    const storage = createMemoryStorage();
    saveStudioState(
      "alice",
      {
        workspaceRoot: "/home/Apps/notepad-pro",
        terminalCwd: "/home/Apps/notepad-pro",
        openTabs: ["/home/Apps/notepad-pro/main.js", "/home/Apps/notepad-pro/lib/ui.js"],
        activeTab: "/home/Apps/notepad-pro/lib/ui.js",
        explorerOpen: false,
        panelOpen: true,
        bottomTab: "problems",
      },
      storage,
    );

    const restored = loadStudioState("alice", storage);
    expect(restored.workspaceRoot).toBe("/home/Apps/notepad-pro");
    expect(restored.terminalCwd).toBe("/home/Apps/notepad-pro");
    expect(restored.openTabs).toEqual(["/home/Apps/notepad-pro/main.js", "/home/Apps/notepad-pro/lib/ui.js"]);
    expect(restored.activeTab).toBe("/home/Apps/notepad-pro/lib/ui.js");
    expect(restored.explorerOpen).toBe(false);
    expect(restored.panelOpen).toBe(true);
    expect(restored.bottomTab).toBe("problems");

    // Different user keeps isolated clean state.
    const bob = loadStudioState("bob", storage);
    expect(bob.workspaceRoot).toBe(HOME);
    expect(bob.openTabs).toEqual([]);
  });

  it("maps 1-based line and column diagnostic targets to exact editor offsets", () => {
    const sample = "line1\nabcdef\nxyz";
    expect(lineColumnToOffset(sample, 1, 1)).toBe(0);
    expect(lineColumnToOffset(sample, 2, 1)).toBe(6);
    expect(lineColumnToOffset(sample, 2, 4)).toBe(9);
    expect(lineColumnToOffset(sample, 2, 999)).toBe(12);
    expect(lineColumnToOffset(sample, 3, 2)).toBe(14);
  });
});

describe("following a moved or renamed file or folder", () => {
  it("only rewrites paths at or below the moved one", () => {
    expect(movedPath("/home/Apps/a/lib/x.atl", "/home/Apps/a/lib", "/home/Apps/a/ui")).toBe("/home/Apps/a/ui/x.atl");
    expect(movedPath("/home/Apps/a", "/home/Apps/a", "/home/Apps/b")).toBe("/home/Apps/b");
    expect(movedPath("/home/Apps/a/lib2/x.atl", "/home/Apps/a/lib", "/home/Apps/a/ui")).toBe("/home/Apps/a/lib2/x.atl");
  });

  it("carries unsaved text to the new path", () => {
    const drafts: Record<string, string> = { "/home/a/lib/x.atl": "draft", "/home/a/main.atl": "main" };
    const saved: Record<string, string> = { "/home/a/lib/x.atl": "old", "/home/a/main.atl": "main" };
    const moved = moveOpenBuffers(drafts, saved, "/home/a/lib", "/home/a/ui");
    expect([...moved]).toEqual([["/home/a/lib/x.atl", "/home/a/ui/x.atl"]]);
    expect(drafts).toEqual({ "/home/a/ui/x.atl": "draft", "/home/a/main.atl": "main" });
    expect(saved).toEqual({ "/home/a/ui/x.atl": "old", "/home/a/main.atl": "main" });
  });

  it("does not overwrite a buffer that is already open at the new path", () => {
    const drafts = { "/home/a.txt": "A", "/home/b.txt": "B" };
    expect(moveOpenBuffers(drafts, { ...drafts }, "/home/a.txt", "/home/b.txt").size).toBe(0);
    expect(drafts).toEqual({ "/home/a.txt": "A", "/home/b.txt": "B" });
  });

  it("lists only saved buffers below a deleted path", () => {
    const drafts = { "/home/a/x.txt": "x", "/home/a/y.txt": "typed", "/home/ab.txt": "z" };
    const saved = { "/home/a/x.txt": "x", "/home/a/y.txt": "y", "/home/ab.txt": "z" };
    expect(cleanBuffersUnder(drafts, saved, "/home/a")).toEqual(["/home/a/x.txt"]);
    expect(cleanBuffersUnder(drafts, saved, "/home/ab.txt")).toEqual(["/home/ab.txt"]);
  });

  it("lets an explicit save bring back a deleted file, but not the autosave timer", () => {
    const gone = { base: "old", draft: "typed", disk: null };
    expect(decideSave({ ...gone, autoSave: false })).toBe("write");
    expect(decideSave({ ...gone, autoSave: true })).toBe("missing");
  });

  it("reports a conflict only when the disk holds text this tab has never seen", () => {
    const tab = { base: "old", draft: "typed", autoSave: true };
    expect(decideSave({ ...tab, disk: "other" })).toBe("conflict");
    expect(decideSave({ ...tab, disk: "" })).toBe("conflict");
    expect(decideSave({ ...tab, disk: "old" })).toBe("write");
    expect(decideSave({ ...tab, disk: "typed" })).toBe("write");
    expect(decideSave({ ...tab, base: undefined, disk: null })).toBe("write");
  });
});
