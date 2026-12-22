export type LanguageRequestKind =
  | "symbols"
  | "hover"
  | "scope"
  | "completion"
  | "signature"
  | "definition"
  | "references"
  | "rename";

export interface LanguageRequestToken {
  kind: LanguageRequestKind;
  seq: number;
  sourceRev: number;
  fileKey: string;
}

/**
 * Manages independent request lifecycles per Language Service request kind so
 * Hover never invalidates Symbols, Symbols never invalidates Signature Help,
 * and stale responses from older tabs or source revisions are always rejected.
 */
export class LanguageRequestManager {
  private readonly seqByKind = new Map<LanguageRequestKind, number>();
  private sourceRev = 0;
  private activeFileKey = "";
  private disposed = false;

  setActiveFile(fileKey: string): void {
    this.activeFileKey = fileKey;
    this.sourceRev += 1;
  }

  bumpSourceRevision(): void {
    this.sourceRev += 1;
  }

  invalidateKind(kind: LanguageRequestKind): void {
    const next = (this.seqByKind.get(kind) ?? 0) + 1;
    this.seqByKind.set(kind, next);
  }

  begin(kind: LanguageRequestKind): LanguageRequestToken {
    const seq = (this.seqByKind.get(kind) ?? 0) + 1;
    this.seqByKind.set(kind, seq);
    return {
      kind,
      seq,
      sourceRev: this.sourceRev,
      fileKey: this.activeFileKey,
    };
  }

  isCurrent(token: LanguageRequestToken): boolean {
    if (this.disposed) return false;
    if (token.fileKey !== this.activeFileKey) return false;
    if (token.sourceRev !== this.sourceRev) return false;
    return this.seqByKind.get(token.kind) === token.seq;
  }

  dispose(): void {
    this.disposed = true;
  }
}

/**
 * Resolves a project-relative virtual path preserving nested directories
 * (e.g. `models/user.atl` vs `services/user.atl`) so files with identical
 * basenames never collide inside the compiler or Language Service.
 */
export function resolveVirtualProjectPath(
  activeFile: string,
  projectFiles: Record<string, string>,
): string {
  const normTab = activeFile.replace(/\\/g, "/");
  let bestMatch = "";
  for (const key of Object.keys(projectFiles)) {
    const normKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normKey) continue;
    if (normTab === normKey || normTab.endsWith(`/${normKey}`)) {
      if (normKey.length > bestMatch.length) {
        bestMatch = normKey;
      }
    }
  }
  return bestMatch || normTab.replace(/^\/+/, "");
}

/**
 * Safely applies compiler-provided UTF-16 text edits to a file buffer.
 * Rejects overlapping edits so offsets never drift or corrupt user code.
 */
export function applyNonOverlappingTextEdits(
  source: string,
  edits: ReadonlyArray<{ start: number; end: number; newText: string }>,
): { ok: true; text: string } | { ok: false; reason: string } {
  if (edits.length === 0) return { ok: true, text: source };
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (cur.start < 0 || cur.end < cur.start || cur.end > source.length) {
      return { ok: false, reason: "Phạm vi chỉnh sửa nằm ngoài nội dung tệp." };
    }
    if (i > 0 && cur.start < sorted[i - 1].end) {
      return { ok: false, reason: "Phát hiện vùng chỉnh sửa chồng lấn, đã hủy để tránh hỏng mã." };
    }
  }
  let next = source;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const e = sorted[i];
    next = next.slice(0, e.start) + e.newText + next.slice(e.end);
  }
  return { ok: true, text: next };
}
