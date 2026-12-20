export type ScheduleRunStatus =
  | "QUEUED"
  | "RUNNING"
  | "CANCELLING"
  | "CANCELLED"
  | "COMPLETED"
  | "FAILED"
  | "TIMEOUT";

export type ScheduleOnDuplicate = "reject" | "returnExisting";
export type ScheduleOnBusy = "queue" | "reject";
export type SchedulePermission = "network" | "storage";

export type CompilerTarget = "client" | "schedule" | "shared";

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
  /** Shared modules in `shared/*.atl` (key = module id without `.atl`, value = source). */
  sharedModules: Record<string, string>;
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
  scriptName: string;
  taskName: string;
  status: ScheduleRunStatus;
  progress: number;
  message: string;
  output?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
  runId?: string;
  attempt?: number;
  logs?: ScheduleLogEntry[];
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
