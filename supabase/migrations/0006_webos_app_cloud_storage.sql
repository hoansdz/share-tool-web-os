-- WebOS Autolang OsCloud Storage & Key-Value Schema
-- Independent from WebOS Virtual File System, OsData, and Scheduler result retention.

-- 1. Private Storage Bucket for per-app persistent files
insert into storage.buckets (id, name, public, file_size_limit)
values ('webos-app-storage', 'webos-app-storage', false, 20971520)
on conflict (id) do nothing;

-- 2. Storage RLS Policies: path format is {ownerId}/{appId}/...
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'webos_app_storage_select_own'
  ) then
    create policy webos_app_storage_select_own on storage.objects
      for select to authenticated
      using (bucket_id = 'webos-app-storage' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'webos_app_storage_insert_own'
  ) then
    create policy webos_app_storage_insert_own on storage.objects
      for insert to authenticated
      with check (bucket_id = 'webos-app-storage' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'webos_app_storage_update_own'
  ) then
    create policy webos_app_storage_update_own on storage.objects
      for update to authenticated
      using (bucket_id = 'webos-app-storage' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'webos-app-storage' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'webos_app_storage_delete_own'
  ) then
    create policy webos_app_storage_delete_own on storage.objects
      for delete to authenticated
      using (bucket_id = 'webos-app-storage' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;

-- 3. Key-Value Storage table
create table if not exists public.webos_app_cloud_kv (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  app_id text not null check (app_id ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  key text not null check (char_length(key) between 1 and 256),
  value text not null default '',
  value_type text not null default 'string' check (value_type in ('string', 'int', 'double', 'bool')),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, app_id, key)
);

create index if not exists idx_webos_app_cloud_kv_owner_app
  on public.webos_app_cloud_kv (owner_id, app_id);

alter table public.webos_app_cloud_kv enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'webos_app_cloud_kv' and policyname = 'webos_app_cloud_kv_own_all'
  ) then
    create policy webos_app_cloud_kv_own_all on public.webos_app_cloud_kv
      for all to authenticated
      using (owner_id = auth.uid())
      with check (owner_id = auth.uid());
  end if;
end $$;

-- 4. App Cloud Storage Quota tracking table
create table if not exists public.webos_app_cloud_usage (
  owner_id uuid not null references auth.users(id) on delete cascade,
  app_id text not null check (app_id ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  file_bytes bigint not null default 0 check (file_bytes >= 0),
  kv_bytes bigint not null default 0 check (kv_bytes >= 0),
  updated_at timestamptz not null default now(),
  primary key (owner_id, app_id)
);

alter table public.webos_app_cloud_usage enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'webos_app_cloud_usage' and policyname = 'webos_app_cloud_usage_select_own'
  ) then
    create policy webos_app_cloud_usage_select_own on public.webos_app_cloud_usage
      for select to authenticated
      using (owner_id = auth.uid());
  end if;
end $$;
