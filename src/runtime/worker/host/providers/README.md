# `src/runtime/worker/host/providers/` — provider mạng và môi trường ảo

Điểm thay thế duy nhất cho `NetProvider` và `EnvProvider` mà `WorkerHostAPI` sử dụng.

## Nội dung

| Tệp | Nội dung |
| --- | --- |
| `types.ts` | `NetProvider`, `EnvProvider`, `VirtualRequest`/`Response`, `VirtualDeviceProfile`, `Providers` |
| `index.ts` | `createProviders()` — nơi duy nhất chọn hiện thực |
| `mock/fixtures.ts` | `FIXTURES` (dữ liệu mẫu), `MOCK_ENV`, hash FNV-1a, IP/device ảo, `buildMockResponse()` |
| `mock/net.ts` | `MockNetProvider` — không gọi `fetch`, chỉ tra fixture |
| `mock/env.ts` | `MockEnvProvider` — hồ sơ thiết bị giả, deterministic theo instance |

## Cách hoạt động

- Origin không nằm trong `manifest.permissions.net.allowedOrigins` trả `403 origin_not_allowed`.
- Route không có fixture trả `404 route_not_found` kèm danh sách route có sẵn.
- `GET https://api.demo.local/status` trả fixture trạng thái dịch vụ (dùng bởi QuickJS Lab).
- `POST https://api.demo.local/v1/echo` trả lại body/headers để kiểm thử.
- `durationMs`, `virtualIp` ổn định theo app/URL; `userAgent` trong env ảo là `WebOS/0.1 (WasmSandbox)`.

## Hợp đồng và giới hạn

Để thay bằng API thật, trả hiện thực mới từ `createProviders()` trong `index.ts`, xóa `providers/mock/`, giữ nguyên kiểm tra `allowedOrigins` ở tầng host. Contract `NetProvider.fetch` hiện tại là đồng bộ; nếu cần mạng thật phải chuyển `NetProvider.fetch` sang `Promise<VirtualResponse>` và `WorkerHostAPI.fetchJson` sang `async`.
