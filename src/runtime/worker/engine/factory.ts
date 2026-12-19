import type { EngineFactory, RuntimeContext, RuntimeEngine } from "../../contracts/engine";
import type { EngineId } from "../../contracts/manifest";
import { AutolangEngineAdapter } from "./autolang/AutolangEngineAdapter";
import { QuickJSEngineAdapter } from "./quickjs/QuickJSEngineAdapter";

/** Adding an engine is one registry entry; nothing else needs to change. */
const factories: Record<EngineId, EngineFactory> = {
  autolang: (ctx: RuntimeContext) => new AutolangEngineAdapter(ctx),
  quickjs: (ctx: RuntimeContext) => new QuickJSEngineAdapter(ctx),
  native: () => {
    throw new Error("Native apps run on the main thread and never boot a worker");
  },
};

export function createEngine(ctx: RuntimeContext): RuntimeEngine {
  const factory = factories[ctx.manifest.engine];
  if (!factory) throw new Error(`Unknown engine: ${ctx.manifest.engine}`);
  return factory(ctx);
}
