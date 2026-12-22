-- 0001 enabled row-level security but granted no table privileges, so every
-- file save got "permission denied for table user_files_meta".
-- Data API grants and row-level security are both required.
alter table public.user_files_meta enable row level security;
grant select, insert, update, delete on table public.user_files_meta to authenticated;
