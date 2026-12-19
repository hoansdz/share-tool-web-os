import { describe, expect, it } from "vitest";
import { lineColumnToOffset } from "@/components/editor/CodeSurface";
import { HOME } from "@/lib/path";
import { loadStudioState, saveStudioState } from "./studio-state";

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
