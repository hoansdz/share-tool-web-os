import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Server-side static service `OsHttp` for SSRF-guarded HTTP GET/HEAD requests.
 * Registered ONLY in `schedule` and `server` compiler targets.
 * Requires the `network` permission in the Schedule manifest.
 */
export const OS_HTTP_SERVER_SDK_SOURCE = `
@native("__http_request")
fun __http_request(method: String, url: String, timeoutSeconds: Int, followRedirects: Bool, maxBytes: Int): String

@no_constructor
class OsHttp {
    static fun get(url: String, timeoutSeconds: Int = 15, followRedirects: Bool = false): String {
        return __http_request("GET", url, timeoutSeconds, followRedirects, 65536)
    }
    static fun head(url: String, timeoutSeconds: Int = 15, followRedirects: Bool = false): String {
        return __http_request("HEAD", url, timeoutSeconds, followRedirects, 0)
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

export function createServerHttpStubs(): Record<string, AutolangNativeFunc> {
  return {
    __http_request: () =>
      JSON.stringify({
        ok: false,
        statusCode: 0,
        statusText: "",
        durationMs: 0,
        finalUrl: "",
        errorType: "PERMISSION_DENIED",
        error: "OsHttp chỉ khả dụng trên Scheduler Server",
      }),
  };
}
