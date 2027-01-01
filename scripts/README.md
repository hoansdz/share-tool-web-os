# `scripts/` — Script hỗ trợ phát triển và kiểm tra

Thư mục này chứa các script Node.js hỗ trợ sinh tài nguyên, đồng bộ gói ứng dụng, kết nối MCP và kiểm thử cục bộ.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `generate-icons.mjs` | Sinh `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable.png` (không dùng dependency; tự dựng PNG IHDR/IDAT/IEND, CRC32, `zlib.deflateSync`, bản `maskable` có inset `12%`) |
| `sync-autolang-wasm.mjs` | Tự động sao chép `node_modules/autolang-compiler/dist/autolang.wasm` sang `public/wasm/autolang.wasm` khi chạy `predev` / `prebuild` để trình duyệt và Web Worker luôn nạp được WASM ở `/wasm/autolang.wasm` |
| `sync-public-bundles.mjs` | Đồng bộ `*.webos-project.json` với mã trong `public/apps/<id>/` (tự thêm tệp mới) và ghi bản phát hành vào `public/apps/bundle-history.json`; cờ `--check` chỉ kiểm tra |
| `generate-autolang-sdk-docs.mjs` | Quét mã nguồn SDK Autolang (`src/runtime/worker/engine/autolang/sdk` cùng `os-scheduler.ts` và `os-cloud.ts`) để trích xuất DTO và lớp `Os*` |
| `bench-autolang.mjs` | Đo hiệu năng biên dịch `autolang-compiler` theo số lượng widget sinh động |
| `webos-mcp.mjs` | Cầu nối stdio MCP JSON-RPC 2.0 chuyển tiếp tới `POST /api/mcp` và tùy chọn gắn công cụ trình duyệt |
| `webos-worker.mjs` | Worker tiến trình cô lập phục vụ `compile`, `partial` (mã viết dở), `preview` và MCP Runtime Inspector |
| `webos-browser.mjs` | Công cụ MCP chạy Chromium cục bộ cho `capture_screenshot` và `run_browser_tests` |
| `check-editor-browser.mjs` | Kiểm thử hồi quy offline trên Chromium cho Editor (định dạng, lưu tệp, File Picker) |
| `check-autolang-recursion.mjs` | Ca kiểm tra đệ quy Autolang thuần (`autolang-compiler`) |
| `check-autolang-native-strings.mjs` | Ca tái hiện độc lập lỗi chuỗi trả về khi kết hợp DTO native, đệ quy và `String[]` ở `autolang-compiler` `0.0.32` |

## Kiểm thử

Chỉ chạy lại `generate-icons.mjs` khi đổi thiết kế icon (các tệp PNG đã được commit):

```bash
node scripts/generate-icons.mjs
```
