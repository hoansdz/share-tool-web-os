import { Worker } from "node:worker_threads";
import { resolve } from "node:path";
import type { checkAutolangPartial, checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import type { runAppPreviewInternal } from "./preview";

let active = 0;

async function execute<T>(operation: "compile" | "partial" | "preview", input: unknown): Promise<T> {
  if (active >= 4) throw new Error("MCP workers busy. Retry later.");
  const worker = new Worker(resolve(process.cwd(), "scripts/webos-worker.mjs"), {
    workerData: { operation, input },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 192 },
  });
  active++;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((accept, reject) => {
      timer = setTimeout(() => reject(new Error("MCP worker timeout (30s)")), 30_000);
      worker.once("message", accept);
      worker.once("error", reject);
      worker.once("exit", code => reject(new Error(`MCP worker exited (${code})`)));
    });
  } finally {
    clearTimeout(timer);
    active--;
    await worker.terminate();
  }
}

export const compileInWorker: typeof checkAutolangSyntaxAndTypes = input => execute("compile", input);
export const partialCheckInWorker: typeof checkAutolangPartial = input => execute("partial", input);
export const previewInWorker: typeof runAppPreviewInternal = input => execute("preview", input);
