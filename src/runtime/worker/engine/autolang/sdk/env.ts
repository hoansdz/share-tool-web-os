import { asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_ENV = defineAutolangModule({
  id: "os/env",
  category: "os",
  autoImport: false,
  description: "Thông tin môi trường và định danh người dùng: OsEnv, OsAuth",
  deps: ["os/core"],
  services: {
    OsEnv: "Đọc hồ sơ môi trường ảo.",
    OsAuth: "Đọc định danh người dùng và kiểm tra quyền hạn.",
  },
  source: `@no_constructor
class OsEnv {
    @native("__os_oop_env_profile")
    static fun profile(): String

    @native("__os_oop_env_sdk_version")
    static fun sdkVersion(): Int

    @native("__os_oop_env_locale")
    static fun locale(): String

    @native("__os_oop_env_timezone")
    static fun timezone(): String

    @native("__os_oop_env_has_capability")
    static fun hasCapability(name: String): Bool
}

@no_constructor
class OsAuth {
    @native("__os_oop_auth_user_id")
    static fun userId(): String

    @native("__os_oop_auth_can")
    static fun can(key: String): Bool
}`,
  natives: ({ api }) => ({
    // OsEnv
    __os_oop_env_profile: () => api.env.profile(),
    __os_oop_env_sdk_version: () => api.env.sdkVersion(),
    __os_oop_env_locale: () => api.env.locale(),
    __os_oop_env_timezone: () => api.env.timezone(),
    __os_oop_env_has_capability: (name) => api.env.hasCapability(asString(name)),

    // OsAuth
    __os_oop_auth_user_id: () => api.auth.userId(),
    __os_oop_auth_can: (key) => api.auth.can(asString(key)),
  }),
});
