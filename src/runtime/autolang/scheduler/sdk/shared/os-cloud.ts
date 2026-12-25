import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAPI } from "../../../../contracts/host-api";

/**
 * Cross-target static service `OsCloud` (Supabase Storage + PostgreSQL KV).
 * Registered in `client`, `schedule`, and `server` targets (NOT in `shared`).
 */
export const OS_CLOUD_SDK_SOURCE = `
@native("__cloud_write_text")
fun __cloud_write_text(path: String, content: String): Bool

@native("__cloud_read_text")
fun __cloud_read_text(path: String): String

@native("__cloud_write_base64")
fun __cloud_write_base64(path: String, content: String): Bool

@native("__cloud_read_base64")
fun __cloud_read_base64(path: String): String

@native("__cloud_exists")
fun __cloud_exists(path: String): Bool

@native("__cloud_delete")
fun __cloud_delete(path: String): Bool

@native("__cloud_list")
fun __cloud_list(path: String): String

@native("__cloud_read_shared")
fun __cloud_read_shared(appId: String, path: String): String

@native("__cloud_exists_shared")
fun __cloud_exists_shared(appId: String, path: String): Bool

@native("__cloud_list_shared")
fun __cloud_list_shared(appId: String, path: String): String

@native("__cloud_size")
fun __cloud_size(path: String): Int

@native("__cloud_copy")
fun __cloud_copy(source: String, destination: String): Bool

@native("__cloud_move")
fun __cloud_move(source: String, destination: String): Bool

@native("__cloud_get_usage")
fun __cloud_get_usage(): Int

@native("__cloud_get_quota")
fun __cloud_get_quota(): Int

@native("__cloud_set")
fun __cloud_set(key: String, value: String): Bool

@native("__cloud_get")
fun __cloud_get(key: String, defaultValue: String): String

@native("__cloud_set_int")
fun __cloud_set_int(key: String, value: Int): Bool

@native("__cloud_get_int")
fun __cloud_get_int(key: String, defaultValue: Int): Int

@native("__cloud_set_double")
fun __cloud_set_double(key: String, value: Double): Bool

@native("__cloud_get_double")
fun __cloud_get_double(key: String, defaultValue: Double): Double

@native("__cloud_set_bool")
fun __cloud_set_bool(key: String, value: Bool): Bool

@native("__cloud_get_bool")
fun __cloud_get_bool(key: String, defaultValue: Bool): Bool

@native("__cloud_has")
fun __cloud_has(key: String): Bool

@native("__cloud_remove")
fun __cloud_remove(key: String): Bool

@native("__cloud_keys")
fun __cloud_keys(): String

@no_constructor
class OsCloud {
    static fun writeText(path: String, content: String): Bool {
        return __cloud_write_text(path, content)
    }
    static fun readText(path: String): String {
        return __cloud_read_text(path)
    }
    static fun writeBase64(path: String, content: String): Bool {
        return __cloud_write_base64(path, content)
    }
    static fun readBase64(path: String): String {
        return __cloud_read_base64(path)
    }
    static fun exists(path: String): Bool {
        return __cloud_exists(path)
    }
    static fun delete(path: String): Bool {
        return __cloud_delete(path)
    }
    static fun list(path: String = ""): String {
        return __cloud_list(path)
    }
    static fun readShared(appId: String, path: String): String {
        return __cloud_read_shared(appId, path)
    }
    static fun existsShared(appId: String, path: String): Bool {
        return __cloud_exists_shared(appId, path)
    }
    static fun listShared(appId: String, path: String): String {
        return __cloud_list_shared(appId, path)
    }
    static fun size(path: String): Int {
        return __cloud_size(path)
    }
    static fun copy(source: String, destination: String): Bool {
        return __cloud_copy(source, destination)
    }
    static fun move(source: String, destination: String): Bool {
        return __cloud_move(source, destination)
    }
    static fun getUsage(): Int {
        return __cloud_get_usage()
    }
    static fun getQuota(): Int {
        return __cloud_get_quota()
    }
    static fun set(key: String, value: String): Bool {
        return __cloud_set(key, value)
    }
    static fun get(key: String, defaultValue: String = ""): String {
        return __cloud_get(key, defaultValue)
    }
    static fun setInt(key: String, value: Int): Bool {
        return __cloud_set_int(key, value)
    }
    static fun getInt(key: String, defaultValue: Int = 0): Int {
        return __cloud_get_int(key, defaultValue)
    }
    static fun setDouble(key: String, value: Double): Bool {
        return __cloud_set_double(key, value)
    }
    static fun getDouble(key: String, defaultValue: Double = 0.0): Double {
        return __cloud_get_double(key, defaultValue)
    }
    static fun setBool(key: String, value: Bool): Bool {
        return __cloud_set_bool(key, value)
    }
    static fun getBool(key: String, defaultValue: Bool = false): Bool {
        return __cloud_get_bool(key, defaultValue)
    }
    static fun has(key: String): Bool {
        return __cloud_has(key)
    }
    static fun remove(key: String): Bool {
        return __cloud_remove(key)
    }
    static fun keys(): String {
        return __cloud_keys()
    }
}
`;

