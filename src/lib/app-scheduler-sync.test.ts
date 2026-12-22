import { beforeEach, expect, it, vi } from "vitest";
import {
  type AppScheduleEntry,
  cancelAppSchedule,
  listAppSchedules,
  processDueAppSchedules,
  syncAppSchedulesFromCloud,
  upsertAppSchedule,
} from "./app-scheduler";

const cloud = vi.hoisted(() => ({ rows: new Map<string, unknown>(), online: true }));

vi.mock("@/lib/supabase-tables", () => ({
  appRecordsClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      then: (done: (value: unknown) => void) =>
        done({ data: [...cloud.rows.values()].map((content) => ({ content })), error: null }),
    };
    return cloud.online ? { from: () => query } : null;
  },
  upsertAppRecord: async (input: { recordKey: string; content: unknown }) => {
    if (cloud.online) cloud.rows.set(input.recordKey, structuredClone(input.content));
  },
  deleteAppRecord: async (input: { recordKey: string }) => cloud.online && (cloud.rows.delete(input.recordKey), true),
}));

let user = "";
let seq = 0;
const add = (id: string, triggerAtMs: number, repeatMinutes = 0) =>
  upsertAppSchedule({ userId: user, appId: "note", appName: "Note", id, title: id, message: "", triggerAtMs, repeatMinutes });

beforeEach(() => {
  cloud.rows.clear();
  cloud.online = true;
  user = `user-${++seq}`;
});

it.each([0, 60])("does not fire a reminder again after a reload (repeat %i)", async (repeat) => {
  add("a", 1_000, repeat);
  const stale = structuredClone(cloud.rows.get("note::a"));
  expect(processDueAppSchedules(user, 2_000, () => undefined)).toBe(1);
  // The progress never reached the cloud, for example because the tab was offline.
  cloud.rows.set("note::a", stale);
  await syncAppSchedulesFromCloud(user);
  expect(processDueAppSchedules(user, 3_000, () => undefined)).toBe(0);
  expect(cloud.rows.get("note::a")).toEqual(listAppSchedules(user)[0]);
});

it("keeps a reminder cancelled while offline cancelled, and removes the cloud copy later", async () => {
  add("a", 9_000);
  cloud.online = false;
  cancelAppSchedule(user, "note", "a");
  await Promise.resolve();
  cloud.online = true;
  await syncAppSchedulesFromCloud(user);
  expect(listAppSchedules(user)).toEqual([]);
  await vi.waitFor(() => expect(cloud.rows.size).toBe(0));
});

it("takes a newer edit from another device", async () => {
  add("a", 9_000);
  const remote = { ...(cloud.rows.get("note::a") as AppScheduleEntry), title: "mới" };
  cloud.rows.set("note::a", { ...remote, createdAt: remote.createdAt + 1 });
  await syncAppSchedulesFromCloud(user);
  expect(listAppSchedules(user)[0]?.title).toBe("mới");
});

it("saves progress even when a callback throws", () => {
  add("a", 1_000);
  expect(() => processDueAppSchedules(user, 2_000, () => { throw new Error("x"); })).toThrow("x");
  expect(processDueAppSchedules(user, 3_000, () => undefined)).toBe(0);
});

it("drops finished reminders before upcoming ones when full", () => {
  add("upcoming", 9_000_000);
  for (let i = 0; i < 205; i += 1) {
    add(`old-${i}`, 1_000);
    processDueAppSchedules(user, 2_000, () => undefined);
  }
  const all = listAppSchedules(user);
  expect(all).toHaveLength(200);
  expect(all.some((item) => item.id === "upcoming")).toBe(true);
});
