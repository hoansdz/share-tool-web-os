import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { editorAppId } from "@/lib/editor-links";
import { MarkdownNode } from "@/components/editor/MarkdownNode";
import { SystemFilePicker } from "./SystemFilePicker";
import { displayCode, editorView, recoverTabs, type EditorTab } from "./editor-model";

describe("Unified Editor", () => {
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
