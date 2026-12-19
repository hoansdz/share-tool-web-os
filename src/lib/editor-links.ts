export const editorAliases = ["notepad-pro","markdown-preview"] as const;

export function editorAppId(id: string): string {
  return editorAliases.some(alias => alias === id) ? "editor" : id;
}
