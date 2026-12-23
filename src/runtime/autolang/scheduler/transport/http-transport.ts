import type {
  ScheduleLogEntry,
  ScheduleRunNode,
  ScheduleTaskSummary,
  ScheduleTriggerConfig,
} from "../contracts/types";

export interface SchedulerHttpTransportConfig {
  baseUrl: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
}

export interface ScheduleDeployment {
  id: string;
  projectId: string;
  version: number;
  status: string;
  createdAt: string;
}

export interface DeployProjectPayload {
  projectId: string;
  compilerVersion: string;
  sdkVersion: string;
  schedules: Array<{
    name: string;
    source: string;
    /** Schedule manifest plus `serverSdk`, the generated `getInput()` / `setOutput()` source. */
    manifest?: unknown;
  }>;
  sharedModules: Record<string, string>;
  serverModules?: Record<string, string>;
}

export interface CreateTaskPayload {
  projectId: string;
  deploymentId?: string;
  script: string;
  taskName: string;
  input: Record<string, unknown>;
  trigger?: ScheduleTriggerConfig;
}

export interface ExecuteSchedulePayload {
  projectId: string;
  deploymentId?: string;
  script: string;
  operation: "start" | "last" | "lastOrStart";
  taskName?: string;
  autoDelete?: boolean;
  maxAgeSeconds?: number;
  input?: Record<string, unknown>;
  trigger?: ScheduleTriggerConfig;
}

export interface ExecuteScheduleResponse {
  taskId: string;
  runId?: string;
  projectId: string;
  scriptName: string;
  taskName: string;
  deploymentId: string;
  operation: "start" | "last" | "lastOrStart";
  autoDelete: boolean;
  isAutoNamed: boolean;
  reused: boolean;
  cached: boolean;
  status: string;
  progress: number;
  message: string;
  output?: unknown;
  error?: string;
  resultExpiresAt?: string;
  storagePath?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StorageUsageResponse {
  ownerId: string;
  usedBytes: number;
  quotaBytes: number;
}

/**
 * Phase 7 — HTTP Transport client communicating with the Render Scheduler API (`/v1/*`).
 */
export class SchedulerHttpTransport {
  private readonly baseUrl: string;
  private readonly accessToken?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: SchedulerHttpTransportConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.accessToken = config.accessToken;
    // Browsers reject `fetch` called as a method of another object ("Illegal invocation").
    this.fetchImpl = config.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Proxies and hosts answer outages with an HTML page.
      if (res.ok) throw new Error(`Máy chủ Scheduler trả về dữ liệu không hợp lệ (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      const msg = (data && typeof data.error === "string" && data.error) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data as T;
  }

  deploy(payload: DeployProjectPayload) {
    return this.request<{ id: string; version: number; status: string }>("/v1/deployments", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  listDeployments(projectId: string) {
    return this.request<Array<{ id: string; projectId: string; version: number; status: string; createdAt: string }>>(
      `/v1/deployments?projectId=${encodeURIComponent(projectId)}`,
    );
  }

  createTask(payload: CreateTaskPayload) {
    return this.request<ScheduleTaskSummary>("/v1/tasks", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  listTasks(params?: { projectId?: string; script?: string; status?: string }) {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.script) qs.set("script", params.script);
    if (params?.status) qs.set("status", params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request<ScheduleTaskSummary[]>(`/v1/tasks${suffix}`);
  }

  getTask(taskId: string) {
    return this.request<ScheduleTaskSummary>(`/v1/tasks/${encodeURIComponent(taskId)}`);
  }

  cancelTask(taskId: string) {
    return this.request<ScheduleTaskSummary>(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
  }

  restartTask(taskId: string) {
    return this.request<ScheduleTaskSummary>(`/v1/tasks/${encodeURIComponent(taskId)}/restart`, { method: "POST" });
  }

  enableTask(taskId: string) {
    return this.request<ScheduleTaskSummary>(`/v1/tasks/${encodeURIComponent(taskId)}/enable`, { method: "POST" });
  }

  disableTask(taskId: string) {
    return this.request<ScheduleTaskSummary>(`/v1/tasks/${encodeURIComponent(taskId)}/disable`, { method: "POST" });
  }

  deleteTask(taskId: string) {
    return this.request<{ ok: boolean }>(`/v1/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
  }

  getTaskRuns(taskId: string) {
    return this.request<Array<{ id: string; status: string; progress: number; message: string; createdAt: string }>>(
      `/v1/tasks/${encodeURIComponent(taskId)}/runs`,
    );
  }

  getRunLogs(runId: string) {
    return this.request<ScheduleLogEntry[]>(`/v1/runs/${encodeURIComponent(runId)}/logs`);
  }

  getRunOutput(runId: string) {
    return this.request<{ output: unknown }>(`/v1/runs/${encodeURIComponent(runId)}/output`);
  }

  execute(payload: ExecuteSchedulePayload) {
    return this.request<ExecuteScheduleResponse>("/v1/execute", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  call(payload: {
    projectId: string;
    deploymentId?: string;
    script: string;
    input?: Record<string, unknown>;
    timeoutSeconds?: number;
  }) {
    return this.request<{
      taskId: string;
      runId: string;
      deploymentId: string;
      status: string;
      output?: unknown;
      error?: string;
    }>("/v1/call", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  activateDeployment(deploymentId: string) {
    return this.request<ScheduleDeployment>(`/v1/deployments/${encodeURIComponent(deploymentId)}/activate`, {
      method: "POST",
    });
  }

  deleteDeployment(deploymentId: string) {
    return this.request<{ ok: boolean }>(`/v1/deployments/${encodeURIComponent(deploymentId)}`, {
      method: "DELETE",
    });
  }

  compareDeployments(fromId: string, toId: string) {
    const qs = new URLSearchParams({ from: fromId, to: toId });
    return this.request<{
      from: ScheduleDeployment;
      to: ScheduleDeployment;
      added: string[];
      removed: string[];
      changed: string[];
      unchanged: string[];
    }>(`/v1/deployments/compare?${qs.toString()}`);
  }

  getMetrics(projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request<{
      storeKind: string;
      activeWorkers: number;
      uptimeSeconds: number;
      totalTasks: number;
      pendingTasks: number;
      runningTasks: number;
      waitingChildrenTasks?: number;
      retryWaitTasks?: number;
      completedTasks: number;
      failedTasks: number;
      cacheUsedBytes: number;
      cacheQuotaBytes: number;
      tempUsedBytes: number;
      storageUsage: StorageUsageResponse;
      container?: {
        memoryUsedMB: number;
        memoryLimitMB: number;
        memorySource: string;
        allowedWorkers: number;
        baseWorkers: number;
        acceptingNewTasks: boolean;
        memoryProtection: boolean;
      };
    }>(`/v1/metrics${qs}`);
  }

  getRunTree(projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return this.request<ScheduleRunNode[]>(`/v1/runs/tree${qs}`);
  }

  cancelRunTree(runId: string) {
    return this.request<{ ok: boolean; cancelled: number }>(`/v1/runs/${encodeURIComponent(runId)}/cancel-tree`, {
      method: "POST",
    });
  }

  getSystemResources() {
    return this.request<{
      memoryUsedMB?: number;
      memoryLimitMB?: number;
      memorySource?: string;
      cpuPercent?: number;
      baseWorkers: number;
      allowedWorkers: number;
      acceptingNewTasks?: boolean;
      memoryProtection?: boolean;
    }>("/v1/system/resources");
  }

  getStorageUsage() {
    return this.request<StorageUsageResponse>("/v1/storage/usage");
  }
}
