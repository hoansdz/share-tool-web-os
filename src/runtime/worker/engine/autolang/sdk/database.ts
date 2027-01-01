import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_DB = defineAutolangModule({
  id: "os/db",
  category: "os",
  autoImport: false,
  description: "Cơ sở dữ liệu JSON riêng theo collection: OsDb, DbPage",
  deps: ["os/core"],
  services: {
    OsDb: "Kho lưu trữ bản ghi JSON riêng theo nhóm.",
  },
  source: `class DbPage(val itemsJson: String, val total: Int, val offset: Int, val limit: Int, val hasMore: Bool)

@no_constructor
class OsDb {
    @native("__os_oop_db_put")
    static fun put(collection: String, id: String, valueJson: String): String

    @native("__os_oop_db_get")
    static fun get(collection: String, id: String): String

    @native("__os_oop_db_get_or_null")
    static fun getOrNull(collection: String, id: String): String?

    @native("__os_oop_db_exists")
    static fun exists(collection: String, id: String): Bool

    @native("__os_oop_db_update")
    static fun update(collection: String, id: String, patchJson: String): String

    @native("__os_oop_db_update_or_null")
    static fun updateOrNull(collection: String, id: String, patchJson: String): String?

    @native("__os_oop_db_remove")
    static fun remove(collection: String, id: String): Bool

    @native("__os_oop_db_list")
    static fun list(collection: String, filterJson: String = ""): String

    // sortBy: "id", "createdAt", "updatedAt" or a field of the stored value, such as "title".
    @native("__os_oop_db_query")
    static fun query(
        collection: String,
        filterJson: String = "",
        sortBy: String = "id",
        sortDir: String = "asc",
        offset: Int = 0,
        limit: Int = 50
    ): String

    @native("__os_oop_db_count")
    static fun count(collection: String): Int

    @native("__os_oop_db_clear")
    static fun clear(collection: String): Int
}`,
  natives: ({ api }) => {
    const get = (collection: unknown, id: unknown): string | null => {
      const rec = api.db.get(asString(collection), asString(id));
      return rec ? JSON.stringify(rec) : null;
    };
    const update = (collection: unknown, id: unknown, patchJson: unknown): string | null => {
      const parsed: unknown = JSON.parse(asString(patchJson));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Dữ liệu cập nhật phải là đối tượng JSON.");
      }
      const updated = api.db.update(asString(collection), asString(id), parsed as Record<string, unknown>);
      return updated ? JSON.stringify(updated) : null;
    };
    return {
    __os_oop_db_put: (collection, id, valueJson) => {
      const parsed: unknown = JSON.parse(asString(valueJson));
      if (parsed === undefined) throw new Error("Giá trị phải là JSON hợp lệ.");
      return JSON.stringify(api.db.put(asString(collection), asString(id), parsed));
    },
    __os_oop_db_get: (collection, id) => get(collection, id) ?? "",
    __os_oop_db_get_or_null: get,
    __os_oop_db_exists: (collection, id) => api.db.exists(asString(collection), asString(id)),
    __os_oop_db_update: (collection, id, patchJson) => update(collection, id, patchJson) ?? "",
    __os_oop_db_update_or_null: update,
    __os_oop_db_remove: (collection, id) => api.db.remove(asString(collection), asString(id)),
    __os_oop_db_list: (collection, filterJson) =>
      JSON.stringify(api.db.list(asString(collection), asString(filterJson))),
    __os_oop_db_query: (collection, filterJson, sortBy, sortDir, offset, limit) => {
      const safeSortDir = asString(sortDir) === "desc" ? "desc" : "asc";
      return JSON.stringify(
        api.db.query(asString(collection), {
          filter: asString(filterJson),
          sortBy: asString(sortBy).trim() || "id",
          sortDir: safeSortDir,
          offset: asNumber(offset),
          limit: asNumber(limit),
        }),
      );
    },
    __os_oop_db_count: (collection) => api.db.count(asString(collection)),
    __os_oop_db_clear: (collection) => api.db.clear(asString(collection)),
    };
  },
});
