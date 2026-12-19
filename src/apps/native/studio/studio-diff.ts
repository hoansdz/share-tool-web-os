export type DiffLineKind = "equal" | "added" | "removed";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffSummary {
  lines: DiffLine[];
  added: number;
  removed: number;
  unchanged: number;
}

const MAX_LCS_CELLS = 240_000;

/**
 * Computes a line-by-line diff between two text snapshots.
 * Uses LCS for normal-sized files and falls back to prefix/suffix trimming
 * for very large files so the UI stays responsive.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffSummary {
  if (beforeText === afterText) {
    const raw = beforeText === "" ? [] : beforeText.replace(/\r\n?/g, "\n").split("\n");
    return {
      lines: raw.map((text, idx) => ({ kind: "equal", text, oldLine: idx + 1, newLine: idx + 1 })),
      added: 0,
      removed: 0,
      unchanged: raw.length,
    };
  }

  const a = beforeText === "" ? [] : beforeText.replace(/\r\n?/g, "\n").split("\n");
  const b = afterText === "" ? [] : afterText.replace(/\r\n?/g, "\n").split("\n");

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (let i = 0; i < prefix; i += 1) {
    lines.push({ kind: "equal", text: a[i], oldLine: i + 1, newLine: i + 1 });
    unchanged += 1;
  }

  const m = midA.length;
  const n = midB.length;

  if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      lines.push({ kind: "added", text: midB[j], newLine: prefix + j + 1 });
      added += 1;
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      lines.push({ kind: "removed", text: midA[i], oldLine: prefix + i + 1 });
      removed += 1;
    }
  } else if (m * n <= MAX_LCS_CELLS) {
    const dp = new Uint32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({ kind: "equal", text: midA[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        unchanged += 1;
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        lines.push({ kind: "removed", text: midA[i], oldLine: prefix + i + 1 });
        removed += 1;
        i += 1;
      } else {
        lines.push({ kind: "added", text: midB[j], newLine: prefix + j + 1 });
        added += 1;
        j += 1;
      }
    }
    while (i < m) {
      lines.push({ kind: "removed", text: midA[i], oldLine: prefix + i + 1 });
      removed += 1;
      i += 1;
    }
    while (j < n) {
      lines.push({ kind: "added", text: midB[j], newLine: prefix + j + 1 });
      added += 1;
      j += 1;
    }
  } else {
    for (let i = 0; i < m; i += 1) {
      lines.push({ kind: "removed", text: midA[i], oldLine: prefix + i + 1 });
      removed += 1;
    }
    for (let j = 0; j < n; j += 1) {
      lines.push({ kind: "added", text: midB[j], newLine: prefix + j + 1 });
      added += 1;
    }
  }

  const tailStartA = a.length - suffix;
  const tailStartB = b.length - suffix;
  for (let k = 0; k < suffix; k += 1) {
    lines.push({
      kind: "equal",
      text: a[tailStartA + k],
      oldLine: tailStartA + k + 1,
      newLine: tailStartB + k + 1,
    });
    unchanged += 1;
  }

  return { lines, added, removed, unchanged };
}
