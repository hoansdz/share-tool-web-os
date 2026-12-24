export const INTENT_DRAFT_PREFIX = "webos.intent-draft.";
export const INTENT_DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface IntentDraft {
  base: string;
  text: string;
  at: number;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

export function intentDraftKey(userId: string, callerAppId: string, requestId: string): string {
  return `${INTENT_DRAFT_PREFIX}${userId}.${callerAppId}.${requestId}`;
}

export function countWords(text: string): number {
  if (!text) return 0;
  return text.match(WORD_RE)?.length ?? 0;
}

export function formatDraftTime(at: number): string {
  const date = new Date(at);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${hours}:${minutes} ngày ${day}/${month}`;
}

function parseDraft(raw: string | null): IntentDraft | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.base !== "string" ||
      typeof record.text !== "string" ||
      typeof record.at !== "number" ||
      !Number.isFinite(record.at)
    ) {
      return null;
    }
    return { base: record.base, text: record.text, at: record.at };
  } catch {
    return null;
  }
}

export function readIntentDraft(storage: Storage, key: string): IntentDraft | null {
  try {
    return parseDraft(storage.getItem(key));
  } catch {
    return null;
  }
}

export function saveIntentDraft(storage: Storage, key: string, draft: IntentDraft): boolean {
  try {
    if (draft.text === draft.base) {
      storage.removeItem(key);
      return true;
    }
    storage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearIntentDraft(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage removal errors.
  }
}

export function pruneIntentDrafts(
  storage: Storage,
  now = Date.now(),
  maxAgeMs = INTENT_DRAFT_MAX_AGE_MS,
): number {
  const toRemove: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !key.startsWith(INTENT_DRAFT_PREFIX)) continue;
      const draft = parseDraft(storage.getItem(key));
      if (!draft || now - draft.at > maxAgeMs) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      storage.removeItem(key);
    }
  } catch {
    return 0;
  }
  return toRemove.length;
}
