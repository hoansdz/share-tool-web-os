import { parentPort, workerData } from "node:worker_threads";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Node runs these TypeScript modules outside Next's bundler.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) specifier = pathToFileURL(resolve("src", specifier.slice(2))).href;
    if (context.parentURL?.endsWith(".ts") && (specifier.startsWith(".") || specifier.startsWith("file:"))
        && !/\.[cm]?[jt]s$/.test(specifier)) {
      const url = new URL(specifier, context.parentURL);
      specifier += existsSync(new URL(url.href + ".ts")) ? ".ts" : "/index.ts";
    }
    const resolved = next(specifier, context);
    if (resolved.url.endsWith(".ts")) resolved.format = "module-typescript";
    return resolved;
  },
});

const { operation, input } = workerData;
if (operation === "runtime") {
  const { createRuntime } = await import("../src/lib/mcp/runtime.ts");
  const command = await createRuntime(input);
  parentPort.on("message", async request => {
    parentPort.postMessage(await command(request));
  });
} else {
  const result = operation === "compile"
    ? await (await import("../src/apps/native/studio/autolang-check.ts")).checkAutolangSyntaxAndTypes(input)
    : operation === "partial"
    ? await (await import("../src/apps/native/studio/autolang-check.ts")).checkAutolangPartial(input)
    : await (await import("../src/lib/mcp/preview.ts")).runAppPreviewInternal(input);
  parentPort.postMessage(result);
}
