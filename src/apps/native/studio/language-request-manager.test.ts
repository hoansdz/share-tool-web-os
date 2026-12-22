import { describe, expect, it } from "vitest";
import {
  LanguageRequestManager,
  applyNonOverlappingTextEdits,
  resolveVirtualProjectPath,
} from "./language-request-manager";

describe("LanguageRequestManager & virtual project paths", () => {
  it("isolates request lifecycles across hover, symbols, scope, and signature", () => {
    const manager = new LanguageRequestManager();
    manager.setActiveFile("models/user.atl");

    const symTok = manager.begin("symbols");
    const hoverTok = manager.begin("hover");
    const sigTok = manager.begin("signature");
    const scopeTok = manager.begin("scope");

    // A newer hover must not invalidate symbols, signature, or scope.
    const hoverTok2 = manager.begin("hover");
    expect(manager.isCurrent(hoverTok)).toBe(false);
    expect(manager.isCurrent(hoverTok2)).toBe(true);
    expect(manager.isCurrent(symTok)).toBe(true);
    expect(manager.isCurrent(sigTok)).toBe(true);
    expect(manager.isCurrent(scopeTok)).toBe(true);
  });

  it("rejects out-of-order responses after tab switch, source edit, or dispose", () => {
    const manager = new LanguageRequestManager();
    manager.setActiveFile("models/user.atl");
    const tok1 = manager.begin("symbols");

    manager.bumpSourceRevision();
    expect(manager.isCurrent(tok1)).toBe(false);

    const tok2 = manager.begin("hover");
    manager.setActiveFile("services/user.atl");
    expect(manager.isCurrent(tok2)).toBe(false);

    const tok3 = manager.begin("definition");
    expect(manager.isCurrent(tok3)).toBe(true);
    manager.dispose();
    expect(manager.isCurrent(tok3)).toBe(false);
  });

  it("preserves nested directory paths for modules with identical basenames", () => {
    const projectFiles = {
      "main.atl": "",
      "models/user.atl": "",
      "services/user.atl": "",
      "components/user.atl": "",
    };
    expect(resolveVirtualProjectPath("/home/Apps/demo/models/user.atl", projectFiles)).toBe("models/user.atl");
    expect(resolveVirtualProjectPath("/home/Apps/demo/services/user.atl", projectFiles)).toBe("services/user.atl");
    expect(resolveVirtualProjectPath("/home/Apps/demo/components/user.atl", projectFiles)).toBe("components/user.atl");
  });

  it("applies non-overlapping edits safely and rejects overlapping or out-of-bounds edits", () => {
    const okRes = applyNonOverlappingTextEdits("val foo = foo + 1", [
      { start: 4, end: 7, newText: "bar" },
      { start: 10, end: 13, newText: "bar" },
    ]);
    expect(okRes).toEqual({ ok: true, text: "val bar = bar + 1" });

    const overlapRes = applyNonOverlappingTextEdits("abcdef", [
      { start: 1, end: 4, newText: "x" },
      { start: 3, end: 5, newText: "y" },
    ]);
    expect(overlapRes.ok).toBe(false);

    const oobRes = applyNonOverlappingTextEdits("abc", [{ start: 0, end: 10, newText: "z" }]);
    expect(oobRes.ok).toBe(false);
  });
});
