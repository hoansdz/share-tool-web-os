import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { basename, dirname, extension, HOME, normalizeFsPath } from "@/lib/path";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { encodeStoragePath } from "@/lib/storage-key";
import { createClient } from "@/utils/supabase/client";

export type FileCategory = "code" | "markdown" | "config" | "web" | "sql" | "text" | "asset" | "other";

export interface ClassifiedFileMeta {
  userId: string;
  path: string;
  folder: string;
  fileName: string;
  extension: string;
  category: FileCategory;
  sizeBytes: number;
  tags: string[];
  storageKey: string;
  updatedAt: number;
}

export interface AppTableRecord<T = Record<string, unknown>> {
  id: string;
  userId: string;
  appId: string;
  tableName: string;
  recordKey: string;
  category: string;
  tags: string[];
  content: T;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

interface TablesDB extends DBSchema {
  app_records: {
    key: string;
    value: AppTableRecord;
    indexes: {
      by_scope: [string, string, string];
    };
  };
  user_files_meta: {
    key: string;
    value: ClassifiedFileMeta;
    indexes: {
      by_user_category: [string, string];
    };
  };
}

let tablesDbPromise: Promise<IDBPDatabase<TablesDB>> | null = null;
const memoryRecords = new Map<string, AppTableRecord>();
const memoryFileMeta = new Map<string, ClassifiedFileMeta>();

function getTablesDb() {
  if (typeof indexedDB === "undefined") return null;
  if (!tablesDbPromise) {
    tablesDbPromise = openDB<TablesDB>("webos_tables", 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("app_records")) {
          const store = db.createObjectStore("app_records", { keyPath: "id" });
          store.createIndex("by_scope", ["userId", "appId", "tableName"]);
        }
        if (!db.objectStoreNames.contains("user_files_meta")) {
          const metaStore = db.createObjectStore("user_files_meta", { keyPath: "storageKey" });
          metaStore.createIndex("by_user_category", ["userId", "category"]);
        }
      },
    });
  }
  return tablesDbPromise;
}

const CODE_EXT = new Set(["atl", "al", "atls", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "c", "cpp", "h", "java", "kt", "sh", "ps1"]);
const CONFIG_EXT = new Set(["json", "yml", "yaml", "toml", "ini", "cfg", "conf", "env", "lock"]);
const WEB_EXT = new Set(["html", "htm", "css", "scss", "svg", "xml"]);
const ASSET_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "ico", "mp3", "mp4", "wav", "pdf", "zip"]);

export function classifyFileCategory(path: string): FileCategory {
  const ext = extension(path);
  if (!ext) return "text";
  if (CODE_EXT.has(ext)) return "code";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (CONFIG_EXT.has(ext)) return "config";
  if (WEB_EXT.has(ext)) return "web";
  if (ext === "sql") return "sql";
  if (ASSET_EXT.has(ext)) return "asset";
  if (ext === "txt" || ext === "log" || ext === "csv" || ext === "tsv") return "text";
  return "other";
}

function recordCompositeId(userId: string, appId: string, tableName: string, recordKey: string): string {
  return `${sanitizeUserScopeId(userId)}::${appId}::${tableName}::${recordKey}`;
}

/** Set when the database refuses the index table, so every save does not repeat a request that cannot succeed. */
let fileMetaDenied = false;

export async function indexClassifiedFileMeta(
  userId: string,
  virtualPath: string,
  sizeBytes: number,
  tags: string[] = [],
): Promise<ClassifiedFileMeta> {
  const scope = sanitizeUserScopeId(userId);
  const norm = normalizeFsPath(virtualPath);
  const rel = norm === HOME ? "" : norm.slice(HOME.length + 1);
  const storageKey = rel ? `${scope}/home/${encodeStoragePath(rel)}` : `${scope}/home`;
  const meta: ClassifiedFileMeta = {
    userId: scope,
    path: norm,
    folder: dirname(norm),
    fileName: basename(norm),
    extension: extension(norm),
    category: classifyFileCategory(norm),
    sizeBytes: Math.max(0, sizeBytes),
    tags: [...new Set(tags.filter(Boolean))],
    storageKey,
    updatedAt: Date.now(),
  };

  const db = await getTablesDb();
  if (!db) {
    memoryFileMeta.set(meta.storageKey, meta);
  } else {
    await db.put("user_files_meta", meta);
  }

  const supabase = fileMetaDenied ? null : createClient();
  if (supabase) {
    try {
      const { error } = await supabase.from("user_files_meta").upsert(
        {
          user_id: meta.userId,
          path: meta.path,
          folder: meta.folder,
          file_name: meta.fileName,
          extension: meta.extension,
          category: meta.category,
          size_bytes: meta.sizeBytes,
          tags: meta.tags,
          storage_key: meta.storageKey,
        },
        { onConflict: "user_id,path" },
      );
      if (error?.code === "42501") fileMetaDenied = true;
    } catch {
      /* remote table sync stays best-effort alongside local classification index */
    }
  }

  return meta;
}

