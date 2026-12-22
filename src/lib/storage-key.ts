/**
 * Supabase Storage rejects object keys with characters outside a small ASCII set, so a file named
 * "ghi chú.txt" can never be uploaded as is. Such names are stored as `=u=` followed by the UTF-8
 * bytes, with `=XX` for every byte that is not allowed. Accepted names keep their existing key.
 *
 * Keep in sync with `server/internal/cloud/storage_key.go`: both read and write the same bucket.
 */
const MARKER = "=u=";
// `?` is accepted by Supabase but starts the query string in the request URL.
const SAFE_NAME = /^[\w!\-.*'() &$@=;:+,]*$/;
const SAFE_CHAR = /^[\w!\-.*'() &$@;:+,]$/;
const ENCODED_BODY = /^(?:[\w!\-.*'() &$@;:+,]|=[0-9A-F]{2})*$/;

export function encodeStorageName(name: string): string {
  if (SAFE_NAME.test(name) && !name.startsWith(MARKER)) return name;
  let out = MARKER;
  for (const byte of new TextEncoder().encode(name)) {
    const char = String.fromCharCode(byte);
    out += SAFE_CHAR.test(char) ? char : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

export function decodeStorageName(stored: string): string {
  if (!stored.startsWith(MARKER)) return stored;
  const body = stored.slice(MARKER.length);
  if (!ENCODED_BODY.test(body)) return stored;
  const bytes = body.match(/=[0-9A-F]{2}|[^=]/g) ?? [];
  try {
    const name = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(bytes, (part) => (part.length === 3 ? parseInt(part.slice(1), 16) : part.charCodeAt(0))),
    );
    // Only undo what `encodeStorageName` produces; anything else is a literal name.
    return encodeStorageName(name) === stored ? name : stored;
  } catch {
    return stored;
  }
}

export function encodeStoragePath(path: string): string {
  return path.split("/").map(encodeStorageName).join("/");
}

export function decodeStoragePath(path: string): string {
  return path.split("/").map(decodeStorageName).join("/");
}
