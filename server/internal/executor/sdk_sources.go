package executor

import (
	"errors"
	"fmt"
	"strconv"
)

const OsCacheServerSDKSource = `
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
`

const OsTempServerSDKSource = `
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
`

const OsCloudServerSDKSource = `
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
`

func buildCacheNatives(call RPCCaller, onFail func(string)) map[string]any {
	invoke := func(method string, args ...string) string {
		if call == nil {
			onFail("STORAGE_UNAVAILABLE: Dịch vụ OsCache chưa được kết nối")
			return ""
		}
		val, err := call("cache", method, args...)
		if err != nil {
			onFail(err.Error())
			return ""
		}
		return val
	}
	return map[string]any{
		"__cache_set": func(k, v string, ttl int64) bool {
			return invoke("set", k, v, strconv.FormatInt(ttl, 10)) == "true"
		},
		"__cache_get": func(k, def string) string {
			return invoke("get", k, def)
		},
		"__cache_has": func(k string) bool {
			return invoke("has", k) == "true"
		},
		"__cache_remove": func(k string) bool {
			return invoke("remove", k) == "true"
		},
		"__cache_clear": func() bool {
			return invoke("clear") == "true"
		},
		"__cache_keys": func() string {
			val := invoke("keys")
			if val == "" {
				return "[]"
			}
			return val
		},
		"__cache_ttl": func(k string) int64 {
			raw := invoke("ttl", k)
			v, err := strconv.ParseInt(raw, 10, 64)
			if err != nil {
				return -1
			}
			return v
		},
		"__cache_get_usage": func() int64 {
			v, _ := strconv.ParseInt(invoke("getUsage"), 10, 64)
			return v
		},
		"__cache_get_quota": func() int64 {
			v, _ := strconv.ParseInt(invoke("getQuota"), 10, 64)
			return v
		},
	}
}

func buildTempNatives(call RPCCaller, onFail func(string)) map[string]any {
	invoke := func(method string, args ...string) string {
		if call == nil {
			onFail("STORAGE_UNAVAILABLE: Dịch vụ OsTemp chưa được kết nối")
			return ""
		}
		val, err := call("temp", method, args...)
		if err != nil {
			onFail(err.Error())
			return ""
		}
		return val
	}
	return map[string]any{
		"__temp_write_text":   func(p, c string) bool { return invoke("writeText", p, c) == "true" },
		"__temp_read_text":    func(p string) string { return invoke("readText", p) },
		"__temp_append_text":  func(p, c string) bool { return invoke("appendText", p, c) == "true" },
		"__temp_write_base64": func(p, c string) bool { return invoke("writeBase64", p, c) == "true" },
		"__temp_read_base64":  func(p string) string { return invoke("readBase64", p) },
		"__temp_exists":       func(p string) bool { return invoke("exists", p) == "true" },
		"__temp_delete":       func(p string) bool { return invoke("delete", p) == "true" },
		"__temp_list": func(p string) string {
			val := invoke("list", p)
			if val == "" {
				return "[]"
			}
			return val
		},
		"__temp_size": func(p string) int64 {
			v, _ := strconv.ParseInt(invoke("size", p), 10, 64)
			return v
		},
		"__temp_mkdir": func(p string) bool { return invoke("mkdir", p) == "true" },
		"__temp_copy":  func(src, dst string) bool { return invoke("copy", src, dst) == "true" },
		"__temp_move":  func(src, dst string) bool { return invoke("move", src, dst) == "true" },
		"__temp_clear": func() bool { return invoke("clear") == "true" },
		"__temp_get_usage": func() int64 {
			v, _ := strconv.ParseInt(invoke("getUsage"), 10, 64)
			return v
		},
		"__temp_get_quota": func() int64 {
			v, _ := strconv.ParseInt(invoke("getQuota"), 10, 64)
			return v
		},
		"__temp_download_from_cloud": func(cp, tp string) bool { return invoke("downloadFromCloud", cp, tp) == "true" },
		"__temp_upload_to_cloud":     func(tp, cp string) bool { return invoke("uploadToCloud", tp, cp) == "true" },
	}
}

