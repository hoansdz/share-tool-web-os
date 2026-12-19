const SEGMENT = /^[A-Za-z0-9._-]+$/;
const MAX_PATH_LENGTH = 256;
const MAX_DEPTH = 16;

/**
 * Every path coming from a Wasm host call is untrusted. This is the only place
 * that turns tool input into an OPFS-relative path.
 */
export function normalizeVirtualPath(input: string, options: { allowEmpty?: boolean } = {}): string {
  if (typeof input !== "string") throw new Error("path must be a string");
  if (input.includes("\0")) throw new Error("invalid path");

  const unified = input.replace(/\\/g, "/").replace(/^\/+/, "");
  if (unified.length > MAX_PATH_LENGTH) throw new Error("path too long");

  const segments: string[] = [];
  for (const segment of unified.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") throw new Error("path traversal blocked");
    if (!SEGMENT.test(segment)) throw new Error("invalid path segment");
    segments.push(segment);
  }

  if (segments.length > MAX_DEPTH) throw new Error("path too deep");
  if (segments.length === 0) {
    if (options.allowEmpty) return "";
    throw new Error("empty path");
  }
  return segments.join("/");
}

export function normalizeScopeSegment(value: string): string {
  if (!SEGMENT.test(value)) throw new Error("invalid storage scope");
  return value;
}

/** `dir/**` matches everything below dir, plain patterns match exactly. */
export function isPathAllowed(path: string, patterns: readonly string[]): boolean {
  for (const pattern of patterns) {
    if (pattern === "*" || pattern === "**") return true;
    if (pattern.endsWith("/**")) {
      const prefix = pattern.slice(0, -3);
      if (path === prefix || path.startsWith(`${prefix}/`)) return true;
    } else if (path === pattern) {
      return true;
    }
  }
  return false;
}
