import type { AutolangNativeFunc, AutolangType } from "autolang-compiler";
import type { HostAPI } from "../contracts/host-api";

/**
 * A native function in the app API. The spec is the single source of truth:
 * the Autolang `@native` declaration is generated from it, and the JS handler
 * is bound under the same name. Adding a capability means adding one spec.
 */
export interface NativeSpec {
  /** Autolang-visible function name, e.g. `os_notify` or `ui_title`. */
  name: string;
  params: readonly NativeParam[];
  returns: NativeType;
  /** Optional one-line doc emitted as a comment above the declaration. */
  doc?: string;
  /** JS implementation. `args` are positional, in declaration order. */
  handler(host: HostAPI, args: readonly unknown[]): unknown;
}

export type NativeType = "String" | "Int" | "Double" | "Boolean" | "String[]" | "Void";
export type NativeValueType = Exclude<NativeType, "Void">;

export interface NativeParam {
  name: string;
  type: NativeValueType;
  /** Autolang literal for the default value, e.g. `"primary"` or `8`. */
  default?: string;
}

/* ------------------------------ coercion ------------------------------ */

export function asString(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

export function asNumber(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}

export function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(asString) : [];
}

/* --------------------------- spec authoring --------------------------- */

export const stringParam = (name: string, fallback?: string): NativeParam =>
  fallback === undefined
    ? { name, type: "String" }
    : { name, type: "String", default: JSON.stringify(fallback) };

export const intParam = (name: string, fallback?: number): NativeParam =>
  fallback === undefined ? { name, type: "Int" } : { name, type: "Int", default: String(fallback) };

export const doubleParam = (name: string): NativeParam => ({ name, type: "Double" });

export const stringListParam = (name: string): NativeParam => ({ name, type: "String[]" });

/* ---------------------------- code emission ---------------------------- */

export function renderNativeDeclaration(spec: NativeSpec, autolangName = spec.name): string {
  const params = spec.params
    .map((param) => {
      const base = `${param.name}: ${param.type}`;
      return param.default === undefined ? base : `${base} = ${param.default}`;
    })
    .join(", ");
  const doc = spec.doc ? `// ${spec.doc}\n` : "";
  return `${doc}@native("${spec.name}")\nfun ${autolangName}(${params}): ${spec.returns}`;
}

/**
 * The full `os_sdk` library source. There is no hand-written Autolang here:
 * declarations are derived from the JS specs so the two cannot drift.
 */
export function renderNativeDeclarations(specs: readonly NativeSpec[]): string {
  return [
    "// Generated from src/runtime/api — do not edit by hand.",
    ...specs.map((spec) => renderNativeDeclaration(spec)),
  ].join("\n\n");
}

/**
 * Bind specs to the ABI. Top-level natives receive exactly their declared
 * arguments (no `thisArg`), so the rest parameter starts at argument zero.
 */
export function bindNativeSpecs(
  specs: readonly NativeSpec[],
  host: HostAPI,
): Record<string, AutolangNativeFunc> {
  const methods: Record<string, AutolangNativeFunc> = {};
  for (const spec of specs) {
    methods[spec.name] = (...args: AutolangType[]) => spec.handler(host, args) as AutolangType;
  }
  return methods;
}

/** Assert the spec table is internally consistent (used by tests). */
export function inspectSpecs(specs: readonly NativeSpec[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const spec of specs) {
    if (seen.has(spec.name)) problems.push(`duplicate native: ${spec.name}`);
    seen.add(spec.name);

    const optional = spec.params.findIndex((param) => param.default !== undefined);
    if (optional !== -1) {
      const requiredAfter = spec.params.slice(optional).find((param) => param.default === undefined);
      if (requiredAfter) {
        problems.push(`${spec.name}: required param "${requiredAfter.name}" follows a default`);
      }
    }

    if (!/^(?:os|ui)_[a-z0-9_]+$/.test(spec.name) && !/^[A-Z][A-Za-z0-9]*$/.test(spec.name)) {
      problems.push(`${spec.name}: native names must be os_*, ui_*, or Compose-style`);
    }
  }
  return problems;
}
