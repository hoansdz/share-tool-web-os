export type ScheduleRunStatus =
  | "QUEUED"
  | "RUNNING"
  | "WAITING_CHILDREN"
  | "RETRY_WAIT"
  | "CANCELLING"
  | "CANCELLED"
  | "COMPLETED"
  | "FAILED"
  | "TIMEOUT";

export type ScheduleRecoveryPolicy = "restart" | "resume" | "manual" | "none";
export type ScheduleExecutionTarget = "auto" | "edge" | "server" | "prefer-edge" | "prefer-server";
export type ScheduleWorkload = "auto" | "io" | "cpu" | "memory" | "mixed";
export type ScheduleMisfirePolicy = "skip" | "run-once" | "catch-up";

export type ScheduleOnDuplicate = "reject" | "returnExisting";
export type ScheduleOnBusy = "queue" | "reject";
export type SchedulePermission =
  | "network"
  | "storage"
  | "cloud.read"
  | "cloud.write"
  | "cloud.readShared"
  | "temp"
  | "cache"
  | "ai"
  | "ai.public"
  | "notify";

export type CompilerTarget = "client" | "schedule" | "shared" | "server";

export type BoundaryErrorCode =
  | "ENV001"
  | "ENV002"
  | "ENV003"
  | "ENV004"
  | "ENV005"
  | "ENV006"
  | "ENV007";

export type StorageErrorCode =
  | "PERMISSION_DENIED"
  | "QUOTA_EXCEEDED"
  | "INVALID_PATH"
  | "FILE_NOT_FOUND"
  | "STORAGE_UNAVAILABLE"
  | "REQUEST_TIMEOUT"
  | "CACHE_EXPIRED";

export interface ScheduleResultConfig {
  enabled: boolean;
  retentionDays: number;
}

export const DEFAULT_RESULT_CONFIG: ScheduleResultConfig = {
  enabled: true,
  retentionDays: 7,
};

export interface ScheduleExecutionConfig {
  maxTasks: number;
  maxConcurrent: number;
  timeoutSeconds: number;
  onDuplicate: ScheduleOnDuplicate;
  onBusy: ScheduleOnBusy;
  retry: number;
  retryDelaySeconds?: number;
  recovery?: ScheduleRecoveryPolicy;
  target?: ScheduleExecutionTarget;
  workload?: ScheduleWorkload;
  memoryMB?: number;
  priority?: "low" | "normal" | "high";
  misfirePolicy?: ScheduleMisfirePolicy;
  maxCatchUp?: number;
  childConcurrency?: number;
}

export const DEFAULT_EXECUTION_CONFIG: ScheduleExecutionConfig = {
  maxTasks: 10,
  maxConcurrent: 2,
  timeoutSeconds: 300,
  onDuplicate: "reject",
  onBusy: "queue",
  retry: 0,
};

export interface JsonSchemaObject {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchemaObject>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchemaObject;
  enum?: unknown[];
  default?: unknown;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export interface ScheduleManifest {
  version: 1;
  description?: string;
  input?: JsonSchemaObject;
  output?: JsonSchemaObject;
  execution: ScheduleExecutionConfig;
  result?: ScheduleResultConfig;
  permissions: SchedulePermission[];
  /** Input and fake AI JSON response for the trial run before deployment. */
  test?: { input?: Record<string, unknown>; ai?: Record<string, unknown> };
  /**
   * Lets the owner open a public link that programs outside WebOS can call.
   * Declaring it does not open the link.
   */
  export?: { rateLimitPerMinute: number };
}

export interface ScheduleEntry {
  /** Valid Autolang identifier derived from `schedule/<name>.atl`. */
  name: string;
  /** Relative path in project, e.g. `schedule/abc.atl`. */
  sourcePath: string;
  /** Source code of the schedule entry script. */
  source: string;
  /** Relative path of the optional manifest, if present. */
  manifestPath?: string;
  /** Raw manifest text, if present. */
  manifestRaw?: string;
  /** Parsed & validated manifest, or undefined when no manifest exists. */
  manifest?: ScheduleManifest;
}

export interface ScheduleProjectDiscovery {
  /** All discovered schedule entries sorted by name. */
  schedules: ScheduleEntry[];
  /** Shared modules under `shared/` (key = module id without `.atl`, value = source). */
  sharedModules: Record<string, string>;
  /** Server-only library modules under `schedule/libs/` (key = module id without `.atl`, value = source). */
  serverModules: Record<string, string>;
  /** All non-schedule, non-shared `.atl` files (UI / client app files). */
  clientFiles: Record<string, string>;
  /** Discovery/validation errors with file path and message. */
  errors: ScheduleDiagnostic[];
}

export interface ScheduleDiagnostic {
  id: string;
  code?: string;
  severity: "error" | "warn";
  file: string;
  line?: number;
  column?: number;
  offset?: number;
  message: string;
  target?: CompilerTarget;
}

export interface ScheduleLogEntry {
  level: "info" | "warn" | "error";
  message: string;
  createdAt: string;
}

export interface ScheduleTaskSummary {
  id: string;
  projectId?: string;
  deploymentId?: string;
  scriptName: string;
  taskName: string;
  status: ScheduleRunStatus;
  progress: number;
  message: string;
  output?: unknown;
  error?: string;
  enabled?: boolean;
  triggerType?: string;
  nextRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
  runId?: string;
  parentRunId?: string;
  rootRunId?: string;
  depth?: number;
  executionTarget?: string;
  recoveryPolicy?: string;
  waitReason?: string;
  checkpoint?: string;
  attempt?: number;
  /** Input and trigger the task was created with. */
  input?: Record<string, unknown>;
  triggerConfig?: ScheduleTriggerConfig;
  logs?: ScheduleLogEntry[];
}

export interface ScheduleRunNode {
  id: string;
  taskId: string;
  scriptId: string;
  deploymentId?: string;
  parentRunId?: string;
  rootRunId?: string;
  depth?: number;
  childKey?: string;
  status: ScheduleRunStatus;
  progress: number;
  message: string;
  error?: string;
  checkpoint?: string;
  attempt: number;
  executionTarget?: string;
  recoveryPolicy?: string;
  waitReason?: string;
  createdAt: string;
}

export interface ScheduleTriggerConfig {
  type: "immediate" | "delay" | "at" | "interval" | "cron";
  delaySeconds?: number;
  runAt?: string;
  intervalSeconds?: number;
  cron?: string;
  timezone?: string;
}

export interface ScheduleRunResult {
  taskId: string;
  runId: string;
  scriptName: string;
  taskName: string;
  status: ScheduleRunStatus;
  progress: number;
  message: string;
  output?: unknown;
  error?: string;
  checkpoint?: string;
  logs: ScheduleLogEntry[];
  durationMs: number;
  inputJson: string;
  outputJson?: string;
}
