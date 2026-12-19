import type { HostAPI } from "./host-api";
import type { ToolManifest, EngineId } from "./manifest";
import type { ToolEvent } from "./ui";

export interface RuntimeContext {
  instanceId: string;
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
  host: HostAPI;
  /** Engine-controlled event slot: the worker owns the actual storage. */
  setEvent(event: ToolEvent | null): void;
}

export interface RunError {
  kind: "compile" | "runtime" | "limit" | "internal";
  message: string;
}

export interface RunResult {
  ok: boolean;
  error?: RunError;
  durationMs: number;
  memoryBytes: number;
}

export interface RuntimeEngine {
  init(): Promise<RunResult>;
  run(): Promise<RunResult>;
  dispatchEvent(event: ToolEvent): Promise<RunResult>;
  destroy(): void;
}

export type EngineFactory = (ctx: RuntimeContext) => RuntimeEngine;

export type { EngineId };
