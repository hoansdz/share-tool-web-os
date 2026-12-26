# `src/utils/supabase/` — khởi tạo Supabase client

Cung cấp các hàm tạo Supabase client dùng chung cho trình duyệt, Server Component/Route Handler và middleware làm mới phiên.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `client.ts` | `createClient()` (tái sử dụng singleton trên trình duyệt), `getSupabaseEnv()` và `restoreBrowserUser()` |
| `server.ts` | `createClient()` dùng `createServerClient` với `cookies()` của Next.js |
| `middleware.ts` | Hỗ trợ làm mới cookie phiên đăng nhập ở tầng middleware/proxy |
| `session.ts` | `rememberSession()` và `restoreSession()` lưu/khôi phục khóa phiên theo host Supabase (`webos:refresh:<host>`) |
| `session.test.ts` | Kiểm thử khôi phục phiên |

## Cấu hình

- `NEXT_PUBLIC_SUPABASE_URL`: URL dự án Supabase.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (hoặc dự phòng `NEXT_PUBLIC_SUPABASE_ANON_KEY`): khóa công khai phía client.
- Thiếu URL hoặc khóa thì `createClient()` trả về `null` mà không ném lỗi.

## Kiểm thử

- `src/utils/supabase/session.test.ts`
