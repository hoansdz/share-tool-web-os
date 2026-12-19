# `src/runtime/worker/host/providers/` — điểm thay thế duy nhất cho dữ liệu thật

| File | Nội dung |
| --- | --- |
| `types.ts` | `NetProvider`, `EnvProvider`, `VirtualRequest/Response`, `VirtualDeviceProfile`, `Providers` |
| `index.ts` | `createProviders()` — **nơi duy nhất** chọn hiện thực |
| `mock/fixtures.ts` | `FIXTURES` (dữ liệu mẫu), `MOCK_ENV`, hash FNV-1a, IP/device ảo, `buildMockResponse()` |
| `mock/net.ts` | `MockNetProvider` — không gọi `fetch`, chỉ tra fixture |
| `mock/env.ts` | `MockEnvProvider` — hồ sơ thiết bị giả, deterministic theo instance |

## Hành vi hiện tại (phase 1)

- Origin không nằm trong `manifest.permissions.net.allowedOrigins` → `403 origin_not_allowed`.
- Route không có fixture → `404 route_not_found` kèm danh sách route có sẵn.
- `GET https://api.demo.local/status` trả fixture trạng thái dịch vụ (dùng bởi QuickJS Lab).
- `POST https://api.demo.local/v1/echo` trả lại body/headers để test.
- `durationMs`, `virtualIp` được bịa nhưng ổn định theo app/URL; `userAgent` trong env ảo là `WebOS/0.1 (WasmSandbox)`.

## Thay bằng API thật

```ts
// providers/index.ts
export function createProviders(): Providers {
  return { net: new ProxyNetProvider(rpcClient), env: new RealEnvProvider() };
}
```

Sau đó:

1. Xóa `providers/mock/` (không còn import nào).
2. `ProxyNetProvider.fetch` được phép async? **Hiện tại contract là sync** — nếu cần mạng thật, đổi `NetProvider.fetch` sang `Promise<VirtualResponse>` và `WorkerHostAPI.fetchJson` thành async (native bridge đã hỗ trợ async, xem stack `handleAsync` trong `autolang-compiler`).
3. Giữ nguyên việc kiểm tra `allowedOrigins` ở tầng host, đừng tin tool.
