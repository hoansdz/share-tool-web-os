import { createAiNativeBindings, OS_AI_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/shared/os-ai";
import { defineAutolangModule } from "../framework/define";

export const OS_AI = defineAutolangModule({
  id: "os/ai",
  category: "os",
  autoImport: false,
  description: "Gọi trợ lý AI qua máy chủ (cần quyền ai): OsAi",
  deps: ["os/core"],
  services: {
    OsAi: "Gọi AI tạo văn bản hoặc JSON có cấu trúc qua máy chủ (cần quyền ai).",
  },
  source: OS_AI_SDK_SOURCE,
  natives: ({ host }) => createAiNativeBindings(host.ai),
});
