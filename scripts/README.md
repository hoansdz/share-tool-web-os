# `scripts/`

| File | Vai trò |
| --- | --- |
| `generate-icons.mjs` | Sinh `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable.png` |
| `sync-public-bundles.mjs` | Đồng bộ `*.webos-project.json` với mã trong `public/apps/<id>/` (tự thêm tệp mới) và ghi bản phát hành vào `public/apps/bundle-history.json`; `--check` chỉ kiểm tra |
| `webos-mcp.mjs` | Cầu nối stdio MCP JSON-RPC 2.0 chuyển tiếp tới `POST /api/mcp` và tùy chọn gắn công cụ trình duyệt |
| `webos-worker.mjs` | Worker tiến trình cô lập phục vụ `compile`, `partial` (mã viết dở), `preview` và MCP Runtime Inspector |
| `webos-browser.mjs` | Công cụ MCP chạy Chromium cục bộ cho `capture_screenshot` và `run_browser_tests` |
| `check-editor-browser.mjs` | Kiểm thử hồi quy offline trên Chromium cho Editor (định dạng, lưu tệp, File Picker) |
| `check-autolang-recursion.mjs` | Ca kiểm tra đệ quy Autolang thuần (`autolang-compiler`) |
| `check-autolang-native-strings.mjs` | Ca tái hiện độc lập lỗi chuỗi trả về khi kết hợp DTO native, đệ quy và `String[]` ở `autolang-compiler` 0.0.32 |

Script không dùng dependency: tự dựng PNG (IHDR/IDAT/IEND, CRC32, `zlib.deflateSync`) với motif 2×2 cửa sổ trên nền tối, bản `maskable` có inset 12%.

```bash
node scripts/generate-icons.mjs
```

Chỉ chạy lại khi đổi thiết kế icon; file PNG được commit để build không phụ thuộc Node script.
