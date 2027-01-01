import { asNumber, asString } from "../../../../api/native-spec";
import type { OsApi } from "../../../../api/os-api";
import { defineAutolangModule } from "../framework/define";
import { toFsEntryDto } from "./fs-entry";

const PREFS_FILE = "preferences.json";

/**
 * Settings about to be changed and saved back. Unlike a plain read, a failed read stops the save:
 * treating it as "no settings yet" would erase every other setting. A damaged file is copied first.
 */
function readPrefsToEdit(api: OsApi): Record<string, unknown> {
  if (api.data.exists(PREFS_FILE) !== 1) return {};
  const raw = api.data.readText(PREFS_FILE);
  if (raw.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // Kept below.
  }
  api.data.writeText(`${PREFS_FILE}.unreadable`, raw);
  return {};
}

export const OS_STORAGE = defineAutolangModule({
  id: "os/storage",
  category: "os",
  autoImport: true,
  description: "Kho lưu trữ riêng ứng dụng: OsData, OsPreferences, FsEntry",
  deps: ["os/core"],
  services: {
    OsData: "Kho tệp riêng của ứng dụng (không cần quyền truy cập tệp).",
    OsPreferences: "Tùy chọn lâu dài của ứng dụng, lưu trong kho riêng.",
  },
  source: `@import("std/json")

class FsEntry(val path: String, val kind: String, val size: Int, val updatedAt: Int)

fun __cloneFsEntries(raw: Array<FsEntry>): Array<FsEntry> {
    var out: Array<FsEntry> = []
    var i: Int = 0
    while (i < raw.size()) {
        val e = raw[i]
        out.add(FsEntry(e.path + "", e.kind + "", e.size, e.updatedAt))
        i = i + 1
    }
    return out
}

@no_constructor
class OsData {
    @native("__os_oop_data_exists")
    static fun exists(path: String): Bool

    @native("__os_oop_data_read_text")
    static fun readText(path: String): String

    @native("__os_oop_data_write_text")
    static fun writeText(path: String, data: String): Void

    // A missing or empty file gives the fallback. Text that no longer decodes is
    // copied to "<path>.unreadable" first, because the next save replaces the file.
    static fun readJson<T>(path: String, fallback: T): T {
        if (!OsData.exists(path)) { return fallback }
        val raw = OsData.readText(path)
        if (raw == "") { return fallback }
        try {
            return Json.decodeFromString<T>(raw)
        } catch (e) {
            OsData.__keepUnreadable(path, raw)
            return fallback
        }
    }

    static fun readJsonList<T>(path: String): Array<T> {
        if (!OsData.exists(path)) { return [] }
        val raw = OsData.readText(path)
        if (raw == "") { return [] }
        try {
            return Json.decodeArrayFromString<T>(raw)
        } catch (e) {
            OsData.__keepUnreadable(path, raw)
            return []
        }
    }

    // Same reads, for data that must not be replaced by a fallback: text that does not decode throws.
    static fun readJsonOrThrow<T>(path: String, fallback: T): T {
        if (!OsData.exists(path)) { return fallback }
        val raw = OsData.readText(path)
        if (raw == "") { return fallback }
        return Json.decodeFromString<T>(raw)
    }

    static fun readJsonListOrThrow<T>(path: String): Array<T> {
        if (!OsData.exists(path)) { return [] }
        val raw = OsData.readText(path)
        if (raw == "") { return [] }
        return Json.decodeArrayFromString<T>(raw)
    }

    static fun writeJson(path: String, value: Json): Void {
        OsData.writeText(path, value.toString())
    }

    static fun writeJson<T>(path: String, items: Array<T>): Void {
        val payload: String = Json.encodeToString(items)
        OsData.writeText(path, payload)
    }

    static fun __keepUnreadable(path: String, raw: String): Void {
        try {
            OsData.writeText(path + ".unreadable", raw)
        } catch (e) {
            println("Không sao lưu được " + path)
        }
    }

    @native("__os_oop_data_remove")
    static fun remove(path: String): Bool

    @native("__os_oop_data_mkdir")
    static fun mkdir(path: String): Bool

    @native("__os_oop_data_list")
    static fun __listRaw(dir: String): Array<FsEntry>

    static fun list(dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsData.__listRaw(dir))
    }

    @native("__os_oop_data_stat")
    static fun __statRaw(path: String): FsEntry?

    static fun stat(path: String): FsEntry? {
        val hit = OsData.__statRaw(path)
        if (hit == null) { return null }
        return FsEntry(hit.path + "", hit.kind + "", hit.size, hit.updatedAt)
    }

    @native("__os_oop_data_clear")
    static fun clear(): Void

    @native("__os_oop_data_usage")
    static fun usage(): Int
}

@no_constructor
class OsPreferences {
    @native("__os_oop_prefs_set_string")
    static fun setString(key: String, value: String): Void

    @native("__os_oop_prefs_get_string")
    static fun getString(key: String, fallback: String = ""): String

    @native("__os_oop_prefs_set_int")
    static fun setInt(key: String, value: Int): Void

    @native("__os_oop_prefs_get_int")
    static fun getInt(key: String, fallback: Int = 0): Int

    @native("__os_oop_prefs_set_bool")
    static fun setBool(key: String, value: Bool): Void

    @native("__os_oop_prefs_get_bool")
    static fun getBool(key: String, fallback: Bool = false): Bool

    @native("__os_oop_prefs_has")
    static fun has(key: String): Bool

    @native("__os_oop_prefs_remove")
    static fun remove(key: String): Void

    @native("__os_oop_prefs_clear")
    static fun clear(): Void
}`,
  natives: ({ api }) => ({
    // OsData
    __os_oop_data_exists: (path) => api.data.exists(asString(path)) === 1,
    __os_oop_data_read_text: (path) => api.data.readText(asString(path)),
    __os_oop_data_write_text: (path, data) => {
      api.data.writeText(asString(path), asString(data));
    },
    __os_oop_data_remove: (path) => api.data.remove(asString(path)) === 1,
    __os_oop_data_mkdir: (path) => api.data.mkdir(asString(path)) === 1,
    __os_oop_data_list: (dir) => api.data.listEntries(asString(dir)).map(toFsEntryDto),
    __os_oop_data_stat: (path) => {
      const clean = asString(path);
      const entry = api.data.statEntry(clean);
      if (!entry) return null;
      return {
        path: String(entry.path ?? clean),
        kind: String(entry.kind ?? "file"),
        size: typeof entry.size === "number" && Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
        updatedAt:
          typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
            ? Math.trunc(entry.updatedAt)
            : 0,
      };
    },
    __os_oop_data_clear: () => {
      api.data.clear();
    },
    __os_oop_data_usage: () => Math.trunc(api.data.usage()),

    // OsPreferences
    __os_oop_prefs_set_string: (key, value) => {
      const prefs = readPrefsToEdit(api);
      prefs[asString(key)] = asString(value);
      api.data.writeJson(PREFS_FILE, prefs, false);
    },
    __os_oop_prefs_get_string: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>(PREFS_FILE, {});
      const val = prefs[asString(key)];
      return typeof val === "string" ? val : asString(fallback);
    },
    __os_oop_prefs_set_int: (key, value) => {
      const prefs = readPrefsToEdit(api);
      prefs[asString(key)] = Math.trunc(asNumber(value));
      api.data.writeJson(PREFS_FILE, prefs, false);
    },
    __os_oop_prefs_get_int: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>(PREFS_FILE, {});
      const val = prefs[asString(key)];
      return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : Math.trunc(asNumber(fallback));
    },
    __os_oop_prefs_set_bool: (key, value) => {
      const prefs = readPrefsToEdit(api);
      prefs[asString(key)] = Boolean(value);
      api.data.writeJson(PREFS_FILE, prefs, false);
    },
    __os_oop_prefs_get_bool: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>(PREFS_FILE, {});
      const val = prefs[asString(key)];
      return typeof val === "boolean" ? val : Boolean(fallback);
    },
    __os_oop_prefs_has: (key) => {
      const prefs = api.data.readJson<Record<string, unknown>>(PREFS_FILE, {});
      return Object.prototype.hasOwnProperty.call(prefs, asString(key));
    },
    __os_oop_prefs_remove: (key) => {
      const prefs = readPrefsToEdit(api);
      if (Object.prototype.hasOwnProperty.call(prefs, asString(key))) {
        delete prefs[asString(key)];
        api.data.writeJson(PREFS_FILE, prefs, false);
      }
    },
    __os_oop_prefs_clear: () => {
      api.data.writeJson(PREFS_FILE, {}, false);
    },
  }),
});
