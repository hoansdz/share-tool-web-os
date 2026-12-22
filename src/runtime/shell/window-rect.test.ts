import { afterEach, describe, expect, it, vi } from "vitest";
import { centeredRect } from "@/runtime/shell/app-host-manager";

describe("initial window position", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([[1078, 726], [1280, 800], [1920, 1080], [375, 700]])("stays above the taskbar at %ix%i for every cascade step", (innerWidth, innerHeight) => {
    vi.stubGlobal("window", { innerWidth, innerHeight });
    for (let step = 0; step < 8; step += 1) {
      const rect = centeredRect(560, 640, step);
      expect(rect.y).toBeGreaterThanOrEqual(8);
      expect(rect.y + rect.height).toBeLessThanOrEqual(innerHeight - 44);
    }
  });
});