// buildCloudNatives reports every storage error as an Autolang exception. A failed read must stop the
// script (or reach its try/catch): carrying on with "" or false would look like a missing file.
func buildCloudNatives(call RPCCaller) map[string]any {
	invoke := func(method string, args ...string) (string, error) {
		if call == nil {
			return "", errors.New("STORAGE_UNAVAILABLE: Dịch vụ OsCloud chưa được kết nối")
		}
		return call("cloud", method, args...)
	}
	isTrue := func(method string, args ...string) (bool, error) {
		val, err := invoke(method, args...)
		return err == nil && val == "true", err
	}
	jsonList := func(method string, args ...string) (string, error) {
		val, err := invoke(method, args...)
		if err == nil && val == "" {
			val = "[]"
		}
		return val, err
	}
	integer := func(def int64, method string, args ...string) (int64, error) {
		val, err := invoke(method, args...)
		if err != nil {
			return def, err
		}
		if v, parseErr := strconv.ParseInt(val, 10, 64); parseErr == nil {
			return v, nil
		}
		return def, nil
	}
	return map[string]any{
		"__cloud_write_text":    func(p, c string) (bool, error) { return isTrue("writeText", p, c) },
		"__cloud_read_text":     func(p string) (string, error) { return invoke("readText", p) },
		"__cloud_write_base64":  func(p, c string) (bool, error) { return isTrue("writeBase64", p, c) },
		"__cloud_read_base64":   func(p string) (string, error) { return invoke("readBase64", p) },
		"__cloud_exists":        func(p string) (bool, error) { return isTrue("exists", p) },
		"__cloud_delete":        func(p string) (bool, error) { return isTrue("delete", p) },
		"__cloud_list":          func(p string) (string, error) { return jsonList("list", p) },
		"__cloud_read_shared":   func(appID, p string) (string, error) { return invoke("readShared", appID, p) },
		"__cloud_exists_shared": func(appID, p string) (bool, error) { return isTrue("existsShared", appID, p) },
		"__cloud_list_shared":   func(appID, p string) (string, error) { return jsonList("listShared", appID, p) },
		"__cloud_size":          func(p string) (int64, error) { return integer(0, "size", p) },
		"__cloud_copy":          func(src, dst string) (bool, error) { return isTrue("copy", src, dst) },
		"__cloud_move":          func(src, dst string) (bool, error) { return isTrue("move", src, dst) },
		"__cloud_get_usage":     func() (int64, error) { return integer(0, "getUsage") },
		"__cloud_get_quota":     func() (int64, error) { return integer(0, "getQuota") },
		"__cloud_set":           func(k, v string) (bool, error) { return isTrue("set", k, v, "string") },
		"__cloud_get":           func(k, def string) (string, error) { return invoke("get", k, def) },
		"__cloud_set_int": func(k string, v int64) (bool, error) {
			return isTrue("set", k, strconv.FormatInt(v, 10), "int")
		},
		"__cloud_get_int": func(k string, def int64) (int64, error) {
			return integer(def, "get", k, strconv.FormatInt(def, 10))
		},
		"__cloud_set_double": func(k string, v float64) (bool, error) {
			return isTrue("set", k, fmt.Sprintf("%g", v), "double")
		},
		"__cloud_get_double": func(k string, def float64) (float64, error) {
			raw, err := invoke("get", k, fmt.Sprintf("%g", def))
			if err != nil {
				return def, err
			}
			if v, parseErr := strconv.ParseFloat(raw, 64); parseErr == nil {
				return v, nil
			}
			return def, nil
		},
		"__cloud_set_bool": func(k string, v bool) (bool, error) {
			return isTrue("set", k, strconv.FormatBool(v), "bool")
		},
		"__cloud_get_bool": func(k string, def bool) (bool, error) {
			return isTrue("get", k, strconv.FormatBool(def))
		},
		"__cloud_has":    func(k string) (bool, error) { return isTrue("has", k) },
		"__cloud_remove": func(k string) (bool, error) { return isTrue("remove", k) },
		"__cloud_keys":   func() (string, error) { return jsonList("keys") },
	}
}

const OsHttpServerSDKSource = `
@native("__http_request")
fun __http_request(method: String, url: String, timeoutSeconds: Int, followRedirects: Bool, maxBytes: Int): String

@native("__http_get_text")
fun __http_get_text(url: String, timeoutSeconds: Int, followRedirects: Bool, maxBytes: Int): String

@no_constructor
class OsHttp {
    static fun get(url: String, timeoutSeconds: Int = 15, followRedirects: Bool = false): String {
        return __http_request("GET", url, timeoutSeconds, followRedirects, 65536)
    }
    static fun head(url: String, timeoutSeconds: Int = 15, followRedirects: Bool = false): String {
        return __http_request("HEAD", url, timeoutSeconds, followRedirects, 0)
    }
    static fun getText(
        url: String,
        timeoutSeconds: Int = 15,
        followRedirects: Bool = false,
        maxBytes: Int = 65536
    ): String {
        return __http_get_text(url, timeoutSeconds, followRedirects, maxBytes)
    }
    static fun request(
        method: String,
        url: String,
        timeoutSeconds: Int = 15,
        followRedirects: Bool = false,
        maxBytes: Int = 65536
    ): String {
        return __http_request(method, url, timeoutSeconds, followRedirects, maxBytes)
    }
}
`

