
Chạy migration theo thứ tự số. 0007 áp dụng sau 0001 để cấp quyền Data API cho người dùng đã đăng nhập trên app_records. Giữ RLS theo chủ sở hữu. Có thể kiểm tra quyền bằng has_table_privilege và kiểm tra chính sách trong pg_policies.
0008 cấp quyền bảng cho `OsCloud` (`webos_app_cloud_kv`, `webos_app_cloud_usage`). Thiếu 0008, mọi lệnh key-value báo `permission denied for table`.
