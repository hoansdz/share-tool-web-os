import { describe, expect, it } from "vitest";
import {
  MOBILE_MAX_WIDTH,
  MOBILE_MEDIA_QUERY,
  checkMobileSupport,
  manifestSupportsMobile,
  mobileUnsupportedMessage,
} from "./mobile-support";
import { parseManifest } from "@/runtime/contracts/manifest";

const BASE = {
  id: "mobile-demo",
  name: "Ứng dụng thử",
  version: "1.0.0",
  author: { name: "Test" },
  engine: "quickjs",
  permissions: { ui: true, notifications: true },
  limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
  ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
};

describe("mobile support", () => {
  it("uses a 767px breakpoint", () => {
    expect(MOBILE_MAX_WIDTH).toBe(767);
    expect(MOBILE_MEDIA_QUERY).toBe("(max-width: 767px)");
  });

  it("only treats an explicit true as supported", () => {
    expect(manifestSupportsMobile({ supportsMobile: true })).toBe(true);
    expect(manifestSupportsMobile({ supportsMobile: false })).toBe(false);
    expect(manifestSupportsMobile({})).toBe(false);
    expect(manifestSupportsMobile(null)).toBe(false);
  });

  it("blocks unsupported apps only on mobile", () => {
    const app = { name: "Máy tính", supportsMobile: false };
    expect(checkMobileSupport(app, false)).toBeNull();
    expect(checkMobileSupport(app, true)).toBe("Ứng dụng Máy tính không hỗ trợ điện thoại.");
    expect(checkMobileSupport({ name: "Ghi chú", supportsMobile: true }, true)).toBeNull();
  });

  it("falls back to a neutral name when the manifest has none", () => {
    expect(checkMobileSupport({}, true)).toBe("Ứng dụng này không hỗ trợ điện thoại.");
    expect(mobileUnsupportedMessage("Tệp tin")).toContain("Tệp tin");
  });

  it("keeps supportsMobile optional in strict manifests", () => {
    expect(parseManifest(BASE).supportsMobile).toBeUndefined();
    expect(parseManifest({ ...BASE, supportsMobile: true }).supportsMobile).toBe(true);
    expect(parseManifest({ ...BASE, supportsMobile: false }).supportsMobile).toBe(false);
    expect(() => parseManifest({ ...BASE, supportsMobile: "yes" })).toThrow(/supportsMobile/);
  });
});
