import { describe, expect, it } from "vitest";
import { compactAutolangSource, compactProjectFiles } from "./studio-build";

describe("studio-build safe compaction", () => {
  it("strips line and block comments while keeping strings and urls intact", () => {
    const source = `// file header
val url: String = "https://example.com//a/*b*/c" // inline comment
/* multi
   line */
val escaped: String = "quote \\" // stay"   
`;
    const result = compactAutolangSource(source);
    expect(result).toBe(
      `val url: String = "https://example.com//a/*b*/c"\nval escaped: String = "quote \\" // stay"\n`,
    );
  });

  it("compacts .atl and .json files while preserving relative paths and reporting byte savings", () => {
    const input = {
      "manifest.json": '{\n  "id": "demo",\n  "name": "Demo"\n}',
      "main.atl": "// comment\n\nval x: Int = 1\n",
      "README.md": "# Demo\n\nKeep markdown.\n",
    };
    const res = compactProjectFiles(input);
    expect(Object.keys(res.files)).toEqual(["manifest.json", "main.atl", "README.md"]);
    expect(res.files["manifest.json"]).toBe('{"id":"demo","name":"Demo"}');
    expect(res.files["main.atl"]).toBe("val x: Int = 1\n");
    expect(res.files["README.md"]).toBe("# Demo\n\nKeep markdown.\n");
    expect(res.compactBytes).toBeLessThan(res.rawBytes);
    expect(res.savedBytes).toBe(res.rawBytes - res.compactBytes);
  });
});
