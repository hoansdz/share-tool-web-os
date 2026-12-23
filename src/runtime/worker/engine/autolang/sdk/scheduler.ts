import { OS_SCHEDULER_CLIENT_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/client/os-scheduler";
import { createSchedulerNativeBindings } from "../../../../autolang/scheduler/transport/native-bindings";
import { defineAutolangModule } from "../framework/define";

export const OS_SCHEDULER = defineAutolangModule({
  id: "os/scheduler",
  category: "os",
  autoImport: true,
  description: "Quản lý tác vụ chạy trên máy chủ Scheduler: OsScheduler, ScheduleTrigger",
  deps: ["os/core"],
  services: {
    OsScheduler: "Xem, hủy, chạy lại và đọc kết quả tác vụ trên máy chủ Scheduler.",
  },
  source: OS_SCHEDULER_CLIENT_SDK_SOURCE,
  natives: ({ host }) => createSchedulerNativeBindings(host.scheduler),
});
