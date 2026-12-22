import { expect, it } from "vitest";
import { decodeStorageName, decodeStoragePath, encodeStorageName, encodeStoragePath } from "./storage-key";

// Copied from Supabase Storage: any other key is refused with "Invalid key".
const SUPABASE_KEY = /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)*$/;

it("keeps every key that already works", () => {
  for (const name of ["note.md", "my file (1).txt", "a=41.txt", ".gitignore", "x+y,z;@$&'!*.txt"]) {
    expect(encodeStorageName(name)).toBe(name);
    expect(decodeStorageName(name)).toBe(name);
  }
});

it("round-trips names Supabase rejects", () => {
  for (const name of [
    "ghi chú.txt", "ghi chu\u0301.txt", "日本.md", "🎉.txt", "100%.txt", "a#b.txt", "[x]{y}~.txt", "gì?.txt", "\uFEFFa", "=u=a.txt", "=u=",
  ]) {
    const stored = encodeStorageName(name);
    expect(stored).toMatch(SUPABASE_KEY);
    expect(stored).not.toBe(name);
    expect(decodeStorageName(stored)).toBe(name);
  }
});

it("leaves names that only look encoded alone", () => {
  for (const name of ["=u=plain.txt", "=u==FF", "=u==zz", "=u==41"]) expect(decodeStorageName(name)).toBe(name);
});

it("encodes each folder separately", () => {
  const path = "Tài liệu/2026/báo cáo.txt";
  // The same value is checked in server/internal/cloud/storage_key_test.go.
  expect(encodeStoragePath(path)).toBe("=u=T=C3=A0i li=E1=BB=87u/2026/=u=b=C3=A1o c=C3=A1o.txt");
  expect(decodeStoragePath(encodeStoragePath(path))).toBe(path);
});
