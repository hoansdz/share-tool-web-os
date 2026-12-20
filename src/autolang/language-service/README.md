# `src/autolang/language-service/` — Autolang Language Service

Dịch vụ phân tích ngữ nghĩa và hỗ trợ lập trình cho Autolang, cung cấp giao diện `AutolangLanguageService` để App Studio và các bộ sinh SDK (như Scheduler) đăng ký module ảo theo từng `CompilerTarget`.

## Kiến trúc

| Thư mục / Tệp | Vai trò |
| --- | --- |
| `tokenizer/` | Tách token nhận diện comment dòng/khối lồng nhau, chuỗi thường, chuỗi raw `"""..."""`, ký tự, annotation, số, từ khóa và định danh |
| `types/` | Biểu diễn và định dạng kiểu (`TypeRef`, nullable, mảng, generic) |
| `parser/` | Phân tích bền vững `class`, `enum`, `fun`, `val`/`var`, tham số, `@import` kèm vị trí và tài liệu chú thích phía trước |
| `symbols/` | Bảng ký hiệu hỗ trợ kế thừa, tra cứu thành viên class và gắn nguồn gốc module ảo |
| `scope/` | Giải quyết phạm vi theo class (`this`), hàm/phương thức, biến cục bộ và cấp tệp |
| `inference/` | Suy luận kiểu literal, hàm trả về, constructor, truy cập thành viên và chuỗi truy cập nhiều cấp |
| `indexer/` | Đánh chỉ mục tăng dần theo hash từng tệp và quản lý đăng ký Virtual SDK theo target (`client`, `schedule`, `shared`, `all`) |
| `completion/` | Gợi ý thành viên class, chuỗi thành viên, tham số đặt tên chưa điền và auto-import |
| `signature/` | Thông tin chữ ký hàm và vị trí tham số đang nhập |
| `hover/` | Hiển thị kiểu, chữ ký và chú thích tài liệu khi di chuột |
| `navigation/` | Tìm định nghĩa xuyên tệp, tìm tham chiếu và đổi tên theo ngữ nghĩa (bỏ qua comment và chuỗi) |
| `diagnostics/` | Chẩn đoán nhanh khai báo trùng lặp cùng cảnh báo và Quick Fix cho các mẫu chịu lỗi (`List`/`HashMap`/`int`, `.push()`/`.append()`, `import ...`) mà không cần chạy WASM |
| `stdlib/` | Danh mục đầy đủ built-in toàn cục, magic constants và 7 module chuẩn (`std/bytes`, `std/file`, `std/date`, `std/math`, `std/regex`, `std/json`, `std/http`) |
| `service.ts` | Định nghĩa interface `AutolangLanguageService` và hàm tạo `createAutolangLanguageService()` (mặc định nạp sẵn `stdlib`) |
| `worker.ts` | Điểm vào Web Worker cho dịch vụ ngôn ngữ |
