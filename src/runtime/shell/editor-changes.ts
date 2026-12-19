// A tab switch can reuse the same widget id for a different file.
// Commit pending text before sending an action to the worker.
export function createEditorChanges() {
  const pending = new Map<string, Map<string, () => void>>();

  function flush(instance: string, id?: string) {
    const edits = pending.get(instance);
    if (!edits) return;
    if (id !== undefined) edits.get(id)?.();
    else for (const commit of [...edits.values()]) commit();
  }

  function schedule(instance: string, id: string, send: () => void, delay: number) {
    const edits = pending.get(instance) ?? new Map<string, () => void>();
    pending.set(instance, edits);
    const cancel = () => {
      clearTimeout(timer);
      if (edits.get(id) !== commit) return;
      edits.delete(id);
      if (!edits.size) pending.delete(instance);
    };
    const commit = () => {
      if (edits.get(id) !== commit) return;
      cancel();
      send();
    };
    const timer = setTimeout(commit, delay);
    edits.set(id, commit);
    return cancel;
  }

  return { schedule, flush };
}

export const editorChanges = createEditorChanges();
