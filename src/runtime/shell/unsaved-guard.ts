import type { WindowRecord } from "@/store/shell-store";

/** True when an open window reports changes that only exist in memory. */
export function hasUnsavedWindow(windows: Record<string, Pick<WindowRecord, "dirty">>): boolean {
  return Object.values(windows).some((win) => win.dirty === true);
}

/** True when an open file's draft differs from the text last read or written. */
export function hasUnsavedDraft(drafts: Record<string, string>, saved: Record<string, string>): boolean {
  return Object.entries(drafts).some(([path, text]) => text !== saved[path]);
}

/**
 * Makes the browser ask before a reload or tab close while `isUnsaved` holds.
 * Returns the cleanup function.
 */
export function warnBeforeUnload(isUnsaved: () => boolean, target: EventTarget = window): () => void {
  const onBeforeUnload = (event: Event) => {
    if (isUnsaved()) event.preventDefault();
  };
  target.addEventListener("beforeunload", onBeforeUnload);
  return () => target.removeEventListener("beforeunload", onBeforeUnload);
}
