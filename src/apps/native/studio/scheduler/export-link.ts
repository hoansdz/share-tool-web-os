import type {
  JsonSchemaObject,
  ScheduleEntry,
} from "@/runtime/autolang/scheduler/contracts/types";
import type { ScheduleExportInfo } from "@/runtime/autolang/scheduler/transport/http-transport";

/**
 * `undeclared`: the manifest has no `export`. `undeployed`: it does, but the live
 * deployment does not yet. The rest is what the server reports.
 */
export type ExportLinkStatus = "undeclared" | "undeployed" | "declared" | "open" | "off";

export function exportLinkStatus(
  schedule: ScheduleEntry,
  info: ScheduleExportInfo | undefined,
): ExportLinkStatus {
  // The live deployment decides whether outside calls work, even when the draft differs.
  if (info && info.state !== "removed") return info.state;
  return schedule.manifest?.export ? "undeployed" : "undeclared";
}

/** The snippet to paste into a manifest that does not declare `export`. */
export const EXPORT_MANIFEST_SNIPPET = `"export": { "rateLimitPerMinute": 30 }`;

function sampleValue(schema: JsonSchemaObject): unknown {
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  switch (type) {
    case "boolean":
      return false;
    case "integer":
    case "number":
      return schema.minimum ?? 0;
    case "array":
      return [];
    case "object":
      return sampleObject(schema);
    default:
      return "";
  }
}

function sampleObject(schema: JsonSchemaObject | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(schema?.properties ?? {})) out[name] = sampleValue(def);
  return out;
}

/** Input to start from: the manifest's trial input, else one value per declared field. */
export function sampleExportInput(schedule: ScheduleEntry): Record<string, unknown> {
  return schedule.manifest?.test?.input ?? sampleObject(schedule.manifest?.input);
}

/** JSON is valid Dart except for `$`, which starts an interpolation. */
function dartLiteral(value: unknown, indent?: number): string {
  return JSON.stringify(value, null, indent).replace(/\$/g, "\\$");
}

export interface ExportSampleOptions {
  schedule: string;
  url: string;
  key: string;
  input: Record<string, unknown>;
}

export function flutterExportSample({ schedule, url, key, input }: ExportSampleOptions): string {
  const fn = `call${schedule.charAt(0).toUpperCase()}${schedule.slice(1)}`;
  return `// pubspec.yaml: thêm gói http (flutter pub add http)
import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;

/// Ném lỗi khi mất mạng hoặc bị từ chối, nên hãy lưu trên máy trước rồi mới gọi.
Future<dynamic> ${fn}(Map<String, dynamic> input) async {
  final res = await http
      .post(
        Uri.parse(${dartLiteral(url)}),
        headers: {
          'Authorization': ${dartLiteral(`Bearer ${key}`)},
          'Content-Type': 'application/json',
        },
        body: jsonEncode(input),
      )
      .timeout(const Duration(seconds: 40));
  final data = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
  if (res.statusCode != 200) {
    throw Exception('\${data['code']}: \${data['error']}');
  }
  return data['output'];
}

Future<void> example() async {
  final output = await ${fn}(${dartLiteral(input, 2).replace(/\n/g, "\n  ")});
  print(output);
}
`;
}

export function curlExportSample({ url, key, input }: ExportSampleOptions): string {
  const body = JSON.stringify(input).replace(/'/g, `'\\''`);
  return `curl -X POST '${url}' \\
  -H 'Authorization: Bearer ${key}' \\
  -H 'Content-Type: application/json' \\
  -d '${body}'
`;
}

export interface ExportTestResult {
  ok: boolean;
  status: number;
  durationMs: number;
  body: string;
}

/** Calls the public link straight from the browser, exactly as an outside program would. */
export async function callExportLink(
  link: { url: string; key: string },
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = (request, init) => fetch(request, init),
): Promise<ExportTestResult> {
  const started = Date.now();
  const res = await fetchImpl(link.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${link.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    credentials: "omit",
    signal: AbortSignal.timeout(40_000),
  });
  const text = await res.text();
  let body = text;
  try {
    body = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // A proxy error page is not JSON; show it as it is.
  }
  return { ok: res.ok, status: res.status, durationMs: Date.now() - started, body: body.slice(0, 20_000) };
}
