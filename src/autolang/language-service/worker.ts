import { createAutolangLanguageService } from "./service";
import type { CompilerTarget } from "./indexer";

export type LanguageServiceWorkerRequest =
  | { id: number; type: "updateFile"; path: string; source: string }
  | { id: number; type: "removeFile"; path: string }
  | { id: number; type: "registerVirtualModule"; name: string; source: string; target: CompilerTarget }
  | { id: number; type: "getCompletions"; path: string; offset: number }
  | { id: number; type: "getHover"; path: string; offset: number }
  | { id: number; type: "getSignatureHelp"; path: string; offset: number }
  | { id: number; type: "getDefinition"; path: string; offset: number }
  | { id: number; type: "findReferences"; path: string; offset: number }
  | { id: number; type: "renameSymbol"; path: string; offset: number; newName: string }
  | { id: number; type: "getDiagnostics"; path: string };

const service = createAutolangLanguageService();

self.addEventListener("message", (event: MessageEvent<LanguageServiceWorkerRequest>) => {
  const req = event.data;
  try {
    let result: unknown = null;
    switch (req.type) {
      case "updateFile":
        service.updateFile(req.path, req.source);
        result = true;
        break;
      case "removeFile":
        service.removeFile(req.path);
        result = true;
        break;
      case "registerVirtualModule":
        service.registerVirtualModule(req.name, req.source, req.target);
        result = true;
        break;
      case "getCompletions":
        result = service.getCompletions(req.path, req.offset);
        break;
      case "getHover":
        result = service.getHover(req.path, req.offset);
        break;
      case "getSignatureHelp":
        result = service.getSignatureHelp(req.path, req.offset);
        break;
      case "getDefinition":
        result = service.getDefinition(req.path, req.offset);
        break;
      case "findReferences":
        result = service.findReferences(req.path, req.offset);
        break;
      case "renameSymbol":
        result = service.renameSymbol(req.path, req.offset, req.newName);
        break;
      case "getDiagnostics":
        result = service.getDiagnostics(req.path);
        break;
    }
    self.postMessage({ id: req.id, ok: true, result });
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
