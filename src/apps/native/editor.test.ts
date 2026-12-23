import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { editorAppId } from "@/lib/editor-links";
import { MarkdownNode } from "@/components/editor/MarkdownNode";
import { SystemFilePicker } from "./SystemFilePicker";
import {
  activeAfterClose,
  closeAction,
  displayCode,
  editorView,
  findTextMatches,
  followMove,
  reconcileTab,
  recoverTabs,
  type EditorTab,
} from "./editor-model";

describe("Unified Editor", () => {
  it("reconciles open tabs with the file on disk", () => {
    const clean: EditorTab = { path: "/home/a.txt", text: "v1", saved: "v1" };
    const draft: EditorTab = { ...clean, text: "mine" };
    expect(reconcileTab(clean, "v1")).toBe(clean);
    expect(reconcileTab(clean, "v2")).toMatchObject({ text: "v2", saved: "v2" });
    expect(reconcileTab(draft, "v1")).toBe(draft);
    // An unsaved draft is kept, but marked so that Save does not hide the other edit.
    const conflict = reconcileTab(draft, "v2");
    expect(conflict).toMatchObject({ text: "mine", saved: "v1", disk: "changed" });
    expect(reconcileTab(conflict, "v1").disk).toBeUndefined();
    expect(reconcileTab(conflict, "mine")).toMatchObject({ saved: "mine", disk: undefined });
    expect(reconcileTab(clean, null)).toMatchObject({ text: "v1", disk: "removed" });
    const fresh: EditorTab = { path: "/home/new.txt", text: "", saved: "", fresh: true };
    expect(reconcileTab(fresh, null)).toBe(fresh);
  });

  it("follows a renamed file or folder and keeps unsaved text", () => {
    const tabs: EditorTab[] = [
      { path: "/home/du-an/a.txt", text: "mine", saved: "v1" },
      { path: "/home/du-an-2/b.txt", text: "b", saved: "b" },
      { path: "/home/du-an/moi.txt", text: "", saved: "", fresh: true },
    ];
    const moved = followMove(tabs, "/home/du-an", "/home/cu/du-an");
    expect(moved[0]).toEqual({ path: "/home/cu/du-an/a.txt", text: "mine", saved: "v1" });
    expect(moved[1]).toBe(tabs[1]);
    expect(moved[2]).toBe(tabs[2]);
    expect(followMove(tabs, "/home/du-an/a.txt", "/home/c.txt")[0].path).toBe("/home/c.txt");
    // The new path is already open in another tab.
    expect(followMove(tabs, "/home/du-an/a.txt", "/home/du-an-2/b.txt")).toBe(tabs);
  });

  it("asks before closing a draft that cannot simply be saved", () => {
    const draft: EditorTab = { path: "/home/a.txt", text: "mine", saved: "v1" };
    expect(closeAction(draft, true)).toBe("save");
    expect(closeAction(draft, false)).toBe("ask");
    expect(closeAction({ ...draft, disk: "changed" }, true)).toBe("ask");
    expect(closeAction({ ...draft, disk: "removed" }, true)).toBe("ask");
    expect(closeAction({ ...draft, text: "v1", disk: "removed" }, false)).toBe("close");
  });

  it("stays on the same tab when another one closes", () => {
    expect(activeAfterClose(3, 0)).toBe(2);
    expect(activeAfterClose(1, 3)).toBe(1);
    expect(activeAfterClose(1, 1)).toBe(1);
  });

  it("finds matches at their real offsets", () => {
    // "İ".toLowerCase() is two characters long and used to shift every later match.
    expect(findTextMatches("İİ abc ABC", "abc")).toEqual([3, 7]);
    expect(findTextMatches("a.b a+b (x)", "(x)")).toEqual([8]);
    expect(findTextMatches("abc", "")).toEqual([]);
  });

  it("routes old app links and defaults Markdown to reading", () => {
    expect(editorAppId("notepad-pro")).toBe("editor");
    expect(editorAppId("markdown-preview")).toBe("editor");
    expect(editorAppId("note")).toBe("note");
    const tab: EditorTab = { path: "/home/README.md", text: "# Hello", saved: "# Hello" };
    expect(editorView(tab)).toBe("formatted");
    expect(editorView({ ...tab, view: "source" })).toBe("source");
    const html = renderToStaticMarkup(createElement(MarkdownNode, { value: tab.text + "\n**WebOS**\n<script>x</script>", outline: true }));
    expect(html).toContain("Hello</h1>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<strong>WebOS</strong>");
    expect(html).toContain("Mục lục");
  });

  it("keeps byte-for-byte source for save when viewing formatted JSON", () => {
    const text = '{"z":1,"a":[2,3]}\r\n';
    const tab: EditorTab = { path: "/home/test.json", text, saved: text };
    expect(editorView(tab)).toBe("source");
    tab.view = "split";
    expect(displayCode(tab.text, "json")).toContain('\n  "z": 1');
    expect(tab.text).toBe(text);
    expect(displayCode("{bad", "json")).toBe("{bad");
  });

  it("keeps unsaved drafts separate from external changes and refreshes clean tabs", async () => {
    const tabs = await recoverTabs(JSON.stringify([
      { path: "Documents/test.js", text: "draft", saved: "old" },
      { path: "README.md", text: "old", saved: "old" },
      { path: "../outside", text: "outside", saved: "" },
    ]), async () => "new");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toMatchObject({ path: "/home/Documents/test.js", text: "draft", saved: "new", fresh: true });
    expect(tabs[1]).toMatchObject({ text: "new", saved: "new", fresh: false });
  });

  it.each([true, false])("renders the file picker for saving=%s with location and filters", saving => {
    const html = renderToStaticMarkup(createElement(SystemFilePicker, {
      saving, initialPath: "/home/Documents/test.json", close: () => {}, onPick: async () => true,
    }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Documents");
    expect(html).toContain("Loại tệp");
    expect(html).toContain(saving ? 'value="test.json"' : "Mở tệp");
  });
});
