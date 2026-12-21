import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Server-side static service `OsCache` (shared TTL cache between Schedule runs).
 * Registered ONLY in `schedule` and `server` compiler targets.
 */
export const OS_CACHE_SERVER_SDK_SOURCE = `
@native("__cache_set")
fun __cache_set(key: String, value: String, ttlSeconds: Int): Bool

@native("__cache_get")
fun __cache_get(key: String, defaultValue: String): String

@native("__cache_has")
fun __cache_has(key: String): Bool

@native("__cache_remove")
fun __cache_remove(key: String): Bool

@native("__cache_clear")
fun __cache_clear(): Bool

@native("__cache_keys")
fun __cache_keys(): String

@native("__cache_ttl")
fun __cache_ttl(key: String): Int

@native("__cache_get_usage")
fun __cache_get_usage(): Int

@native("__cache_get_quota")
fun __cache_get_quota(): Int

@no_constructor
class OsCache {
    static fun set(key: String, value: String, ttlSeconds: Int = 300): Bool {
        return __cache_set(key, value, ttlSeconds)
    }
    static fun get(key: String, defaultValue: String = ""): String {
        return __cache_get(key, defaultValue)
    }
    static fun has(key: String): Bool {
        return __cache_has(key)
    }
    static fun remove(key: String): Bool {
        return __cache_remove(key)
    }
    static fun clear(): Bool {
        return __cache_clear()
    }
    static fun keys(): String {
        return __cache_keys()
    }
    static fun ttl(key: String): Int {
        return __cache_ttl(key)
    }
    static fun getUsage(): Int {
        return __cache_get_usage()
    }
    static fun getQuota(): Int {
        return __cache_get_quota()
    }
}
`;

export function createServerCacheStubs(): Record<string, AutolangNativeFunc> {
  return {
    __cache_set: () => true,
    __cache_get: (_key, def) => String(def ?? ""),
    __cache_has: () => false,
    __cache_remove: () => true,
    __cache_clear: () => true,
    __cache_keys: () => "[]",
    __cache_ttl: () => -1,
    __cache_get_usage: () => 0,
    __cache_get_quota: () => 10 * 1024 * 1024,
  };
}
