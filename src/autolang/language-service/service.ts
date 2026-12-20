import { getCompletionsForOffset, type CompletionItem } from "./completion";
import { getSemanticDiagnostics, type LanguageDiagnostic } from "./diagnostics";
import { getHoverForOffset, type HoverInfo } from "./hover";
import { WorkspaceIndexer, type CompilerTarget } from "./indexer";
import {
  findReferencesForOffset,
  getDefinitionForOffset,
  renameSymbolAtOffset,
  type Location,
  type TextEdit,
} from "./navigation";
import { getSignatureHelpForOffset, type SignatureHelp } from "./signature";

/**
 * Standard Autolang Language Service interface.
 * Both App Studio and external SDK generators (such as Scheduler) register
 * virtual modules against this contract per `CompilerTarget`.
 */
export interface AutolangLanguageService {
  updateFile(path: string, source: string): void;
  removeFile(path: string): void;
  registerVirtualModule(name: string, source: string, target: CompilerTarget): void;
  removeVirtualModule(name: string, target?: CompilerTarget): void;
  getCompletions(path: string, offset: number): CompletionItem[];
  getHover(path: string, offset: number): HoverInfo | null;
  getSignatureHelp(path: string, offset: number): SignatureHelp | null;
  getDefinition(path: string, offset: number): Location | null;
  findReferences(path: string, offset: number): Location[];
  renameSymbol(path: string, offset: number, newName: string): TextEdit[];
  getDiagnostics(path: string): LanguageDiagnostic[];
  getStats(): { fileCount: number; virtualModuleCount: number; reparseCount: number };
}

export interface AutolangLanguageServiceOptions {
  /** Automatically register AutoLang global built-ins and `std/*` modules (default: true). */
  includeStdlib?: boolean;
}

export function createAutolangLanguageService(
  options: AutolangLanguageServiceOptions = {},
): AutolangLanguageService {
  const indexer = new WorkspaceIndexer();
  if (options.includeStdlib !== false) {
    indexer.registerDefaultStdlib();
  }

  return {
    updateFile(path, source) {
      indexer.updateFile(path, source);
    },
    removeFile(path) {
      indexer.removeFile(path);
    },
    registerVirtualModule(name, source, target) {
      indexer.registerVirtualModule(name, source, target);
    },
    removeVirtualModule(name, target) {
      indexer.removeVirtualModule(name, target);
    },
    getCompletions(path, offset) {
      return getCompletionsForOffset(indexer, path, offset);
    },
    getHover(path, offset) {
      return getHoverForOffset(indexer, path, offset);
    },
    getSignatureHelp(path, offset) {
      return getSignatureHelpForOffset(indexer, path, offset);
    },
    getDefinition(path, offset) {
      return getDefinitionForOffset(indexer, path, offset);
    },
    findReferences(path, offset) {
      return findReferencesForOffset(indexer, path, offset);
    },
    renameSymbol(path, offset, newName) {
      return renameSymbolAtOffset(indexer, path, offset, newName);
    },
    getDiagnostics(path) {
      return getSemanticDiagnostics(indexer, path);
    },
    getStats() {
      return indexer.getStats();
    },
  };
}