func buildHttpNatives(call RPCCaller, onFail func(string)) map[string]any {
	return map[string]any{
		"__http_get_text": func(targetURL string, timeoutSeconds int64, followRedirects bool, maxBytes int64) string {
			if call == nil {
				msg := "PERMISSION_DENIED: Dịch vụ OsHttp chưa được kết nối"
				onFail(msg)
				return `{"ok":false,"statusCode":0,"durationMs":0,"errorType":"PERMISSION_DENIED","error":"` + msg + `","body":"","truncated":false}`
			}
			val, err := call(
				"http",
				"getText",
				targetURL,
				strconv.FormatInt(timeoutSeconds, 10),
				strconv.FormatBool(followRedirects),
				strconv.FormatInt(maxBytes, 10),
			)
			if err != nil {
				onFail(err.Error())
				return `{"ok":false,"statusCode":0,"durationMs":0,"errorType":"PERMISSION_DENIED","error":"Yêu cầu HTTP bị từ chối","body":"","truncated":false}`
			}
			return val
		},
		"__http_request": func(method, targetURL string, timeoutSeconds int64, followRedirects bool, maxBytes int64) string {
			if call == nil {
				msg := "PERMISSION_DENIED: Dịch vụ OsHttp chưa được kết nối"
				onFail(msg)
				return `{"ok":false,"statusCode":0,"durationMs":0,"errorType":"PERMISSION_DENIED","error":"` + msg + `"}`
			}
			val, err := call(
				"http",
				"request",
				method,
				targetURL,
				strconv.FormatInt(timeoutSeconds, 10),
				strconv.FormatBool(followRedirects),
				strconv.FormatInt(maxBytes, 10),
			)
			if err != nil {
				onFail(err.Error())
				return `{"ok":false,"statusCode":0,"durationMs":0,"errorType":"PERMISSION_DENIED","error":"Yêu cầu HTTP bị từ chối"}`
			}
			return val
		},
	}
}

const OsAiServerSDKSource = `
@native("__ai_ask")
fun __ai_ask(prompt: String, system: String, maxTokens: Int): String

@native("__ai_ask_json")
fun __ai_ask_json(prompt: String, system: String, maxTokens: Int): String

@native("__ai_remaining")
fun __ai_remaining(): Int

@no_constructor
class OsAi {
    static fun ask(prompt: String, system: String = "", maxTokens: Int = 0): String {
        return __ai_ask(prompt, system, maxTokens)
    }
    static fun askJson(prompt: String, system: String = "", maxTokens: Int = 0): String {
        return __ai_ask_json(prompt, system, maxTokens)
    }
    static fun remaining(): Int {
        return __ai_remaining()
    }
}
`

func buildAINatives(call RPCCaller) map[string]any {
	invoke := func(method string, args ...string) (string, error) {
		if call == nil {
			return "", errors.New("AI_NOT_CONFIGURED: Dịch vụ OsAi chưa được kết nối")
		}
		return call("ai", method, args...)
	}
	return map[string]any{
		"__ai_ask": func(prompt, system string, maxTokens int64) (string, error) {
			return invoke("ask", prompt, system, strconv.FormatInt(maxTokens, 10))
		},
		"__ai_ask_json": func(prompt, system string, maxTokens int64) (string, error) {
			return invoke("askJson", prompt, system, strconv.FormatInt(maxTokens, 10))
		},
		"__ai_remaining": func() (int64, error) {
			raw, err := invoke("remaining")
			if err != nil {
				return 0, err
			}
			v, err := strconv.ParseInt(raw, 10, 64)
			if err != nil {
				return 0, errors.New("AI_BAD_RESPONSE: Không đọc được số lượt AI còn lại")
			}
			return v, nil
		},
	}
}

const OsNotifyServerSDKSource = `
@native("__notify_send")
fun __notify_send(title: String, body: String, key: String): Bool

@no_constructor
class OsNotify {
    static fun send(title: String, body: String = "", key: String = ""): Bool {
        return __notify_send(title, body, key)
    }
}
`

func buildNotifyNatives(call RPCCaller) map[string]any {
	return map[string]any{
		"__notify_send": func(title, body, key string) (bool, error) {
			if call == nil {
				return false, errors.New("NOTIFY_UNAVAILABLE: Dịch vụ OsNotify chưa sẵn sàng")
			}
			raw, err := call("notify", "send", title, body, key)
			if err != nil {
				return false, err
			}
			return raw == "true", nil
		},
	}
}
