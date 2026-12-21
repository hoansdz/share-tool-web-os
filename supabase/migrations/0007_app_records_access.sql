-- Data API grants and row-level security are both required for user records.
alter table public.app_records enable row level security;
grant select, insert, update, delete on table public.app_records to authenticated;
