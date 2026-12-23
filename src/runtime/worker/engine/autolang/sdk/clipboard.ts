import { asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_CLIPBOARD = defineAutolangModule({
  id: "os/clipboard",
  category: "os",
  autoImport: false,
  description: "Bộ nhớ tạm: OsClipboard",
  deps: ["os/core"],
  services: {
    OsClipboard: "Đọc và ghi bộ nhớ tạm.",
  },
  source: `@no_constructor
class OsClipboard {
    @native("__os_oop_clipboard_get")
    static fun get(): String

    @native("__os_oop_clipboard_set")
    static fun set(text: String): Void

    @native("__os_oop_clipboard_clear")
    static fun clear(): Void

    @native("__os_oop_clipboard_has_text")
    static fun hasText(): Bool
}`,
  natives: ({ api }) => ({
    __os_oop_clipboard_get: () => api.clipboard.get(),
    __os_oop_clipboard_set: (text) => {
      api.clipboard.set(asString(text));
    },
    __os_oop_clipboard_clear: () => {
      api.clipboard.clear();
    },
    __os_oop_clipboard_has_text: () => api.clipboard.hasText(),
  }),
});
