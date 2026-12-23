import type { ScheduleEntry } from "../contracts/types";
import { parseObjectJsonSchema } from "../schema/parser";
import {
  emitSchemaClasses,
  formatAutolangType,
  formatDefaultLiteral,
  orderFieldsRequiredFirst,
  renderPayloadDeclaration,
  type GeneratedServerSdk,
} from "./types";

/** Lets a script return one of its own `@json` objects, for example a class from `shared/`. */
const SET_JSON_OUTPUT = `fun setOutput(data: Json): Void {
    __task_set_output_json(data.toString())
}`;

/**
 * Generate the per-script Server SDK (`getInput()`, `setOutput(...)`, and typed classes)
 * for a single Schedule entry.
 */
export function generateServerSdkForSchedule(entry: ScheduleEntry): GeneratedServerSdk {
  const sections: string[] = [];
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
      sections.push(...emitSchemaClasses(parsed.model));
      sections.push(`
fun getInput(): ${inputClassName} {
    val __raw = __task_get_input_json()
    return Json.decodeFromString<${inputClassName}>(__raw)
}`.trim());
    }
  } else {
    sections.push(`
fun getInput(): Json {
    return Json.parse(__task_get_input_json())
}`.trim());
  }

  if (outputSchema) {
    const parsed = parseObjectJsonSchema(outputSchema, `__Scheduler_${entry.name}_Output`, {
      label: "output",
    });
    if (parsed.model) {
      outputClassName = parsed.model.rootClassName;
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

      const sig = paramList.length > 0 ? `\n${paramList.join(",\n")}\n` : "";
      sections.push(`
fun setOutput(${sig}): Void {
    ${renderPayloadDeclaration(outputClassName, ordered)}
    __task_set_output_json(__payload.toString())
}`.trim());
      sections.push(SET_JSON_OUTPUT);
    }
  } else {
    sections.push(SET_JSON_OUTPUT);
    sections.push(`
fun setOutput(data: String): Void {
    __task_set_output_json(data)
}`.trim());
  }

  return {
    scriptName: entry.name,
    source: `@import("std/json")\n\n// Generated Server SDK for schedule/${entry.name}.atl\n\n${sections.join("\n\n")}\n`,
    ...(inputClassName ? { inputClassName } : {}),
    ...(outputClassName ? { outputClassName } : {}),
  };
}
