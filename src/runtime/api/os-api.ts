import {
  detectLanguage,
  formatCode,
  minifyJson,
  tokenizeLine,
  type CodeLanguage,
  type CodeToken,
} from "../../lib/code-formatter";
import type { VirtualDirEntry } from "../contracts/fs";
import type { HostAPI, TaskActionType } from "../contracts/host-api";
import { asNumber, asString, intParam, stringParam, type NativeSpec } from "./native-spec";

export interface OsTableRecord<T = unknown> {
  key: string;
  category: string;
  tags: string[];
  data: T;
  updatedAt: number;
}

export interface OsTextStats {
  lines: number;
  words: number;
  chars: number;
  bytes: number;
}

export interface OsGrepHit {
  path: string;
  line: number;
  text: string;
}

export interface AppRuntimeInfo {
  id: string;
  name: string;
  version: string;
  engine: string;
  instanceId: string;
  dataDir?: string;
}

export interface OsEventSnapshot {
  hasEvent: boolean;
  type: string;
  nodeId: string;
  value: string;
}

export interface OsDbRecord<T = unknown> {
  id: string;
  value: T;
  createdAt: number;
  updatedAt: number;
}

export const MAX_DB_RECORDS = 2_000;
export const MAX_DB_VALUE_BYTES = 32 * 1024;
export const MAX_DB_FILTER_BYTES = 8 * 1024;
const DB_COLLECTION_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DB_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const AUTOLANG_SDK_VERSION = 2;

export interface OsSearchPage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  truncated: boolean;
  skipped: number;
}

export interface OsHighlightRangeResult {
  language: CodeLanguage;
  lines: Array<{ line: number; tokens: CodeToken[] }>;
  startLine: number;
  totalLines: number;
  truncated: boolean;
}

/**
 * The capability API, written once in TypeScript. `createOsApi()` is the
 * object injected into JS apps (`globalThis.os`); the `OS_CAPABILITY_SPECS`
 * table binds the core functions to Autolang `@native` declarations.
 *
 * Everything is a thin, typed view over `HostAPI`, which already enforces
 * permissions, path sandboxing, state limits and UI limits inside the worker.
 */
export interface OsApi {
  notify(message: string, level?: string): void;
  log(line: string): void;
  app: {
    info(): AppRuntimeInfo;
    launchFile(): string;
    open(appId: string, filePath?: string): void;
    openWith(filePath: string, appId?: string): void;
  };
  window: {
    setTitle(title: string, windowId?: string): void;
    setDirty(dirty: boolean): void;
    create(windowId: string, title?: string, kind?: string, width?: number, height?: number, alwaysOnTop?: boolean): boolean;
    show(windowId: string): void;
    hide(windowId: string): void;
    close(windowId: string): void;
    focus(windowId: string): void;
    render(windowId: string, schemaJson: string): void;
    getCurrent(): string;
    getAll(): string[];
    setSize(windowId: string, width: number, height: number): void;
    minimize(windowId: string): void;
    maximize(windowId: string): void;
    restore(windowId: string): void;
    setAlwaysOnTop(windowId: string, alwaysOnTop: boolean): void;
  };
  dialog: {
    openFile(requestId?: string, startDir?: string, title?: string): void;
    saveFile(requestId?: string, initialPath?: string, startDir?: string, title?: string): void;
    selectFolder(requestId?: string, startDir?: string, title?: string): void;
    confirm(
      requestId: string,
      title: string,
      message: string,
      confirmLabel?: string,
      cancelLabel?: string,
      danger?: boolean,
    ): void;
    responded(requestId: string): boolean;
    result(requestId: string): string;
    confirmed(requestId: string): boolean;
  };
  search: {
    findInFiles(query: string, dir?: string, caseSensitive?: boolean): OsGrepHit[];
    findFiles(query: string, dir?: string): VirtualDirEntry[];
    findPaged(query: string, dir?: string, offset?: number, limit?: number): OsSearchPage<VirtualDirEntry>;
    grepPaged(query: string, dir?: string, caseSensitive?: boolean, offset?: number, limit?: number): OsSearchPage<OsGrepHit>;
  };
  editor: {
    format(text: string, language?: string): string;
    highlight(
      text: string,
      language?: string,
    ): { language: CodeLanguage; lines: Array<{ line: number; tokens: CodeToken[] }> };
    highlightRange(
      text: string,
      language?: string,
      startLine?: number,
      maxLines?: number,
    ): OsHighlightRangeResult;
    detect(pathOrLang: string): CodeLanguage;
  };
  auth: {
    userId(): string;
    can(key: string): boolean;
  };
  time: {
    now(): number;
    iso(): string;
    local(): string;
    addMinutes(base: string, minutes: number): string;
    addMinutesOrNull(base: string, minutes: number): string | null;
    diffMinutes(target: string): number;
    diffMinutesOrNull(target: string): number | null;
    addDays(base: string, days: number): string;
    addDaysOrNull(base: string, days: number): string | null;
    diffDays(target: string): number;
    diffDaysOrNull(target: string): number | null;
    timezone(): string;
    format(ms: number, pattern?: string): string;
    isValid(dateStr: string): boolean;
  };
  schedule: {
    set(id: string, title: string, atTime: string, repeatMinutes?: number, message?: string): boolean;
    enqueue(
      id: string,
      title: string,
      atTime: string,
      repeatMinutes?: number,
      message?: string,
      actionType?: TaskActionType,
      targetUrl?: string,
      payloadJson?: string,
    ): boolean;
    cancel(id: string): void;
    runNow(id: string): boolean;
    get(id: string): Record<string, unknown> | null;
    listJson(): string;
  };
  ui: {
    render(schemaJson: string): void;
    toast(message: string, level?: string, durationMs?: number): void;
    hasEvent(): number;
    eventType(): string;
    eventNode(): string;
    eventValue(): string;
    event(): OsEventSnapshot;
    clicked(id: string): boolean;
    changed(id: string): boolean;
    rightClicked(id: string): boolean;
    resized(): boolean;
    viewport(): { width: number; height: number } | null;
    value(): string;
  };
  state: {
    get(key: string): string;
    set(key: string, value: string): void;
    getOrNull(key: string): string | null;
    has(key: string): boolean;
    keys(): string[];
    getJson<T = unknown>(key: string, fallback: T): T;
    setJson(key: string, value: unknown): void;
    remove(key: string): void;
    clear(): void;
  };
  data: {
    exists(path: string): number;
    list(dir?: string): string;
    listEntries(dir?: string): VirtualDirEntry[];
    remove(path: string): number;
    readText(path: string): string;
    writeText(path: string, data: string): void;
    readJson<T = unknown>(path: string, fallback: T): T;
    writeJson(path: string, value: unknown, pretty?: boolean): void;
    mkdir(path: string): number;
    stat(path: string): string;
    statEntry(path: string): Record<string, unknown> | null;
    clear(): void;
    usage(): number;
  };
  fs: {
    open(path: string, mode: string): number;
    read(fd: number): string;
    write(fd: number, data: string): void;
    flush(fd: number): void;
    close(fd: number): void;
    exists(path: string): number;
    list(dir: string): string;
    listEntries(dir?: string): VirtualDirEntry[];
    remove(path: string): number;
    readText(path: string): string;
    writeText(path: string, data: string): void;
    appendText(path: string, data: string): void;
    writeAtomic(path: string, data: string): { ok: boolean; path: string; bytes: number; error?: string };
    readJson<T = unknown>(path: string, fallback: T): T;
    writeJson(path: string, value: unknown, pretty?: boolean): void;
    mkdir(path: string): number;
    stat(path: string): string;
    statEntry(path: string): Record<string, unknown> | null;
    copy(src: string, dest: string): void;
    move(src: string, dest: string): void;
    rename(src: string, dest: string): void;
    walk(dir?: string, maxDepth?: number): VirtualDirEntry[];
    find(dir?: string, query?: string): VirtualDirEntry[];
    grep(dir: string, query: string, caseSensitive?: boolean): OsGrepHit[];
  };
  format: {
    code(text: string, langOrPath?: string): string;
    json(text: string, pretty?: boolean): string;
    minifyJson(text: string): string;
    detect(pathOrLang: string): CodeLanguage;
    currency(amount: number, code?: string): string;
    number(value: number, decimals?: number): string;
    fileSize(bytes: number): string;
    percent(value: number, decimals?: number): string;
  };
  path: {
    join(...parts: string[]): string;
    dirname(path: string): string;
    basename(path: string): string;
    ext(path: string): string;
    normalize(path: string): string;
    relative(from: string, to: string): string;
    withoutExtension(path: string): string;
    changeExtension(path: string, newExt: string): string;
    equals(a: string, b: string): boolean;
  };
  text: {
    stats(text: string): OsTextStats;
    countCharacters(text: string): number;
    truncate(text: string, maxChars: number, suffix?: string): string;
    findAll(text: string, query: string, matchCase?: boolean): Array<{ index: number; line: number; column: number }>;
    replaceAll(text: string, search: string, replacement: string, matchCase?: boolean): { text: string; count: number };
    lines(text: string): string[];
  };
  clipboard: {
    get(): string;
    set(text: string): void;
    clear(): void;
    hasText(): boolean;
  };
  table: {
    list<T = unknown>(name: string, filter?: { category?: string; tag?: string }): Array<OsTableRecord<T>>;
    upsert<T = unknown>(name: string, entry: { key: string; category?: string; tags?: string[]; data: T }): OsTableRecord<T>;
    remove(name: string, key: string): boolean;
    categories(name: string): string[];
  };
  db: {
    put<T = unknown>(collection: string, id: string, value: T): OsDbRecord<T>;
    get<T = unknown>(collection: string, id: string): OsDbRecord<T> | null;
    exists(collection: string, id: string): boolean;
    update<T = unknown>(collection: string, id: string, patch: Record<string, unknown>): OsDbRecord<T> | null;
    remove(collection: string, id: string): boolean;
    list<T = unknown>(
      collection: string,
      filter?: Record<string, unknown> | string,
    ): Array<OsDbRecord<T>>;
    query<T = unknown>(collection: string, options?: OsDbQueryOptions): OsDbQueryResult<T>;
    count(collection: string): number;
    clear(collection: string): number;
  };
  net: {
    fetch(requestJson: string): string;
    get(url: string, headers?: Record<string, string>): Record<string, unknown>;
    post(url: string, body?: unknown, headers?: Record<string, string>): Record<string, unknown>;
    put(url: string, body?: unknown, headers?: Record<string, string>): Record<string, unknown>;
    patch(url: string, body?: unknown, headers?: Record<string, string>): Record<string, unknown>;
    del(url: string, headers?: Record<string, string>): Record<string, unknown>;
    request(
      method: string,
      url: string,
      body?: unknown,
      headers?: Record<string, string>,
    ): Record<string, unknown>;
  };
  env: {
    profile(): string;
    info(): Record<string, unknown>;
    sdkVersion(): number;
    locale(): string;
    timezone(): string;
    hasCapability(name: string): boolean;
  };
  json: {
    escape(value: string): string;
    parse<T = unknown>(raw: string, fallback: T): T;
    stringify(value: unknown, pretty?: boolean): string;
  };
}

