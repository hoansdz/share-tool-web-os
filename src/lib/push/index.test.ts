import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arrayBufferToBase64Url,
  checkPushSupport,
  getOrRegisterPushSW,
  deviceNameFromUserAgent,
  isIosDevice,
  isValidAppId,
  subscribeThisDevice,
  unsubscribeThisDeviceBestEffort,
  urlBase64ToUint8Array,
} from "./index";

describe("src/lib/push", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("validates appId with ^[a-zA-Z0-9._-]{1,80}$", () => {
    expect(isValidAppId("uptime-monitor")).toBe(true);
    expect(isValidAppId("my_app.v2")).toBe(true);
    expect(isValidAppId("")).toBe(false);
    expect(isValidAppId("a/b")).toBe(false);
    expect(isValidAppId("a".repeat(81))).toBe(false);
    expect(isValidAppId(123)).toBe(false);
  });

  it("converts VAPID base64url keys round-trip without padding errors", () => {
    const raw = new Uint8Array(65);
    raw[0] = 0x04;
    for (let i = 1; i < 65; i += 1) raw[i] = i;
    const encoded = arrayBufferToBase64Url(raw.buffer);
    expect(encoded).not.toContain("=");
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    const decoded = urlBase64ToUint8Array(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(raw));
  });

  it("derives readable device names from user agent without personal data", () => {
    expect(deviceNameFromUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0")).toBe("Chrome trên Windows");
    expect(deviceNameFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1")).toBe("Safari trên iPhone");
    expect(deviceNameFromUserAgent("Mozilla/5.0 (Linux; Android 14) Firefox/122.0")).toBe("Firefox trên Android");
    expect(deviceNameFromUserAgent("Mozilla/5.0 Edg/120.0 Windows")).toBe("Edge trên Windows");
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Windows NT 10.0)")).toBe(false);
  });

  describe("subscribeThisDevice rollback on server failure", () => {
    const p256dh = new Uint8Array(65).fill(1);
    const auth = new Uint8Array(16).fill(2);
    const serverKey = arrayBufferToBase64Url(new Uint8Array(65).fill(4).buffer);

    beforeEach(() => {
      vi.stubGlobal("window", {
        PushManager: class {},
        matchMedia: () => ({ matches: true }),
      });
      vi.stubGlobal("Notification", {
        permission: "granted",
        requestPermission: vi.fn().mockResolvedValue("granted"),
      });
    });

    it("unsubscribes locally when saving subscription to server fails", async () => {
      const unsubscribe = vi.fn().mockResolvedValue(true);
      const fakeSub = {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        options: { applicationServerKey: urlBase64ToUint8Array(serverKey).buffer },
        getKey: (name: string) => (name === "p256dh" ? p256dh.buffer : auth.buffer),
        unsubscribe,
      };
      const reg = {
        active: {},
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue(null),
          subscribe: vi.fn().mockResolvedValue(fakeSub),
        },
      };
      vi.stubGlobal("navigator", {
        userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
        serviceWorker: {
          getRegistration: vi.fn().mockResolvedValue(reg),
          register: vi.fn().mockResolvedValue(reg),
        },
      });
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: "NOTIFY_DEVICE_LIMIT: Đã đủ 20 thiết bị." }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      );

      expect(checkPushSupport()).toBe("supported");
      await expect(subscribeThisDevice(serverKey)).rejects.toThrow("Đã đủ 20 thiết bị");
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("waits until a newly registered worker is active", async () => {
      const activeReg = { active: {}, pushManager: {} };
      const register = vi.fn().mockResolvedValue({ active: null });
      vi.stubGlobal("navigator", {
        serviceWorker: {
          getRegistration: vi.fn().mockResolvedValue(undefined),
          register,
          ready: Promise.resolve(activeReg),
        },
      });
      await expect(getOrRegisterPushSW()).resolves.toBe(activeReg);
      expect(register).toHaveBeenCalledTimes(1);
    });

    it("best-effort unsubscribes locally and calls server on sign out", async () => {
      const unsubscribe = vi.fn().mockResolvedValue(true);
      const fakeSub = {
        endpoint: "https://fcm.googleapis.com/fcm/send/xyz",
        unsubscribe,
      };
      vi.stubGlobal("navigator", {
        userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0",
        serviceWorker: {
          getRegistration: vi.fn().mockResolvedValue({
            pushManager: {
              getSubscription: vi.fn().mockResolvedValue(fakeSub),
            },
          }),
        },
      });
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);

      await unsubscribeThisDeviceBestEffort(2000);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/scheduler/v1/notify/unsubscribe",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/xyz" }),
        }),
      );
    });
  });
});
