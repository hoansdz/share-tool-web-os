import { describe, expect, it } from "vitest";
import type { ScheduleTaskSummary } from "@/runtime/autolang/scheduler/contracts/types";
import type { ScheduleExportInfo } from "@/runtime/autolang/scheduler/transport/http-transport";
import {
  canCancel,
  describeTrigger,
  formatDuration,
  formatWhen,
  groupTasks,
  isActive,
  isFailing,
  relativeTime,
  runWarning,
  scheduleTitle,
  sortApiLinks,
  statusLabel,
} from "./schedules-model";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function makeTask(overrides: Partial<ScheduleTaskSummary> & { id: string }): ScheduleTaskSummary {
  return {
    projectId: "journal",
    scriptName: "remindJournal",
    taskName: overrides.id,
    status: "QUEUED",
    progress: 0,
    message: "",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("sortApiLinks", () => {
  it("sorts by app and schedule whatever the state, with stopped links last", () => {
    const link = (projectId: string, schedule: string, state: ScheduleExportInfo["state"]): ScheduleExportInfo => ({
      projectId,
      schedule,
      state,
      description: "",
      rateLimitPerMinute: 30,
      callCount: 0,
      errorCount: 0,
      lastCalledAt: null,
      lastError: "",
      lastErrorAt: null,
    });
    const links = [
      link("b", "old", "removed"),
      link("b", "save", "open"),
      link("a", "sync", "off"),
      link("a", "save", "open"),
      link("a", "load", "open"),
      link("a", "new", "declared"),
    ];
    const names = { a: "Ứng dụng B", b: "Ứng dụng A" } as Record<string, string>;
    expect(sortApiLinks(links, (id) => names[id]).map((l) => `${l.projectId}/${l.schedule}`)).toEqual([
      "b/save",
      "a/load",
      "a/new",
      "a/save",
      "a/sync",
      "b/old",
    ]);
    expect(links[0].schedule).toBe("old");
  });
});

describe("describeTrigger", () => {
  it("formats common cron expressions in Vietnamese", () => {
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "0 7 * * 1" } })).toBe(
      "7:00 thứ Hai hằng tuần",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "0 20 * * *" } })).toBe(
      "20:00 mỗi ngày",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "0 7 * * 1,3,5" } })).toBe(
      "7:00 thứ Hai, thứ Tư, thứ Sáu",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "0 8 * * 1-5" } })).toBe(
      "8:00 thứ Hai, thứ Ba, thứ Tư, thứ Năm, thứ Sáu",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "30 9 * * 0" } })).toBe(
      "9:30 Chủ nhật hằng tuần",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "30 9 * * 7" } })).toBe(
      "9:30 Chủ nhật hằng tuần",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "*/5 * * * *" } })).toBe(
      "Mỗi 5 phút",
    );
    expect(describeTrigger({ triggerConfig: { type: "cron", cron: "15 10 1 * *" } })).toBe(
      "Theo lịch: 15 10 1 * *",
    );
  });

  it("appends timezone suffix only when different from Asia/Ho_Chi_Minh", () => {
    expect(
      describeTrigger({
        triggerConfig: { type: "cron", cron: "0 20 * * *", timezone: "Asia/Ho_Chi_Minh" },
      }),
    ).toBe("20:00 mỗi ngày");
    expect(
      describeTrigger({
        triggerConfig: { type: "cron", cron: "0 20 * * *", timezone: "UTC" },
      }),
    ).toBe("20:00 mỗi ngày (giờ UTC)");
  });

  it("formats interval, at, delay, and immediate triggers", () => {
    expect(describeTrigger({ triggerConfig: { type: "interval", intervalSeconds: 300 } })).toBe(
      "Mỗi 5 phút",
    );
    expect(describeTrigger({ triggerConfig: { type: "interval", intervalSeconds: 7200 } })).toBe(
      "Mỗi 2 giờ",
    );
    expect(describeTrigger({ triggerConfig: { type: "interval", intervalSeconds: 86400 } })).toBe(
      "Mỗi 1 ngày",
    );
    expect(
      describeTrigger({
        triggerConfig: { type: "at", runAt: "2026-12-25T07:30:00.000Z", timezone: "Asia/Ho_Chi_Minh" },
      }),
    ).toBe("Một lần lúc 14:30, 25/12");
    expect(
      describeTrigger({
        triggerConfig: { type: "delay", delaySeconds: 60 },
        nextRunAt: "2026-12-25T07:30:00.000Z",
      }),
    ).toBe("Một lần lúc 14:30, 25/12");
    expect(describeTrigger({ triggerConfig: { type: "immediate" } })).toBe("Chạy một lần");
  });
});

