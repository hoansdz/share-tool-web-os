import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_INTENT = defineAutolangModule({
  id: "os/intent",
  category: "os",
  autoImport: true,
  description: "Gọi ứng dụng khác xử lý tác vụ và trả văn bản về qua onAsyncResult: OsIntent, IntentRequest",
  deps: ["os/core", "os/async"],
  services: {
    OsIntent: "Mở ứng dụng khác để xử lý một tác vụ (ví dụ viết văn bản) và nhận kết quả ở onAsyncResult.",
  },
  source: `/** Thông tin yêu cầu mà ứng dụng xử lý nhận được khi mở từ OsIntent. */
class IntentRequest(val action: String, val data: String, val callerName: String)

@no_constructor
class OsIntent {
    @native("__intent_start")
    static fun start(requestId: String, action: String, dataJson: String, appId: String = ""): Void

    @native("__intent_edit_text")
    static fun editText(requestId: String, text: String, title: String = "", minWords: Int = 0): Void

    @native("__intent_request")
    static fun __requestRaw(): IntentRequest?

    static fun request(): IntentRequest? {
        val req = OsIntent.__requestRaw()
        if (req == null) { return null }
        return IntentRequest(req.action + "", req.data + "", req.callerName + "")
    }

    @native("__intent_finish")
    static fun finish(text: String): Void

    @native("__intent_cancel")
    static fun cancel(): Void
}`,
  natives: ({ host }) => ({
    __intent_start: (requestId, action, dataJson, appId) => {
      if (!host.intent) throw new Error("UNSUPPORTED: Môi trường này không hỗ trợ gọi ứng dụng khác.");
      host.intent.start(asString(requestId), asString(action), asString(dataJson), asString(appId));
    },
    __intent_edit_text: (requestId, text, title, minWords) => {
      if (!host.intent) throw new Error("UNSUPPORTED: Môi trường này không hỗ trợ gọi ứng dụng khác.");
      host.intent.editText(asString(requestId), asString(text), asString(title), Math.trunc(asNumber(minWords)));
    },
    __intent_request: () => {
      const req = host.intent?.request();
      if (!req) return null;
      return {
        action: String(req.action ?? ""),
        data: String(req.data ?? ""),
        callerName: String(req.callerName ?? ""),
      };
    },
    __intent_finish: (text) => {
      if (!host.intent) throw new Error("UNSUPPORTED: Môi trường này không hỗ trợ gọi ứng dụng khác.");
      host.intent.finish(asString(text));
    },
    __intent_cancel: () => {
      host.intent?.cancel();
    },
  }),
});
