import { describe, expect, it } from "vitest";
import {
  classifyFileCategory,
  deleteAppRecord,
  indexClassifiedFileMeta,
  listClassifiedFiles,
  queryAppRecords,
  upsertAppRecord,
} from "./supabase-tables";

describe("supabase classified tables repository", () => {
  it("classifies files accurately by extension category", () => {
    expect(classifyFileCategory("/home/Apps/a/main.atl")).toBe("code");
    expect(classifyFileCategory("/home/README.md")).toBe("markdown");
    expect(classifyFileCategory("/home/manifest.json")).toBe("config");
    expect(classifyFileCategory("/home/page.html")).toBe("web");
    expect(classifyFileCategory("/home/schema.sql")).toBe("sql");
    expect(classifyFileCategory("/home/notes.txt")).toBe("text");
    expect(classifyFileCategory("/home/logo.png")).toBe("asset");
  });

  it("indexes and queries classified files and app records locally", async () => {
    await indexClassifiedFileMeta("user-1", "/home/Documents/guide.md", 128, ["docs"]);
    await indexClassifiedFileMeta("user-1", "/home/Projects/app.js", 256, ["code"]);

    const mdFiles = await listClassifiedFiles("user-1", "markdown");
    expect(mdFiles.some((f) => f.path === "/home/Documents/guide.md")).toBe(true);

    await upsertAppRecord({
      userId: "user-1",
      appId: "notepad-pro",
      tableName: "snippets",
      recordKey: "s1",
      category: "javascript",
      tags: ["format"],
      content: { title: "Debounce", body: "setTimeout(...)" },
    });

    const rows = await queryAppRecords<{ title: string }>({
      userId: "user-1",
      appId: "notepad-pro",
      tableName: "snippets",
      category: "javascript",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].content.title).toBe("Debounce");

    await deleteAppRecord({
      userId: "user-1",
      appId: "notepad-pro",
      tableName: "snippets",
      recordKey: "s1",
    });
    const afterDelete = await queryAppRecords({
      userId: "user-1",
      appId: "notepad-pro",
      tableName: "snippets",
    });
    expect(afterDelete).toHaveLength(0);
  });
});