function createCloudStubs(): Record<string, AutolangNativeFunc> {
  return {
    __cloud_write_text: () => true,
    __cloud_read_text: () => "",
    __cloud_write_base64: () => true,
    __cloud_read_base64: () => "",
    __cloud_exists: () => false,
    __cloud_delete: () => true,
    __cloud_list: () => "[]",
    __cloud_read_shared: () => "",
    __cloud_exists_shared: () => false,
    __cloud_list_shared: () => "[]",
    __cloud_size: () => 0,
    __cloud_copy: () => true,
    __cloud_move: () => true,
    __cloud_get_usage: () => 0,
    __cloud_get_quota: () => 200 * 1024 * 1024,
    __cloud_set: () => true,
    __cloud_get: (_k, def) => String(def ?? ""),
    __cloud_set_int: () => true,
    __cloud_get_int: (_k, def) => Number(def ?? 0),
    __cloud_set_double: () => true,
    __cloud_get_double: (_k, def) => Number(def ?? 0),
    __cloud_set_bool: () => true,
    __cloud_get_bool: (_k, def) => Boolean(def ?? false),
    __cloud_has: () => false,
    __cloud_remove: () => true,
    __cloud_keys: () => "[]",
  };
}

/** Bind `OsCloud` to the host bridge; without one it behaves like an empty store. */
export function createCloudNativeBindings(bridge: HostAPI["cloud"]): Record<string, AutolangNativeFunc> {
  if (!bridge) return createCloudStubs();
  return {
    __cloud_write_text: (path, content) => bridge.writeText(String(path ?? ""), String(content ?? "")),
    __cloud_read_text: (path) => bridge.readText(String(path ?? "")),
    __cloud_write_base64: (path, content) => bridge.writeBase64(String(path ?? ""), String(content ?? "")),
    __cloud_read_base64: (path) => bridge.readBase64(String(path ?? "")),
    __cloud_exists: (path) => bridge.exists(String(path ?? "")),
    __cloud_delete: (path) => bridge.delete(String(path ?? "")),
    __cloud_list: (path) => bridge.list(String(path ?? "")),
    __cloud_read_shared: (appId, path) => bridge.readShared(String(appId ?? ""), String(path ?? "")),
    __cloud_exists_shared: (appId, path) => bridge.existsShared(String(appId ?? ""), String(path ?? "")),
    __cloud_list_shared: (appId, path) => bridge.listShared(String(appId ?? ""), String(path ?? "")),
    __cloud_size: (path) => bridge.size(String(path ?? "")),
    __cloud_copy: (src, dst) => bridge.copy(String(src ?? ""), String(dst ?? "")),
    __cloud_move: (src, dst) => bridge.move(String(src ?? ""), String(dst ?? "")),
    __cloud_get_usage: () => bridge.getUsage(),
    __cloud_get_quota: () => bridge.getQuota(),
    __cloud_set: (k, v) => bridge.set(String(k ?? ""), String(v ?? "")),
    __cloud_get: (k, def) => bridge.get(String(k ?? ""), String(def ?? "")),
    __cloud_set_int: (k, v) => bridge.setInt(String(k ?? ""), Number(v ?? 0)),
    __cloud_get_int: (k, def) => bridge.getInt(String(k ?? ""), Number(def ?? 0)),
    __cloud_set_double: (k, v) => bridge.setDouble(String(k ?? ""), Number(v ?? 0)),
    __cloud_get_double: (k, def) => bridge.getDouble(String(k ?? ""), Number(def ?? 0)),
    __cloud_set_bool: (k, v) => bridge.setBool(String(k ?? ""), Boolean(v)),
    __cloud_get_bool: (k, def) => bridge.getBool(String(k ?? ""), Boolean(def)),
    __cloud_has: (k) => bridge.has(String(k ?? "")),
    __cloud_remove: (k) => bridge.remove(String(k ?? "")),
    __cloud_keys: () => bridge.keys(),
  };
}
