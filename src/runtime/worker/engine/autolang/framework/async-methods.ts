import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAsync, HostAsyncCall } from "../../../../contracts/host-api";

/** Natives that change data. Everything else is a read, which may be dropped or repeated freely. */
const WRITES = new Set([
  "__cloud_write_text",
  "__cloud_write_base64",
  "__cloud_delete",
  "__cloud_copy",
  "__cloud_move",
  "__cloud_set",
  "__cloud_set_int",
  "__cloud_set_double",
  "__cloud_set_bool",
  "__cloud_remove",
  "__sched_execute",
  "__sched_cancel",
  "__sched_restart",
  "__sched_delete",
  "__sched_enable",
  "__sched_disable",
]);

/** Used only through generated or local helpers, or answered without the network. */
const SYNC_ONLY = new Set(["__sched_invoke", "__sched_json_quote"]);

const NATIVE_RE = /@native\("(\w+)"\)\nfun \w+\(([^)]*)\): \w+/g;
const METHOD_RE = /^( *)static fun (\w+)\(([^)]*)\): \w+ \{\n\s*return (__\w+)\(([^)]*)\)\n\s*\}/gm;

const withRequestId = (params: string) => (params ? `requestId: String, ${params}` : "requestId: String");

/**
 * Give every method of a network service a `<name>Async(requestId, ...)` form that returns at once;
 * the answer arrives in `Application.onAsyncResult`. Only app code gets these: schedules run without
 * a UI to keep responsive, so they compile against the plain source.
 */
export function withAsyncMethods(source: string): string {
  const available = new Set<string>();
  return source
    .replace(NATIVE_RE, (declaration, name: string, params: string) => {
      if (SYNC_ONLY.has(name)) return declaration;
      available.add(name);
      return `${declaration}\n\n@native("${name}_async")\nfun ${name}_async(${withRequestId(params)}): Void`;
    })
    .replace(METHOD_RE, (method, indent: string, name: string, params: string, native: string, args: string) =>
      available.has(native)
        ? `${method}\n${indent}static fun ${name}Async(${withRequestId(params)}): Void {\n${indent}    ${native}_async(${args ? `requestId, ${args}` : "requestId"})\n${indent}}`
        : method,
    );
}

/** Add the `<native>_async` side of each binding: same call, run by the host in the background. */
export function withAsyncBindings(
  service: HostAsyncCall["service"],
  bindings: Record<string, AutolangNativeFunc>,
  async: HostAsync | undefined,
): Record<string, AutolangNativeFunc> {
  const out = { ...bindings };
  for (const [name, call] of Object.entries(bindings)) {
    if (SYNC_ONLY.has(name)) continue;
    out[`${name}_async`] = (requestId, ...args) => {
      if (!async) throw new Error("ASYNC_UNAVAILABLE: Môi trường này không chạy được lệnh mạng ở nền.");
      async.start({
        id: String(requestId ?? ""),
        service,
        write: WRITES.has(name),
        key: `${name}\n${JSON.stringify(args)}`,
        call: () => call(...args),
      });
    };
  }
  return out;
}
