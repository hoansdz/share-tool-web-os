import { OS_SCHEDULER_CLIENT_SDK_SOURCE } from "../../../../autolang/scheduler/sdk/client/os-scheduler";
import { createSchedulerNativeBindings } from "../../../../autolang/scheduler/transport/native-bindings";
import { withAsyncBindings, withAsyncMethods } from "../framework/async-methods";
import { defineAutolangModule } from "../framework/define";

export const OS_SCHEDULER = defineAutolangModule({
  id: "os/scheduler",
  category: "os",
  autoImport: true,
  description: "Quản lý tác vụ chạy trên máy chủ Scheduler: OsScheduler, ScheduleTrigger",
  deps: ["os/core", "os/async"],
  services: {
    OsScheduler: "Xem, hủy, chạy lại và đọc kết quả tác vụ trên máy chủ Scheduler.",
  },
  source: withAsyncMethods(OS_SCHEDULER_CLIENT_SDK_SOURCE),
  natives: ({ host }) => withAsyncBindings("scheduler", createSchedulerNativeBindings(host.scheduler), host.async),
});
