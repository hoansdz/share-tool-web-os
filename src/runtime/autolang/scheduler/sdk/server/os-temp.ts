import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Server-side static service `OsTemp` (ephemeral filesystem on Render).
 * Registered ONLY in `schedule` and `server` compiler targets.
 */
export const OS_TEMP_SERVER_SDK_SOURCE = `
@native("__temp_write_text")
fun __temp_write_text(path: String, content: String): Bool

@native("__temp_read_text")
fun __temp_read_text(path: String): String

@native("__temp_append_text")
fun __temp_append_text(path: String, content: String): Bool

@native("__temp_write_base64")
fun __temp_write_base64(path: String, content: String): Bool

@native("__temp_read_base64")
fun __temp_read_base64(path: String): String

@native("__temp_exists")
fun __temp_exists(path: String): Bool

@native("__temp_delete")
fun __temp_delete(path: String): Bool

@native("__temp_list")
fun __temp_list(path: String): String

@native("__temp_size")
fun __temp_size(path: String): Int

@native("__temp_mkdir")
fun __temp_mkdir(path: String): Bool

@native("__temp_copy")
fun __temp_copy(source: String, destination: String): Bool

@native("__temp_move")
fun __temp_move(source: String, destination: String): Bool

@native("__temp_clear")
fun __temp_clear(): Bool

@native("__temp_get_usage")
fun __temp_get_usage(): Int

@native("__temp_get_quota")
fun __temp_get_quota(): Int

@native("__temp_download_from_cloud")
fun __temp_download_from_cloud(cloudPath: String, tempPath: String): Bool

@native("__temp_upload_to_cloud")
fun __temp_upload_to_cloud(tempPath: String, cloudPath: String): Bool

@no_constructor
class OsTemp {
    static fun writeText(path: String, content: String): Bool {
        return __temp_write_text(path, content)
    }
    static fun readText(path: String): String {
        return __temp_read_text(path)
    }
    static fun appendText(path: String, content: String): Bool {
        return __temp_append_text(path, content)
    }
    static fun writeBase64(path: String, content: String): Bool {
        return __temp_write_base64(path, content)
    }
    static fun readBase64(path: String): String {
        return __temp_read_base64(path)
    }
    static fun exists(path: String): Bool {
        return __temp_exists(path)
    }
    static fun delete(path: String): Bool {
        return __temp_delete(path)
    }
    static fun list(path: String = ""): String {
        return __temp_list(path)
    }
    static fun size(path: String): Int {
        return __temp_size(path)
    }
    static fun mkdir(path: String): Bool {
        return __temp_mkdir(path)
    }
    static fun copy(source: String, destination: String): Bool {
        return __temp_copy(source, destination)
    }
    static fun move(source: String, destination: String): Bool {
        return __temp_move(source, destination)
    }
    static fun clear(): Bool {
        return __temp_clear()
    }
    static fun getUsage(): Int {
        return __temp_get_usage()
    }
    static fun getQuota(): Int {
        return __temp_get_quota()
    }
    static fun downloadFromCloud(cloudPath: String, tempPath: String): Bool {
        return __temp_download_from_cloud(cloudPath, tempPath)
    }
    static fun uploadToCloud(tempPath: String, cloudPath: String): Bool {
        return __temp_upload_to_cloud(tempPath, cloudPath)
    }
}
`;

export function createServerTempStubs(): Record<string, AutolangNativeFunc> {
  return {
    __temp_write_text: () => true,
    __temp_read_text: () => "",
    __temp_append_text: () => true,
    __temp_write_base64: () => true,
    __temp_read_base64: () => "",
    __temp_exists: () => false,
    __temp_delete: () => true,
    __temp_list: () => "[]",
    __temp_size: () => 0,
    __temp_mkdir: () => true,
    __temp_copy: () => true,
    __temp_move: () => true,
    __temp_clear: () => true,
    __temp_get_usage: () => 0,
    __temp_get_quota: () => 50 * 1024 * 1024,
    __temp_download_from_cloud: () => true,
    __temp_upload_to_cloud: () => true,
  };
}
