/**
 * Chế độ thực thi runtime dùng chung cho tầng native binding.
 * Hiện tại triển khai đầy đủ `production` và `preview`; giữ `test` và `mock`
 * để mở rộng trong tương lai mà không thay đổi mã nguồn SDK Autolang.
 */
export type RuntimeMode = "production" | "preview" | "test" | "mock";

export interface PreviewBackendConfig {
  /** Cho phép gửi request mạng ghi dữ liệu (POST/PUT/PATCH/DELETE) trong Preview. */
  allowNetworkWrites?: boolean;
  /** Snapshot state ban đầu (key -> value) được khôi phục trước lượt chạy đầu. */
  initialState?: Record<string, string>;
  /** Dữ liệu cô lập trong bộ nhớ cho Preview (key -> text). */
  initialData?: Record<string, string>;
}

export interface RuntimeStateSnapshot {
  version: 1;
  userId: string;
  projectId: string;
  sessionId: string;
  updatedAt: number;
  /** Các cặp key-value đi qua native binding `OsState`. */
  state: Record<string, string>;
  /** Dữ liệu cô lập trong `OsData` của phiên Preview (nếu có). */
  data?: Record<string, string>;
  /** Trạng thái UI có thể khôi phục phía renderer (input, tab, scroll, selection). */
  uiState?: {
    inputs: Record<string, string>;
    checkboxes: Record<string, boolean>;
    scrollTop: number;
    selectedTab?: string;
    activeNodeId?: string;
  };
}
