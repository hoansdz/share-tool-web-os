import type { ScheduleEntry } from "../contracts/types";
import { parseObjectJsonSchema } from "../schema/parser";
import {
  emitSchemaClasses,
  formatAutolangType,
  formatDefaultLiteral,
  modelNeedsStdJson,
  orderFieldsRequiredFirst,
  renderObjectJsonBuilder,
  type GeneratedServerSdk,
} from "./types";

/**
 * Generate the per-script Server SDK (`getInput()`, `setOutput(...)`, and typed classes)
 * for a single Schedule entry.
 */
export function generateServerSdkForSchedule(entry: ScheduleEntry): GeneratedServerSdk {
  const sections: string[] = [];
  let needsStdJson = false;
  let inputClassName: string | undefined;
  let outputClassName: string | undefined;

  const inputSchema = entry.manifest?.input;
  const outputSchema = entry.manifest?.output;

  if (inputSchema) {
    const parsed = parseObjectJsonSchema(inputSchema, `__Scheduler_${entry.name}_Input`, {
      label: "input",
    });
    if (parsed.model) {
      inputClassName = parsed.model.rootClassName;
      needsStdJson = true; // Json.decodeFromString decodes validated runtime JSON into typed object
      sections.push(...emitSchemaClasses(parsed.model));
      sections.push(`
fun getInput(): ${inputClassName} {
    val __raw = __task_get_input_json()
    return Json.decodeFromString<${inputClassName}>(__raw)
}`.trim());
    }
  } else {
    sections.push(`
fun getInput(): String {
    return __task_get_input_json()
}`.trim());
  }

  if (outputSchema) {
    const parsed = parseObjectJsonSchema(outputSchema, `__Scheduler_${entry.name}_Output`, {
      label: "output",
    });
    if (parsed.model) {
      outputClassName = parsed.model.rootClassName;
      if (modelNeedsStdJson(parsed.model)) needsStdJson = true;
      sections.push(...emitSchemaClasses(parsed.model));

      const ordered = orderFieldsRequiredFirst(parsed.model.root);
      const paramList = ordered.map((f) => {
        const t = formatAutolangType(f.type, f.nullable || (!f.required && !f.hasDefault));
        if (f.hasDefault) {
          return `    ${f.name}: ${t} = ${formatDefaultLiteral(f.defaultValue, f.type, f.nullable || (!f.required && !f.hasDefault))}`;
        }
        if (!f.required) {
          return `    ${f.name}: ${t} = null`;
        }
        return `    ${f.name}: ${t}`;
      });

      const payloadExpr = renderObjectJsonBuilder(ordered, "__task_json_quote");
      const sig = paramList.length > 0 ? `\n${paramList.join(",\n")}\n` : "";
      sections.push(`
fun setOutput(${sig}): Void {
    val __payload = ${payloadExpr}
    __task_set_output_json(__payload)
}`.trim());
    }
  } else {
    sections.push(`
fun setOutput(data: String): Void {
    __task_set_output_json(data)
}`.trim());
  }

  const header = needsStdJson ? `@import("std/json")\n\n` : "";
  return {
    scriptName: entry.name,
    source: `${header}// Generated Server SDK for schedule/${entry.name}.atl\n\n${sections.join("\n\n")}\n`,
    needsStdJson,
    ...(inputClassName ? { inputClassName } : {}),
    ...(outputClassName ? { outputClassName } : {}),
  };
}
