import { describe, expect, it } from "vitest";
import { describeOpfsError } from "./os-fs";

describe("describeOpfsError", () => {
  it("names the missing path instead of the browser's English text", () => {
    const cause = new DOMException("A requested file or directory could not be found", "NotFoundError");
    expect(describeOpfsError(cause, "/home/a.txt").message).toBe("Không tìm thấy: /home/a.txt");
  });

  it("explains a full device", () => {
    expect(describeOpfsError(new DOMException("", "QuotaExceededError"), "/home/a").message).toContain("hết dung lượng");
  });

  it("keeps errors that are already ours", () => {
    const own = new Error("Tệp lớn hơn 10 MB");
    expect(describeOpfsError(own, "/home/a")).toBe(own);
  });
});
