import type { UISchema } from "./ui";

/** Widgets without an `id` are numbered in build order, so the number changes with the screen. */
const AUTO_ID = /^__w_\d+/;
/** What a person reads on a widget. State such as `disabled` or `tone` may change in between. */
const FACE = ["type", "label", "title", "name", "text", "placeholder", "icon"] as const;

/** The widget an event was meant for, described by what the person saw. */
export interface EventTarget {
  face: string;
  /** Text around the widget; tells apart rows that have the same button. */
  context: string | null;
  /** Position among all numbered widgets, and the kinds of those widgets in order. */
  index: number;
  shape: string;
}

interface Owner {
  id: string;
  face: string;
  parents: object[];
}

function faceOf(node: Record<string, unknown>, key: string): string {
  return JSON.stringify([key, ...FACE.map((name) => (typeof node[name] === "string" ? node[name] : ""))]);
}

/** Every numbered widget in the screen, in document order. */
function ownersOf(schema: UISchema): Owner[] {
  const owners: Owner[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown, parents: object[]) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, parents);
      return;
    }
    const node = value as Record<string, unknown>;
    for (const [key, field] of Object.entries(node)) {
      const id = typeof field === "string" ? AUTO_ID.exec(field)?.[0] : undefined;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      owners.push({ id, face: faceOf(node, key), parents });
    }
    const inner = [...parents, node];
    for (const field of Object.values(node)) walk(field, inner);
  };
  walk(schema.root, []);
  return owners;
}

const textOf = (node: object) =>
  JSON.stringify(node, (key, value) => (typeof value === "string" && (AUTO_ID.test(value) || key === "tone") ? undefined : value));

const shapeOf = (owners: Owner[]) => owners.map((owner) => (JSON.parse(owner.face) as string[])[1]).join();

/** Texts of the widget's ancestors that hold no other widget with the same face, nearest first. */
function contextsOf(owner: Owner, twins: Owner[]): string[] {
  return [...owner.parents]
    .reverse()
    .filter((parent) => !twins.some((twin) => twin !== owner && twin.parents.includes(parent)))
    .map(textOf);
}

/** Describe the widget behind `nodeId` on the screen the person is looking at. */
export function describeEventTarget(schema: UISchema, nodeId: string): EventTarget | undefined {
  const id = AUTO_ID.exec(nodeId)?.[0];
  if (!id) return undefined;
  const owners = ownersOf(schema);
  const index = owners.findIndex((owner) => owner.id === id);
  if (index < 0) return undefined;
  const owner = owners[index];
  const twins = owners.filter((other) => other.face === owner.face);
  return {
    face: owner.face,
    context: twins.length > 1 ? (contextsOf(owner, twins).at(-1) ?? null) : null,
    index,
    shape: shapeOf(owners),
  };
}

/**
 * The id the same widget has on the current screen, or null when it is gone. A click made just
 * before the screen changed must not land on whatever widget took over the number.
 */
export function resolveEventTarget(schema: UISchema, nodeId: string, target: EventTarget): string | null {
  const current = describeEventTarget(schema, nodeId);
  if (current && JSON.stringify(current) === JSON.stringify(target)) return nodeId;
  const owners = ownersOf(schema);
  const twins = owners.filter((owner) => owner.face === target.face);
  let match: Owner | undefined;
  if (target.context !== null) {
    const same = twins.filter((owner) => contextsOf(owner, twins).includes(target.context!));
    if (same.length === 1) match = same[0];
  } else if (twins.length === 1) {
    match = twins[0];
  }
  // Same widgets in the same order: only texts changed, such as a counter on the button itself.
  if (!match && shapeOf(owners) === target.shape) match = owners[target.index];
  return match ? nodeId.replace(AUTO_ID, match.id) : null;
}