/* --------------------------- app DB (JSON collections) --------------------------- */

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function validateDbCollection(collection: string): string {
  const raw = asString(collection);
  if (!DB_COLLECTION_RE.test(raw)) {
    throw new Error(`Tên bộ sưu tập không hợp lệ: ${raw.slice(0, 80)}`);
  }
  return raw;
}

export function validateDbId(id: string): string {
  const raw = asString(id);
  if (!DB_ID_RE.test(raw)) {
    throw new Error(`Mã bản ghi không hợp lệ: ${raw.slice(0, 160)}`);
  }
  return raw;
}

function dbDataPath(collection: string): string {
  return `db/${validateDbCollection(collection)}.json`;
}

function isDbRecord(value: unknown): value is OsDbRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.createdAt === "number" &&
    typeof record.updatedAt === "number" &&
    Object.prototype.hasOwnProperty.call(record, "value")
  );
}

interface CachedDbCollection {
  raw: string;
  /** The file held something that `records` leaves out: unreadable JSON or foreign entries. */
  damaged: boolean;
  records: OsDbRecord[];
  byId: Map<string, OsDbRecord>;
}

const dbCollectionCache = new WeakMap<HostAPI, Map<string, CachedDbCollection>>();

function getDbCacheMap(host: HostAPI): Map<string, CachedDbCollection> {
  let map = dbCollectionCache.get(host);
  if (!map) {
    map = new Map();
    dbCollectionCache.set(host, map);
  }
  return map;
}

function getDbSnapshot(host: HostAPI, collection: string): { records: OsDbRecord[]; byId: Map<string, OsDbRecord> } {
  const path = dbDataPath(collection);
  if (dataExists(host, path) !== 1) {
    dbCollectionCache.get(host)?.delete(collection);
    return { records: [], byId: new Map() };
  }
  const raw = dataReadText(host, path);
  const map = getDbCacheMap(host);
  const cached = map.get(collection);
  if (cached && cached.raw === raw) {
    return { records: cached.records, byId: cached.byId };
  }
  const parsed = safeJsonParse<unknown>(raw, null);
  const records = Array.isArray(parsed) ? parsed.filter(isDbRecord).slice(0, MAX_DB_RECORDS) : [];
  const damaged = raw.trim() !== "" && (!Array.isArray(parsed) || parsed.length !== records.length);
  const byId = new Map<string, OsDbRecord>();
  for (const record of records) {
    byId.set(record.id, record);
  }
  map.set(collection, { raw, damaged, records, byId });
  return { records, byId };
}

function readDbRecords(host: HostAPI, collection: string): OsDbRecord[] {
  return [...getDbSnapshot(host, collection).records];
}

function writeDbRecords(host: HostAPI, collection: string, records: OsDbRecord[]): void {
  const raw = JSON.stringify(records);
  const path = dbDataPath(collection);
  const previous = getDbCacheMap(host).get(collection);
  // Saving replaces the file, so what could not be read is copied first. If the copy fails, nothing is saved.
  if (previous?.damaged) dataWriteText(host, `${path}.unreadable`, previous.raw);
  dataWriteText(host, path, raw);
  const byId = new Map<string, OsDbRecord>();
  for (const record of records) {
    byId.set(record.id, record);
  }
  getDbCacheMap(host).set(collection, { raw, damaged: false, records: [...records], byId });
}

function serializeDbValue(value: unknown): unknown {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new Error("Giá trị không thể chuyển thành JSON.");
  }
  if (serialized === undefined) {
    throw new Error("Giá trị không thể chuyển thành JSON.");
  }
  if (utf8Bytes(serialized) > MAX_DB_VALUE_BYTES) {
    throw new Error(`Giá trị vượt quá giới hạn ${MAX_DB_VALUE_BYTES / 1024} KB.`);
  }
  return JSON.parse(serialized) as unknown;
}

