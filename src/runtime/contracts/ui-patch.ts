import type { UISchema } from "./ui";

export type UIPatchPath = Array<string | number>;

export type UIPatchOp =
  | { op: "set"; path: UIPatchPath; value: unknown }
  | { op: "remove"; path: UIPatchPath }
  | { op: "replace"; path: UIPatchPath; value: unknown };

export interface UIPatch {
  version: 1;
  ops: UIPatchOp[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Compute a minimal structural patch from `prev` to `next`.
 * Returns `null` when a full replace is smaller or cleaner (e.g. root type
 * changed, too many ops, or patch exceeds `maxPatchRatio` of full schema).
 */
export function diffUISchema(
  prev: UISchema,
  next: UISchema,
  options?: { maxOps?: number; maxPatchRatio?: number; fullSizeBytes?: number },
): UIPatch | null {
  if (prev.root.type !== next.root.type) return null;

  const maxOps = options?.maxOps ?? 120;
  const maxPatchRatio = options?.maxPatchRatio ?? 0.75;
  const ops: UIPatchOp[] = [];
  let aborted = false;

  const pushOp = (op: UIPatchOp): boolean => {
    ops.push(op);
    if (ops.length > maxOps) {
      aborted = true;
      return false;
    }
    return true;
  };

  const diffValues = (a: unknown, b: unknown, path: UIPatchPath) => {
    if (aborted || a === b) return;

    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) {
        pushOp({ op: "replace", path, value: b });
        return;
      }
      for (let i = 0; i < a.length; i += 1) {
        diffValues(a[i], b[i], [...path, i]);
        if (aborted) return;
      }
      return;
    }

    if (isPlainObject(a) && isPlainObject(b)) {
      // If a node changed its widget type or id, replace the whole subtree node.
      if (
        (typeof a.type === "string" || typeof b.type === "string") &&
        (a.type !== b.type || a.id !== b.id)
      ) {
        pushOp({ op: "replace", path, value: b });
        return;
      }

      for (const key of Object.keys(a)) {
        if (!Object.prototype.hasOwnProperty.call(b, key)) {
          if (!pushOp({ op: "remove", path: [...path, key] })) return;
        }
      }
      for (const key of Object.keys(b)) {
        const nextVal = b[key];
        if (!Object.prototype.hasOwnProperty.call(a, key)) {
          if (!pushOp({ op: "set", path: [...path, key], value: nextVal })) return;
        } else {
          diffValues(a[key], nextVal, [...path, key]);
          if (aborted) return;
        }
      }
      return;
    }

    if (!deepEqual(a, b)) {
      pushOp({ op: "set", path, value: b });
    }
  };

  diffValues(prev.root, next.root, []);
  if (aborted) return null;

  const patch: UIPatch = { version: 1, ops };
  if (options?.fullSizeBytes && options.fullSizeBytes > 0) {
    const patchBytes = JSON.stringify(patch).length;
    if (patchBytes > options.fullSizeBytes * maxPatchRatio) {
      return null;
    }
  }
  return patch;
}

function cloneContainer(value: unknown): Record<string, unknown> | unknown[] {
  if (Array.isArray(value)) return [...value];
  if (isPlainObject(value)) return { ...value };
  return {};
}

function setAtPath(root: unknown, path: UIPatchPath, value: unknown): unknown {
  if (path.length === 0) return value;
  const copy = cloneContainer(root);
  const [head, ...rest] = path;
  if (Array.isArray(copy)) {
    const idx = Number(head);
    copy[idx] = setAtPath(copy[idx], rest, value);
    return copy;
  }
  copy[String(head)] = setAtPath(copy[String(head)], rest, value);
  return copy;
}

function removeAtPath(root: unknown, path: UIPatchPath): unknown {
  if (path.length === 0) return root;
  const copy = cloneContainer(root);
  if (path.length === 1) {
    const key = path[0];
    if (Array.isArray(copy)) {
      copy.splice(Number(key), 1);
    } else {
      delete copy[String(key)];
    }
    return copy;
  }
  const [head, ...rest] = path;
  if (Array.isArray(copy)) {
    const idx = Number(head);
    copy[idx] = removeAtPath(copy[idx], rest);
    return copy;
  }
  copy[String(head)] = removeAtPath(copy[String(head)], rest);
  return copy;
}

/**
 * Apply a `UIPatch` onto `prev` using structural sharing so unchanged
 * subtrees keep identical object references for `React.memo`.
 */
export function applyUIPatch(prev: UISchema, patch: UIPatch): UISchema {
  if (!patch.ops.length) return prev;
  let root: unknown = prev.root;
  for (const op of patch.ops) {
    if (op.op === "remove") {
      root = removeAtPath(root, op.path);
    } else {
      root = setAtPath(root, op.path, op.value);
    }
  }
  return { root: root as UISchema["root"] };
}
