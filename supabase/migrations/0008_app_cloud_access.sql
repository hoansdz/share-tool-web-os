-- 0006 enabled row-level security but granted no table privileges, so every
-- OsCloud key-value call failed with "permission denied for table".
-- Data API grants and row-level security are both required.
grant select, insert, update, delete on table public.webos_app_cloud_kv to authenticated;
grant select on table public.webos_app_cloud_usage to authenticated;

-- The Go task server reads and writes with the service role.
grant select, insert, update, delete on table public.webos_app_cloud_kv to service_role;
grant select, insert, update, delete on table public.webos_app_cloud_usage to service_role;
