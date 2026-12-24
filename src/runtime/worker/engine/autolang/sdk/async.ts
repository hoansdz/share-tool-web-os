import { defineAutolangModule } from "../framework/define";

const NO_RESULT = { ok: false, text: "", error: "", code: "" };

export const OS_ASYNC = defineAutolangModule({
  id: "os/async",
  category: "os",
  autoImport: true,
  description: "Kết quả của các lệnh mạng chạy nền (*Async): OsAsync, AsyncResult",
  deps: ["os/core"],
  services: {
    OsAsync: "Kiểm tra hoặc hủy một lệnh *Async đang chạy, theo mã yêu cầu.",
  },
  source: `/** Kết quả gửi tới onAsyncResult. text là giá trị trả về ở dạng chuỗi; code là mã lỗi, ví dụ "AI_TIMEOUT". */
class AsyncResult(val ok: Bool, val text: String, val error: String, val code: String)

@no_constructor
class OsAsync {
    @native("__async_pending")
    static fun isPending(requestId: String): Bool

    @native("__async_cancel")
    static fun cancel(requestId: String): Void

    @native("__async_ok")
    static fun __ok(): Bool

    @native("__async_text")
    static fun __text(): String

    @native("__async_error")
    static fun __error(): String

    @native("__async_code")
    static fun __code(): String

    static fun __current(): AsyncResult {
        return AsyncResult(OsAsync.__ok(), OsAsync.__text(), OsAsync.__error(), OsAsync.__code())
    }
}`,
  natives: ({ host }) => {
    const current = () => host.async?.current() ?? NO_RESULT;
    return {
      __async_pending: (id) => host.async?.isPending(String(id ?? "")) ?? false,
      __async_cancel: (id) => host.async?.cancel(String(id ?? "")),
      __async_ok: () => current().ok,
      __async_text: () => current().text,
      __async_error: () => current().error,
      __async_code: () => current().code,
    };
  },
});
