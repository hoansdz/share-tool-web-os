import { describe, expect, it } from "vitest";
import { parseRuntimeErrorDiagnostic } from "./runtime-error-parser";

describe("parseRuntimeErrorDiagnostic", () => {
  const ctx = { appId: "demo", appDir: "/home/user/Apps/demo", appEntry: "main.atl" };

  it("extracts file, line and column from colon format", () => {
    const diag = parseRuntimeErrorDiagnostic("Runtime error at lib/util.atl:18:5 — null pointer", ctx);
    expect(diag.file).toBe("/home/user/Apps/demo/lib/util.atl");
    expect(diag.line).toBe(18);
    expect(diag.column).toBe(5);
    expect(diag.severity).toBe("error");
  });

  it("extracts line from Vietnamese/English line keyword and falls back to entry file", () => {
    const diag = parseRuntimeErrorDiagnostic("Lỗi thực thi tại dòng 24, cột 3", ctx);
    expect(diag.file).toBe("/home/user/Apps/demo/main.atl");
    expect(diag.line).toBe(24);
    expect(diag.column).toBe(3);
  });

  it("extracts file and line from parenthesis format", () => {
    const diag = parseRuntimeErrorDiagnostic("Exception in main.atl(9, 12)", ctx);
    expect(diag.file).toBe("/home/user/Apps/demo/main.atl");
    expect(diag.line).toBe(9);
    expect(diag.column).toBe(12);
  });
});
