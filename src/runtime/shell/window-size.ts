/** Remembers the size the user gave each app's main window, on this device only. */
const STORAGE_KEY = "webos:window-sizes";
const MAX_APPS = 100;

export interface WindowSize {
  width: number;
  height: number;
}

function isSize(value: unknown): value is WindowSize {
  const size = value as WindowSize | null;
  return Boolean(size) && [size!.width, size!.height].every((side) => Number.isFinite(side) && side >= 100 && side <= 10_000);
}

function readSizes(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function rememberWindowSize(appId: string, width: number, height: number): void {
  const size = { width: Math.round(width), height: Math.round(height) };
  if (!isSize(size)) return;
  const { [appId]: _previous, ...others } = readSizes();
  void _previous;
  // The newest entry goes last, so the apps resized longest ago are dropped first.
  const entries = [...Object.entries(others), [appId, size] as const].slice(-MAX_APPS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* private mode or full storage: the window just opens at its default size next time */
  }
}

export function rememberedWindowSize(appId: string): WindowSize | null {
  const sizes = readSizes();
  const size = Object.hasOwn(sizes, appId) ? sizes[appId] : null;
  return isSize(size) ? size : null;
}
