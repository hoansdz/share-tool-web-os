import type {
  ClassDecl,
  EnumDecl,
  FieldDecl,
  FunctionDecl,
  ParamDecl,
  ParsedFile,
  SourceSpan,
  VariableDecl,
} from "../parser";
import type { TypeRef } from "../types";

export type SymbolKind = "class" | "enum" | "enumMember" | "function" | "method" | "field" | "variable" | "parameter";

export interface SymbolEntry {
  name: string;
  kind: SymbolKind;
  file: string;
  span: SourceSpan;
  type?: TypeRef;
  doc?: string;
  ownerClass?: string;
  isStatic?: boolean;
  params?: ParamDecl[];
  returnType?: TypeRef;
  mutable?: boolean;
  isVirtual?: boolean;
  virtualModule?: string;
}

export class SymbolTable {
  readonly classes = new Map<string, ClassDecl & { file: string; isVirtual?: boolean; virtualModule?: string }>();
  readonly enums = new Map<string, EnumDecl & { file: string; isVirtual?: boolean; virtualModule?: string }>();
  readonly functions = new Map<string, FunctionDecl & { file: string; isVirtual?: boolean; virtualModule?: string }>();
  readonly variables: Array<VariableDecl & { file: string }> = [];
  readonly byFile = new Map<string, SymbolEntry[]>();

  addParsedFile(parsed: ParsedFile, options?: { isVirtual?: boolean; virtualModule?: string }): void {
    const entries: SymbolEntry[] = [];
    const isVirtual = options?.isVirtual;
    const virtualModule = options?.virtualModule;

    for (const cls of parsed.classes) {
      this.classes.set(cls.name, { ...cls, file: parsed.path, isVirtual, virtualModule });
      entries.push({
        name: cls.name,
        kind: "class",
        file: parsed.path,
        span: cls.span,
        type: { name: cls.name, nullable: false },
        doc: cls.doc,
        isVirtual,
        virtualModule,
      });
      for (const f of cls.fields) {
        entries.push({
          name: f.name,
          kind: "field",
          file: parsed.path,
          span: f.span,
          type: f.type,
          doc: f.doc,
          ownerClass: cls.name,
          mutable: f.mutable,
          isVirtual,
          virtualModule,
        });
      }
      for (const m of cls.methods) {
        entries.push({
          name: m.name,
          kind: "method",
          file: parsed.path,
          span: m.span,
          type: m.returnType,
          returnType: m.returnType,
          params: m.params,
          isStatic: m.isStatic,
          doc: m.doc,
          ownerClass: cls.name,
          isVirtual,
          virtualModule,
        });
      }
    }

    for (const en of parsed.enums) {
      this.enums.set(en.name, { ...en, file: parsed.path, isVirtual, virtualModule });
      entries.push({
        name: en.name,
        kind: "enum",
        file: parsed.path,
        span: en.span,
        type: { name: en.name, nullable: false },
        doc: en.doc,
        isVirtual,
        virtualModule,
      });
      for (const member of en.entries) {
        entries.push({
          name: member.name,
          kind: "enumMember",
          file: parsed.path,
          span: member.span,
          type: { name: en.name, nullable: false },
          ownerClass: en.name,
          isVirtual,
          virtualModule,
        });
      }
    }

    for (const fn of parsed.functions) {
      this.functions.set(fn.name, { ...fn, file: parsed.path, isVirtual, virtualModule });
      entries.push({
        name: fn.name,
        kind: "function",
        file: parsed.path,
        span: fn.span,
        type: fn.returnType,
        returnType: fn.returnType,
        params: fn.params,
        doc: fn.doc,
        isVirtual,
        virtualModule,
      });
    }

    for (const v of parsed.variables) {
      this.variables.push({ ...v, file: parsed.path });
      entries.push({
        name: v.name,
        kind: "variable",
        file: parsed.path,
        span: v.span,
        type: v.type,
        mutable: v.mutable,
        isVirtual,
        virtualModule,
      });
    }

    this.byFile.set(parsed.path, entries);
  }

  getClassMembers(className: string): { fields: FieldDecl[]; methods: FunctionDecl[] } {
    const fields: FieldDecl[] = [];
    const methods: FunctionDecl[] = [];
    const seenFields = new Set<string>();
    const seenMethods = new Set<string>();
    const visited = new Set<string>();

    let curName: string | undefined = className;
    while (curName && !visited.has(curName)) {
      visited.add(curName);
      const cls = this.classes.get(curName);
      if (!cls) break;
      for (const f of cls.fields) {
        if (!seenFields.has(f.name)) {
          seenFields.add(f.name);
          fields.push(f);
        }
      }
      for (const m of cls.methods) {
        if (!seenMethods.has(m.name)) {
          seenMethods.add(m.name);
          methods.push(m);
        }
      }
      curName = cls.superClass;
    }

    return { fields, methods };
  }

  findSymbolByName(name: string): SymbolEntry | undefined {
    const cls = this.classes.get(name);
    if (cls) {
      return {
        name: cls.name,
        kind: "class",
        file: cls.file,
        span: cls.span,
        type: { name: cls.name, nullable: false },
        doc: cls.doc,
        isVirtual: cls.isVirtual,
        virtualModule: cls.virtualModule,
      };
    }
    const en = this.enums.get(name);
    if (en) {
      return {
        name: en.name,
        kind: "enum",
        file: en.file,
        span: en.span,
        type: { name: en.name, nullable: false },
        doc: en.doc,
        isVirtual: en.isVirtual,
        virtualModule: en.virtualModule,
      };
    }
    const fn = this.functions.get(name);
    if (fn) {
      return {
        name: fn.name,
        kind: "function",
        file: fn.file,
        span: fn.span,
        type: fn.returnType,
        returnType: fn.returnType,
        params: fn.params,
        doc: fn.doc,
        isVirtual: fn.isVirtual,
        virtualModule: fn.virtualModule,
      };
    }
    return undefined;
  }
}
