import { createCloudNativeBindings, OS_CLOUD_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/shared/os-cloud";
import { defineAutolangModule } from "../framework/define";

export const OS_CLOUD = defineAutolangModule({
  id: "os/cloud",
  category: "os",
  autoImport: false,
  description: "Kho tệp và key-value trên đám mây, dùng chung giữa ứng dụng và lịch: OsCloud",
  deps: ["os/core"],
  services: {
    OsCloud: "Kho đám mây riêng của ứng dụng, dùng chung với script lịch (tối đa 100 MB).",
  },
  source: OS_CLOUD_SDK_SOURCE,
  natives: ({ host }) => createCloudNativeBindings(host.cloud),
});
