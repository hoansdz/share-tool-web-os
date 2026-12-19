import { useCallback, useState } from "react";

/** Rolling output log shown in the Studio bottom panel. */
export function useBuildNotes() {
  const [buildNotes, setBuildNotes] = useState<string[]>([]);

  const appendOutput = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    setBuildNotes((prev) => [...prev.slice(-40), `[${stamp}] ${line}`]);
  }, []);

  const clearOutput = useCallback(() => setBuildNotes([]), []);

  return { buildNotes, appendOutput, clearOutput };
}
