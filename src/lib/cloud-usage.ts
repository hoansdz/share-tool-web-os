export interface CloudObject {
  name: string;
  /** `null` marks a folder in Supabase Storage listings. */
  id: string | null;
  metadata?: unknown;
}

export type ListCloudObjects = (prefix: string, offset: number, limit: number) => Promise<CloudObject[]>;

const PAGE_SIZE = 500;
const LIST_CONCURRENCY = 8;

export class CloudQuotaError extends Error {}

/** Size of every file under `root`, keyed by its path relative to `root`. */
export async function collectCloudFileSizes(root: string, list: ListCloudObjects): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  let level = [""];
  while (level.length > 0) {
    const next: string[] = [];
    for (let start = 0; start < level.length; start += LIST_CONCURRENCY) {
      await Promise.all(
        level.slice(start, start + LIST_CONCURRENCY).map(async (dir) => {
          for (let offset = 0; ; offset += PAGE_SIZE) {
            const page = await list(dir ? `${root}/${dir}` : root, offset, PAGE_SIZE);
            for (const item of page) {
              const path = dir ? `${dir}/${item.name}` : item.name;
              if (item.id === null) next.push(path);
              else sizes.set(path, Number((item.metadata as { size?: number } | null)?.size ?? 0));
            }
            if (page.length < PAGE_SIZE) break;
          }
        }),
      );
    }
    level = next;
  }
  return sizes;
}

export function sumSizes(sizes: Iterable<number>): number {
  let total = 0;
  for (const size of sizes) total += size;
  return total;
}

/** `usedBytes` counts the version being replaced; `replacedBytes` gives it back. */
export function assertWithinQuota(usedBytes: number, replacedBytes: number, addedBytes: number, quotaBytes: number): void {
  // Shrinking a file is always allowed, or a full app could never free space.
  if (addedBytes <= replacedBytes) return;
  if (usedBytes - replacedBytes + addedBytes > quotaBytes) {
    throw new CloudQuotaError(
      `QUOTA_EXCEEDED: Ứng dụng đã dùng hết ${Math.round(quotaBytes / 1024 / 1024)} MB dung lượng Cloud.`,
    );
  }
}

/** PostgREST returns at most 1000 rows per request by default. */
export const ROW_PAGE_SIZE = 1000;

/** Reads every row of an ordered query; `fetchPage` takes an inclusive range. */
export async function readAllRows<T>(fetchPage: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await fetchPage(rows.length, rows.length + ROW_PAGE_SIZE - 1);
    rows.push(...page);
    if (page.length < ROW_PAGE_SIZE) return rows;
  }
}
