import type { AutolangModuleDef } from "../framework/types";
import { extractNativeNames } from "../framework/types";
import { OS_CLIPBOARD_SOURCE } from "./clipboard";
import { OS_CORE_SOURCE } from "./core";
import { OS_DB_SOURCE } from "./database";
import { OS_DIALOG_SOURCE } from "./dialog";
import { OS_EDITOR_SOURCE } from "./editor";
import { OS_ENV_SOURCE } from "./env";
import { OS_FS_SOURCE } from "./filesystem";
import { OS_KEYBOARD_SOURCE } from "./keyboard";
import { OS_NET_SOURCE } from "./network";
import { OS_SCHEDULE_SOURCE } from "./schedule";
import { OS_STORAGE_SOURCE } from "./storage";
import { OS_THEME_SOURCE } from "./theme";
import { OS_TIME_SOURCE } from "./time";

function mod(
  id: string,
  autoImport: boolean,
  description: string,
  deps: readonly string[],
  source: string,
): AutolangModuleDef {
  return {
    id,
    autoImport,
    description,
    category: "os",
    deps,
    source,
    nativeNames: extractNativeNames(source),
  };
}

/**
 * Single registry for all Autolang OS SDK modules.
 * Default modules (`os/core`, `os/storage`, `os/time`, `os/theme`) are always
 * available via `autoImport: true`. Specialized modules require explicit `@import`.
 */
export const SDK_MODULES: readonly AutolangModuleDef[] = [
  mod("os/core", true, "Dịch vụ lõi: Os, OsUi, OsState, OsWindow, OsApp, Tone, EventInfo, Viewport", [], OS_CORE_SOURCE),
  mod("os/storage", true, "Kho lưu trữ riêng ứng dụng: OsData, OsPreferences, FsEntry", ["os/core"], OS_STORAGE_SOURCE),
  mod("os/time", true, "Thời gian và hẹn giờ: OsTime, OsTimer", ["os/core"], OS_TIME_SOURCE),
  mod("os/theme", true, "Chủ đề giao diện: OsTheme", ["os/core"], OS_THEME_SOURCE),

  mod("os/fs", false, "Hệ thống tệp ảo, đường dẫn, tìm kiếm và FilePicker: OsFs, OsPath, OsSearch, FilePicker", ["os/core", "os/storage", "app/core"], OS_FS_SOURCE),
  mod("os/db", false, "Cơ sở dữ liệu JSON riêng theo collection: OsDb, DbPage", ["os/core"], OS_DB_SOURCE),
  mod("os/net", false, "Yêu cầu mạng ảo theo quyền manifest: OsNet", ["os/core"], OS_NET_SOURCE),
  mod("os/schedule", false, "Lịch nhắc việc và hàng đợi tác vụ Edge Function: OsSchedule, TaskAction", ["os/core"], OS_SCHEDULE_SOURCE),
  mod("os/dialog", false, "Hộp thoại tệp, thư mục và xác nhận hệ thống: OsDialog", ["os/core"], OS_DIALOG_SOURCE),
  mod("os/editor", false, "Định dạng, tô sáng cú pháp và phân tích văn bản: OsEditor, OsFormat, OsText", ["os/core"], OS_EDITOR_SOURCE),
  mod("os/clipboard", false, "Bộ nhớ tạm: OsClipboard", ["os/core"], OS_CLIPBOARD_SOURCE),
  mod("os/keyboard", false, "Đăng ký phím tắt cục bộ: OsKeyboard", ["os/core"], OS_KEYBOARD_SOURCE),
  mod("os/env", false, "Thông tin môi trường và định danh người dùng: OsEnv, OsAuth", ["os/core"], OS_ENV_SOURCE),
];
