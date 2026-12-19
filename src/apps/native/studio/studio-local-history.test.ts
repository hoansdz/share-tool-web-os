import { describe, expect, it } from "vitest";
import { clearFileHistory, listFileHistory, recordFileSnapshot } from "./studio-local-history";

describe("studio-local-history", () => {
  const userId = "test-user";
  const filePath = "/home/user/Apps/demo/main.atl";

  it("records, deduplicates consecutive identical content, and clears snapshots", () => {
    clearFileHistory(userId, filePath);
    expect(listFileHistory(userId, filePath)).toHaveLength(0);

    const s1 = recordFileSnapshot(userId, filePath, "val a = 1", "Lưu lần 1", 1000);
    expect(s1).not.toBeNull();

    const dup = recordFileSnapshot(userId, filePath, "val a = 1", "Lưu trùng", 2000);
    expect(dup).toBeNull();

    const s2 = recordFileSnapshot(userId, filePath, "val a = 2", "Lưu lần 2", 3000);
    expect(s2).not.toBeNull();

    const list = listFileHistory(userId, filePath);
    expect(list).toHaveLength(2);
    expect(list[0].content).toBe("val a = 2");
    expect(list[1].content).toBe("val a = 1");

    clearFileHistory(userId, filePath);
    expect(listFileHistory(userId, filePath)).toHaveLength(0);
  });

  it("caps snapshots per file at 15", () => {
    const path = "/home/user/Apps/demo/capped.atl";
    clearFileHistory(userId, path);
    for (let i = 0; i < 20; i += 1) {
      recordFileSnapshot(userId, path, `val x = ${i}`, "Lưu", 1000 + i);
    }
    const list = listFileHistory(userId, path);
    expect(list).toHaveLength(15);
    expect(list[0].content).toBe("val x = 19");
    clearFileHistory(userId, path);
  });
});
