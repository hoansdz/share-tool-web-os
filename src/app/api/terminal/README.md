# `src/app/api/terminal/` — API Terminal

`owner.ts` kiểm tra cookie Supabase bằng `getUser()` và so khớp `TERMINAL_OWNER_ID` cho session, CLI và bridge. Người chưa đăng nhập nhận `401`, tài khoản khác nhận `403`, và không chuyển cookie hay khóa ký vào shell.
