/**
 * Server-side static service `OsHttp` for SSRF-guarded HTTP GET/HEAD requests.
 * Registered ONLY in `schedule` and `server` compiler targets.
 * Requires the `network` permission in the Schedule manifest.
 */
export const OS_HTTP_SERVER_SDK_SOURCE = `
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
`;
