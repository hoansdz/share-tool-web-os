import { afterEach, describe, expect, it, vi } from "vitest";
import { exportAllData, type ExportSource } from "@/lib/data-export";
import { crc32, ZipBuilder } from "@/lib/zip";

const cloud = vi.hoisted(() => ({
  objects: [] as Array<{ name: string; path: string; size: number; updatedAt: number }>,
  texts: {} as Record<string, string>,
  state: "synced",
}));

vi.mock("@/lib/supabase-storage", async (original) => ({
  ...(await original<typeof import("@/lib/supabase-storage")>()),
  listSupabaseUserObjects: async () => cloud.objects,
  downloadFileFromSupabaseUsers: async (_user: string, path: string) => cloud.texts[path] ?? null,
  getCloudStorageStatus: () => ({ state: cloud.state, message: "mất mạng" }),
}));

/** Reads back through the central directory, as an unzip program does. */
async function unzip(blob: Blob): Promise<Record<string, Uint8Array>> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const out: Record<string, Uint8Array> = {};
  let at = view.getUint32(end + 16, true);
  for (let index = 0; index < view.getUint16(end + 10, true); index += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    out[name] = bytes.slice(start, start + size);
    expect(crc32(out[name])).toBe(view.getUint32(at + 16, true));
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return out;
}

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

function homeOf(files: Record<string, string>, broken: string[] = []): ExportSource {
  return {
    list: async (dir) => {
      const names = new Map<string, "file" | "dir">();
      for (const path of [...Object.keys(files), ...broken]) {
        if (!path.startsWith(`${dir}/`)) continue;
        const [head, ...rest] = path.slice(dir.length + 1).split("/");
        names.set(head, rest.length > 0 ? "dir" : "file");
      }
      return [...names].map(([name, kind]) => ({ name, kind, path: `${dir}/${name}`, size: 0, modifiedAt: 0 }) as never);
    },
    readText: async (path) => {
      if (broken.includes(path)) throw new Error("hỏng");
      return files[path];
    },
  };
}

type Tree = { [name: string]: Tree | Uint8Array };

function opfs(tree: Tree): FileSystemDirectoryHandle {
  return {
    kind: "directory",
    getDirectoryHandle: async (name: string) => {
      const child = tree[name];
      if (!child || child instanceof Uint8Array) throw Object.assign(new Error("missing"), { name: "NotFoundError" });
      return opfs(child);
    },
    async *entries() {
      for (const [name, child] of Object.entries(tree)) {
        yield [
          name,
          child instanceof Uint8Array
            ? { kind: "file", getFile: async () => ({ arrayBuffer: async () => child.slice().buffer, lastModified: 0 }) }
            : opfs(child),
        ];
      }
    },
  } as never;
}

afterEach(() => {
  cloud.objects = [];
  cloud.texts = {};
  cloud.state = "synced";
});

describe("ZipBuilder", () => {
  it("has the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("keeps names that would collide or escape the folder apart and inside", async () => {
    const zip = new ZipBuilder();
    const data = new Uint8Array([1]);
    expect(zip.add({ path: "a/x.txt", data })).toBe("a/x.txt");
    expect(zip.add({ path: "a/X.txt", data })).toBe("a/X (2).txt");
    expect(zip.add({ path: "../../a:b", data })).toBe("__/__/a_b");
    expect(Object.keys(await unzip(zip.build()))).toHaveLength(3);
  });
});

describe("exportAllData", () => {
  it("packs files, app data and cloud data without changing a byte", async () => {
    const binary = new Uint8Array([0, 255, 13, 10, 200]);
    cloud.objects = [
      { name: "a", path: "/home/Ghi chú.md", size: 1, updatedAt: 1 },
      { name: "b", path: "/home/chỉ-đám-mây.md", size: 1, updatedAt: 1 },
    ];
    cloud.texts = { "/home/Ghi chú.md": "bản cũ", "/home/chỉ-đám-mây.md": "từ xa" };
    const requests: string[] = [];
    const fetcher = (async (input: string) => {
      const url = new URL(input, "http://x");
      requests.push(url.pathname);
      const path = url.searchParams.get("path");
      const body = {
        "/api/cloud/apps": { appIds: ["journal"] },
        "/api/cloud/kv/keys": [{ key: "k", value: "v" }],
        "/api/cloud/files/list": path
          ? [{ path: "entries/1.json", isDir: false, updatedAt: "2026-01-01T00:00:00Z" }]
          : [{ path: "entries", isDir: true, updatedAt: "" }],
        "/api/cloud/files": { content: btoa(String.fromCharCode(...binary)) },
      }[url.pathname];
      return Response.json(body);
    }) as unknown as typeof fetch;

    const result = await exportAllData({
      userId: "u1",
      includeCloud: true,
      source: homeOf({ "/home/Ghi chú.md": "bản trên máy", "/home/Apps/x/main.atl": "code" }),
      getOpfsRoot: async () => opfs({ storage: { u1: { appdata: { x: { "state.json": binary } } }, u2: { appdata: { x: { s: binary } } } } }),
      fetcher,
    });

    const files = await unzip(result.blob);
    expect(result.problems).toEqual([]);
    expect(result.files).toBe(6);
    expect(Object.keys(files).sort()).toEqual(
      [
        "tep/Ghi chú.md",
        "tep/Apps/x/main.atl",
        "tep/chỉ-đám-mây.md",
        "du-lieu-app/x/state.json",
        "dam-may/journal/kv.json",
        "dam-may/journal/tep/entries/1.json",
      ].sort(),
    );
    expect(text(files["tep/Ghi chú.md"])).toBe("bản trên máy");
    expect(files["du-lieu-app/x/state.json"]).toEqual(binary);
    expect(files["dam-may/journal/tep/entries/1.json"]).toEqual(binary);
    expect(requests).toContain("/api/cloud/kv/keys");
  });

  it("names everything it could not read", async () => {
    cloud.state = "local-only";
    const result = await exportAllData({
      userId: "u1",
      includeCloud: true,
      source: homeOf({ "/home/a.md": "a" }, ["/home/b.md"]),
      getOpfsRoot: async () => opfs({}),
      fetcher: (async () => Response.json({ error: "STORAGE_UNAVAILABLE: x" }, { status: 500 })) as unknown as typeof fetch,
    });
    const files = await unzip(result.blob);
    expect(result.files).toBe(1);
    expect(result.problems.map((problem) => problem.path)).toEqual(["/home/b.md", "tep/ (đám mây)", "dam-may/"]);
    expect(text(files["THIEU-DU-LIEU.txt"])).toContain("/home/b.md: hỏng");
  });

  it("does not ask the cloud when signed out, and says so", async () => {
    const fetcher = vi.fn();
    const result = await exportAllData({
      userId: "local",
      includeCloud: false,
      source: homeOf({ "/home/a.md": "a" }),
      getOpfsRoot: async () => null,
      fetcher: fetcher as never,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.problems).toHaveLength(1);
  });
});
