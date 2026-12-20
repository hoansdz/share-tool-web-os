import { findActiveCallContext } from "../completion";
import type { WorkspaceIndexer } from "../indexer";
import { inferExpressionType } from "../inference";
import { formatType, unwrapNullable } from "../types";

export interface SignatureParameterInfo {
  label: string;
  name: string;
  type: string;
  hasDefault: boolean;
}

export interface SignatureHelp {
  label: string;
  documentation?: string;
  parameters: SignatureParameterInfo[];
  activeParameter: number;
}

export function getSignatureHelpForOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
): SignatureHelp | null {
  const entry = indexer.getFile(path);
  if (!entry) return null;

  const callCtx = findActiveCallContext(entry.source, offset);
  if (!callCtx) return null;

  const symbols = indexer.buildSymbolTableForFile(path);
  let targetFn = callCtx.receiver
    ? symbols
        .getClassMembers(
          unwrapNullable(inferExpressionType(callCtx.receiver, entry.parsed, symbols, offset)).name,
        )
        .methods.find((m) => m.name === callCtx.callee)
    : symbols.functions.get(callCtx.callee);

  if (!targetFn && !callCtx.receiver) {
    const cls = symbols.classes.get(callCtx.callee);
    if (cls) {
      targetFn = {
        name: cls.name,
        isStatic: false,
        params: cls.fields.map((f) => ({
          name: f.name,
          type: f.type ?? { name: "Any", nullable: false },
          hasDefault: f.initializerText !== undefined,
          span: f.span,
        })),
        returnType: { name: cls.name, nullable: false },
        doc: cls.doc,
        span: cls.span,
      };
    }
  }

  if (!targetFn) return null;

  const params: SignatureParameterInfo[] = targetFn.params.map((p) => {
    const typeStr = formatType(p.type);
    const label = p.hasDefault && p.defaultText ? `${p.name}: ${typeStr} = ${p.defaultText}` : `${p.name}: ${typeStr}`;
    return {
      label,
      name: p.name,
      type: typeStr,
      hasDefault: p.hasDefault,
    };
  });

  const retStr = formatType(targetFn.returnType);
  const label = `${callCtx.receiver ? `${callCtx.receiver}.` : ""}${targetFn.name}(${params.map((p) => p.label).join(", ")}): ${retStr}`;
  return {
    label,
    ...(targetFn.doc ? { documentation: targetFn.doc } : {}),
    parameters: params,
    activeParameter: Math.min(callCtx.activeParamIndex, Math.max(0, params.length - 1)),
  };
}
