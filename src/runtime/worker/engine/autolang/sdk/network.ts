import { asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_NET = defineAutolangModule({
  id: "os/net",
  category: "os",
  autoImport: false,
  description: "Yêu cầu mạng ảo theo quyền manifest: OsNet",
  deps: ["os/core"],
  services: {
    OsNet: "Gọi mạng tới các tên miền đã cấp phép trong manifest.",
  },
  source: `@no_constructor
class OsNet {
    @native("__os_oop_net_fetch")
    static fun fetch(requestJson: String): String

    @native("__os_oop_net_get")
    static fun get(url: String): String

    @native("__os_oop_net_post")
    static fun post(url: String, body: String = ""): String

    @native("__os_oop_net_put")
    static fun put(url: String, body: String = ""): String

    @native("__os_oop_net_patch")
    static fun patch(url: String, body: String = ""): String

    @native("__os_oop_net_del")
    static fun del(url: String): String
}`,
  natives: ({ api }) => ({
    __os_oop_net_fetch: (requestJson) => api.net.fetch(asString(requestJson)),
    __os_oop_net_get: (url) => api.net.fetch(JSON.stringify({ method: "GET", url: asString(url) })),
    __os_oop_net_post: (url, body) => {
      const payload: Record<string, unknown> = { method: "POST", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_put: (url, body) => {
      const payload: Record<string, unknown> = { method: "PUT", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_patch: (url, body) => {
      const payload: Record<string, unknown> = { method: "PATCH", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_del: (url) => api.net.fetch(JSON.stringify({ method: "DELETE", url: asString(url) })),
  }),
});
