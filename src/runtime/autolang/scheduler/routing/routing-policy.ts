export type ExecutionTarget = "auto" | "edge" | "server" | "prefer-edge" | "prefer-server";
export type ExecutionWorkload = "auto" | "io" | "cpu" | "memory" | "mixed";

export interface RoutingInput {
  target?: ExecutionTarget;
  workload?: ExecutionWorkload;
  timeoutSeconds?: number;
  memoryMB?: number;
  requiresRenderCapability?: boolean;
  edgeAvailable?: boolean;
  edgeQuotaRemaining?: boolean;
}

export interface RoutingDecision {
  resolvedTarget: "edge" | "server";
  reason: string;
  allowFallbackToServer: boolean;
}

const EDGE_MAX_TIMEOUT_SECONDS = 90;
const EDGE_MAX_MEMORY_MB = 64;

/**
 * Classifies a task between Supabase Edge Functions and Render Go Server.
 * Only allows fallback to Render when the task has not started or is idempotent/safe to retry.
 */
export function resolveExecutionTarget(input: RoutingInput): RoutingDecision {
  const target: ExecutionTarget = input.target ?? "auto";
  const workload: ExecutionWorkload = input.workload ?? "auto";
  const timeoutSec = input.timeoutSeconds ?? 60;
  const memoryMB = input.memoryMB ?? 32;
  const edgeAvailable = input.edgeAvailable ?? true;
  const edgeQuotaRemaining = input.edgeQuotaRemaining ?? true;

  if (target === "server") {
    return {
      resolvedTarget: "server",
      reason: "Cấu hình chỉ chạy trên máy chủ xử lý.",
      allowFallbackToServer: false,
    };
  }

  const edgeEligible =
    !input.requiresRenderCapability &&
    timeoutSec <= EDGE_MAX_TIMEOUT_SECONDS &&
    memoryMB <= EDGE_MAX_MEMORY_MB &&
    (workload === "io" || workload === "auto") &&
    edgeAvailable &&
    edgeQuotaRemaining;

  if (target === "edge") {
    if (!edgeEligible) {
      return {
        resolvedTarget: "edge",
        reason: "Cấu hình bắt buộc chạy ở tầng nhẹ nhưng vượt ngưỡng hoặc tạm thiếu tài nguyên.",
        allowFallbackToServer: false,
      };
    }
    return {
      resolvedTarget: "edge",
      reason: "Cấu hình chỉ chạy ở tầng nhẹ.",
      allowFallbackToServer: false,
    };
  }

  if (target === "prefer-server") {
    return {
      resolvedTarget: "server",
      reason: "Ưu tiên chạy trên máy chủ xử lý.",
      allowFallbackToServer: false,
    };
  }

  if (target === "prefer-edge" || target === "auto") {
    if (edgeEligible) {
      return {
        resolvedTarget: "edge",
        reason: "Tác vụ nhẹ, phù hợp chạy ở tầng nhẹ.",
        allowFallbackToServer: true,
      };
    }
    let reason = "Chuyển sang máy chủ xử lý.";
    if (input.requiresRenderCapability) reason = "Tác vụ cần năng lực chỉ có trên máy chủ xử lý.";
    else if (timeoutSec > EDGE_MAX_TIMEOUT_SECONDS) reason = "Thời gian thực thi vượt giới hạn tầng nhẹ.";
    else if (memoryMB > EDGE_MAX_MEMORY_MB) reason = "Mức bộ nhớ dự kiến vượt giới hạn tầng nhẹ.";
    else if (workload === "cpu" || workload === "memory" || workload === "mixed") {
      reason = "Tác vụ nặng về tính toán hoặc bộ nhớ.";
    } else if (!edgeAvailable || !edgeQuotaRemaining) {
      reason = "Tầng nhẹ tạm hết hạn mức hoặc không khả dụng.";
    }
    return {
      resolvedTarget: "server",
      reason,
      allowFallbackToServer: false,
    };
  }

  return {
    resolvedTarget: "server",
    reason: "Mặc định chạy trên máy chủ xử lý.",
    allowFallbackToServer: false,
  };
}
