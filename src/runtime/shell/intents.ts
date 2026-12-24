import {
  INTENT_ACTION_RE,
  MAX_INTENT_DATA,
  MAX_INTENT_RESULT,
  TEXT_EDIT_ACTION,
  textEditSchema,
  type IntentRequest,
} from "@/runtime/contracts/intent";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { useIntentStore, type IntentCandidate, type OpenIntent } from "@/store/intent-store";

export interface IntentStartInput {
  token: string;
  requestId: string;
  action: string;
  data: string;
  appId?: string;
}

export interface IntentResultMessage {
  token: string;
  requestId: string;
  ok: boolean;
  text: string;
  error: string;
  code: string;
}

export type FinishIntentOutcome = { ok: true } | { ok: false; error: string };

export interface IntentDeps {
  getUserId(): string;
  getApps(): Record<string, ToolManifest>;
  getWindow(instanceId: string): { appId: string; title?: string; intent?: boolean } | undefined;
  isTerminal(instanceId: string): boolean;
  launchHandler(
    appId: string,
    request: IntentRequest,
    /** Called before the window is shown, so its first render already knows the intent. */
    onInstance: (instanceId: string) => void,
  ): Promise<{ ok: true; instanceId: string } | { ok: false; error: string }>;
  closeInstance(instanceId: string): void;
  focusInstance(instanceId: string): void;
  postResult(callerInstanceId: string, result: IntentResultMessage): void;
  notifyError(instanceId: string, message: string): void;
  onSettled?(callerAppId: string, handlerAppId?: string): void;
}

interface PendingAck {
  callerInstanceId: string;
  handlerInstanceId: string;
  callerAppId: string;
  handlerAppId?: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (outcome: FinishIntentOutcome) => void;
}

const ACK_TIMEOUT_MS = 15_000;

let deps: IntentDeps | null = null;
const pendingAcks = new Map<string, PendingAck>();

export function connectIntents(nextDeps: IntentDeps): void {
  deps = nextDeps;
}

function choiceKey(userId: string, action: string): string {
  return `webos:intent-choice:${userId}:${action}`;
}

function readRememberedHandler(userId: string, action: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(choiceKey(userId, action));
  } catch {
    return null;
  }
}

function saveRememberedHandler(userId: string, action: string, appId: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(choiceKey(userId, action), appId);
  } catch {
    /* ignore storage failures */
  }
}

function failCaller(
  callerInstanceId: string,
  token: string,
  requestId: string,
  code: string,
  error: string,
): void {
  deps?.postResult(callerInstanceId, { token, requestId, ok: false, text: "", error, code });
}

function findByCaller(callerInstanceId: string): OpenIntent | undefined {
  for (const intent of Object.values(useIntentStore.getState().intents)) {
    if (intent.callerInstanceId === callerInstanceId) return intent;
  }
  return undefined;
}

function findByHandler(handlerInstanceId: string): OpenIntent | undefined {
  for (const intent of Object.values(useIntentStore.getState().intents)) {
    if (intent.handlerInstanceId === handlerInstanceId) return intent;
  }
  return undefined;
}

function cancelPendingAck(token: string, error = "Đã huỷ yêu cầu."): void {
  const pending = pendingAcks.get(token);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingAcks.delete(token);
  pending.resolve({ ok: false, error });
}

