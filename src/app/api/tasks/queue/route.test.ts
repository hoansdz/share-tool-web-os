import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelTask,
  dispatchDueTasks,
  enqueueTask,
  listTasks,
  runTaskNow,
  validateWebhookUrl,
} from "@/lib/scheduled-tasks";
import { POST as dispatchPost } from "@/app/api/tasks/dispatch/route";
import { GET as queueGet, POST as queuePost } from "@/app/api/tasks/queue/route";

const tempDirs: string[] = [];

function createTempStorePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "webos-tasks-test-"));
  tempDirs.push(dir);
  return join(dir, "tasks.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("scheduled-tasks core & SSRF guard", () => {
  it("blocks internal, loopback, and metadata URLs against SSRF", () => {
    expect(validateWebhookUrl("http://127.0.0.1:8080/hook").ok).toBe(false);
    expect(validateWebhookUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateWebhookUrl("http://10.0.0.5/api").ok).toBe(false);
    expect(validateWebhookUrl("http://192.168.1.20/hook").ok).toBe(false);
    expect(validateWebhookUrl("http://localhost:3000/api/hook").ok).toBe(false);
    expect(validateWebhookUrl("ftp://example.com/file").ok).toBe(false);
    for (const host of ["[::1]", "[::ffff:127.0.0.1]", "[fd00::1]", "[fe90::1]", "localhost.", "100.64.0.1"]) {
      expect(validateWebhookUrl(`https://${host}/hook`).ok, host).toBe(false);
    }
    expect(validateWebhookUrl("https://fd-example.com/hook").ok).toBe(true);
    expect(validateWebhookUrl("https://hooks.example.com/webos").ok).toBe(true);
    // allowLocalhost opens loopback for local testing but still blocks 169.254 metadata
    expect(validateWebhookUrl("http://127.0.0.1:3000/hook", { allowLocalhost: true }).ok).toBe(true);
    expect(validateWebhookUrl("http://169.254.169.254/latest", { allowLocalhost: true }).ok).toBe(false);
  });

  it("enqueues, executes immediately for notify/webhook/telegram, repeats, and cancels", async () => {
    const storePath = createTempStorePath();
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = typeof init?.body === "string" ? init.body : "";
      webhookCalls.push({ url, body });
      return new Response('{"accepted":true}', { status: 200 });
    }) as unknown as typeof fetch;

    // 1. Notify task
    enqueueTask(
      {
        id: "t-notify",
        userId: "u1",
        appId: "note",
        appName: "Lịch & Tự động hóa",
        title: "Họp nhóm",
        message: "Chuẩn bị tài liệu",
        triggerAtMs: 1_000_000,
        repeatMinutes: 0,
        actionType: "notify",
      },
      { storePath },
    );

    // 2. Repeating Webhook task
    enqueueTask(
      {
        id: "t-hook",
        userId: "u1",
        appId: "note",
        appName: "Lịch & Tự động hóa",
        title: "Đẩy báo cáo",
        message: "Báo cáo ngày",
        triggerAtMs: 1_000_000,
        repeatMinutes: 60,
        actionType: "webhook",
        targetUrl: "https://hooks.example.com/daily",
        payloadJson: '{"channel":"ops"}',
      },
      { storePath },
    );

    // 3. Telegram task (without token fails cleanly, with token succeeds)
    enqueueTask(
      {
        id: "t-tg",
        userId: "u1",
        appId: "note",
        title: "Nhắc Telegram",
        message: "Kiểm tra hệ thống",
        triggerAtMs: 9_000_000,
        actionType: "telegram",
        targetUrl: "99887766",
      },
      { storePath },
    );

    const noTokenRes = await runTaskNow("u1", "note", "t-tg", {
      storePath,
      telegramBotToken: "",
      fetchImpl: mockFetch,
      nowMs: 2_000_000,
    });
    expect(noTokenRes.ok).toBe(false);
    expect(noTokenRes.task?.status).toBe("failed");
    expect(noTokenRes.task?.lastError).toContain("TELEGRAM_BOT_TOKEN");

    const withTokenRes = await runTaskNow("u1", "note", "t-tg", {
      storePath,
      telegramBotToken: "12345:TEST_TOKEN",
      fetchImpl: mockFetch,
      nowMs: 2_100_000,
    });
    expect(withTokenRes.ok).toBe(true);
    expect(withTokenRes.task?.status).toBe("succeeded");
    expect(webhookCalls.some((c) => c.url.includes("api.telegram.org/bot12345:TEST_TOKEN/sendMessage"))).toBe(true);

    // 4. Dispatch due tasks at nowMs = 1_500_000 (triggers t-notify and t-hook)
    const dispatchRes = await dispatchDueTasks(1_500_000, "u1", {
      storePath,
      fetchImpl: mockFetch,
    });
    expect(dispatchRes.dispatched).toBe(2);

    const listed = listTasks("u1", "note", { storePath });
    const notifyTask = listed.tasks.find((t) => t.id === "t-notify");
    const hookTask = listed.tasks.find((t) => t.id === "t-hook");
    expect(notifyTask?.status).toBe("succeeded");
    expect(hookTask?.status).toBe("queued");
    expect(Date.parse(hookTask?.runAt ?? "")).toBeGreaterThan(1_500_000);
    expect(webhookCalls.some((c) => c.url === "https://hooks.example.com/daily")).toBe(true);
    expect(listed.runs.length).toBe(4);

    // 5. Cancel repeating task
    const cancelled = cancelTask("u1", "note", "t-hook", { storePath });
    expect(cancelled?.status).toBe("cancelled");
  });
});

