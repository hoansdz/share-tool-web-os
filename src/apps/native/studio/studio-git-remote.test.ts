import { describe, expect, it } from "vitest";
import { compareLocalAndRemote, describeOmitted } from "./studio-git-remote";

describe("compareLocalAndRemote", () => {
  it("leaves omitted remote files out instead of calling them new", () => {
    const result = compareLocalAndRemote({ "big.txt": "local", "new.txt": "n" }, {}, ["big.txt"]);
    expect(result.map((item) => [item.path, item.status])).toEqual([["new.txt", "added"]]);
    expect(
      describeOmitted({ headSha: "", files: {}, omitted: [{ path: "big.txt", reason: "too-large" }] }),
    ).toContain("big.txt (lớn hơn 128 KB)");
    expect(describeOmitted({ headSha: "", files: {} })).toBe("");
  });

  it("classifies added, modified, deleted and unchanged files accurately", () => {
    const local = {
      "main.atl": "val x = 2",
      "lib/new.atl": "fun ok() {}",
      "same.txt": "hello",
    };
    const remote = {
      "main.atl": "val x = 1",
      "old.atl": "fun legacy() {}",
      "same.txt": "hello",
    };

    const result = compareLocalAndRemote(local, remote);
    const byPath = Object.fromEntries(result.map((r) => [r.path, r.status]));
    expect(byPath).toEqual({
      "lib/new.atl": "added",
      "main.atl": "modified",
      "old.atl": "deleted",
      "same.txt": "unchanged",
    });
  });
});
