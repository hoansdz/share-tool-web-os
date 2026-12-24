import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAPI } from "../../../../contracts/host-api";

export const OS_AI_SDK_SOURCE = `
@native("__ai_ask")
fun __ai_ask(prompt: String, system: String, maxTokens: Int): String

@native("__ai_ask_json")
fun __ai_ask_json(prompt: String, system: String, maxTokens: Int): String

@native("__ai_remaining")
fun __ai_remaining(): Int

@no_constructor
class OsAi {
    static fun ask(prompt: String, system: String = "", maxTokens: Int = 0): String {
        return __ai_ask(prompt, system, maxTokens)
    }
    static fun askJson(prompt: String, system: String = "", maxTokens: Int = 0): String {
        return __ai_ask_json(prompt, system, maxTokens)
    }
    static fun remaining(): Int {
        return __ai_remaining()
    }
}
`;

function createAiStubs(): Record<string, AutolangNativeFunc> {
  return {
    __ai_ask: () => {
      throw new Error("AI_NOT_CONFIGURED: Dịch vụ AI chưa sẵn sàng.");
    },
    __ai_ask_json: () => {
      throw new Error("AI_NOT_CONFIGURED: Dịch vụ AI chưa sẵn sàng.");
    },
    __ai_remaining: () => 0,
  };
}

/** Bind `OsAi` to the host bridge; without one every call reports `AI_NOT_CONFIGURED`. */
export function createAiNativeBindings(bridge: HostAPI["ai"]): Record<string, AutolangNativeFunc> {
  if (!bridge) return createAiStubs();
  return {
    __ai_ask: (prompt, system, maxTokens) =>
      bridge.ask(String(prompt ?? ""), String(system ?? ""), Math.trunc(Number(maxTokens ?? 0))),
    __ai_ask_json: (prompt, system, maxTokens) =>
      bridge.askJson(String(prompt ?? ""), String(system ?? ""), Math.trunc(Number(maxTokens ?? 0))),
    __ai_remaining: () => bridge.remaining(),
  };
}
