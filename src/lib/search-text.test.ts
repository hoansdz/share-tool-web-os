import { describe, expect, it } from "vitest";
import { foldSearchText } from "./search-text";

describe("foldSearchText", () => {
  it("ignores Vietnamese marks and case", () => {
    expect(foldSearchText("Đồng hồ tập trung")).toBe("dong ho tap trung");
    expect(foldSearchText("MÁY TÍNH")).toBe(foldSearchText("may tinh"));
    expect(foldSearchText("~/Apps/qa_1 😀")).toBe("~/apps/qa_1 😀");
  });
});