export function dbPut<T = unknown>(
  host: HostAPI,
  collection: string,
  id: string,
  value: T,
): OsDbRecord<T> {
  const cleanCollection = validateDbCollection(collection);
  const cleanId = validateDbId(id);
  const cleanValue = serializeDbValue(value) as T;
  const records = readDbRecords(host, cleanCollection);
  const now = Date.now();
  const index = records.findIndex((record) => record.id === cleanId);
  let next: OsDbRecord<T>;
  if (index >= 0) {
    const existing = records[index];
    next = {
      id: cleanId,
      value: cleanValue,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    records[index] = next;
  } else {
    if (records.length >= MAX_DB_RECORDS) {
      throw new Error(`Bộ sưu tập đã đầy (tối đa ${MAX_DB_RECORDS} bản ghi).`);
    }
    next = {
      id: cleanId,
      value: cleanValue,
      createdAt: now,
      updatedAt: now,
    };
    records.push(next);
  }
  writeDbRecords(host, cleanCollection, records);
  return next;
}

export function dbGet<T = unknown>(
  host: HostAPI,
  collection: string,
  id: string,
): OsDbRecord<T> | null {
  const cleanCollection = validateDbCollection(collection);
  const cleanId = validateDbId(id);
  const record = getDbSnapshot(host, cleanCollection).byId.get(cleanId);
  return (record as OsDbRecord<T> | undefined) ?? null;
}

export function dbRemove(host: HostAPI, collection: string, id: string): boolean {
  const cleanCollection = validateDbCollection(collection);
  const cleanId = validateDbId(id);
  const records = readDbRecords(host, cleanCollection);
  const next = records.filter((record) => record.id !== cleanId);
  if (next.length === records.length) return false;
  writeDbRecords(host, cleanCollection, next);
  return true;
}

function parseDbFilter(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  let filterJson: string;
  if (typeof raw === "string") {
    filterJson = raw.trim();
    if (!filterJson) return {};
  } else if (typeof raw === "object" && !Array.isArray(raw)) {
    try {
      filterJson = JSON.stringify(raw);
    } catch {
      throw new Error("Bộ lọc không hợp lệ.");
    }
  } else {
    throw new Error("Bộ lọc phải là đối tượng JSON.");
  }
  if (utf8Bytes(filterJson) > MAX_DB_FILTER_BYTES) {
    throw new Error(`Bộ lọc vượt quá giới hạn ${MAX_DB_FILTER_BYTES / 1024} KB.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(filterJson);
  } catch {
    throw new Error("Bộ lọc không phải JSON hợp lệ.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Bộ lọc phải là đối tượng JSON.");
  }
  return parsed as Record<string, unknown>;
}

function resolveDotPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }
    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function dbFilterValue(record: OsDbRecord, key: string): unknown {
  const first = key.split(".")[0];
  if (first === "id" || first === "value" || first === "createdAt" || first === "updatedAt") {
    return resolveDotPath(record, key);
  }
  const inValue = resolveDotPath(record.value, key);
  if (inValue !== undefined) return inValue;
  return undefined;
}

function dbValuesEqual(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (actual === null || expected === null) return false;
  if (typeof actual !== "object" || typeof expected !== "object") return false;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
    return actual.every((item, index) => dbValuesEqual(item, expected[index]));
  }
  const actualRecord = actual as Record<string, unknown>;
  const expectedRecord = expected as Record<string, unknown>;
  const actualKeys = Object.keys(actualRecord);
  const expectedKeys = Object.keys(expectedRecord);
  if (actualKeys.length !== expectedKeys.length) return false;
  return expectedKeys.every(
    (key) => Object.prototype.hasOwnProperty.call(actualRecord, key) && dbValuesEqual(actualRecord[key], expectedRecord[key]),
  );
}

export function dbMatchesFilter(record: OsDbRecord, filter: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = dbFilterValue(record, key);
    if (Array.isArray(expected)) {
      // Expected array means "actual equals this array", not "one of"; values
      // are compared structurally so nested JSON also works.
      if (!dbValuesEqual(actual, expected)) return false;
    } else if (!dbValuesEqual(actual, expected)) {
      return false;
    }
  }
  return true;
}

/** Numbers before text; records without the field stay last in both directions. */
function compareDbValues(a: unknown, b: unknown, dir: 1 | -1): number {
  const rank = (value: unknown) =>
    typeof value === "number" || typeof value === "boolean" ? 0 : typeof value === "string" ? 1 : 2;
  const rankA = rank(a);
  const rankB = rank(b);
  if (rankA === 2 || rankB === 2) return rankA - rankB;
  if (rankA !== rankB) return (rankA - rankB) * dir;
  if (rankA === 0) return (Number(a) - Number(b)) * dir;
  return (a as string).localeCompare(b as string) * dir;
}

export interface OsDbQueryOptions {
  filter?: Record<string, unknown> | string;
  offset?: number;
  limit?: number;
  /** `id`, `createdAt`, `updatedAt`, or a field of the stored value such as `title` or `author.name`. */
  sortBy?: string;
  sortDir?: "asc" | "desc";
}

export interface OsDbQueryResult<T = unknown> {
  items: Array<OsDbRecord<T>>;
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

export function dbList<T = unknown>(
  host: HostAPI,
  collection: string,
  filter?: Record<string, unknown> | string,
): Array<OsDbRecord<T>> {
  const cleanCollection = validateDbCollection(collection);
  const parsedFilter = parseDbFilter(filter);
  const { records } = getDbSnapshot(host, cleanCollection);
  const hasFilter = Object.keys(parsedFilter).length > 0;
  const filtered = hasFilter ? records.filter((record) => dbMatchesFilter(record, parsedFilter)) : [...records];
  return filtered as Array<OsDbRecord<T>>;
}

export function dbQuery<T = unknown>(
  host: HostAPI,
  collection: string,
  options: OsDbQueryOptions = {},
): OsDbQueryResult<T> {
  const items = dbList<T>(host, collection, options.filter);
  const total = items.length;
  const sortBy = options.sortBy;
  if (sortBy) {
    const dir = options.sortDir === "desc" ? -1 : 1;
    items.sort((a, b) => compareDbValues(dbFilterValue(a, sortBy), dbFilterValue(b, sortBy), dir));
  }
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));
  const rawLimit = options.limit ?? total;
  const limit = Math.max(0, Math.min(MAX_DB_RECORDS, Math.trunc(rawLimit)));
  const page = items.slice(offset, offset + limit);
  return {
    items: page,
    total,
    offset,
    limit,
    hasMore: offset + page.length < total,
  };
}

export function dbCount(host: HostAPI, collection: string): number {
  return getDbSnapshot(host, validateDbCollection(collection)).records.length;
}

export function dbClear(host: HostAPI, collection: string): number {
  const cleanCollection = validateDbCollection(collection);
  const records = readDbRecords(host, cleanCollection);
  if (records.length > 0) writeDbRecords(host, cleanCollection, []);
  else if (dataExists(host, dbDataPath(cleanCollection)) === 1) {
    writeDbRecords(host, cleanCollection, []);
  }
  return records.length;
}

function parseNativeDbValue(valueJson: string): unknown {
  const raw = asString(valueJson);
  if (utf8Bytes(raw) > MAX_DB_VALUE_BYTES) {
    throw new Error(`Giá trị vượt quá giới hạn ${MAX_DB_VALUE_BYTES / 1024} KB.`);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === undefined) throw new Error("empty");
    return parsed;
  } catch {
    throw new Error("Giá trị phải là JSON hợp lệ.");
  }
}

/* --------------------------- implementations --------------------------- */

export function notify(host: HostAPI, message: string, level: string): void {
  host.notify(message, level);
}

export function log(host: HostAPI, line: string): void {
  host.log(line);
}

export function render(host: HostAPI, schemaJson: string): void {
  host.ui.render(schemaJson);
}

export function uiToast(host: HostAPI, message: string, level = "info", durationMs = 0): void {
  host.ui.toast?.(message, level, durationMs);
}

export function authUserId(host: HostAPI): string {
  return host.auth?.userId() ?? "";
}

export function authCan(host: HostAPI, key: string): boolean {
  return host.auth?.can(key) === true;
}

export function stateGet(host: HostAPI, key: string): string {
  return host.state.get(key);
}

export function stateSet(host: HostAPI, key: string, value: string): void {
  host.state.set(key, value);
}

export function stateRemove(host: HostAPI, key: string): void {
  host.state.remove(key);
}

export function stateClear(host: HostAPI): void {
  host.state.clear();
}

export function appLaunchFile(host: HostAPI): string {
  return host.app.launchFile();
}

export function appOpen(host: HostAPI, appId: string, filePath = ""): void {
  if (!host.app.open) throw new Error("Môi trường hiện tại không hỗ trợ mở ứng dụng.");
  host.app.open(appId, filePath);
}

export function appOpenWith(host: HostAPI, filePath: string, appId = ""): void {
  if (!host.app.openWith) throw new Error("Môi trường hiện tại không hỗ trợ mở tệp bằng ứng dụng khác.");
  host.app.openWith(filePath, appId);
}

export function highlightCode(
  text: string,
  langOrPath = "auto",
): { language: CodeLanguage; lines: Array<{ line: number; tokens: CodeToken[] }> } {
  const result = highlightCodeRange(text, langOrPath, 1, 500);
  return { language: result.language, lines: result.lines };
}

export function highlightCodeRange(
  text: string,
  langOrPath = "auto",
  startLine = 1,
  maxLines = 500,
): OsHighlightRangeResult {
  const raw = asString(text);
  const capped = raw.slice(0, 100 * 1024);
  const language = detectLanguage(asString(langOrPath) || "auto");
  const allLines = capped.replace(/\r\n?/g, "\n").split("\n");
  const totalLines = allLines.length;
  const startIdx = Math.max(0, Math.min(totalLines, Math.trunc(startLine) - 1));
  const limit = Math.max(1, Math.min(500, Math.trunc(maxLines) || 500));
  const slice = allLines.slice(startIdx, startIdx + limit);
  const truncated = raw.length > capped.length || startIdx + slice.length < totalLines;
  return {
    language,
    startLine: startIdx + 1,
    totalLines,
    truncated,
    lines: slice.map((lineText, idx) => ({
      line: startIdx + idx + 1,
      tokens: tokenizeLine(lineText, language),
    })),
  };
}

export function dataExists(host: HostAPI, path: string): number {
  return host.data.exists(path);
}

export function dataList(host: HostAPI, dir: string): string {
  return host.data.list(dir);
}

export function dataRemove(host: HostAPI, path: string): number {
  return host.data.remove(path);
}

export function dataReadText(host: HostAPI, path: string): string {
  return host.data.readText(path);
}

export function dataWriteText(host: HostAPI, path: string, data: string): void {
  host.data.writeText(path, data);
}

export function dataMkdir(host: HostAPI, path: string): number {
  return host.data.mkdir(path);
}

export function dataStat(host: HostAPI, path: string): string {
  return host.data.stat(path);
}

export function fsOpen(host: HostAPI, path: string, mode: string): number {
  return host.fs.open(path, mode);
}

export function fsRead(host: HostAPI, fd: number): string {
  return host.fs.read(fd);
}

export function fsWrite(host: HostAPI, fd: number, data: string): void {
  host.fs.write(fd, data);
}

export function fsFlush(host: HostAPI, fd: number): void {
  host.fs.flush(fd);
}

export function fsClose(host: HostAPI, fd: number): void {
  host.fs.close(fd);
}

export function fsExists(host: HostAPI, path: string): number {
  return host.fs.exists(path);
}

export function fsList(host: HostAPI, dir: string): string {
  return host.fs.list(dir);
}

export function fsRemove(host: HostAPI, path: string): number {
  return host.fs.remove(path);
}

export function fsReadText(host: HostAPI, path: string): string {
  return host.fs.readText(path);
}

export function fsWriteText(host: HostAPI, path: string, data: string): void {
  host.fs.writeText(path, data);
}

export function fsMkdir(host: HostAPI, path: string): number {
  return host.fs.mkdir(path);
}

export function fsStat(host: HostAPI, path: string): string {
  return host.fs.stat(path);
}

export function jsonEscape(host: HostAPI, value: string): string {
  return host.json.escape(value);
}

export function netFetch(host: HostAPI, requestJson: string): string {
  return host.net.fetchJson(requestJson);
}

export function envProfile(host: HostAPI): string {
  return host.env.profileJson();
}

function sendNetRequest(
  host: HostAPI,
  method: string,
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { method, url };
  if (body !== undefined) payload.body = typeof body === "string" ? body : JSON.stringify(body);
  if (headers) payload.headers = headers;
  return safeJsonParse<Record<string, unknown>>(netFetch(host, JSON.stringify(payload)), { ok: false, status: 0 });
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_APP_INFO: AppRuntimeInfo = {
  id: "app",
  name: "WebOS App",
  version: "1.0.0",
  engine: "quickjs",
  instanceId: "default",
};

/** App-facing API object, grouped like the OS namespaces. */
export function createOsApi(host: HostAPI, appInfo: AppRuntimeInfo = DEFAULT_APP_INFO): OsApi {
  return {
    notify: (message, level = "info") => notify(host, message, level),
    log: (line) => log(host, line),
    app: {
      info: () => ({ ...appInfo, dataDir: appInfo.dataDir ?? `appdata/${appInfo.id}` }),
      launchFile: () => appLaunchFile(host),
      open: (appId, filePath = "") => appOpen(host, asString(appId), asString(filePath)),
      openWith: (filePath, appId = "") => appOpenWith(host, asString(filePath), asString(appId)),
    },
    window: {
      setTitle: (title, windowId = "") => host.window?.setTitle(asString(title), asString(windowId)),
      setDirty: (dirty) => host.window?.setDirty(Boolean(dirty)),
      create: (windowId, title = "", kind = "secondary", width = 520, height = 420, alwaysOnTop = false) =>
        host.window?.create?.(
          asString(windowId),
          asString(title),
          asString(kind) || "secondary",
          asNumber(width) || 520,
          asNumber(height) || 420,
          Boolean(alwaysOnTop),
        ) ?? false,
      show: (windowId) => host.window?.show?.(asString(windowId)),
      hide: (windowId) => host.window?.hide?.(asString(windowId)),
      close: (windowId) => host.window?.close?.(asString(windowId)),
      focus: (windowId) => host.window?.focus?.(asString(windowId)),
      render: (windowId, schemaJson) => host.window?.render?.(asString(windowId), asString(schemaJson)),
      getCurrent: () => host.window?.getCurrent?.() ?? "main",
      getAll: () => host.window?.getAll?.() ?? ["main"],
      setSize: (windowId, width, height) => host.window?.setSize?.(asString(windowId), asNumber(width), asNumber(height)),
      minimize: (windowId) => host.window?.minimize?.(asString(windowId)),
      maximize: (windowId) => host.window?.maximize?.(asString(windowId)),
      restore: (windowId) => host.window?.restore?.(asString(windowId)),
      setAlwaysOnTop: (windowId, alwaysOnTop) => host.window?.setAlwaysOnTop?.(asString(windowId), Boolean(alwaysOnTop)),
    },
    dialog: {
      openFile: (requestId = "dialog.open", startDir = "", title = "") => {
        if (!host.dialog) throw new Error("Môi trường hiện tại không hỗ trợ hộp thoại hệ thống.");
        host.dialog.open({
          requestId: asString(requestId) || "dialog.open",
          mode: "openFile",
          ...(asString(startDir) ? { startDir: asString(startDir) } : {}),
          ...(asString(title) ? { title: asString(title) } : {}),
        });
      },
      saveFile: (requestId = "dialog.save", initialPath = "", startDir = "", title = "") => {
        if (!host.dialog) throw new Error("Môi trường hiện tại không hỗ trợ hộp thoại hệ thống.");
        host.dialog.open({
          requestId: asString(requestId) || "dialog.save",
          mode: "saveFile",
          ...(asString(initialPath) ? { initialPath: asString(initialPath) } : {}),
          ...(asString(startDir) ? { startDir: asString(startDir) } : {}),
          ...(asString(title) ? { title: asString(title) } : {}),
        });
      },
      selectFolder: (requestId = "dialog.folder", startDir = "", title = "") => {
        if (!host.dialog) throw new Error("Môi trường hiện tại không hỗ trợ hộp thoại hệ thống.");
        host.dialog.open({
          requestId: asString(requestId) || "dialog.folder",
          mode: "selectFolder",
          ...(asString(startDir) ? { startDir: asString(startDir) } : {}),
          ...(asString(title) ? { title: asString(title) } : {}),
        });
      },
      confirm: (
        requestId,
        title,
        message,
        confirmLabel = "Xác nhận",
        cancelLabel = "Hủy",
        danger = false,
      ) => {
        if (!host.dialog) throw new Error("Môi trường hiện tại không hỗ trợ hộp thoại hệ thống.");
        host.dialog.open({
          requestId: asString(requestId) || "dialog.confirm",
          mode: "confirm",
          title: asString(title),
          message: asString(message),
          confirmLabel: asString(confirmLabel) || "Xác nhận",
          cancelLabel: asString(cancelLabel) || "Hủy",
          danger: Boolean(danger),
        });
      },
      responded: (requestId) => host.ui.eventType() === "change" && host.ui.eventNode() === asString(requestId),
      result: (requestId) =>
        host.ui.eventType() === "change" && host.ui.eventNode() === asString(requestId) ? host.ui.eventValue() : "",
      confirmed: (requestId) =>
        host.ui.eventType() === "change" &&
        host.ui.eventNode() === asString(requestId) &&
        host.ui.eventValue() === "1",
    },
    search: {
      findInFiles: (query, dir = "", caseSensitive = false) =>
        grepVirtualTree(host, asString(dir), asString(query), Boolean(caseSensitive)),
      findFiles: (query, dir = "") => {
        const needle = asString(query).trim().toLowerCase();
        const all = walkVirtualTree(host, asString(dir), 4);
        return needle ? all.filter((entry) => entry.path.toLowerCase().includes(needle)) : all;
      },
      findPaged: (query, dir = "", offset = 0, limit = 50) => {
        const needle = asString(query).trim().toLowerCase();
        const walked = walkVirtualTreeWithMeta(host, asString(dir), 4);
        const filtered = needle
          ? walked.entries.filter((entry) => entry.path.toLowerCase().includes(needle))
          : walked.entries;
        const safeOffset = Math.max(0, Math.trunc(offset));
        const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
        const items = filtered.slice(safeOffset, safeOffset + safeLimit);
        return {
          items,
          total: filtered.length,
          offset: safeOffset,
          limit: safeLimit,
          hasMore: safeOffset + items.length < filtered.length,
          truncated: walked.truncated,
          skipped: walked.skipped,
        };
      },
      grepPaged: (query, dir = "", caseSensitive = false, offset = 0, limit = 50) => {
        const result = grepVirtualTreeWithMeta(host, asString(dir), asString(query), Boolean(caseSensitive));
        const safeOffset = Math.max(0, Math.trunc(offset));
        const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
        const items = result.hits.slice(safeOffset, safeOffset + safeLimit);
        return {
          items,
          total: result.hits.length,
          offset: safeOffset,
          limit: safeLimit,
          hasMore: safeOffset + items.length < result.hits.length,
          truncated: result.truncated,
          skipped: result.skipped,
        };
      },
    },
    editor: {
      format: (text, language = "auto") => formatCode(asString(text), asString(language) || "auto"),
      highlight: (text, language = "auto") => highlightCode(asString(text), asString(language) || "auto"),
      highlightRange: (text, language = "auto", startLine = 1, maxLines = 500) =>
        highlightCodeRange(asString(text), asString(language) || "auto", startLine, maxLines),
      detect: (pathOrLang) => detectLanguage(asString(pathOrLang)),
    },
    auth: {
      userId: () => authUserId(host),
      can: (key) => authCan(host, asString(key)),
    },
    time: {
      now: () => Date.now(),
      iso: () => new Date().toISOString(),
      local: () => formatLocalDateTime(Date.now()),
      addMinutes: (base, minutes) => addMinutesToLocalDateTime(base, minutes),
      addMinutesOrNull: (base, minutes) => {
        const trimmed = asString(base).trim();
        if (!trimmed) return formatLocalDateTime(Date.now() + Math.round(minutes) * 60_000);
        const parsed = parseLocalDateTimeMs(trimmed);
        if (parsed === null) return null;
        return formatLocalDateTime(parsed + Math.round(minutes) * 60_000);
      },
      diffMinutes: (target) => diffMinutesFromNow(target),
      diffMinutesOrNull: (target) => {
        const parsed = parseLocalDateTimeMs(asString(target));
        if (parsed === null) return null;
        return Math.round((parsed - Date.now()) / 60_000);
      },
      addDays: (base, days) => addMinutesToLocalDateTime(base, Math.round(days) * 1440),
      addDaysOrNull: (base, days) => {
        const trimmed = asString(base).trim();
        const start = trimmed ? parseLocalDateTimeMs(trimmed) : Date.now();
        return start === null ? null : formatLocalDateTime(start + Math.round(days) * 86_400_000);
      },
      diffDays: (target) => Math.trunc(diffMinutesFromNow(target) / 1440),
      diffDaysOrNull: (target) => {
        const parsed = parseLocalDateTimeMs(asString(target));
        return parsed === null ? null : Math.trunc(Math.round((parsed - Date.now()) / 60_000) / 1440);
      },
      timezone: () => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        } catch {
          return "UTC";
        }
      },
      format: (ms, pattern = "local") => {
        const safeMs = Number.isFinite(ms) ? Math.trunc(ms) : Date.now();
        if (pattern === "iso") return new Date(safeMs).toISOString();
        if (pattern === "date") return formatLocalDateTime(safeMs).slice(0, 10);
        if (pattern === "time") return formatLocalDateTime(safeMs).slice(11, 16);
        return formatLocalDateTime(safeMs);
      },
      isValid: (dateStr) => parseLocalDateTimeMs(dateStr) !== null,
    },
    schedule: {
      set: (id, title, atTime, repeatMinutes = 0, message = "") => {
        if (!host.schedule) return false;
        const ms = parseLocalDateTimeMs(atTime);
        if (ms === null) return false;
        host.schedule.set(id, title, ms, Math.max(0, Math.round(repeatMinutes)), message);
        return true;
      },
      enqueue: (
        id,
        title,
        atTime,
        repeatMinutes = 0,
        message = "",
        actionType = "notify",
        targetUrl = "",
        payloadJson = "",
      ) => {
        if (!host.schedule) return false;
        const ms = parseLocalDateTimeMs(atTime);
        if (ms === null) return false;
        const cleanAction: TaskActionType =
          actionType === "webhook" || actionType === "telegram" ? actionType : "notify";
        host.schedule.set(id, title, ms, Math.max(0, Math.round(repeatMinutes)), message, {
          actionType: cleanAction,
          targetUrl: asString(targetUrl),
          payloadJson: asString(payloadJson),
        });
        return true;
      },
      cancel: (id) => host.schedule?.cancel(id),
      runNow: (id) => {
        const cleanId = asString(id).trim();
        if (!cleanId || !host.schedule?.runNow) return false;
        host.schedule.runNow(cleanId);
        return true;
      },
      get: (id) => {
        const cleanId = asString(id).trim();
        if (!cleanId) return null;
        const list = safeJsonParse<Array<Record<string, unknown>>>(host.schedule?.listJson?.() ?? "[]", []);
        return list.find((item) => item && String(item.id ?? "") === cleanId) ?? null;
      },
      listJson: () => host.schedule?.listJson?.() ?? "[]",
    },
    ui: {
      render: (schemaJson) => render(host, schemaJson),
      toast: (message, level = "info", durationMs = 0) =>
        uiToast(host, asString(message), asString(level), asNumber(durationMs)),
      hasEvent: () => host.ui.hasEvent(),
      eventType: () => host.ui.eventType(),
      eventNode: () => host.ui.eventNode(),
      eventValue: () => host.ui.eventValue(),
      event: () => ({
        hasEvent: host.ui.hasEvent() === 1,
        type: host.ui.eventType(),
        nodeId: host.ui.eventNode(),
        value: host.ui.eventValue(),
      }),
      clicked: (id) => host.ui.eventType() === "click" && host.ui.eventNode() === id,
      changed: (id) => host.ui.eventType() === "change" && host.ui.eventNode() === id,
      rightClicked: (id) => host.ui.eventType() === "contextmenu" && host.ui.eventNode() === id,
      resized: () => host.ui.eventType() === "resize",
      viewport: () => {
        if (host.ui.eventType() === "resize") {
          const parsed = safeJsonParse<{ width?: unknown; height?: unknown }>(host.ui.eventValue(), {});
          if (typeof parsed.width === "number" && typeof parsed.height === "number") {
            return { width: Math.round(parsed.width), height: Math.round(parsed.height) };
          }
        }
        return host.ui.viewport?.() ?? null;
      },
      value: () => host.ui.eventValue(),
    },
    state: {
      get: (key) => stateGet(host, key),
      set: (key, value) => stateSet(host, key, value),
      getOrNull: (key) => {
        if (host.state.has) return host.state.has(key) ? stateGet(host, key) : null;
        const val = stateGet(host, key);
        return val !== "" ? val : null;
      },
      has: (key) => (host.state.has ? host.state.has(key) : stateGet(host, key) !== ""),
      keys: () => (host.state.keys ? host.state.keys() : []),
      getJson: (key, fallback) => safeJsonParse(stateGet(host, key), fallback),
      setJson: (key, value) => stateSet(host, key, JSON.stringify(value)),
      remove: (key) => stateRemove(host, key),
      clear: () => stateClear(host),
    },
    data: {
      exists: (path) => dataExists(host, path),
      list: (dir = "") => dataList(host, dir),
      listEntries: (dir = "") => safeJsonParse<VirtualDirEntry[]>(dataList(host, dir), []),
      remove: (path) => dataRemove(host, path),
      readText: (path) => dataReadText(host, path),
      writeText: (path, data) => dataWriteText(host, path, data),
      readJson: (path, fallback) => {
        try {
          return safeJsonParse(dataReadText(host, path), fallback);
        } catch {
          return fallback;
        }
      },
      writeJson: (path, value, pretty = true) =>
        dataWriteText(host, path, JSON.stringify(value, null, pretty ? 2 : undefined)),
      mkdir: (path) => dataMkdir(host, path),
      stat: (path) => dataStat(host, path),
      statEntry: (path) => safeJsonParse<Record<string, unknown> | null>(dataStat(host, path), null),
      clear: () => host.data.clear?.(),
      usage: () => host.data.usage?.() ?? 0,
    },
    fs: {
      open: (path, mode) => fsOpen(host, path, mode),
      read: (fd) => fsRead(host, fd),
      write: (fd, data) => fsWrite(host, fd, data),
      flush: (fd) => fsFlush(host, fd),
      close: (fd) => fsClose(host, fd),
      exists: (path) => fsExists(host, path),
      list: (dir) => fsList(host, dir),
      listEntries: (dir = "") => safeJsonParse<VirtualDirEntry[]>(fsList(host, dir), []),
      remove: (path) => fsRemove(host, path),
      readText: (path) => fsReadText(host, path),
      writeText: (path, data) => fsWriteText(host, path, data),
      appendText: (path, data) => {
        if (host.fs.appendText) {
          host.fs.appendText(path, data);
          return;
        }
        const prev = fsExists(host, path) === 1 ? fsReadText(host, path) : "";
        fsWriteText(host, path, prev + data);
      },
      writeAtomic: (path, data) => {
        if (host.fs.writeAtomic) return host.fs.writeAtomic(path, data);
        try {
          fsWriteText(host, path, data);
          return { ok: true, path: normalizeRelPath(path), bytes: utf8Bytes(data) };
        } catch (error) {
          return { ok: false, path: normalizeRelPath(path), bytes: 0, error: String(error) };
        }
      },
      readJson: (path, fallback) => {
        try {
          return safeJsonParse(fsReadText(host, path), fallback);
        } catch {
          return fallback;
        }
      },
      writeJson: (path, value, pretty = true) =>
        fsWriteText(host, path, JSON.stringify(value, null, pretty ? 2 : undefined)),
      mkdir: (path) => fsMkdir(host, path),
      stat: (path) => fsStat(host, path),
      statEntry: (path) => safeJsonParse<Record<string, unknown> | null>(fsStat(host, path), null),
      copy: (src, dest) => {
        if (host.fs.copy) {
          host.fs.copy(src, dest);
          return;
        }
        const normSrc = normalizeRelPath(src);
        const normDest = normalizeRelPath(dest);
        if (normSrc === normDest) {
          if (fsExists(host, src) !== 1) throw new Error(`no such file: ${src}`);
          return;
        }
        const text = fsReadText(host, src);
        fsWriteText(host, dest, text);
      },
      move: (src, dest) => {
        if (host.fs.move) {
          host.fs.move(src, dest);
          return;
        }
        const normSrc = normalizeRelPath(src);
        const normDest = normalizeRelPath(dest);
        if (normSrc === normDest) {
          if (fsExists(host, src) !== 1) throw new Error(`no such file: ${src}`);
          return;
        }
        const text = fsReadText(host, src);
        fsWriteText(host, dest, text);
        fsRemove(host, src);
      },
      rename: (src, dest) => {
        if (host.fs.rename) {
          host.fs.rename(src, dest);
          return;
        }
        const normSrc = normalizeRelPath(src);
        const normDest = normalizeRelPath(dest);
        if (normSrc === normDest) return;
        if (host.fs.move) {
          host.fs.move(src, dest);
          return;
        }
        const text = fsReadText(host, src);
        fsWriteText(host, dest, text);
        fsRemove(host, src);
      },
      walk: (dir = "", maxDepth = 4) => walkVirtualTree(host, dir, maxDepth),
      find: (dir = "", query = "") => {
        const needle = query.trim().toLowerCase();
        const all = walkVirtualTree(host, dir, 4);
        return needle ? all.filter((entry) => entry.path.toLowerCase().includes(needle)) : all;
      },
      grep: (dir, query, caseSensitive = false) => grepVirtualTree(host, dir, query, caseSensitive),
    },
    format: {
      code: (text, langOrPath = "auto") => formatCode(text, langOrPath),
      json: (text, pretty = true) =>
        pretty ? formatCode(text, "json") : minifyJson(text),
      minifyJson: (text) => minifyJson(text),
      detect: (pathOrLang) => detectLanguage(pathOrLang),
      currency: (amount, code = "VND") => formatCurrencyValue(amount, code),
      number: (value, decimals = 0) => formatNumberValue(value, decimals),
      fileSize: (bytes) => formatFileSizeValue(bytes),
      percent: (value, decimals = 1) => formatPercentValue(value, decimals),
    },
    path: {
      join: (...parts) => normalizeRelPath(parts.filter(Boolean).join("/")),
      dirname: (path) => {
        const norm = normalizeRelPath(path);
        const idx = norm.lastIndexOf("/");
        return idx <= 0 ? "" : norm.slice(0, idx);
      },
      basename: (path) => {
        const norm = normalizeRelPath(path);
        const idx = norm.lastIndexOf("/");
        return idx < 0 ? norm : norm.slice(idx + 1);
      },
      ext: (path) => {
        const name = normalizeRelPath(path).split("/").pop() ?? "";
        const idx = name.lastIndexOf(".");
        return idx <= 0 ? "" : name.slice(idx + 1).toLowerCase();
      },
      normalize: (path) => normalizeRelPath(path),
      relative: (from, to) => relativeRelPath(from, to),
      withoutExtension: (path) => stripPathExtension(path),
      changeExtension: (path, newExt) => replacePathExtension(path, newExt),
      equals: (a, b) => normalizeRelPath(a) === normalizeRelPath(b),
    },
    text: {
      stats: (text) => computeTextStats(text),
      countCharacters: (text) => countDisplayCharacters(text),
      truncate: (text, maxChars, suffix = "...") => truncateDisplayText(text, maxChars, suffix),
      findAll: (text, query, matchCase = false) => findTextOccurrences(text, query, matchCase),
      replaceAll: (text, search, replacement, matchCase = false) =>
        replaceTextOccurrences(text, search, replacement, matchCase),
      lines: (text) => text.replace(/\r\n?/g, "\n").split("\n"),
    },
    clipboard: {
      get: () => host.clipboard.get(),
      set: (text) => host.clipboard.set(String(text ?? "")),
      clear: () => {
        if (host.clipboard.clear) host.clipboard.clear();
        else host.clipboard.set("");
      },
      hasText: () => (host.clipboard.hasText ? host.clipboard.hasText() : host.clipboard.get().length > 0),
    },
    table: {
      list: <T = unknown>(name: string, filter?: { category?: string; tag?: string }) =>
        readAppTable<T>(host, name).filter(
          (row) => (!filter?.category || row.category === filter.category) && (!filter?.tag || row.tags.includes(filter.tag)),
        ),
      upsert: <T = unknown>(name: string, entry: { key: string; category?: string; tags?: string[]; data: T }) => {
        const rows = readAppTable<T>(host, name);
        const nextRow: OsTableRecord<T> = {
          key: entry.key,
          category: entry.category?.trim() || "general",
          tags: [...new Set((entry.tags ?? []).filter(Boolean))],
          data: entry.data,
          updatedAt: Date.now(),
        };
        const idx = rows.findIndex((row) => row.key === entry.key);
        if (idx >= 0) rows[idx] = nextRow;
        else rows.push(nextRow);
        writeAppTable(host, name, rows);
        return nextRow;
      },
      remove: (name, key) => {
        const rows = readAppTable(host, name);
        const filtered = rows.filter((row) => row.key !== key);
        if (filtered.length === rows.length) return false;
        writeAppTable(host, name, filtered);
        return true;
      },
      categories: (name) => {
        const seen = new Set<string>();
        for (const row of readAppTable(host, name)) seen.add(row.category);
        return [...seen].sort((a, b) => a.localeCompare(b, "vi"));
      },
    },
    db: {
      put: <T = unknown>(collection: string, id: string, value: T) => dbPut<T>(host, collection, id, value),
      get: <T = unknown>(collection: string, id: string) => dbGet<T>(host, collection, id),
      exists: (collection, id) => dbGet(host, collection, id) !== null,
      update: <T = unknown>(collection: string, id: string, patch: Record<string, unknown>) => {
        const existing = dbGet<Record<string, unknown>>(host, collection, id);
        if (!existing) return null;
        if (!existing.value || typeof existing.value !== "object" || Array.isArray(existing.value)) {
          throw new Error(`Bản ghi ${id} không phải đối tượng JSON nên không cập nhật từng phần được. Hãy dùng put.`);
        }
        return dbPut<T>(host, collection, id, { ...existing.value, ...patch } as T);
      },
      remove: (collection, id) => dbRemove(host, collection, id),
      list: <T = unknown>(collection: string, filter?: Record<string, unknown> | string) =>
        dbList<T>(host, collection, filter),
      query: <T = unknown>(collection: string, options?: OsDbQueryOptions) =>
        dbQuery<T>(host, collection, options),
      count: (collection) => dbCount(host, collection),
      clear: (collection) => dbClear(host, collection),
    },
    net: {
      fetch: (requestJson) => netFetch(host, requestJson),
      get: (url, headers) => sendNetRequest(host, "GET", url, undefined, headers),
      post: (url, body, headers) => sendNetRequest(host, "POST", url, body, headers),
      put: (url, body, headers) => sendNetRequest(host, "PUT", url, body, headers),
      patch: (url, body, headers) => sendNetRequest(host, "PATCH", url, body, headers),
      del: (url, headers) => sendNetRequest(host, "DELETE", url, undefined, headers),
      request: (method, url, body, headers) => sendNetRequest(host, method, url, body, headers),
    },
    env: {
      profile: () => envProfile(host),
      info: () => safeJsonParse<Record<string, unknown>>(envProfile(host), {}),
      sdkVersion: () => AUTOLANG_SDK_VERSION,
      locale: () => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().locale || "vi-VN";
        } catch {
          return "vi-VN";
        }
      },
      timezone: () => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        } catch {
          return "UTC";
        }
      },
      hasCapability: (name) => {
        switch (asString(name)) {
          case "dialog": return Boolean(host.dialog);
          case "schedule": return Boolean(host.schedule);
          case "timer": return Boolean(host.timer);
          case "keyboard": return Boolean(host.keyboard);
          case "theme": return Boolean(host.theme);
          case "auth": return Boolean(host.auth);
          case "window": return Boolean(host.window);
          case "clipboard": return true;
          case "fs": return Boolean(host.fs);
          case "data": return Boolean(host.data);
          case "net": return Boolean(host.net);
          default: return false;
        }
      },
    },
    json: {
      escape: (value) => jsonEscape(host, value),
      parse: (raw, fallback) => safeJsonParse(raw, fallback),
      stringify: (value, pretty = false) => JSON.stringify(value, null, pretty ? 2 : undefined) ?? "",
    },
  };
}

/* ------------------------------ bindings ------------------------------ */

const str = (args: readonly unknown[], index: number): string => asString(args[index]);
const int = (args: readonly unknown[], index: number): number => asNumber(args[index]);

/**
 * Autolang bindings for the capability API. `Void` handlers return
 * `undefined`; the ABI rejects any other value there.
 */
function saveableSpecs(type: "Int" | "String" | "Boolean" | "Double"): NativeSpec[] {
  const params = [stringParam("key"), { name: "value", type }];
  return [
    {
      name: "os_restore_" + type.toLowerCase(), params, returns: type,
      handler(host, [key, fallback]) {
        const value = safeJsonParse<unknown>(stateGet(host, "save:" + key), null);
        if (type === "Int") return Number.isSafeInteger(value) ? value : fallback;
        if (type === "Double") return typeof value === "number" && Number.isFinite(value) ? value : fallback;
        return typeof value === type.toLowerCase() ? value : fallback;
      },
    },
    {
      name: "os_save_" + type.toLowerCase(), params, returns: "Void",
      handler: (host, [key, value]) => stateSet(host, "save:" + key, JSON.stringify(value)),
    },
  ];
}

export const OS_CAPABILITY_SPECS: readonly NativeSpec[] = [
  ...saveableSpecs("Int"), ...saveableSpecs("String"), ...saveableSpecs("Boolean"), ...saveableSpecs("Double"),
  {
    name: "os_notify",
    params: [stringParam("message"), stringParam("level")],
    returns: "Void",
    doc: "Show a notification attributed to this app.",
    handler: (host, a) => notify(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_log",
    params: [stringParam("line")],
    returns: "Void",
    doc: "Append a line to the instance log.",
    handler: (host, a) => log(host, str(a, 0)),
  },
  {
    name: "os_ui_render",
    params: [stringParam("schemaJson")],
    returns: "Void",
    doc: "Send a declarative UI schema to the shell.",
    handler: (host, a) => render(host, str(a, 0)),
  },
  {
    name: "os_ui_has_event",
    params: [],
    returns: "Int",
    doc: "1 when the current run was triggered by a UI event.",
    handler: (host) => host.ui.hasEvent(),
  },
  {
    name: "os_ui_event_type",
    params: [],
    returns: "String",
    doc: 'Event type: "click", "change", or "" on the first run.',
    handler: (host) => host.ui.eventType(),
  },
  {
    name: "os_ui_event_node",
    params: [],
    returns: "String",
    doc: "Id of the node that fired the event.",
    handler: (host) => host.ui.eventNode(),
  },
  {
    name: "os_ui_event_value",
    params: [],
    returns: "String",
    doc: "New value for change events; empty for clicks.",
    handler: (host) => host.ui.eventValue(),
  },
  {
    name: "os_state_get",
    params: [stringParam("key")],
    returns: "String",
    doc: "Read a per-app state value; empty when unset.",
    handler: (host, a) => stateGet(host, str(a, 0)),
  },
  {
    name: "os_state_set",
    params: [stringParam("key"), stringParam("value")],
    returns: "Void",
    doc: "Persist a per-app state value into AppData.",
    handler: (host, a) => stateSet(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_state_remove",
    params: [stringParam("key")],
    returns: "Void",
    doc: "Remove one key from this app's persistent state.",
    handler: (host, a) => stateRemove(host, str(a, 0)),
  },
  {
    name: "os_state_clear",
    params: [],
    returns: "Void",
    doc: "Clear all persisted state keys for this app.",
    handler: (host) => stateClear(host),
  },
  {
    name: "os_app_launch_file",
    params: [],
    returns: "String",
    doc: "Return the virtual file path passed via Open With.",
    handler: (host) => appLaunchFile(host),
  },
  {
    name: "os_data_exists",
    params: [stringParam("path")],
    returns: "Int",
    doc: "1 when the file or folder exists in this app's private AppData.",
    handler: (host, a) => dataExists(host, str(a, 0)),
  },
  {
    name: "os_data_list",
    params: [stringParam("dir", "")],
    returns: "String",
    doc: "List private AppData entries as JSON.",
    handler: (host, a) => dataList(host, str(a, 0)),
  },
  {
    name: "os_data_remove",
    params: [stringParam("path")],
    returns: "Int",
    doc: "Remove a file or folder inside this app's private AppData.",
    handler: (host, a) => dataRemove(host, str(a, 0)),
  },
  {
    name: "os_data_read_text",
    params: [stringParam("path")],
    returns: "String",
    doc: "Read a text file from this app's private AppData.",
    handler: (host, a) => dataReadText(host, str(a, 0)),
  },
  {
    name: "os_data_write_text",
    params: [stringParam("path"), stringParam("data")],
    returns: "Void",
    doc: "Write a text file into this app's private AppData.",
    handler: (host, a) => dataWriteText(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_data_mkdir",
    params: [stringParam("path")],
    returns: "Int",
    doc: "Create a folder inside this app's private AppData.",
    handler: (host, a) => dataMkdir(host, str(a, 0)),
  },
  {
    name: "os_data_stat",
    params: [stringParam("path")],
    returns: "String",
    doc: "Metadata JSON for an entry inside this app's private AppData.",
    handler: (host, a) => dataStat(host, str(a, 0)),
  },
  {
    name: "os_fs_open",
    params: [stringParam("path"), stringParam("mode")],
    returns: "Int",
    doc: 'Open a sandboxed file ("r" | "w" | "rw") and return its fd.',
    handler: (host, a) => fsOpen(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_fs_read",
    params: [intParam("fd")],
    returns: "String",
    doc: "Read the whole buffered file.",
    handler: (host, a) => fsRead(host, int(a, 0)),
  },
  {
    name: "os_fs_write",
    params: [intParam("fd"), stringParam("data")],
    returns: "Void",
    doc: "Replace the buffered file contents (no disk write yet).",
    handler: (host, a) => fsWrite(host, int(a, 0), str(a, 1)),
  },
  {
    name: "os_fs_flush",
    params: [intParam("fd")],
    returns: "Void",
    doc: "Flush the buffer to OPFS.",
    handler: (host, a) => fsFlush(host, int(a, 0)),
  },
  {
    name: "os_fs_close",
    params: [intParam("fd")],
    returns: "Void",
    doc: "Close the file descriptor.",
    handler: (host, a) => fsClose(host, int(a, 0)),
  },
  {
    name: "os_fs_exists",
    params: [stringParam("path")],
    returns: "Int",
    doc: "1 when the file exists inside the sandbox.",
    handler: (host, a) => fsExists(host, str(a, 0)),
  },
  {
    name: "os_fs_list",
    params: [stringParam("dir")],
    returns: "String",
    doc: "Directory entries as a JSON array.",
    handler: (host, a) => fsList(host, str(a, 0)),
  },
  {
    name: "os_fs_remove",
    params: [stringParam("path")],
    returns: "Int",
    doc: "Remove a file; 1 when something was removed.",
    handler: (host, a) => fsRemove(host, str(a, 0)),
  },
  {
    name: "os_fs_read_text",
    params: [stringParam("path")],
    returns: "String",
    doc: "Read a whole text file in one call.",
    handler: (host, a) => fsReadText(host, str(a, 0)),
  },
  {
    name: "os_fs_write_text",
    params: [stringParam("path"), stringParam("data")],
    returns: "Void",
    doc: "Write and flush a whole text file in one call.",
    handler: (host, a) => fsWriteText(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_fs_mkdir",
    params: [stringParam("path")],
    returns: "Int",
    doc: "Create a directory; 1 when new, 0 when it already existed.",
    handler: (host, a) => fsMkdir(host, str(a, 0)),
  },
  {
    name: "os_fs_stat",
    params: [stringParam("path")],
    returns: "String",
    doc: 'Entry metadata as JSON ({"path","kind","size","updatedAt"}), or "".',
    handler: (host, a) => fsStat(host, str(a, 0)),
  },
  {
    name: "os_json_escape",
    params: [stringParam("value")],
    returns: "String",
    doc: "Escape a string for embedding in hand-written JSON.",
    handler: (host, a) => jsonEscape(host, str(a, 0)),
  },
  {
    name: "os_net_fetch",
    params: [stringParam("requestJson")],
    returns: "String",
    doc: 'Virtual HTTP request: {"method","url","cache"?} -> JSON response.',
    handler: (host, a) => netFetch(host, str(a, 0)),
  },
  {
    name: "os_env_profile",
    params: [],
    returns: "String",
    doc: "The virtual device profile as JSON (never the real device).",
    handler: (host) => envProfile(host),
  },
  {
    name: "os_format_code",
    params: [stringParam("text"), stringParam("language", "auto")],
    returns: "String",
    doc: "Format source code or structured text (json, js, atl, html, css, md, sql).",
    handler: (_host, a) => formatCode(str(a, 0), str(a, 1)),
  },
  {
    name: "os_time_now_str",
    params: [],
    returns: "String",
    doc: 'Return current local date and time formatted as "YYYY-MM-DD HH:mm".',
    handler: () => formatLocalDateTime(Date.now()),
  },
  {
    name: "os_time_add_minutes",
    params: [stringParam("baseStr"), intParam("minutes", 0)],
    returns: "String",
    doc: 'Add minutes to a "YYYY-MM-DD HH:mm" string (or current time when empty).',
    handler: (_host, a) => addMinutesToLocalDateTime(str(a, 0), int(a, 1)),
  },
  {
    name: "os_time_diff_minutes",
    params: [stringParam("targetStr")],
    returns: "Int",
    doc: 'Return signed minutes from now until "YYYY-MM-DD HH:mm" (negative if overdue).',
    handler: (_host, a) => diffMinutesFromNow(str(a, 0)),
  },
  {
    name: "os_time_is_valid",
    params: [stringParam("dateStr")],
    returns: "Int",
    doc: 'Return 1 if the string is a valid "YYYY-MM-DD HH:mm" date/time.',
    handler: (_host, a) => (parseLocalDateTimeMs(str(a, 0)) !== null ? 1 : 0),
  },
  {
    name: "os_schedule_set",
    params: [
      stringParam("id"),
      stringParam("title"),
      stringParam("atTime"),
      intParam("repeatMinutes", 0),
      stringParam("message", ""),
    ],
    returns: "Int",
    doc: "Register or update a persistent OS notification alarm for YYYY-MM-DD HH:mm.",
    handler: (host, a) => {
      const ms = parseLocalDateTimeMs(str(a, 2));
      if (ms === null) return 0;
      host.schedule?.set(str(a, 0), str(a, 1), ms, Math.max(0, Math.round(int(a, 3))), str(a, 4));
      return 1;
    },
  },
  {
    name: "os_schedule_cancel",
    params: [stringParam("id")],
    returns: "Void",
    doc: "Cancel a previously registered OS notification alarm.",
    handler: (host, a) => host.schedule?.cancel(str(a, 0)),
  },
  {
    name: "os_db_put",
    params: [stringParam("collection"), stringParam("id"), stringParam("valueJson")],
    returns: "String",
    doc: "Insert or update a JSON record in a per-app collection; returns the record JSON.",
    handler: (host, a) =>
      JSON.stringify(dbPut(host, str(a, 0), str(a, 1), parseNativeDbValue(str(a, 2)))),
  },
  {
    name: "os_db_get",
    params: [stringParam("collection"), stringParam("id")],
    returns: "String",
    doc: "Read one record as JSON, or an empty string when missing.",
    handler: (host, a) => {
      const record = dbGet(host, str(a, 0), str(a, 1));
      return record ? JSON.stringify(record) : "";
    },
  },
  {
    name: "os_db_remove",
    params: [stringParam("collection"), stringParam("id")],
    returns: "Boolean",
    doc: "Remove one record by id; true when something was removed.",
    handler: (host, a) => dbRemove(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_db_list",
    params: [stringParam("collection"), stringParam("filterJson", "")],
    returns: "String",
    doc: "List records as a JSON array, optionally filtered by dot-path equality JSON.",
    handler: (host, a) => JSON.stringify(dbList(host, str(a, 0), str(a, 1))),
  },
  {
    name: "os_db_count",
    params: [stringParam("collection")],
    returns: "Int",
    doc: "Count records in a collection.",
    handler: (host, a) => dbCount(host, str(a, 0)),
  },
  {
    name: "os_db_clear",
    params: [stringParam("collection")],
    returns: "Int",
    doc: "Remove every record in a collection; returns how many were removed.",
    handler: (host, a) => dbClear(host, str(a, 0)),
  },
  {
    name: "os_auth_user_id",
    params: [],
    returns: "String",
    doc: "Id of the signed-in user that owns this app instance.",
    handler: (host) => authUserId(host),
  },
  {
    name: "os_auth_can",
    params: [stringParam("key")],
    returns: "Boolean",
    doc: "True when the signed-in user currently has the permission key.",
    handler: (host, a) => authCan(host, str(a, 0)),
  },
  {
    name: "os_ui_toast",
    params: [stringParam("message"), stringParam("level", "info"), intParam("durationMs", 0)],
    returns: "Void",
    doc: "Show a toast attributed to this app with an optional duration in milliseconds.",
    handler: (host, a) => uiToast(host, str(a, 0), str(a, 1), int(a, 2)),
  },
  {
    name: "os_app_open",
    params: [stringParam("appId"), stringParam("filePath", "")],
    returns: "Void",
    doc: "Ask the shell to open an app, optionally with a file.",
    handler: (host, a) => appOpen(host, str(a, 0), str(a, 1)),
  },
  {
    name: "os_file_picker",
    params: [
      stringParam("id"),
      stringParam("label"),
      stringParam("value"),
      stringParam("mode", "file"),
      stringParam("startDir", ""),
      stringParam("placeholder", ""),
      intParam("height", 320),
      stringParam("emptyText", ""),
    ],
    returns: "String",
    doc: "Build a filepicker node JSON; dispatches change with the selected home-relative path.",
    handler: (_host, a) =>
      osFilePickerNode(
        str(a, 0),
        str(a, 1),
        str(a, 2),
        str(a, 3),
        str(a, 4),
        str(a, 5),
        int(a, 6),
        str(a, 7),
      ),
  },
];

/** Legacy `os_file_picker` builder: same JSON shape as `uiApi.filePicker`. */
export function osFilePickerNode(
  id: string,
  label: string,
  value: string,
  mode = "file",
  startDir = "",
  placeholder = "",
  height = 320,
  emptyText = "",
): string {
  const safeHeight = Math.min(900, Math.max(120, Number.isFinite(height) ? Math.trunc(height) : 320));
  const node: Record<string, string | number> = {
    type: "filepicker",
    id: asString(id).slice(0, 64),
    mode: mode === "dir" || mode === "save" ? mode : "file",
    value: asString(value).slice(0, 512),
    height: safeHeight,
  };
  const cleanLabel = asString(label).slice(0, 200);
  const cleanStart = asString(startDir).slice(0, 512);
  const cleanPlaceholder = asString(placeholder).slice(0, 200);
  const cleanEmpty = asString(emptyText).slice(0, 200);
  if (cleanLabel) node.label = cleanLabel;
  if (cleanStart) node.startDir = cleanStart;
  if (cleanPlaceholder) node.placeholder = cleanPlaceholder;
  if (cleanEmpty) node.emptyText = cleanEmpty;
  return JSON.stringify(node);
}

function normalizeRelPath(raw: string): string {
  const parts: string[] = [];
  for (const seg of raw.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function relativeRelPath(from: string, to: string): string {
  const fromParts = normalizeRelPath(from).split("/").filter(Boolean);
  const toParts = normalizeRelPath(to).split("/").filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) i += 1;
  const ups = new Array<string>(fromParts.length - i).fill("..");
  return [...ups, ...toParts.slice(i)].join("/") || ".";
}

function stripPathExtension(raw: string): string {
  const norm = normalizeRelPath(raw);
  const slash = norm.lastIndexOf("/");
  const dot = norm.lastIndexOf(".");
  if (dot <= slash + 1) return norm;
  return norm.slice(0, dot);
}

function replacePathExtension(raw: string, newExt: string): string {
  const base = stripPathExtension(raw);
  const clean = newExt.trim().replace(/^\.+/, "");
  return clean ? `${base}.${clean}` : base;
}

function countDisplayCharacters(text: string): number {
  if (!text) return 0;
  try {
    if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
      const seg = new Intl.Segmenter("vi", { granularity: "grapheme" });
      let count = 0;
      for (const _ of seg.segment(text)) count += 1;
      return count;
    }
  } catch {
    /* fallback below */
  }
  return Array.from(text).length;
}

function truncateDisplayText(text: string, maxChars: number, suffix = "..."): string {
  const limit = Math.max(0, Math.trunc(maxChars));
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const suf = Array.from(suffix);
  if (limit <= suf.length) return chars.slice(0, limit).join("");
  return chars.slice(0, limit - suf.length).join("") + suffix;
}

function formatCurrencyValue(amount: number, code = "VND"): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const cur = (code || "VND").trim().toUpperCase();
  try {
    return new Intl.NumberFormat("vi-VN", { style: "currency", currency: cur }).format(safe);
  } catch {
    return `${safe.toLocaleString("vi-VN")} ${cur}`;
  }
}

function formatNumberValue(value: number, decimals = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  const digits = Math.max(0, Math.min(10, Math.trunc(decimals)));
  return new Intl.NumberFormat("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(safe);
}

function formatFileSizeValue(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = safe / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[idx]}`;
}

function formatPercentValue(value: number, decimals = 1): string {
  const safe = Number.isFinite(value) ? value : 0;
  const digits = Math.max(0, Math.min(6, Math.trunc(decimals)));
  return `${(safe * 100).toFixed(digits)}%`;
}

function walkVirtualTreeWithMeta(
  host: HostAPI,
  dir: string,
  maxDepth: number,
): { entries: VirtualDirEntry[]; truncated: boolean; skipped: number } {
  const out: VirtualDirEntry[] = [];
  let truncated = false;
  let skipped = 0;
  const visit = (current: string, depth: number) => {
    if (depth > maxDepth) {
      truncated = true;
      return;
    }
    if (out.length >= 400) {
      truncated = true;
      return;
    }
    const entries = safeJsonParse<VirtualDirEntry[]>(fsList(host, current), []);
    for (const entry of entries) {
      out.push(entry);
      if (out.length >= 400) {
        truncated = true;
        break;
      }
      if (entry.kind === "dir") visit(entry.path, depth + 1);
    }
  };
  visit(dir, 0);
  return { entries: out, truncated, skipped };
}

function walkVirtualTree(host: HostAPI, dir: string, maxDepth: number): VirtualDirEntry[] {
  return walkVirtualTreeWithMeta(host, dir, maxDepth).entries;
}

function grepVirtualTreeWithMeta(
  host: HostAPI,
  dir: string,
  query: string,
  caseSensitive: boolean,
): { hits: OsGrepHit[]; truncated: boolean; skipped: number } {
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle) return { hits: [], truncated: false, skipped: 0 };
  const walked = walkVirtualTreeWithMeta(host, dir, 4);
  const hits: OsGrepHit[] = [];
  let truncated = walked.truncated;
  let skipped = walked.skipped;
  for (const entry of walked.entries) {
    if (entry.kind !== "file") continue;
    try {
      const content = fsReadText(host, entry.path);
      const lines = content.replace(/\r\n?/g, "\n").split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
        if (hay.includes(needle)) {
          hits.push({ path: entry.path, line: i + 1, text: lines[i].trim().slice(0, 160) });
          if (hits.length >= 100) {
            truncated = true;
            return { hits, truncated, skipped };
          }
        }
      }
    } catch {
      skipped += 1;
    }
  }
  return { hits, truncated, skipped };
}

function grepVirtualTree(host: HostAPI, dir: string, query: string, caseSensitive: boolean): OsGrepHit[] {
  return grepVirtualTreeWithMeta(host, dir, query, caseSensitive).hits;
}

function computeTextStats(text: string): OsTextStats {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized === "" ? 1 : normalized.split("\n").length;
  const words = normalized.trim() ? normalized.trim().split(/\s+/).length : 0;
  const chars = text.length;
  const bytes = new TextEncoder().encode(text).byteLength;
  return { lines, words, chars, bytes };
}

function findTextOccurrences(
  text: string,
  query: string,
  matchCase: boolean,
): Array<{ index: number; line: number; column: number }> {
  if (!query) return [];
  const hay = matchCase ? text : text.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  const matches: Array<{ index: number; line: number; column: number }> = [];
  let pos = 0;
  while (pos <= hay.length - needle.length && matches.length < 200) {
    const idx = hay.indexOf(needle, pos);
    if (idx < 0) break;
    const before = text.slice(0, idx);
    const breaks = before.split("\n");
    matches.push({ index: idx, line: breaks.length, column: (breaks[breaks.length - 1]?.length ?? 0) + 1 });
    pos = idx + Math.max(1, needle.length);
  }
  return matches;
}

function replaceTextOccurrences(
  text: string,
  search: string,
  replacement: string,
  matchCase: boolean,
): { text: string; count: number } {
  if (!search) return { text, count: 0 };
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(escaped, matchCase ? "g" : "gi");
  let count = 0;
  const next = text.replace(re, () => {
    count += 1;
    return replacement;
  });
  return { text: next, count };
}

function tableDataPath(tableName: string): string {
  const clean = tableName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
  return `tables/${clean}.json`;
}

function readAppTable<T = unknown>(host: HostAPI, tableName: string): Array<OsTableRecord<T>> {
  const path = tableDataPath(tableName);
  if (dataExists(host, path) !== 1) return [];
  const parsed = safeJsonParse<unknown>(dataReadText(host, path), []);
  return Array.isArray(parsed) ? (parsed as Array<OsTableRecord<T>>) : [];
}

function writeAppTable<T = unknown>(host: HostAPI, tableName: string, rows: Array<OsTableRecord<T>>): void {
  dataWriteText(host, tableDataPath(tableName), JSON.stringify(rows, null, 2));
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatLocalDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseLocalDateTimeMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const d = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hour ||
    d.getMinutes() !== minute
  ) {
    return null;
  }
  return d.getTime();
}

function addMinutesToLocalDateTime(baseStr: string, minutes: number): string {
  const parsed = baseStr.trim() ? parseLocalDateTimeMs(baseStr) : null;
  const baseMs = parsed ?? Date.now();
  return formatLocalDateTime(baseMs + Math.round(minutes) * 60_000);
}

function diffMinutesFromNow(targetStr: string): number {
  const targetMs = parseLocalDateTimeMs(targetStr);
  if (targetMs === null) return 0;
  return Math.round((targetMs - Date.now()) / 60_000);
}