describe("formatWhen and relativeTime", () => {
  // 2026-12-25 10:00 in Asia/Ho_Chi_Minh is 03:00Z
  const now = Date.parse("2026-12-25T03:00:00.000Z");

  it("formats dates using explicit Asia/Ho_Chi_Minh timezone", () => {
    expect(formatWhen("2026-12-25T13:00:00.000Z", now, "Asia/Ho_Chi_Minh")).toBe("Hôm nay 20:00");
    expect(formatWhen("2026-12-26T00:00:00.000Z", now, "Asia/Ho_Chi_Minh")).toBe("Ngày mai 7:00");
    expect(formatWhen("2026-12-28T00:00:00.000Z", now, "Asia/Ho_Chi_Minh")).toBe(
      "Thứ Hai 28/12, 7:00",
    );
  });

  it("computes relative time labels", () => {
    expect(relativeTime(new Date(now + 2 * DAY + HOUR).toISOString(), now)).toBe("còn 2 ngày");
    expect(relativeTime(new Date(now + 3 * HOUR + 10 * MINUTE).toISOString(), now)).toBe("còn 3 giờ");
    expect(relativeTime(new Date(now + 5 * MINUTE + 15_000).toISOString(), now)).toBe("còn 5 phút");
    expect(relativeTime(new Date(now + 30_000).toISOString(), now)).toBe("sắp chạy");
    expect(relativeTime(new Date(now - 90_000).toISOString(), now)).toBe("sắp chạy");
    expect(relativeTime(new Date(now - 10 * MINUTE).toISOString(), now)).toBe("quá giờ 10 phút");
  });
});

describe("scheduleTitle", () => {
  it("resolves title by input.title, input.monitorName, mapping, then scriptName", () => {
    expect(
      scheduleTitle({ projectId: "journal", scriptName: "remindJournal", input: { title: "Đọc sách" } }),
    ).toBe("Đọc sách");
    expect(
      scheduleTitle({
        projectId: "uptime-monitor",
        scriptName: "checkMonitor",
        input: { monitorName: "Trang chủ" },
      }),
    ).toBe("Trang chủ");
    expect(scheduleTitle({ projectId: "journal", scriptName: "weeklyLesson" })).toBe(
      "Soạn bài học tuần",
    );
    expect(scheduleTitle({ projectId: "assistant", scriptName: "assistantTopic" })).toBe(
      "Tìm chủ đề đọc",
    );
    expect(scheduleTitle({ projectId: "uptime-monitor", scriptName: "weeklyReport" })).toBe(
      "Báo cáo tuần",
    );
    expect(scheduleTitle({ projectId: "other", scriptName: "customJob" })).toBe("customJob");
  });
});

describe("status helpers", () => {
  it("distinguishes queued with and without runId", () => {
    expect(isActive("QUEUED", undefined)).toBe(false);
    expect(isActive("QUEUED", "")).toBe(false);
    expect(isActive("QUEUED", "r1")).toBe(true);
    expect(isActive("RUNNING", "r1")).toBe(true);
    expect(statusLabel("QUEUED")).toBe("Chưa chạy");
    expect(statusLabel("QUEUED", "r1")).toBe("Đang chờ");
    expect(statusLabel("COMPLETED", "r1")).toBe("Xong");
    expect(statusLabel("FAILED", "r1")).toBe("Lỗi");
    expect(statusLabel("TIMEOUT", "r1")).toBe("Quá thời gian");
    expect(canCancel({ status: "QUEUED", runId: undefined })).toBe(false);
    expect(canCancel({ status: "QUEUED", runId: "r1" })).toBe(true);
    expect(canCancel({ status: "RUNNING", runId: "r1" })).toBe(true);
    expect(canCancel({ status: "WAITING_CHILDREN", runId: "r1" })).toBe(false);
    expect(isFailing("FAILED")).toBe(true);
    expect(isFailing("TIMEOUT")).toBe(true);
    expect(isFailing("COMPLETED")).toBe(false);
  });
});