function openHandler(intent: OpenIntent, handlerAppId: string): void {
  if (!deps) return;
  const activeDeps = deps;
  const updated: OpenIntent = { ...intent, handlerAppId };
  useIntentStore.getState().setIntent(updated);

  const bind = (handlerInstanceId: string) => {
    const current = useIntentStore.getState().intents[intent.token];
    if (current) useIntentStore.getState().setIntent({ ...current, handlerAppId, handlerInstanceId });
  };

  void activeDeps
    .launchHandler(
      handlerAppId,
      { action: intent.action, data: intent.data, callerName: intent.callerName },
      bind,
    )
    .then((outcome) => {
      const current = useIntentStore.getState().intents[intent.token];
      if (!current) {
        if (outcome.ok) activeDeps.closeInstance(outcome.instanceId);
        return;
      }
      if (!outcome.ok) {
        useIntentStore.getState().removeIntent(intent.token);
        failCaller(intent.callerInstanceId, intent.token, intent.requestId, "FAILED", outcome.error);
        activeDeps.onSettled?.(intent.callerAppId, handlerAppId);
        return;
      }
      bind(outcome.instanceId);
    })
    .catch((cause) => {
      const current = useIntentStore.getState().intents[intent.token];
      if (!current) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      useIntentStore.getState().removeIntent(intent.token);
      failCaller(intent.callerInstanceId, intent.token, intent.requestId, "FAILED", message);
      activeDeps.onSettled?.(intent.callerAppId, handlerAppId);
    });
}

export function startIntent(callerInstanceId: string, input: IntentStartInput): void {
  if (!deps) return;
  const { token, requestId, action, data, appId } = input;
  const callerWin = deps.getWindow(callerInstanceId);
  if (!callerWin) return;

  if (deps.isTerminal(callerInstanceId)) {
    failCaller(callerInstanceId, token, requestId, "UNSUPPORTED", "UNSUPPORTED: Ứng dụng Terminal không hỗ trợ gọi ứng dụng khác.");
    return;
  }

  if (callerWin.intent || findByHandler(callerInstanceId)) {
    failCaller(callerInstanceId, token, requestId, "UNSUPPORTED", "UNSUPPORTED: Ứng dụng đang xử lý yêu cầu không thể mở yêu cầu mới.");
    return;
  }

  const existing = findByCaller(callerInstanceId);
  if (existing) {
    if (existing.requestId === requestId) {
      if (existing.handlerInstanceId) deps.focusInstance(existing.handlerInstanceId);
      return;
    }
    failCaller(callerInstanceId, token, requestId, "BUSY", "BUSY: Đang có một yêu cầu khác chưa hoàn tất.");
    return;
  }

  if (!requestId || requestId.length > 200) {
    failCaller(callerInstanceId, token, requestId, "INVALID", "INVALID: Mã yêu cầu không hợp lệ.");
    return;
  }

  if (!action || action.length > 64 || !INTENT_ACTION_RE.test(action)) {
    failCaller(callerInstanceId, token, requestId, "INVALID", "INVALID: Hành động không hợp lệ.");
    return;
  }

  if (typeof data !== "string" || data.length > MAX_INTENT_DATA) {
    failCaller(callerInstanceId, token, requestId, "INVALID", "INVALID: Nội dung yêu cầu quá lớn.");
    return;
  }

  let normalizedData = data;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(data);
  } catch {
    failCaller(callerInstanceId, token, requestId, "INVALID", "INVALID: Nội dung yêu cầu không phải JSON hợp lệ.");
    return;
  }

  if (action === TEXT_EDIT_ACTION) {
    const parsed = textEditSchema.safeParse(parsedJson);
    if (!parsed.success) {
      failCaller(callerInstanceId, token, requestId, "INVALID", "INVALID: Dữ liệu soạn thảo văn bản không hợp lệ.");
      return;
    }
    normalizedData = JSON.stringify(parsed.data);
  }

  const apps = deps.getApps();
  const callerApp = apps[callerWin.appId];
  const callerName = callerWin.title || callerApp?.name || callerWin.appId;

  const candidates: IntentCandidate[] = [];
  for (const app of Object.values(apps)) {
    if (app.id === callerWin.appId) continue;
    const match = app.intents?.find((item) => item.action === action);
    if (!match) continue;
    candidates.push({
      appId: app.id,
      name: app.name,
      label: match.label || app.name,
    });
  }

  const intent: OpenIntent = {
    token,
    callerInstanceId,
    requestId,
    callerAppId: callerWin.appId,
    callerName,
    action,
    data: normalizedData,
  };

  if (appId) {
    const valid = candidates.some((c) => c.appId === appId);
    if (!valid) {
      failCaller(callerInstanceId, token, requestId, "NO_HANDLER", "NO_HANDLER: Không tìm thấy ứng dụng xử lý phù hợp.");
      return;
    }
    openHandler(intent, appId);
    return;
  }

  if (candidates.length === 0) {
    failCaller(callerInstanceId, token, requestId, "NO_HANDLER", "NO_HANDLER: Không có ứng dụng nào hỗ trợ yêu cầu này.");
    return;
  }

  const remembered = readRememberedHandler(deps.getUserId(), action);
  if (remembered && candidates.some((c) => c.appId === remembered)) {
    openHandler(intent, remembered);
    return;
  }

  if (candidates.length === 1 && apps[candidates[0].appId]?.engine === "native") {
    openHandler(intent, candidates[0].appId);
    return;
  }

  useIntentStore.getState().setIntent(intent);
  useIntentStore.getState().setChoosing({ token, candidates });
}

