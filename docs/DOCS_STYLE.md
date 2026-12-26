# Quy chuẩn tài liệu

Áp dụng cho mọi tệp `.md` trong kho mã, trừ `AGENTS.md`.

## Nguyên tắc

- Mã nguồn là chuẩn cuối cùng. Tên lệnh, đường dẫn, biến môi trường, giới hạn và phiên bản phải khớp với mã hiện tại.
- Mỗi sự thật viết ở một nơi, nơi khác chỉ liên kết tới. README gốc giới thiệu và dẫn đường; chi tiết nằm ở README của module.
- Mô tả trạng thái hiện tại, không kể lại quá trình sửa ("đã chuyển sang", "mới thêm", "sửa lỗi đã thực hiện"). Báo cáo có ngày tháng nằm trong `docs/archive/` và không cập nhật nữa.
- Không ghi khóa, mật khẩu, token hay UUID người dùng.

## Cấu trúc README của module

1. Một tiêu đề `#` duy nhất, dạng `` # `đường/dẫn/` — vai trò ngắn ``.
2. Một hoặc hai câu nói module làm gì.
3. Các mục `##` theo thứ tự, chỉ giữ mục có nội dung: **Nội dung** (tệp chính), **Cách hoạt động**, **Hợp đồng và giới hạn**, **Cấu hình**, **Kiểm thử**.

Module chỉ có vài dòng thì chỉ cần mục 1 và 2.

## Trình bày

- Tiếng Việt có dấu, câu ngắn. Giữ nguyên tên kỹ thuật tiếng Anh.
- Cấp tiêu đề tăng từng bậc (`#` → `##` → `###`), không trùng tên trong một tệp.
- Mã, tệp, lệnh, biến môi trường và đường dẫn API nằm trong dấu `` ` ``. Khối lệnh có ghi ngôn ngữ.
- Liên kết nội bộ dùng đường dẫn tương đối, không dùng `file://`.
- Mỗi gạch đầu dòng một ý. Dữ liệu nhiều cột thì dùng bảng.
