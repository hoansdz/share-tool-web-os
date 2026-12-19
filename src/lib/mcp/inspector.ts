import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { stepSchema, stepsSchema, type Step } from "./scenario";
import type { RuntimeInput } from "./runtime";

const text = { type:"string" };
const target = {type:"object", properties:{nodeId:text, label:text, widget:text}, additionalProperties:false};
const step = {
  type:"object", required:["action"], additionalProperties:false,
  properties: {
    action:{type:"string",enum:["click","change","contextmenu","restart","assert_ui","assert_file"]},
    target, value:text, path:text, field:text, equals:{type:["string","boolean","number"]}, contains:text,
  },
};
export const testSteps = {type:"array",items:step,minItems:1,maxItems:50};
const project = {
  appId:text, entryFile:text, launchPath:text,
  files:{type:"object",additionalProperties:text}, seedFiles:{type:"object",additionalProperties:text},
};
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]) {
  return {name,description,inputSchema:{type:"object",properties,required,additionalProperties:false}};
}
const session = {sessionId:text};
export const inspectorTools = [
  tool("launch_app","Launch a GUI Autolang appId or files in an isolated WebOS worker. Pass sessionId to other tools. Idle timeout 2 minutes.",project,[]),
  tool("run_app_tests","Run 1–50 steps against appId or files. Include assert_ui or assert_file. Select a unique visible control by nodeId, widget or label.",{...project, steps:testSteps},["steps"]),
  tool("interact_ui","Send a click, change, contextmenu or restart step to a running app.",{...session,step},["sessionId","step"]),
  tool("assert_ui","Match one visible widget. Optionally compare its field (default value).",{...session,target,field:text,equals:step.properties.equals,contains:text},["sessionId","target"]),
  ...["inspect_ui","get_runtime_logs","get_app_metrics","close_app"].map(name =>
    tool(name, "Use the sessionId returned by launch_app. " + name.replaceAll("_"," "),session,["sessionId"])),
];

type Result = {ok:boolean; error?:string; [key:string]:unknown};
type Session = { worker:Worker; busy:boolean; timer?:ReturnType<typeof setTimeout> };
const sessions = new Map<string,Session>();
function close(id:string) {
  const item = sessions.get(id);
  if (!item) return;
  clearTimeout(item.timer);
  sessions.delete(id);
  void item.worker.terminate();
}

function launch(input:RuntimeInput) {
  if (sessions.size >= 3) throw new Error("Inspector busy. Close an unused session.");
  if (input.manifest.mode === "cli") throw new Error("Use run_autolang_preview with args for CLI apps");
  const id = randomUUID();
  const worker = new Worker(resolve(process.cwd(),"scripts/webos-worker.mjs"), {
    workerData:{operation:"runtime",input}, execArgv:[], resourceLimits:{maxOldGenerationSizeMb:192},
  });
  sessions.set(id,{worker,busy:false});
  worker.on("error", () => close(id));
  worker.once("exit", () => close(id));
  worker.unref();
  return id;
}

async function request(id:string, name:string, steps:Step[]): Promise<Result> {
  const item = sessions.get(id);
  if (!item) throw new Error("Unknown or expired session");
  if (item.busy) throw new Error("Session busy");
  if (name === "close_app") { close(id); return {ok:true}; }
  item.busy = true;
  clearTimeout(item.timer);
  const worker = item.worker;
  try {
    return await new Promise<Result>((accept,reject) => {
      const done = () => {
        clearTimeout(timer);
        worker.off("message",success);
        worker.off("error",failure);
        worker.off("exit",exit);
      };
      const failure = (error:Error) => { done(); close(id); reject(error); };
      const success = (result:Result) => { done(); accept(result); };
      const exit = () => failure(new Error("Inspector worker stopped"));
      const timer = setTimeout(() => failure(new Error("Inspector timeout (30s)")),30000);
      worker.once("message",success);
      worker.once("error",failure);
      worker.once("exit",exit);
      worker.postMessage({name,steps});
    });
  } finally {
    item.busy = false;
    if (sessions.has(id)) {
      item.timer = setTimeout(() => close(id),120000);
      item.timer.unref();
    }
  }
}

export async function inspect(name:string, args:Record<string,unknown>, input?: RuntimeInput):Promise<Result> {
  try {
    let steps:Step[] = [];
    if (name === "run_app_tests") {
      steps = stepsSchema.parse(args.steps);
      if (!steps.some(s => s.action.startsWith("assert_"))) throw new Error("At least one assertion is required");
    }
    if (name === "interact_ui") steps = [stepSchema.parse(args.step)];
    if (name === "assert_ui") {
      const { sessionId, ...assertion } = args;
      steps = [stepSchema.parse({...assertion,action:"assert_ui"})];
    }
    const id = input ? launch(input) : z.string().uuid().parse(args.sessionId);
    let keep = false;
    try {
      const result = await request(id,name,steps);
      keep = name === "launch_app" && result.ok;
      return keep ? {...result, sessionId:id} : result;
    } finally {
      if (input && !keep) close(id);
    }
  } catch (e) {
    return {ok:false,error:(e instanceof Error ? e.message : String(e)).slice(0,2000)};
  }
}
