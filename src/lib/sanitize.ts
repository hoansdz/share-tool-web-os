const MAX_TOOL_MESSAGE = 240;

/**
 * Tool output is data. Strip anything that imitates an OS source label so a
 * tool cannot forge "[Hệ thống]" or "[Nguồn: ...]" inside its own toast.
 */
export function sanitizeToolMessage(input: string): string {
  const stripped = input
    .replace(/\[\s*hệ thống\s*\]/giu, "")
    .replace(/\[\s*nguồn\s*:[^\]]*\]/giu, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!stripped) return "(thông báo trống)";
  return stripped.length > MAX_TOOL_MESSAGE ? `${stripped.slice(0, MAX_TOOL_MESSAGE)}…` : stripped;
}

export function sanitizeLogLine(input: string): string {
  return input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, 2000);
}

export function normalizeNotifyLevel(level: string): "info" | "warn" | "error" {
  return level === "warn" || level === "error" ? level : "info";
}
