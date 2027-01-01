# `src/runtime/api/` — lõi API ứng dụng

Hiện thực bằng TypeScript các hàm năng lực hệ điều hành và bộ dựng giao diện mà các engine (Autolang, QuickJS) gắn kết làm native binding.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `index.ts` | Barrel export cho toàn bộ lõi API |
| `os-api.ts` | `createOsApi(host)` và `OS_CAPABILITY_SPECS` cho năng lực hệ điều hành. `db` chép tệp hỏng sang `<collection>.json.unreadable` trước khi ghi đè |
| `ui-api.ts` | `uiApi`, `UI_SPECS_BASE`, `COMPOSE_UI_SPECS`, `UI_SPECS` sinh JSON schema thuần TS |
| `native-spec.ts` | Kiểu `NativeSpec`, sinh khai báo `@native`, kiểm tra và bind phương thức |
| `os-sdk.ts` | `OS_SDK_SPECS` và `createOsSdkMethods(host)` gộp mọi binding cho engine |
| `terminal-api.ts` | API dành riêng cho ứng dụng Terminal |
| `widget-handles.ts` | Bộ dựng handle cho widget cơ bản |
| `widget-handles-ds.ts` | Bộ dựng handle cho widget WebOS Design System |
| `api.test.ts`, `sdk-high-level.test.ts`, `sdk-v2.test.ts`, `widget-handles.test.ts` | Kiểm thử spec, API và widget handle |

## Kiểm thử

- `src/runtime/api/api.test.ts`
- `src/runtime/api/sdk-high-level.test.ts`
- `src/runtime/api/sdk-v2.test.ts`
- `src/runtime/api/widget-handles.test.ts`
