import { describe, expect, it } from "vitest";
import { compareLocalAndRemote } from "./studio-git-remote";

describe("compareLocalAndRemote", () => {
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
