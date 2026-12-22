import { describe, expect, it } from "vitest";
import { assertWithinQuota, CloudQuotaError, collectCloudFileSizes, readAllRows, sumSizes, type CloudObject } from "./cloud-usage";

const file = (name: string, size: number): CloudObject => ({ name, id: `id-${name}`, metadata: { size } });
const dir = (name: string): CloudObject => ({ name, id: null });

describe("collectCloudFileSizes", () => {
  it("counts nested folders and every page", async () => {
    const tree: Record<string, CloudObject[]> = {
      "u/app": [dir("img"), ...Array.from({ length: 501 }, (_, i) => file(`f${i}`, 2))],
      "u/app/img": [dir("big"), file("a.png", 10)],
      "u/app/img/big": [file("b.png", 100)],
    };
    const sizes = await collectCloudFileSizes("u/app", async (prefix, offset, limit) =>
      (tree[prefix] ?? []).slice(offset, offset + limit),
    );
    expect(sizes.get("img/big/b.png")).toBe(100);
    expect(sumSizes(sizes.values())).toBe(501 * 2 + 110);
  });

  it("does not report a low total when a listing fails", async () => {
    await expect(collectCloudFileSizes("u/app", () => Promise.reject(new Error("down")))).rejects.toThrow("down");
  });
});

describe("assertWithinQuota", () => {
  it("counts only the growth of a replaced file", () => {
    expect(() => assertWithinQuota(100, 40, 40, 100)).not.toThrow();
    expect(() => assertWithinQuota(90, 40, 50, 100)).not.toThrow();
    expect(() => assertWithinQuota(90, 40, 51, 100)).toThrow(CloudQuotaError);
  });

  it("lets a full app shrink a file", () => {
    expect(() => assertWithinQuota(500, 40, 10, 100)).not.toThrow();
  });
});

describe("readAllRows", () => {
  it("reads past the 1000-row limit of one request", async () => {
    const all = Array.from({ length: 2000 }, (_, index) => index);
    const rows = await readAllRows(async (from, to) => all.slice(from, to + 1));
    expect(rows).toEqual(all);
  });
});
