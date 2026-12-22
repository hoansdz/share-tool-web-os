import { describe, expect, it } from "vitest";
import { mergeProjectDrafts } from "./hooks/use-studio-compiler";

describe("mergeProjectDrafts", () => {
  const appDir = "/home/Apps/demo";

  it("returns relative paths for the whole project, with open buffers winning", () => {
    const files = mergeProjectDrafts(
      appDir,
      { "manifest.json": "{}", "main.atl": "disk", "lib/a.atl": "a" },
      { "/home/Apps/demo/main.atl": "draft", "/home/Apps/demo/lib/new.atl": "new" },
    );
    expect(files).toEqual({
      "manifest.json": "{}",
      "main.atl": "draft",
      "lib/a.atl": "a",
      "lib/new.atl": "new",
    });
  });

  it("keeps an emptied buffer and ignores files of other projects", () => {
    const files = mergeProjectDrafts(
      appDir,
      { "main.atl": "disk" },
      { "/home/Apps/demo/main.atl": "", "/home/Apps/demo2/main.atl": "other" },
    );
    expect(files).toEqual({ "main.atl": "" });
  });
});
