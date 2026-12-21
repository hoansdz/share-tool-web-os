export interface TerminalAuthResponse {
  ok: true;
  serviceUrl: string;
  wsBaseUrl: string;
  token: string;
  expiresAt: number;
}

export interface TerminalSessionSnapshot {
  id: string;
  userId: string;
  displayUser: string;
  title: string;
  cwd: string;
  cols: number;
  rows: number;
  state: "created" | "attached" | "detached" | "exited" | "closed";
  exitCode?: number;
  createdAt: string;
  lastSeenAt: string;
}

export interface TerminalControlMessage {
  type: "resize" | "exit" | "status" | "ping" | "pong" | "error";
  cols?: number;
  rows?: number;
  code?: number;
  status?: string;
  message?: string;
  cwd?: string;
}

export async function requestTerminalAuth(params: {
  userId: string;
  displayName: string;
  role: string;
}): Promise<TerminalAuthResponse> {
  const res = await fetch("/api/terminal/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as (TerminalAuthResponse & { error?: string }) | null;
  if (!res.ok || !data || !data.ok) {
    throw new Error(data?.error || `Không thể xác thực Terminal Service (HTTP ${res.status}).`);
  }
  return data;
}

export async function createRemoteSession(
  auth: TerminalAuthResponse,
  options: { title?: string; cwd?: string; cols: number; rows: number },
): Promise<TerminalSessionSnapshot> {
  const res = await fetch(`${auth.serviceUrl}/v1/terminal/sessions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.token}`,
    },
    body: JSON.stringify(options),
  });
  const data = (await res.json().catch(() => null)) as (TerminalSessionSnapshot & { error?: string }) | null;
  if (!res.ok || !data?.id) {
    throw new Error(data?.error || `Không thể khởi tạo phiên terminal (HTTP ${res.status}).`);
  }
  return data;
}

export async function deleteRemoteSession(auth: TerminalAuthResponse, sessionId: string): Promise<void> {
  await fetch(`${auth.serviceUrl}/v1/terminal/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${auth.token}` },
  }).catch(() => undefined);
}

export async function revokeAllRemoteSessions(auth: TerminalAuthResponse): Promise<void> {
  await fetch(`${auth.serviceUrl}/v1/terminal/sessions/revoke-all`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}` },
  }).catch(() => undefined);
}

export function buildTerminalWsUrl(auth: TerminalAuthResponse, sessionId: string): string {
  const base = auth.wsBaseUrl.replace(/\/+$/, "");
  return `${base}/v1/terminal/sessions/${encodeURIComponent(sessionId)}/ws?token=${encodeURIComponent(auth.token)}`;
}
