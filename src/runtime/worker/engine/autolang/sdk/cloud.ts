import { createCloudNativeBindings, OS_CLOUD_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/shared/os-cloud";
import { withAsyncBindings, withAsyncMethods } from "../framework/async-methods";
import { defineAutolangModule } from "../framework/define";

export const OS_CLOUD = defineAutolangModule({
  id: "os/cloud",
  category: "os",
  autoImport: false,
  description: "Kho tệp và key-value trên đám mây, dùng chung giữa ứng dụng và lịch: OsCloud",
  deps: ["os/core", "os/async"],
  services: {
    OsCloud: "Kho đám mây riêng của ứng dụng, dùng chung với script lịch (tối đa 200 MB).",
  },
  source: withAsyncMethods(OS_CLOUD_SDK_SOURCE),
  natives: ({ host }) => withAsyncBindings("cloud", createCloudNativeBindings(host.cloud), host.async),
});
