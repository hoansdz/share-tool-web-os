import type { ScheduleEntry } from "../contracts/types";
import { parseObjectJsonSchema } from "../schema/parser";
import {
  emitSchemaClasses,
  formatAutolangType,
  formatDefaultLiteral,
  orderFieldsRequiredFirst,
  renderPayloadDeclaration,
  toGetterName,
  type GeneratedClientSdk,
  type GeneratedScheduleMetadata,
} from "./types";

/**
 * Generate the Client SDK (`Scheduler.<script>(...) -> Builder`,
 * `Scheduler.get<Script>(taskName)`, typed builder classes, task handles,
 * and input/output classes) for all discovered schedules in a project.
 *
 * `Scheduler.<script>(...)` only initializes the builder; execution happens
 * exclusively when `.start()`, `.last()`, or `.lastOrStart()` is called.
 */
export function generateClientSdk(schedules: readonly ScheduleEntry[]): GeneratedClientSdk {
  if (schedules.length === 0) {
    return {
      source: `@no_constructor\nclass Scheduler {}\n`,
      schedules: [],
      needsStdJson: false,
    };
  }

  const classSections: string[] = [];
  const methods: string[] = [];
  const metadata: GeneratedScheduleMetadata[] = [];
  let needsStdJson = false;

  for (const entry of schedules) {
    const taskClassName = `__Scheduler_${entry.name}_Task`;
    const builderClassName = `__Scheduler_${entry.name}_Builder`;
    const getterName = toGetterName(entry.name);
    let inputClassName: string | undefined;
    let outputClassName: string | undefined;
    let hasInputSchema = false;
    let hasOutputSchema = false;

    const paramMeta: GeneratedScheduleMetadata["params"] = [];
    const outputMeta: GeneratedScheduleMetadata["outputFields"] = [];

    if (entry.manifest?.input) {
      const parsed = parseObjectJsonSchema(entry.manifest.input, `__Scheduler_${entry.name}_Input`, {
        label: "input",
      });
      if (parsed.model) {
        hasInputSchema = true;
        inputClassName = parsed.model.rootClassName;
        needsStdJson = true; // generated classes are `@json`
        classSections.push(...emitSchemaClasses(parsed.model));

        const ordered = orderFieldsRequiredFirst(parsed.model.root);
        for (const f of ordered) {
          const isNullable = f.nullable || (!f.required && !f.hasDefault);
          paramMeta.push({
            name: f.name,
            autolangType: formatAutolangType(f.type, isNullable),
            required: f.required,
            nullable: isNullable,
            hasDefault: f.hasDefault,
            ...(f.hasDefault ? { defaultLiteral: formatDefaultLiteral(f.defaultValue, f.type, isNullable) } : {}),
            ...(f.description ? { description: f.description } : {}),
          });
        }
      }
    }

    if (entry.manifest?.output) {
      const parsed = parseObjectJsonSchema(entry.manifest.output, `__Scheduler_${entry.name}_Output`, {
        label: "output",
      });
      if (parsed.model) {
        hasOutputSchema = true;
        outputClassName = parsed.model.rootClassName;
        needsStdJson = true; // Task handle and callback decode JSON into typed output class
        classSections.push(...emitSchemaClasses(parsed.model));

        for (const f of parsed.model.root) {
          const isNullable = f.nullable || (!f.required && !f.hasDefault);
          outputMeta.push({
            name: f.name,
            autolangType: formatAutolangType(f.type, isNullable),
            required: f.required,
            nullable: isNullable,
            ...(f.description ? { description: f.description } : {}),
          });
        }
      }
    }

    const callbackType = outputClassName ? `((${outputClassName}) -> Void)? = null` : `((String) -> Void)? = null`;

    const dispatchCallbackBlock = outputClassName
      ? `        if (onResult != null) {
            val __outRaw = __sched_get_output(${JSON.stringify(entry.name)}, __resolvedTaskName)
            if (__outRaw != "") {
                val __parsed = Json.decodeFromString<${outputClassName}>(__outRaw)
                onResult(__parsed)
            }
        }`
      : `        if (onResult != null) {
            val __outRaw = __sched_get_output(${JSON.stringify(entry.name)}, __resolvedTaskName)
            if (__outRaw != "") {
                onResult(__outRaw)
            }
        }`;

    const getOutputMethod = outputClassName
      ? `    fun getOutput(): ${outputClassName}? {
        val __raw = __sched_get_output(${JSON.stringify(entry.name)}, this.name)
        if (__raw == "") { return null }
        return Json.decodeFromString<${outputClassName}>(__raw)
    }`
      : `    fun getOutput(): String {
        return __sched_get_output(${JSON.stringify(entry.name)}, this.name)
    }`;

    classSections.push(`
class ${taskClassName}(
    val id: String,
    val name: String,
    val status: String = "QUEUED",
    val progress: Int = 0,
    val message: String = ""
) {
    // \`status\`, \`progress\` and \`message\` are what was known when this handle was made.
    // This asks the scheduler again and returns the task as JSON.
    fun getInfo(): String {
        return __sched_get(${JSON.stringify(entry.name)}, this.name)
    }
    fun cancel(): Bool {
        return __sched_cancel(${JSON.stringify(entry.name)}, this.name)
    }
    fun restart(): Bool {
        return __sched_restart(${JSON.stringify(entry.name)}, this.name)
    }
    fun delete(): Bool {
        return __sched_delete(${JSON.stringify(entry.name)}, this.name)
    }
    fun enable(): Bool {
        return __sched_enable(${JSON.stringify(entry.name)}, this.name)
    }
    fun disable(): Bool {
        return __sched_disable(${JSON.stringify(entry.name)}, this.name)
    }
    fun getLogs(): String {
        return __sched_get_logs(${JSON.stringify(entry.name)}, this.name)
    }
    fun getHistory(): String {
        return __sched_get_history(${JSON.stringify(entry.name)}, this.name)
    }
${getOutputMethod}
}`.trim());

    classSections.push(`
class ${builderClassName}(
    val __inputJson: String,
    val __taskName: String = "none"
) {
    var __triggerJson: String = ""
    var __autoDeleteMode: String = ""
    var __maxAgeSeconds: Int = 0
    var __executed: Bool = false

    fun every(seconds: Int): ${builderClassName} {
        this.__triggerJson = ScheduleTrigger.interval(seconds)
        return this
    }
    fun cron(expression: String, timezone: String = "UTC"): ${builderClassName} {
        this.__triggerJson = ScheduleTrigger.cron(expression, timezone)
        return this
    }
    fun delay(seconds: Int): ${builderClassName} {
        this.__triggerJson = ScheduleTrigger.delay(seconds)
        return this
    }
    fun at(isoTime: String): ${builderClassName} {
        this.__triggerJson = ScheduleTrigger.at(isoTime)
        return this
    }
    fun autoDelete(enabled: Bool): ${builderClassName} {
        if (enabled) {
            this.__autoDeleteMode = "true"
        } else {
            this.__autoDeleteMode = "false"
        }
        return this
    }
    fun maxAge(seconds: Int): ${builderClassName} {
        this.__maxAgeSeconds = seconds
        return this
    }
    fun __run(operation: String, onResult: ${callbackType}): ${taskClassName} {
        val __startedName = __sched_execute(
            ${JSON.stringify(entry.name)},
            operation,
            this.__taskName,
            this.__inputJson,
            this.__triggerJson,
            this.__autoDeleteMode,
            this.__maxAgeSeconds
        )
        val __resolvedTaskName = if (__startedName != "") __startedName else this.__taskName
        val __status = if (operation == "last") "COMPLETED" else "QUEUED"
${dispatchCallbackBlock}
        return ${taskClassName}(__resolvedTaskName, __resolvedTaskName, __status, 0, "")
    }
    fun start(onResult: ${callbackType}): ${taskClassName} {
        return this.__run("start", onResult)
    }
    fun startAsync(requestId: String): Void {
        this.__runAsync(requestId, "start")
    }
    fun lastAsync(requestId: String): Void {
        this.__runAsync(requestId, "last")
    }
    fun lastOrStartAsync(requestId: String): Void {
        this.__runAsync(requestId, "lastOrStart")
    }
    fun __runAsync(requestId: String, operation: String): Void {
        __sched_execute_async(
            requestId,
            ${JSON.stringify(entry.name)},
            operation,
            this.__taskName,
            this.__inputJson,
            this.__triggerJson,
            this.__autoDeleteMode,
            this.__maxAgeSeconds
        )
    }
    fun last(onResult: ${callbackType}): ${taskClassName} {
        return this.__run("last", onResult)
    }
    fun lastOrStart(onResult: ${callbackType}): ${taskClassName} {
        return this.__run("lastOrStart", onResult)
    }
}`.trim());

    if (hasInputSchema && entry.manifest?.input) {
      const parsed = parseObjectJsonSchema(entry.manifest.input, `__Scheduler_${entry.name}_Input`, {
        label: "input",
      });
      const ordered = parsed.model ? orderFieldsRequiredFirst(parsed.model.root) : [];
      const paramDecls = [
        ...ordered.map((f) => {
          const isNullable = f.nullable || (!f.required && !f.hasDefault);
          const t = formatAutolangType(f.type, isNullable);
          if (f.hasDefault) {
            return `        ${f.name}: ${t} = ${formatDefaultLiteral(f.defaultValue, f.type, isNullable)}`;
          }
          if (!f.required) {
            return `        ${f.name}: ${t} = null`;
          }
          return `        ${f.name}: ${t}`;
        }),
        `        taskName: String = "none"`,
      ];

      methods.push(`    static fun ${entry.name}(\n${paramDecls.join(",\n")}\n    ): ${builderClassName} {
        ${renderPayloadDeclaration(`__Scheduler_${entry.name}_Input`, ordered)}
        return ${builderClassName}(__payload.toString(), taskName)
    }`);
    } else {
      methods.push(`    static fun ${entry.name}(\n        data: String = "{}",\n        taskName: String = "none"\n    ): ${builderClassName} {
        return ${builderClassName}(data, taskName)
    }`);
    }

    methods.push(`    static fun ${getterName}(taskName: String): ${taskClassName}? {
        val __raw = __sched_get(${JSON.stringify(entry.name)}, taskName)
        if (__raw == "") { return null }
        return ${taskClassName}(taskName, taskName, "UNKNOWN", 0, __raw)
    }`);

    metadata.push({
      name: entry.name,
      getterName,
      ...(inputClassName ? { inputClassName } : {}),
      ...(outputClassName ? { outputClassName } : {}),
      builderClassName,
      taskClassName,
      hasInputSchema,
      hasOutputSchema,
      ...(entry.manifest?.description ? { description: entry.manifest.description } : {}),
      params: paramMeta,
      outputFields: outputMeta,
    });
  }

  const header = needsStdJson ? `@import("std/json")\n\n` : "";
  const source = `${header}// Generated Client SDK for WebOS Scheduler\n\n${classSections.join("\n\n")}\n\n@no_constructor\nclass Scheduler {\n${methods.join("\n\n")}\n}\n`;

  return {
    source,
    schedules: metadata,
    needsStdJson,
  };
}
