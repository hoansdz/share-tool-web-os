import { defineAutolangModule } from "../framework/define";

export const OS_THEME = defineAutolangModule({
  id: "os/theme",
  category: "os",
  autoImport: true,
  description: "Chủ đề giao diện: OsTheme",
  deps: ["os/core"],
  services: {
    OsTheme: "Đọc chế độ sáng/tối và màu của giao diện hệ thống.",
  },
  source: `@no_constructor
class OsTheme {
    @native("__os_oop_theme_is_dark")
    static fun isDark(): Bool

    @native("__os_oop_theme_mode")
    static fun mode(): String

    @native("__os_oop_theme_primary")
    static fun primary(): String

    @native("__os_oop_theme_background")
    static fun background(): String

    @native("__os_oop_theme_foreground")
    static fun foreground(): String

    @native("__os_oop_theme_accent")
    static fun accent(): String
}`,
  natives: ({ host }) => ({
    __os_oop_theme_is_dark: () => host.theme?.isDark() ?? false,
    __os_oop_theme_mode: () => host.theme?.mode() ?? "light",
    __os_oop_theme_primary: () => host.theme?.primary() ?? "#0a6cf0",
    __os_oop_theme_background: () => host.theme?.background() ?? "#f5f7fa",
    __os_oop_theme_foreground: () => host.theme?.foreground() ?? "#0f172a",
    __os_oop_theme_accent: () => host.theme?.accent() ?? "#4f46e5",
  }),
});
