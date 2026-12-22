/**
 * Text of an uploaded file, or `null` when it isn't text. Files are stored as UTF-8, so
 * bytes that can't be decoded would otherwise be replaced by "�" and lost for good.
 */
export function decodeTextFile(bytes: Uint8Array): string | null {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}
