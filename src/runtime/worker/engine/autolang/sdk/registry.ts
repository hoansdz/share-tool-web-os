import type { AutolangModuleDef } from "../framework/types";
import { OS_AI } from "./ai";
import { OS_ASYNC } from "./async";
import { OS_CLIPBOARD } from "./clipboard";
import { OS_CLOUD } from "./cloud";
import { OS_CORE } from "./core";
import { OS_DB } from "./database";
import { OS_DIALOG } from "./dialog";
import { OS_EDITOR } from "./editor";
import { OS_ENV } from "./env";
import { OS_FS } from "./filesystem";
import { OS_INTENT } from "./intent";
import { OS_KEYBOARD } from "./keyboard";
import { OS_NET } from "./network";
import { OS_SCHEDULE } from "./schedule";
import { OS_SCHEDULER } from "./scheduler";
import { OS_STORAGE } from "./storage";
import { OS_THEME } from "./theme";
import { OS_TIME } from "./time";

/** Every `os/*` module. To add one: write its file with `defineAutolangModule`, then list it here. */
export const SDK_MODULES: readonly AutolangModuleDef[] = [
  OS_CORE,
  OS_ASYNC,
  OS_STORAGE,
  OS_INTENT,
  OS_TIME,
  OS_THEME,
  OS_SCHEDULER,
  OS_FS,
  OS_DB,
  OS_NET,
  OS_SCHEDULE,
  OS_DIALOG,
  OS_EDITOR,
  OS_CLIPBOARD,
  OS_KEYBOARD,
  OS_ENV,
  OS_CLOUD,
  OS_AI,
];
