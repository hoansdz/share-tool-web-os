# `src/runtime/worker/engine/autolang/framework/` — framework ứng dụng và UI Autolang

Chứa định nghĩa kiểu module, bộ giải quyết `@import`, registry thống nhất và các module `app/*`, `ui/*` của Autolang.

## Nội dung

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `types.ts` | Kiểu dữ liệu `AutolangModuleDef` |
| `define.ts` | Hàm `defineAutolangModule` và `specNatives` |
| `registry.ts` | `FRAMEWORK_MODULES`, `ALL_AUTOLANG_MODULES`, `AUTOLANG_SERVICE_DOCS`, `getAutolangModule()` và `buildAllModulesSourceText()` |
| `resolver.ts` | Giải quyết `@import` và phụ thuộc giữa các module |
| `async-methods.ts` | Sinh các hàm `*Async` tương ứng cho dịch vụ mạng |
| `core.ts` | Module `app/core` |
| `terminal.ts` | Module `app/terminal` |
| `ui/` | Các module giao diện: `basic`, `layout`, `input` (`autoImport: true`) và `navigation`, `forms`, `data`, `overlay`, `editor`, `calendar`, `chart`, `canvas`, `media` |

## Cách hoạt động

- `registry.ts` gộp cả `SDK_MODULES` (`../sdk/registry.ts`) và `FRAMEWORK_MODULES` thành một nguồn sự thật duy nhất (`ALL_AUTOLANG_MODULES`) cho trình biên dịch, gợi ý mã, tài liệu và MCP.
- `AUTOLANG_SERVICE_DOCS` tổng hợp mô tả một dòng của từng dịch vụ `Os*` từ trường `services` của mỗi module.
