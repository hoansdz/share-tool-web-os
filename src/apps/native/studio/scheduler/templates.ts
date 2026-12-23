import type { ScheduleManifest } from "@/runtime/autolang/scheduler";

export function createDefaultScheduleScript(name: string): string {
  return `val input = getInput()

OsTask.log("Starting schedule ${name} for " + input.name)
OsTask.setProgress(10)

OsTask.setMessage("Processing data")
OsTask.setProgress(100)

setOutput(
    success = true,
    message = "Completed " + input.name,
    count = input.limit
)
`;
}

export function createDefaultScheduleManifest(name: string): ScheduleManifest {
  return {
    version: 1,
    description: `Background schedule ${name}`,
    input: {
      type: "object",
      properties: {
        name: {
          type: "string",
          minLength: 1,
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 1000,
          default: 100,
        },
        language: {
          type: "string",
          enum: ["vi", "en"],
          default: "vi",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    output: {
      type: "object",
      properties: {
        success: {
          type: "boolean",
        },
        message: {
          type: "string",
        },
        count: {
          type: "integer",
        },
      },
      required: ["success", "message", "count"],
      additionalProperties: false,
    },
    execution: {
      maxTasks: 10,
      maxConcurrent: 2,
      timeoutSeconds: 300,
      onDuplicate: "reject",
      onBusy: "queue",
      retry: 1,
    },
    permissions: [],
    test: { input: { name: "Bản thử" } },
  };
}
