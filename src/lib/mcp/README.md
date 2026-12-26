# `src/lib/mcp/` — máy chủ MCP cho ứng dụng Autolang

Triển khai máy chủ Model Context Protocol (`webos-autolang-mcp`, phiên bản `1.0.0`) để đọc, kiểm tra cú pháp, xem trước và thao tác với ứng dụng Autolang.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `webos-mcp-server.ts` | Định nghĩa công cụ (`MCP_TOOL_DEFS`), tài nguyên (`MCP_RESOURCE_DEFS`) và xử lý JSON-RPC 2.0 |
| `worker-client.ts` | Gửi yêu cầu biên dịch (`compileInWorker`), kiểm tra mã dở (`partialCheckInWorker`) và xem trước (`previewInWorker`) |
| `preview.ts` | Bộ lưu trữ tệp tạm trong RAM phục vụ chạy thử ứng dụng với cùng quy tắc đường dẫn như bộ lưu trữ thật |
| `runtime.ts` | Quản lý chạy thử ứng dụng Autolang qua giao diện MCP |
| `inspector.ts` | Tìm widget đang hiển thị và chuyển bước kịch bản kiểm thử thành sự kiện |
| `scenario.ts` | Mô tả và thực thi các bước kiểm thử kịch bản giao diện; khi thêm widget có vùng con hoặc sự kiện mới vào `ui-renderer`, cập nhật các danh sách ở đầu tệp này |
| `scenario.test.ts` | Kiểm thử bộ chạy kịch bản |

## Hợp đồng và giới hạn

- Giao thức MCP hỗ trợ: `2025-03-26`, `2024-11-05`.
- Giới hạn dự án trong MCP server: tối đa `20` tệp, tổng dung lượng `512 KB`.
- Mã ứng dụng theo mẫu `^[a-z][a-z0-9-]{1,39}$` và không được trùng các ứng dụng hệ thống hoặc bí danh của Editor.

## Kiểm thử

- `src/lib/mcp/scenario.test.ts`
- `src/app/api/mcp/route.test.ts`
