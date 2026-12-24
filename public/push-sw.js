/* WebOS Push Service Worker extension (loaded by next-pwa in prod, directly in dev). */
const WEBOS_APP_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

function sanitizeAppId(raw) {
  if (typeof raw !== "string") return "";
  return WEBOS_APP_ID_RE.test(raw) ? raw : "";
}

function parsePushPayload(data) {
  if (!data) return null;
  let parsed = null;
  try {
    parsed = data.json();
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const id = typeof parsed.id === "string" ? parsed.id.slice(0, 120) : "";
  const title = typeof parsed.title === "string" ? parsed.title.slice(0, 200) : "";
  const body = typeof parsed.body === "string" ? parsed.body.slice(0, 1500) : "";
  const appId = sanitizeAppId(parsed.appId);
  if (!title) return null;
  return { id, title, body, appId };
}

self.addEventListener("push", (event) => {
  const payload = parsePushPayload(event.data);
  if (!payload) return;

  const options = {
    body: payload.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.id || undefined,
    data: {
      id: payload.id,
      appId: payload.appId,
    },
  };

  const notifyPromise = self.registration.showNotification(payload.title, options);
  const broadcastPromise = self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((clients) => {
      const origin = self.location.origin;
      for (const client of clients) {
        try {
          if (new URL(client.url).origin !== origin) continue;
          client.postMessage({
            type: "webos:push",
            id: payload.id,
            title: payload.title,
            body: payload.body,
            appId: payload.appId,
          });
        } catch {
          /* ignore client errors */
        }
      }
    });

  event.waitUntil(Promise.allSettled([notifyPromise, broadcastPromise]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data && typeof event.notification.data === "object"
    ? event.notification.data
    : {};
  const appId = sanitizeAppId(data.appId);
  const targetUrl = appId ? `/?open=${encodeURIComponent(appId)}` : "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const origin = self.location.origin;
      const rootClient = clients.find((client) => {
        try {
          const url = new URL(client.url);
          return url.origin === origin && url.pathname === "/";
        } catch {
          return false;
        }
      });

      if (rootClient) {
        return rootClient.focus().then(() => {
          if (appId) {
            rootClient.postMessage({ type: "webos:open-app", appId });
          }
        });
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
