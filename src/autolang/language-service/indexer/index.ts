import { parseAutolangFile, type ParsedFile } from "../parser";
import { GLOBAL_STDLIB_SOURCE, STDLIB_MODULES } from "../stdlib";
import { SymbolTable } from "../symbols";

export type CompilerTarget = "client" | "schedule" | "shared" | "all";

interface IndexedEntry {
  path: string;
  source: string;
  hash: string;
  parsed: ParsedFile;
  version: number;
}

interface VirtualModuleEntry {
  name: string;
  source: string;
  target: CompilerTarget;
  hash: string;
  parsed: ParsedFile;
}

function quickHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${text.length}:${(h >>> 0).toString(16)}`;
}

export function detectTargetForPath(path: string): CompilerTarget {
  const norm = path.replace(/\\/g, "/");
  if (norm.startsWith("schedule/")) return "schedule";
  if (norm.startsWith("shared/")) return "shared";
  return "client";
}

function isTargetCompatible(moduleTarget: CompilerTarget, fileTarget: CompilerTarget): boolean {
  if (moduleTarget === "all" || fileTarget === "all") return true;
  if (moduleTarget === "shared") return true;
  return moduleTarget === fileTarget;
}

/**
 * Incremental workspace indexer with per-file hash caching and
 * target-scoped Virtual SDK registration.
 */
export class WorkspaceIndexer {
  private readonly files = new Map<string, IndexedEntry>();
  private readonly virtualModules = new Map<string, VirtualModuleEntry>();
  private versionCounter = 1;
  private reparseCount = 0;

  updateFile(path: string, source: string): boolean {
    const norm = path.replace(/\\/g, "/");
    const hash = quickHash(source);
    const prev = this.files.get(norm);
    if (prev && prev.hash === hash) {
      return false; // incremental cache hit — skip reparsing
    }
    const parsed = parseAutolangFile(norm, source);
    this.files.set(norm, {
      path: norm,
      source,
      hash,
      parsed,
      version: this.versionCounter++,
    });
    this.reparseCount += 1;
    return true;
  }

  removeFile(path: string): void {
    this.files.delete(path.replace(/\\/g, "/"));
  }

  registerVirtualModule(name: string, source: string, target: CompilerTarget = "all"): void {
    const key = `${target}:${name}`;
    const hash = quickHash(source);
    const prev = this.virtualModules.get(key);
    if (prev && prev.hash === hash) return;
    const parsed = parseAutolangFile(`__virtual__/${name}.atl`, source);
    this.virtualModules.set(key, { name, source, target, hash, parsed });
    this.reparseCount += 1;
  }

  removeVirtualModule(name: string, target?: CompilerTarget): void {
    if (target) {
      this.virtualModules.delete(`${target}:${name}`);
      return;
    }
    for (const [k, v] of this.virtualModules.entries()) {
      if (v.name === name) this.virtualModules.delete(k);
    }
  }

  registerDefaultStdlib(): void {
    this.registerVirtualModule("std/global", GLOBAL_STDLIB_SOURCE, "all");
    for (const mod of STDLIB_MODULES) {
      this.registerVirtualModule(mod.id, mod.source, "all");
    }
  }

  getFile(path: string): IndexedEntry | undefined {
    return this.files.get(path.replace(/\\/g, "/"));
  }

  getAllFiles(): IndexedEntry[] {
    return [...this.files.values()];
  }

  getVirtualModulesForTarget(target: CompilerTarget): VirtualModuleEntry[] {
    return [...this.virtualModules.values()].filter((m) => isTargetCompatible(m.target, target));
  }

  getStats(): { fileCount: number; virtualModuleCount: number; reparseCount: number } {
    return {
      fileCount: this.files.size,
      virtualModuleCount: this.virtualModules.size,
      reparseCount: this.reparseCount,
    };
  }

  /** Build a symbol table visible to `path` respecting its `CompilerTarget`. */
  buildSymbolTableForFile(path: string): SymbolTable {
    const table = new SymbolTable();
    const fileTarget = detectTargetForPath(path);

    // 1. Virtual SDK modules compatible with this target
    for (const vm of this.getVirtualModulesForTarget(fileTarget)) {
      table.addParsedFile(vm.parsed, { isVirtual: true, virtualModule: vm.name });
    }

    // 2. Project files compatible with this target
    for (const entry of this.files.values()) {
      const entryTarget = detectTargetForPath(entry.path);
      if (entry.path === path.replace(/\\/g, "/") || isTargetCompatible(entryTarget, fileTarget)) {
        table.addParsedFile(entry.parsed);
      }
    }

    return table;
  }
}