describe("groupTasks", () => {
  const now = Date.parse("2026-12-25T03:00:00.000Z");

  it("places each task in exactly one group with required ordering", () => {
    const recFailed = makeTask({
      id: "rec-failed",
      status: "FAILED",
      triggerConfig: { type: "cron", cron: "0 7 * * *" },
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    const onceFailedRecent = makeTask({
      id: "once-failed-recent",
      status: "TIMEOUT",
      triggerConfig: { type: "immediate" },
      runId: "r1",
      updatedAt: "2026-12-24T00:00:00.000Z",
    });
    const onceFailedOld = makeTask({
      id: "once-failed-old",
      status: "FAILED",
      triggerConfig: { type: "immediate" },
      runId: "r2",
      updatedAt: "2026-12-10T00:00:00.000Z",
    });
    const activeTask = makeTask({
      id: "active",
      status: "RUNNING",
      runId: "r3",
      nextRunAt: "2026-12-26T00:00:00.000Z",
    });
    const upcomingEarly = makeTask({
      id: "up-early",
      status: "QUEUED",
      nextRunAt: "2026-12-25T04:00:00.000Z",
    });
    const upcomingLate = makeTask({
      id: "up-late",
      status: "QUEUED",
      nextRunAt: "2026-12-25T08:00:00.000Z",
    });
    const pausedRec = makeTask({
      id: "paused-rec",
      status: "COMPLETED",
      enabled: false,
      triggerConfig: { type: "interval", intervalSeconds: 3600 },
    });
    const pausedOnce = makeTask({
      id: "paused-once",
      status: "QUEUED",
      enabled: false,
      triggerConfig: { type: "at", runAt: "2026-12-26T00:00:00.000Z" },
    });
    const doneNew = makeTask({
      id: "done-new",
      status: "COMPLETED",
      runId: "r4",
      triggerConfig: { type: "immediate" },
      updatedAt: "2026-12-24T10:00:00.000Z",
    });

    const grouped = groupTasks(
      [
        doneNew,
        onceFailedOld,
        upcomingLate,
        pausedOnce,
        recFailed,
        activeTask,
        pausedRec,
        onceFailedRecent,
        upcomingEarly,
      ],
      now,
    );

    expect(grouped.attention.map((t) => t.id)).toEqual(["rec-failed", "once-failed-recent"]);
    expect(grouped.upcoming.map((t) => t.id)).toEqual(["active", "up-early", "up-late"]);
    expect(grouped.paused.map((t) => t.id)).toEqual(["paused-once", "paused-rec"]);
    expect(grouped.finished.map((t) => t.id)).toEqual(["done-new", "once-failed-old"]);
  });
});

describe("runWarning and formatDuration", () => {
  it("builds warnings from permissions", () => {
    expect(runWarning(undefined)).toBe(
      "Chưa đọc được quyền của lịch này. Lịch có thể gửi thông báo hoặc dùng AI.",
    );
    expect(runWarning(["ai"])).toBe("Lần chạy này dùng AI và tính vào số lượt hôm nay.");
    expect(runWarning(["notify"])).toBe("Có thể gửi thông báo thật tới thiết bị của bạn.");
    expect(runWarning(["ai", "notify"])).toBe(
      "Lần chạy này dùng AI và tính vào số lượt hôm nay. Có thể gửi thông báo thật tới thiết bị của bạn.",
    );
    expect(runWarning(["network"])).toBeNull();
  });

  it("formats run durations", () => {
    expect(formatDuration(undefined, "2026-12-25T00:00:01.000Z")).toBeNull();
    expect(formatDuration("2026-12-25T00:00:00.000Z", "2026-12-25T00:00:00.800Z")).toBe("0,8 giây");
    expect(formatDuration("2026-12-25T00:00:00.000Z", "2026-12-25T00:00:12.000Z")).toBe("12 giây");
    expect(formatDuration("2026-12-25T00:00:00.000Z", "2026-12-25T00:02:05.000Z")).toBe(
      "2 phút 5 giây",
    );
  });
});

describe("schedules a user already dealt with", () => {
  it("moves a failing schedule out of attention once it is turned off", () => {
    const now = Date.parse("2026-12-25T05:00:00Z");
    const failing = {
      id: "t", scriptName: "s", taskName: "d", status: "FAILED", progress: 0, message: "", runId: "r",
      triggerType: "cron", enabled: true, createdAt: "2026-12-20T00:00:00Z", updatedAt: "2026-12-25T00:00:00Z",
    } as const;
    expect(groupTasks([failing], now).attention).toHaveLength(1);
    expect(groupTasks([{ ...failing, enabled: false }], now).paused).toHaveLength(1);
  });

  it("names yesterday in history", () => {
    expect(formatWhen("2026-12-24T13:00:00Z", Date.parse("2026-12-25T05:00:00Z"))).toBe("Hôm qua 20:00");
  });
});
