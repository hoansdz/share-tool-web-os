import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createOsSdkMethods } from "../../../api/os-sdk";
import type { HostAPI } from "../../../contracts/host-api";
import { ALL_AUTOLANG_MODULES, AUTOLANG_SERVICE_DOCS } from "./framework/registry";
import { resolveOrderedModules } from "./framework/resolver";
import { SDK_MODULES } from "./sdk/registry";

/** Bindings only read the host when called, so building the table needs no real one. */
const host = {} as HostAPI;

describe("Autolang modules", () => {
  it("have unique ids, a description and known dependencies", () => {
    const ids = ALL_AUTOLANG_MODULES.map((mod) => mod.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const mod of ALL_AUTOLANG_MODULES) {
      expect(mod.id.split("/")[0], mod.id).toBe(mod.category);
      expect(mod.description.trim(), mod.id).not.toBe("");
    }
    expect(resolveOrderedModules()).toHaveLength(ids.length);
  });

  it("declare each class, enum and function once across all modules", () => {
    const owners = new Map<string, string>();
    for (const mod of ALL_AUTOLANG_MODULES) {
      for (const [, name] of mod.source.matchAll(/^(?:class|enum|fun|typealias) (\w+)/gm)) {
        expect(owners.get(name), `${name} in ${mod.id}`).toBeUndefined();
        owners.set(name, mod.id);
      }
    }
  });

  it("bind every declared native, and declare every native an os/* module binds", () => {
    const methods = createOsSdkMethods(host);
    for (const mod of ALL_AUTOLANG_MODULES) {
      expect(mod.nativeNames.filter((name) => typeof methods[name] !== "function"), mod.id).toEqual([]);
    }
    for (const mod of SDK_MODULES) {
      const context = { host, api: {} as never, pool: {} as never };
      const bound = Object.keys(mod.natives?.(context) ?? {});
      expect(bound.filter((name) => !mod.nativeNames.includes(name)), mod.id).toEqual([]);
    }
  });

  it("describe every Os* service in the module that defines it", () => {
    for (const mod of SDK_MODULES) {
      const services = [...mod.source.matchAll(/^class (Os\w*) \{/gm)].map((match) => match[1]);
      expect(Object.keys(mod.services ?? {}).sort(), mod.id).toEqual(services.sort());
    }
    expect(AUTOLANG_SERVICE_DOCS.OsPreferences).toBeTruthy();
  });

  it("are registered as soon as their file exists", () => {
    const files = ["sdk", "framework", "framework/ui"].flatMap((dir) =>
      readdirSync(new URL(`./${dir}/`, import.meta.url))
        .filter((name) => name.endsWith(".ts") && name !== "define.ts" && name !== "registry.ts")
        .map((name) => readFileSync(new URL(`./${dir}/${name}`, import.meta.url), "utf8")),
    );
    const defined = files.flatMap((text) => [...text.matchAll(/= defineAutolangModule\(\{\s*id: "([^"]+)"/g)].map((m) => m[1]));
    expect(defined.sort()).toEqual(ALL_AUTOLANG_MODULES.map((mod) => mod.id).sort());
  });
});
