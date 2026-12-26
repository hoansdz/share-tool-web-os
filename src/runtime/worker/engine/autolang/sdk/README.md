# `src/runtime/worker/engine/autolang/sdk/` — module dịch vụ hệ thống Autolang

Mỗi tệp khai báo một module `os/*` gồm mã nguồn Autolang, native binding và mô tả dịch vụ `Os*`.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `registry.ts` | Xuất `SDK_MODULES` chứa toàn bộ module `os/*` được đăng ký |
| `core.ts`, `async.ts`, `storage.ts`, `intent.ts`, `time.ts`, `theme.ts`, `scheduler.ts` | Các module mặc định (`autoImport: true`) |
| `filesystem.ts`, `fs-entry.ts`, `database.ts`, `network.ts`, `schedule.ts`, `dialog.ts`, `editor.ts`, `clipboard.ts`, `keyboard.ts`, `env.ts`, `cloud.ts`, `ai.ts` | Các module chuyên biệt (cần `@import` tường minh) |

## Cách hoạt động

- Khi thêm dịch vụ mới, tạo một tệp module bằng `defineAutolangModule` rồi thêm vào `SDK_MODULES` trong `registry.ts`.
- Chi tiết quy trình mở rộng xem ở [README của engine Autolang](../README.md).
