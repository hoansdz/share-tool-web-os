# `docs/features.md` — tính năng và vị trí mã nguồn

Ánh xạ từng tính năng chính của WebOS tới mã nguồn và tài liệu module tương ứng.

## Ứng dụng hệ thống (Native)

Các ứng dụng tin cậy khai báo trong `src/apps/registry.ts`, chạy trực tiếp trên shell và dùng chung cửa sổ, cài đặt và cây tệp `~/`.

| Ứng dụng | ID | Mô tả | Vị trí |
| --- | --- | --- | --- |
| Tệp tin | `files` | Duyệt cây thư mục chung, tạo, chép, chuyển, xóa, tải lên/xuống | `src/apps/native/` |
| Editor | `editor` | Soạn thảo nhiều tab, xem Markdown, định dạng mã, tìm/thay thế | `src/apps/native/` |
| Terminal | `terminal` | Giao diện `@xterm/xterm` kết nối Go Terminal Service | [terminal.md](terminal.md), [src/apps/native/terminal/README.md](../src/apps/native/terminal/README.md) |
| App Studio | `app-studio` | Soạn dự án, kiểm tra mã, Live Preview, tài liệu Autolang, Scheduler | [src/apps/native/studio/README.md](../src/apps/native/studio/README.md) |
| Kho ứng dụng | `store` | Cài đặt, gỡ và chia sẻ liên kết `/share/<appId>` | `src/apps/native/store/` |
| Cài đặt | `settings` | Wallpaper, accent, ghim dock, thông báo, xuất toàn bộ dữ liệu ZIP | `src/apps/native/` |
| Nhật ký hệ thống | `system-log` | Xem lỗi, cảnh báo, cập nhật và đồng bộ cục bộ (`webos-log`) | `src/lib/system-log.ts` |
| Lịch chạy | `schedules` | Xem và điều khiển mọi lịch tự động, lịch sử chạy, lượt AI và link API cho chương trình ngoài | `src/apps/native/` |

## Ứng dụng công khai (`public/apps/`)

| Ứng dụng | Vai trò | Tài liệu |
| --- | --- | --- |
| `assistant` | Tick việc hằng ngày, xem 14 ngày gần nhất, gợi ý lịch nhắc qua AI | [public/apps/assistant/README.md](../public/apps/assistant/README.md) |
| `journal` | Nhật ký trên `OsCloud`, nhận xét AI, bài học tuần, đặt câu, luyện tập TOEIC | [public/apps/journal/README.md](../public/apps/journal/README.md) |
| `uptime-monitor` | Theo dõi trạng thái dịch vụ và quản lý sự cố | [public/apps/uptime-monitor/README.md](../public/apps/uptime-monitor/README.md) |
| `save-game` | Giữ dữ liệu chơi của game offline qua link API, xem và xóa từng bản lưu | [public/apps/save-game/README.md](../public/apps/save-game/README.md) |
| `data-explorer`, `mock-api-tester`, `note`, `quickjs-lab` | Ứng dụng mẫu và công cụ thử nghiệm | [public/apps/README.md](../public/apps/README.md) |

## Giao diện, Desktop và Mobile

- **Desktop & Dock**: giao diện nền sáng với 4 wallpaper (Aurora, Daylight, Mint, Sand), accent tùy chọn, token ở `src/app/globals.css` và `src/app/design-system.css`, Spotlight launcher, widget (đồng hồ, bộ nhớ), menu ngữ cảnh dùng chung.
- **Điện thoại**: breakpoint `MOBILE_MAX_WIDTH = 767` (`src/lib/mobile-support.ts`). Chỉ app khai báo `supportsMobile: true` trong manifest mới hiện trên Launcher/Kho ứng dụng ở màn hình ≤ 767px.
- **Chế độ chia sẻ**: mở `/share/<appId>` hoặc `/?shared=<appId>` chạy toàn màn hình qua `SharedAppShell`, không có menu bar, dock hoặc khung cửa sổ OS.
- **UI Renderer & Design System**: node khai báo tại `src/runtime/contracts/ui.ts` và `src/runtime/contracts/ui-design-system.ts`, dựng bằng HTML/SVG an toàn (không dùng `dangerouslySetInnerHTML`). Chi tiết tại [src/components/ui-renderer/README.md](../src/components/ui-renderer/README.md).
- **OsIntent**: mở ứng dụng khác để xử lý tác vụ rồi nhận kết quả về (`src/runtime/shell/intents.ts`).

## Autolang, SDK và App Studio

- **Kiến trúc mô-đun**: Autolang dùng 10 module mặc định (`app/core`, `ui/basic`, `ui/layout`, `ui/input`, `os/core`, `os/storage`, `os/time`, `os/theme`, `os/async`, `os/scheduler`); các module chuyên dụng bắt buộc `@import("...")`. Hướng dẫn đầy đủ trong [AUTOLANG_AGENT_GUIDE.md](../AUTOLANG_AGENT_GUIDE.md) và `src/apps/native/studio/autolang-docs.ts` (nút **Tài liệu** hoặc Ctrl+Shift+P trong App Studio).
- **Language Service**: chẩn đoán cấu trúc, completion, hover, Go to Definition, Find References, Rename Symbol ([src/autolang/language-service/README.md](../src/autolang/language-service/README.md)).
- **Live Preview**: tự nạp lại sau khi lưu, giữ màn hình cũ nếu bản mới lỗi, hiển thị vị trí lỗi kèm call stack.
- **Gói dự án**: xuất/nhập định dạng `*.webos-project.json` (version `1`), đồng bộ bằng `npm run sync:bundles`.

## Scheduler, AI và Thông báo đẩy

- **Scheduler Server**: chạy tác vụ nền `schedule/*.atl` bằng Go + Autolang CGO. Chi tiết kiến trúc, API, PostgreSQL và executor tại [server/README.md](../server/README.md).
- **Dịch vụ AI (`OsAi`, module `os/ai`)**: đi qua gateway tương thích OpenAI của máy chủ Go (`server/internal/ai/README.md`), thử lần lượt theo `AI_PROVIDERS`. Mặc định `AI_DAILY_LIMIT=50` lượt/ngày (tính trước khi gửi, không hoàn lại), tối đa `AI_MAX_PROMPT_CHARS=24000` ký tự. Yêu cầu riêng tư chỉ gửi tới cổng tin cậy (`main` hoặc cổng có `_PRIVATE=true`).
- **Thông báo đẩy (`OsNotify`, module `os/notify`)**: chỉ dành cho lịch chạy, gửi Web Push qua `/api/scheduler/v1/notify/*` tới thiết bị đã bật trong **Cài đặt → Thông báo**. Chi tiết tại [server/internal/notify/README.md](../server/internal/notify/README.md).
- **Liên kết Trợ lý và Nhật ký**: trao đổi một chiều qua thư mục `shared/` chỉ đọc (`OsCloud.readShared`).

## Tự động hóa kiểm thử và CI

- `.github/workflows/web.yml`: chạy kiểm tra kiểu, bundle, test và build web khi đẩy lên `main` hoặc mở pull request.
- `.github/workflows/postgres-integration.yml`: kiểm thử tích hợp PostgreSQL cho `server/`.
- Kiểm tra app cá nhân đang lưu (`npm run test:autolang:live`): yêu cầu mở tab WebOS đã đăng nhập Supabase ở `npm run dev`; bỏ qua `~/Apps/.history` và kiểm tra cả `schedule/*.manifest.json`.
