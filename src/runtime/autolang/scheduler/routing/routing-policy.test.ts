import { describe, expect, it } from "vitest";
import { resolveExecutionTarget } from "./routing-policy";

describe("Hybrid Routing Policy", () => {
  it("routes lightweight IO tasks to edge", () => {
    const decision = resolveExecutionTarget({
      target: "auto",
      workload: "io",
      timeoutSeconds: 30,
      memoryMB: 32,
    });
    expect(decision.resolvedTarget).toBe("edge");
    expect(decision.allowFallbackToServer).toBe(true);
  });

  it("routes CPU-heavy or large memory tasks to Render server", () => {
    const cpuDecision = resolveExecutionTarget({
      target: "auto",
      workload: "cpu",
      timeoutSeconds: 30,
      memoryMB: 32,
    });
    expect(cpuDecision.resolvedTarget).toBe("server");

    const memDecision = resolveExecutionTarget({
      target: "auto",
      workload: "io",
      timeoutSeconds: 30,
      memoryMB: 128,
    });
    expect(memDecision.resolvedTarget).toBe("server");
  });

  it("routes long-running or Render-only capability tasks to server", () => {
    expect(
      resolveExecutionTarget({ target: "prefer-edge", timeoutSeconds: 180 }).resolvedTarget,
    ).toBe("server");
    expect(
      resolveExecutionTarget({ target: "auto", requiresRenderCapability: true }).resolvedTarget,
    ).toBe("server");
  });

  it("respects explicit server and edge targets", () => {
    expect(resolveExecutionTarget({ target: "server", workload: "io" }).resolvedTarget).toBe("server");
    expect(resolveExecutionTarget({ target: "edge", workload: "io" }).allowFallbackToServer).toBe(false);
  });
});
