import { createAiNativeBindings, OS_AI_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/shared/os-ai";
import { withAsyncBindings, withAsyncMethods } from "../framework/async-methods";
import { defineAutolangModule } from "../framework/define";

export const OS_AI = defineAutolangModule({
  id: "os/ai",
  category: "os",
  autoImport: false,
  description: "Gọi trợ lý AI qua máy chủ (cần quyền ai): OsAi",
  deps: ["os/core", "os/async"],
  services: {
    OsAi: "Gọi AI tạo văn bản hoặc JSON có cấu trúc qua máy chủ (cần quyền ai).",
  },
  source: withAsyncMethods(OS_AI_SDK_SOURCE),
  natives: ({ host }) => withAsyncBindings("ai", createAiNativeBindings(host.ai), host.async),
});
