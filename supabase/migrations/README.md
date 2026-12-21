
Chạy migration theo thứ tự số. 0007 áp dụng sau 0001 để cấp quyền Data API cho người dùng đã đăng nhập trên app_records. Giữ RLS theo chủ sở hữu. Có thể kiểm tra quyền bằng has_table_privilege và kiểm tra chính sách trong pg_policies.
