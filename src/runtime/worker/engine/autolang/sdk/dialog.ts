import { asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_DIALOG = defineAutolangModule({
  id: "os/dialog",
  category: "os",
  autoImport: false,
  description: "Hộp thoại tệp, thư mục và xác nhận hệ thống: OsDialog",
  deps: ["os/core"],
  services: {
    OsDialog: "Hộp thoại chọn tệp, chọn thư mục và xác nhận dùng chung.",
  },
  source: `@no_constructor
class OsDialog {
    @native("__os_oop_dialog_open_file")
    static fun openFile(requestId: String = "dialog.open", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_save_file")
    static fun saveFile(requestId: String = "dialog.save", initialPath: String = "", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_select_folder")
    static fun selectFolder(requestId: String = "dialog.folder", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_confirm")
    static fun confirm(
        requestId: String = "dialog.confirm",
        title: String = "Xác nhận",
        message: String = "",
        confirmLabel: String = "Xác nhận",
        cancelLabel: String = "Hủy",
        danger: Bool = false
    ): Void

    @native("__os_oop_dialog_responded")
    static fun responded(requestId: String): Bool

    @native("__os_oop_dialog_result")
    static fun result(requestId: String): String

    @native("__os_oop_dialog_confirmed")
    static fun confirmed(requestId: String): Bool
}`,
  natives: ({ api }) => ({
    __os_oop_dialog_open_file: (requestId, startDir, title) => {
      api.dialog.openFile(asString(requestId), asString(startDir), asString(title));
    },
    __os_oop_dialog_save_file: (requestId, initialPath, startDir, title) => {
      api.dialog.saveFile(asString(requestId), asString(initialPath), asString(startDir), asString(title));
    },
    __os_oop_dialog_select_folder: (requestId, startDir, title) => {
      api.dialog.selectFolder(asString(requestId), asString(startDir), asString(title));
    },
    __os_oop_dialog_confirm: (requestId, title, message, confirmLabel, cancelLabel, danger) => {
      api.dialog.confirm(
        asString(requestId),
        asString(title),
        asString(message),
        asString(confirmLabel),
        asString(cancelLabel),
        Boolean(danger),
      );
    },
    __os_oop_dialog_responded: (requestId) => api.dialog.responded(asString(requestId)),
    __os_oop_dialog_result: (requestId) => api.dialog.result(asString(requestId)),
    __os_oop_dialog_confirmed: (requestId) => api.dialog.confirmed(asString(requestId)),
  }),
});
