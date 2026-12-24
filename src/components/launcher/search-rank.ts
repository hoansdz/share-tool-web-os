import { foldSearchText } from "@/lib/search-text";

export interface RankableApp {
  label: string;
  id: string;
  description?: string;
}

/**
 * Ranks an app against a search query (folded with `foldSearchText`).
 * - label equal or starting with needle: 100
 * - a word in label starting with needle: 80
 * - label contains needle: 60
 * - id contains needle: 40
 * - description contains needle: 10
 * - otherwise: 0
 */
export function rankApp(needle: string, app: RankableApp): number {
  const q = foldSearchText(needle.trim());
  if (!q) return 0;

  const label = foldSearchText(app.label);
  if (label === q || label.startsWith(q)) return 100;

  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.some((word) => word.startsWith(q))) return 80;

  if (label.includes(q)) return 60;

  const id = foldSearchText(app.id);
  if (id.includes(q)) return 40;

  if (app.description && foldSearchText(app.description).includes(q)) return 10;

  return 0;
}

/**
 * Finds the matched range in `text` for a folded `needle` by folding
 * character-by-character. Returns null if folding changes string length.
 */
export function findMatchRange(
  text: string,
  needle: string,
): { start: number; end: number } | null {
  const q = foldSearchText(needle.trim());
  if (!q || !text) return null;

  let folded = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = foldSearchText(text[i]);
    if (ch.length !== 1) return null;
    folded += ch;
  }
  if (folded.length !== text.length) return null;

  const start = folded.indexOf(q);
  if (start === -1) return null;
  return { start, end: start + q.length };
}
