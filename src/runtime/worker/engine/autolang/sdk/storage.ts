import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";
import { toFsEntryDto } from "./fs-entry";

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
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = asString(value);
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_string: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "string" ? val : asString(fallback);
    },
    __os_oop_prefs_set_int: (key, value) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = Math.trunc(asNumber(value));
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_int: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : Math.trunc(asNumber(fallback));
    },
    __os_oop_prefs_set_bool: (key, value) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = Boolean(value);
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_bool: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "boolean" ? val : Boolean(fallback);
    },
    __os_oop_prefs_has: (key) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      return Object.prototype.hasOwnProperty.call(prefs, asString(key));
    },
    __os_oop_prefs_remove: (key) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      if (Object.prototype.hasOwnProperty.call(prefs, asString(key))) {
        delete prefs[asString(key)];
        api.data.writeJson("preferences.json", prefs, false);
      }
    },
    __os_oop_prefs_clear: () => {
      api.data.writeJson("preferences.json", {}, false);
    },
  }),
});
