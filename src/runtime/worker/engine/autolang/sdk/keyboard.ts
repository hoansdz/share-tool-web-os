import { asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_KEYBOARD = defineAutolangModule({
  id: "os/keyboard",
  category: "os",
  autoImport: false,
  description: "Đăng ký phím tắt cục bộ: OsKeyboard",
  deps: ["os/core"],
  services: {
    OsKeyboard: "Đăng ký phím tắt của ứng dụng; kết quả về onShortcut(id).",
  },
  source: `@no_constructor
class OsKeyboard {
    @native("__os_oop_keyboard_register")
    static fun register(id: String, shortcut: String): Void

    @native("__os_oop_keyboard_unregister")
    static fun unregister(id: String): Void

    @native("__os_oop_keyboard_clear")
    static fun clear(): Void

    @native("__os_oop_keyboard_list_json")
    static fun listJson(): String
}`,
  natives: ({ host }) => ({
    __os_oop_keyboard_register: (id, shortcut) => {
      host.keyboard?.register(asString(id), asString(shortcut));
    },
    __os_oop_keyboard_unregister: (id) => {
      host.keyboard?.unregister(asString(id));
    },
    __os_oop_keyboard_clear: () => {
      host.keyboard?.clear();
    },
    __os_oop_keyboard_list_json: () => host.keyboard?.listJson() ?? "[]",
  }),
});
