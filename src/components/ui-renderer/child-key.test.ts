import { expect, it } from "vitest";
import { childKey } from "./child-key";

it("keeps keys unique when ids repeat or are missing", () => {
  const items = [{ id: "a" }, { id: "a" }, {}, { id: "b" }];
  expect(items.map((_, i) => childKey(items, i, "row"))).toEqual(["a", "a#1", "row-2", "b"]);
  expect(childKey(undefined, 0, "row")).toBe("row-0");
});