describe("/api/tasks/queue and /api/tasks/dispatch HTTP handlers", () => {
  it("handles enqueue, list, reject SSRF, run_now, and cancel over API routes", async () => {
    const prevStore = process.env.WEBOS_TASKS_STORE_PATH;
    process.env.WEBOS_TASKS_STORE_PATH = createTempStorePath();
    try {
      const taskId = `api-test-${Date.now()}`;

      const badReq = new Request("http://localhost/api/tasks/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enqueue",
          userId: "test-user",
          appId: "note",
          id: taskId,
          title: "Bad SSRF",
          actionType: "webhook",
          targetUrl: "http://169.254.169.254/latest",
        }),
      });
      const badRes = await queuePost(badReq);
      expect(badRes.status).toBe(400);

      const enqueueReq = new Request("http://localhost/api/tasks/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enqueue",
          userId: "test-user",
          appId: "note",
          id: taskId,
          title: "Nhắc từ route test",
          message: "Kiểm tra hàng đợi",
          triggerAtMs: Date.now() - 1_000,
          actionType: "notify",
        }),
      });
      const enqueueRes = await queuePost(enqueueReq);
      expect(enqueueRes.status).toBe(200);
      const enqueueJson = (await enqueueRes.json()) as { ok: boolean; task: { status: string } };
      expect(enqueueJson.ok).toBe(true);
      expect(enqueueJson.task.status).toBe("queued");

      const listRes = await queueGet(new Request("http://localhost/api/tasks/queue?userId=test-user&appId=note"));
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { ok: boolean; tasks: Array<{ id: string }> };
      expect(listJson.tasks.some((t) => t.id === taskId)).toBe(true);

      const dispRes = await dispatchPost(
        new Request("http://localhost/api/tasks/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: "test-user", nowMs: Date.now() }),
        }),
      );
      expect(dispRes.status).toBe(200);
      const dispJson = (await dispRes.json()) as { ok: boolean; dispatched: number };
      expect(dispJson.ok).toBe(true);
      expect(dispJson.dispatched).toBeGreaterThanOrEqual(1);

      const cancelRes = await queuePost(
        new Request("http://localhost/api/tasks/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "cancel", userId: "test-user", appId: "note", id: taskId }),
        }),
      );
      expect(cancelRes.status).toBe(200);
      const cancelJson = (await cancelRes.json()) as { ok: boolean; task: { status: string } };
      expect(cancelJson.task.status).toBe("cancelled");
    } finally {
      if (prevStore === undefined) delete process.env.WEBOS_TASKS_STORE_PATH;
      else process.env.WEBOS_TASKS_STORE_PATH = prevStore;
    }
  });

  it("enforces x-webos-app-id scoping on GET and POST queue routes", async () => {
    const prevStore = process.env.WEBOS_TASKS_STORE_PATH;
    process.env.WEBOS_TASKS_STORE_PATH = createTempStorePath();
    try {
      const invalidGet = await queueGet(
        new Request("http://localhost/api/tasks/queue?userId=test-user", {
          headers: { "x-webos-app-id": "INVALID_ID" },
        }),
      );
      expect(invalidGet.status).toBe(400);

      const enqueueOwn = await queuePost(
        new Request("http://localhost/api/tasks/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-webos-app-id": "app-alpha" },
          body: JSON.stringify({
            action: "enqueue",
            userId: "test-user",
            appId: "app-alpha",
            id: "alpha-task-1",
            title: "Alpha",
            actionType: "notify",
          }),
        }),
      );
      expect(enqueueOwn.status).toBe(200);

      const enqueueOther = await queuePost(
        new Request("http://localhost/api/tasks/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-webos-app-id": "app-alpha" },
          body: JSON.stringify({
            action: "enqueue",
            userId: "test-user",
            appId: "app-beta",
            id: "beta-task-1",
            title: "Beta",
            actionType: "notify",
          }),
        }),
      );
      expect(enqueueOther.status).toBe(403);

      const enqueueMissingApp = await queuePost(
        new Request("http://localhost/api/tasks/queue", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-webos-app-id": "app-alpha" },
          body: JSON.stringify({
            action: "enqueue",
            userId: "test-user",
            id: "missing-task-1",
            title: "Missing",
            actionType: "notify",
          }),
        }),
      );
      expect(enqueueMissingApp.status).toBe(403);

      const getOther = await queueGet(
        new Request("http://localhost/api/tasks/queue?userId=test-user&appId=app-beta", {
          headers: { "x-webos-app-id": "app-alpha" },
        }),
      );
      expect(getOther.status).toBe(403);

      const getDefault = await queueGet(
        new Request("http://localhost/api/tasks/queue?userId=test-user", {
          headers: { "x-webos-app-id": "app-alpha" },
        }),
      );
      expect(getDefault.status).toBe(200);
      const listJson = (await getDefault.json()) as { tasks: Array<{ id: string; appId: string }> };
      expect(listJson.tasks.map((t) => t.id)).toEqual(["alpha-task-1"]);
    } finally {
      if (prevStore === undefined) delete process.env.WEBOS_TASKS_STORE_PATH;
      else process.env.WEBOS_TASKS_STORE_PATH = prevStore;
    }
  });
});
