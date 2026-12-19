-- WebOS Core Schema: classified tables & storage layout

create extension if not exists "pgcrypto";

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. User profiles & workspace preferences
create table if not exists public.profiles (
  id text primary key,
  display_name text not null,
  role text not null default 'member' check (role in ('admin', 'developer', 'member', 'viewer')),
  permissions jsonb not null default '[]'::jsonb,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- 2. Classified file metadata index linked to Storage bucket `users`
create table if not exists public.user_files_meta (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  path text not null,
  folder text not null default '/home',
  file_name text not null,
  extension text not null default '',
  category text not null default 'text' check (
    category in ('code', 'markdown', 'config', 'web', 'sql', 'text', 'asset', 'other')
  ),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  tags text[] not null default '{}',
  storage_key text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, path)
);

create index if not exists idx_user_files_meta_category
  on public.user_files_meta (user_id, category, updated_at desc);

create index if not exists idx_user_files_meta_folder
  on public.user_files_meta (user_id, folder, file_name);

drop trigger if exists trg_user_files_meta_updated_at on public.user_files_meta;
create trigger trg_user_files_meta_updated_at
  before update on public.user_files_meta
  for each row execute function public.set_updated_at();

-- 3. App registry & store catalog packages
create table if not exists public.app_packages (
  app_id text primary key,
  author_id text not null default 'webos',
  name text not null,
  version text not null default '1.0.0',
  engine text not null check (engine in ('native', 'quickjs', 'autolang')),
  category text not null default 'utility' check (category in ('system', 'utility', 'dev', 'fun', 'productivity')),
  description text not null default '',
  manifest jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  is_published boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_app_packages_category
  on public.app_packages (category, is_published, updated_at desc);

drop trigger if exists trg_app_packages_updated_at on public.app_packages;
create trigger trg_app_packages_updated_at
  before update on public.app_packages
  for each row execute function public.set_updated_at();

-- 4. Per-user installed & pinned apps
create table if not exists public.app_installs (
  user_id text not null,
  app_id text not null,
  version text not null default '1.0.0',
  pinned boolean not null default false,
  installed_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, app_id)
);

-- 5. Generic classified table store for WebOS applications
create table if not exists public.app_records (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  app_id text not null,
  table_name text not null,
  record_key text not null,
  category text not null default 'general',
  tags text[] not null default '{}',
  content jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, app_id, table_name, record_key)
);

create index if not exists idx_app_records_lookup
  on public.app_records (user_id, app_id, table_name, category, sort_order);

create index if not exists idx_app_records_tags
  on public.app_records using gin (tags);

drop trigger if exists trg_app_records_updated_at on public.app_records;
create trigger trg_app_records_updated_at
  before update on public.app_records
  for each row execute function public.set_updated_at();

-- Storage bucket `users`
insert into storage.buckets (id, name, public)
values ('users', 'users', false)
on conflict (id) do nothing;

-- Enable Row Level Security across tables
alter table public.profiles enable row level security;
alter table public.user_files_meta enable row level security;
alter table public.app_packages enable row level security;
alter table public.app_installs enable row level security;
alter table public.app_records enable row level security;

-- Authenticated user policies (service role bypasses RLS)
do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_owner_all'
  ) then
    create policy profiles_owner_all on public.profiles
      for all using (auth.uid()::text = id) with check (auth.uid()::text = id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'user_files_meta' and policyname = 'user_files_meta_owner_all'
  ) then
    create policy user_files_meta_owner_all on public.user_files_meta
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'app_packages' and policyname = 'app_packages_public_read'
  ) then
    create policy app_packages_public_read on public.app_packages
      for select using (is_published = true or auth.uid()::text = author_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'app_installs' and policyname = 'app_installs_owner_all'
  ) then
    create policy app_installs_owner_all on public.app_installs
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;

  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'app_records' and policyname = 'app_records_owner_all'
  ) then
    create policy app_records_owner_all on public.app_records
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;
end $$;
