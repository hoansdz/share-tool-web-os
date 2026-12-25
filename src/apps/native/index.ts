"use client";

import { lazy, type ComponentType } from "react";
import { FilesApp } from "./files";

export interface NativeAppProps {
  instanceId: string;
  launchPath?: string;
  cliAppId?: string;
}

const EditorApp = lazy(() => import("./editor").then((mod) => ({ default: mod.EditorApp })));
const TerminalApp = lazy(() => import("./terminal/terminal").then((mod) => ({ default: mod.TerminalApp })));
const StoreAppView = lazy(() => import("./store/store").then((mod) => ({ default: mod.StoreAppView })));
const SettingsApp = lazy(() => import("./settings").then((mod) => ({ default: mod.SettingsApp })));
const SystemLogApp = lazy(() => import("./system-log").then((mod) => ({ default: mod.SystemLogApp })));
const SchedulesApp = lazy(() => import("./schedules").then((mod) => ({ default: mod.SchedulesApp })));
const AppStudioApp = lazy(() => import("./studio/app-studio").then((mod) => ({ default: mod.AppStudioApp })));

/**
 * Trusted system apps are plain React components. Keeping `FilesApp` eager and
 * lazy-loading secondary tools trims initial bundle parse & mount work.
 */
export const NATIVE_APPS: Record<string, ComponentType<NativeAppProps>> = {
  files: FilesApp,
  editor: EditorApp,
  terminal: TerminalApp,
  "app-studio": AppStudioApp,
  store: StoreAppView,
  settings: SettingsApp,
  "system-log": SystemLogApp,
  schedules: SchedulesApp,
};

export function getNativeApp(appId: string): ComponentType<NativeAppProps> | null {
  return NATIVE_APPS[appId] ?? null;
}