export function chooseIntentHandler(token: string, appId: string | null, remember: boolean): void {
  if (!deps) return;
  const store = useIntentStore.getState();
  const choosing = store.choosing;
  if (!choosing || choosing.token !== token) return;
  store.setChoosing(null);

  const intent = store.intents[token];
  if (!intent) return;

  if (appId === null) {
    store.removeIntent(token);
    failCaller(intent.callerInstanceId, token, intent.requestId, "CANCELLED", "CANCELLED: Người dùng đã huỷ chọn ứng dụng.");
    deps.onSettled?.(intent.callerAppId);
    return;
  }

  if (!choosing.candidates.some((c) => c.appId === appId)) {
    store.removeIntent(token);
    failCaller(intent.callerInstanceId, token, intent.requestId, "NO_HANDLER", "NO_HANDLER: Ứng dụng đã chọn không còn khả dụng.");
    deps.onSettled?.(intent.callerAppId);
    return;
  }

  if (remember) {
    saveRememberedHandler(deps.getUserId(), intent.action, appId);
  }
  openHandler(intent, appId);
}

export function finishIntent(handlerInstanceId: string, text: string): Promise<FinishIntentOutcome> {
  if (!deps) return Promise.resolve({ ok: false, error: "Hệ thống chưa sẵn sàng." });
  const intent = findByHandler(handlerInstanceId);
  if (!intent) {
    return Promise.resolve({ ok: false, error: "Yêu cầu không còn mở." });
  }
  if (pendingAcks.has(intent.token)) {
    return Promise.resolve({ ok: false, error: "Đang gửi kết quả..." });
  }
  if (typeof text !== "string" || text.length > MAX_INTENT_RESULT) {
    return Promise.resolve({ ok: false, error: "Kết quả vượt quá giới hạn cho phép." });
  }

  const activeDeps = deps;
  return new Promise<FinishIntentOutcome>((resolve) => {
    const timer = setTimeout(() => {
      const pending = pendingAcks.get(intent.token);
      if (!pending) return;
      pendingAcks.delete(intent.token);
      const error = "Ứng dụng gọi không phản hồi.";
      activeDeps.notifyError(handlerInstanceId, error);
      pending.resolve({ ok: false, error });
    }, ACK_TIMEOUT_MS);

    pendingAcks.set(intent.token, {
      callerInstanceId: intent.callerInstanceId,
      handlerInstanceId,
      callerAppId: intent.callerAppId,
      handlerAppId: intent.handlerAppId,
      timer,
      resolve,
    });

    activeDeps.postResult(intent.callerInstanceId, {
      token: intent.token,
      requestId: intent.requestId,
      ok: true,
      text,
      error: "",
      code: "",
    });
  });
}

