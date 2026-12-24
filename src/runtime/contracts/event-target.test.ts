import { describe, expect, it } from "vitest";
import { describeEventTarget, resolveEventTarget } from "./event-target";
import type { UISchema } from "./ui";

/** A screen whose buttons are numbered in order, as the SDK does; nested arrays are rows. */
function screen(...items: (string | string[])[]): UISchema {
  let seq = 0;
  const button = (label: string) => ({ type: "button", id: `__w_${seq++}`, label });
  const children = items.map((item) =>
    typeof item === "string"
      ? button(item)
      : { type: "row", children: [{ type: "text", value: item[0] }, { type: "row", children: item.slice(1).map(button) }] },
  );
  return { root: { type: "column", children } } as unknown as UISchema;
}

function click(before: UISchema, after: UISchema, nodeId: string) {
  return resolveEventTarget(after, nodeId, describeEventTarget(before, nodeId)!);
}

describe("event targets", () => {
  it("follows a button whose number changed", () => {
    expect(click(screen("A", "B", "Tab 2"), screen("X", "Y", "Z", "Tab 2"), "__w_2")).toBe("__w_3");
    expect(click(screen("A", "Tab"), screen("Tab"), "__w_1:close")).toBe("__w_0:close");
  });

  it("drops a click on a button that is gone instead of pressing another one", () => {
    expect(click(screen("Xem", "Đóng"), screen("Xóa", "Đóng", "Thêm"), "__w_0")).toBeNull();
  });

  it("finds the same row after another row was removed", () => {
    const before = screen(["Một", "Xóa"], ["Hai", "Xóa"], ["Ba", "Xóa"]);
    expect(click(before, screen(["Hai", "Xóa"], ["Ba", "Xóa"]), "__w_1")).toBe("__w_0");
    expect(click(before, screen(["Hai", "Xóa"], ["Ba", "Xóa"]), "__w_0")).toBeNull();
  });

  it("accepts a changed label when the screen kept its shape", () => {
    expect(click(screen("Thích 3", "Bỏ"), screen("Thích 4", "Bỏ"), "__w_0")).toBe("__w_0");
  });

  it("leaves explicit ids alone", () => {
    expect(describeEventTarget(screen("A"), "save")).toBeUndefined();
  });
});
