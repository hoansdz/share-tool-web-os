/**
 * Path helpers for the shared OS file tree. Everything is an absolute,
 * POSIX-like path under `/home`; `..` can never escape that root.
 */
export const HOME = "/home";
export const MAX_PATH_LENGTH = 512;
export const MAX_SEGMENT_LENGTH = 120;

export function normalizeFsPath(input: string, cwd: string = HOME): string {
  if (typeof input !== "string") throw new Error("Đường dẫn phải là chuỗi");
  if (input.includes("\0")) throw new Error("Đường dẫn không hợp lệ");

  const raw = input.trim();
  if (raw.length > MAX_PATH_LENGTH) throw new Error("Đường dẫn quá dài");
  if (raw === "" || raw === ".") return normalizeAbsolute(cwd);

  const expanded = raw === "~" || raw.startsWith("~/") ? `${HOME}${raw.slice(1)}` : raw;
  const absolute = expanded.startsWith("/") ? expanded : `${normalizeAbsolute(cwd)}/${expanded}`;
  return normalizeAbsolute(absolute);
}

function normalizeAbsolute(path: string): string {
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
      continue;
    }
    if (segment.length > MAX_SEGMENT_LENGTH) throw new Error("Tên tệp quá dài");
    parts.push(segment);
  }
  const result = `/${parts.join("/")}`;
  return result === "/" ? HOME : result;
}

export function joinPath(base: string, name: string): string {
  return normalizeFsPath(`${base}/${name}`, base);
}

export function dirname(path: string): string {
  const normalized = normalizeFsPath(path);
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? HOME : normalized.slice(0, index);
}

export function basename(path: string): string {
  const normalized = normalizeFsPath(path);
  return normalized.slice(normalized.lastIndexOf("/") + 1) || HOME;
}

export function extension(path: string): string {
  const name = basename(path);
  const index = name.lastIndexOf(".");
  return index <= 0 ? "" : name.slice(index + 1).toLowerCase();
}

/** `/home` -> `~`, `/home/Docs` -> `~/Docs`, anything else stays absolute. */
/** First free name for a copy: `a (copy).txt`, `a (copy 2).txt`, ... */
export async function uniqueCopyPath(
  dir: string,
  name: string,
  exists: (path: string) => Promise<boolean>,
  kind: "file" | "dir" = "file",
): Promise<string> {
  const ext = kind === "file" ? extension(name) : "";
  // A name such as `.env` is all "extension": keep it whole.
  const stem = ext && name.length > ext.length + 1 ? name.slice(0, -(ext.length + 1)) : name;
  const suffix = stem === name ? "" : name.slice(stem.length);
  for (let index = 1; ; index += 1) {
    const candidate = joinPath(dir, `${stem} (copy${index === 1 ? "" : ` ${index}`})${suffix}`);
    if (!(await exists(candidate))) return candidate;
  }
}

export function displayPath(path: string): string {
  const normalized = normalizeFsPath(path);
  if (normalized === HOME) return "~";
  if (normalized.startsWith(`${HOME}/`)) return `~${normalized.slice(HOME.length)}`;
  return normalized;
}

export function isInside(path: string, dir: string): boolean {
  const p = normalizeFsPath(path);
  const d = normalizeFsPath(dir);
  return p === d || p.startsWith(`${d}/`);
}