export function acknowledgeIntent(callerInstanceId: string, token: string, ok: boolean): void {
  const pending = pendingAcks.get(token);
  if (!pending || pending.callerInstanceId !== callerInstanceId) return;
  clearTimeout(pending.timer);
  pendingAcks.delete(token);

  if (!deps) {
    pending.resolve({ ok: false, error: "Hệ thống chưa sẵn sàng." });
    return;
  }

  if (ok) {
    useIntentStore.getState().removeIntent(token);
    deps.closeInstance(pending.handlerInstanceId);
    deps.focusInstance(pending.callerInstanceId);
    deps.onSettled?.(pending.callerAppId, pending.handlerAppId);
    pending.resolve({ ok: true });
    return;
  }

  const error = "Ứng dụng gọi không nhận được kết quả.";
  deps.notifyError(pending.handlerInstanceId, error);
  pending.resolve({ ok: false, error });
}

export function cancelIntent(handlerInstanceId: string): void {
  if (!deps) return;
  const intent = findByHandler(handlerInstanceId);
  if (!intent) return;
  cancelPendingAck(intent.token);
  useIntentStore.getState().removeIntent(intent.token);
  failCaller(intent.callerInstanceId, intent.token, intent.requestId, "CANCELLED", "CANCELLED: Đã huỷ.");
  deps.closeInstance(handlerInstanceId);
  deps.focusInstance(intent.callerInstanceId);
  deps.onSettled?.(intent.callerAppId, intent.handlerAppId);
}

export function cancelIntentFromCaller(callerInstanceId: string, token: string): void {
  if (!deps) return;
  const store = useIntentStore.getState();
  const intent = store.intents[token];
  if (!intent || intent.callerInstanceId !== callerInstanceId) return;
  cancelPendingAck(token);
  store.removeIntent(token);
  if (store.choosing?.token === token) store.setChoosing(null);
  if (intent.handlerInstanceId) deps.closeInstance(intent.handlerInstanceId);
  deps.onSettled?.(intent.callerAppId, intent.handlerAppId);
}

export function intentInstanceClosed(instanceId: string): void {
  if (!deps) return;
  const store = useIntentStore.getState();
  const openList = Object.values(store.intents);
  for (const intent of openList) {
    if (intent.callerInstanceId === instanceId) {
      cancelPendingAck(intent.token);
      store.removeIntent(intent.token);
      if (store.choosing?.token === intent.token) store.setChoosing(null);
      if (intent.handlerInstanceId) deps.closeInstance(intent.handlerInstanceId);
      deps.onSettled?.(intent.callerAppId, intent.handlerAppId);
    } else if (intent.handlerInstanceId === instanceId) {
      cancelPendingAck(intent.token);
      store.removeIntent(intent.token);
      failCaller(intent.callerInstanceId, intent.token, intent.requestId, "CANCELLED", "CANCELLED: Ứng dụng xử lý đã đóng.");
      deps.onSettled?.(intent.callerAppId, intent.handlerAppId);
    }
  }
}

export function failIntentHandler(instanceId: string, error: string): void {
  if (!deps) return;
  const intent = findByHandler(instanceId);
  if (!intent) return;
  cancelPendingAck(intent.token, error);
  useIntentStore.getState().removeIntent(intent.token);
  failCaller(intent.callerInstanceId, intent.token, intent.requestId, "FAILED", error);
  deps.closeInstance(instanceId);
  deps.onSettled?.(intent.callerAppId, intent.handlerAppId);
}

export function inOpenIntent(instanceId: string): boolean {
  for (const intent of Object.values(useIntentStore.getState().intents)) {
    if (intent.callerInstanceId === instanceId || intent.handlerInstanceId === instanceId) {
      return true;
    }
  }
  return false;
}

export function clearIntents(): void {
  for (const token of [...pendingAcks.keys()]) {
    cancelPendingAck(token, "Đã đóng phiên làm việc.");
  }
  useIntentStore.getState().reset();
}
