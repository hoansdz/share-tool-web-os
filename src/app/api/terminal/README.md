# API Terminal

owner.ts kiểm tra cookie Supabase với getUser() và so khớp TERMINAL_OWNER_ID cho session, CLI và bridge. Người chưa đăng nhập nhận 401, tài khoản khác nhận 403. Không chuyển cookie hoặc khóa ký vào shell.
