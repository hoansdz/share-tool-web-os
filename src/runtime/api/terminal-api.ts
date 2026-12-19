import { asString, intParam, stringParam, type NativeSpec } from "./native-spec";

export const TERMINAL_SPECS: NativeSpec[] = [
  { name: "os_term_command", params: [], returns: "String", handler: (host) => host.terminal?.command ?? "" },
  { name: "os_term_args", params: [], returns: "String[]", handler: (host) => host.terminal?.args ?? [] },
  ...(["print", "println", "prompt", "password", "color"] as const).map((op): NativeSpec => ({
    name: "os_term_" + op, params: [stringParam("text", "")], returns: "Void",
    handler: (host, [text]) => host.terminal?.emit({ op, text: asString(text).slice(0, 16384) }),
  })),
  ...(["exit", "progress"] as const).map((op): NativeSpec => ({
    name: "os_term_" + op, params: [intParam("value", 0)], returns: "Void",
    handler: (host, [value]) => host.terminal?.emit({ op, value: Number(value) | 0 }),
  })),
  { name: "os_term_clear", params: [], returns: "Void", handler: (host) => host.terminal?.emit({ op: "clear" }) },
];