export async function listClassifiedFiles(
  userId: string,
  category?: FileCategory,
): Promise<ClassifiedFileMeta[]> {
  const scope = sanitizeUserScopeId(userId);
  const db = await getTablesDb();
  let items: ClassifiedFileMeta[];
  if (!db) {
    items = [...memoryFileMeta.values()].filter((item) => item.userId === scope);
  } else if (category) {
    items = await db.getAllFromIndex("user_files_meta", "by_user_category", [scope, category]);
  } else {
    items = (await db.getAll("user_files_meta")).filter((item) => item.userId === scope);
  }
  return items
    .filter((item) => !category || item.category === category)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

// Skip cloud requests for guest, mock and stale scopes. Supabase RLS remains
// authoritative. A local record is still usable if session refresh fails.
export async function appRecordsClient(scope: string) {
  try {
    const client = createClient();
    if (!client) return null;
    const { data, error } = await client.auth.getSession();
    return !error && data.session?.user.id === scope ? client : null;
  } catch {
    return null;
  }
}

export async function upsertAppRecord<T = Record<string, unknown>>(input: {
  userId: string;
  appId: string;
  tableName: string;
  recordKey: string;
  category?: string;
  tags?: string[];
  content: T;
  sortOrder?: number;
}): Promise<AppTableRecord<T>> {
  const scope = sanitizeUserScopeId(input.userId);
  const id = recordCompositeId(scope, input.appId, input.tableName, input.recordKey);
  const now = Date.now();
  const db = await getTablesDb();
  const existing = db ? await db.get("app_records", id) : memoryRecords.get(id);

  const record: AppTableRecord<T> = {
    id,
    userId: scope,
    appId: input.appId,
    tableName: input.tableName,
    recordKey: input.recordKey,
    category: input.category?.trim() || "general",
    tags: [...new Set((input.tags ?? []).filter(Boolean))],
    content: input.content,
    sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (!db) {
    memoryRecords.set(id, record as AppTableRecord);
  } else {
    await db.put("app_records", record as AppTableRecord);
  }

  const supabase = await appRecordsClient(scope);
  if (supabase) {
    try {
      await supabase.from("app_records").upsert(
        {
          user_id: record.userId,
          app_id: record.appId,
          table_name: record.tableName,
          record_key: record.recordKey,
          category: record.category,
          tags: record.tags,
          content: record.content,
          sort_order: record.sortOrder,
        },
        { onConflict: "user_id,app_id,table_name,record_key" },
      );
    } catch {
      /* fallback safely to local classified storage */
    }
  }

  return record;
}

export async function queryAppRecords<T = Record<string, unknown>>(input: {
  userId: string;
  appId: string;
  tableName: string;
  category?: string;
  tag?: string;
}): Promise<Array<AppTableRecord<T>>> {
  const scope = sanitizeUserScopeId(input.userId);
  const db = await getTablesDb();
  const rows = db
    ? await db.getAllFromIndex("app_records", "by_scope", [scope, input.appId, input.tableName])
    : [...memoryRecords.values()].filter(
        (row) => row.userId === scope && row.appId === input.appId && row.tableName === input.tableName,
      );

  return (rows as Array<AppTableRecord<T>>)
    .filter((row) => (!input.category || row.category === input.category) && (!input.tag || row.tags.includes(input.tag)))
    .sort((a, b) => a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt);
}

/** Resolves to `true` only when the cloud copy is confirmed gone. */
export async function deleteAppRecord(input: {
  userId: string;
  appId: string;
  tableName: string;
  recordKey: string;
}): Promise<boolean> {
  const scope = sanitizeUserScopeId(input.userId);
  const id = recordCompositeId(scope, input.appId, input.tableName, input.recordKey);
  const db = await getTablesDb();
  if (!db) {
    memoryRecords.delete(id);
  } else {
    await db.delete("app_records", id);
  }

  const supabase = await appRecordsClient(scope);
  if (supabase) {
    try {
      const { error } = await supabase
        .from("app_records")
        .delete()
        .match({ user_id: scope, app_id: input.appId, table_name: input.tableName, record_key: input.recordKey });
      return !error;
    } catch {
      /* local deletion already succeeded */
    }
  }
  return false;
}
