-- WebOS & Autolang Scheduler - All Migrations Combined (Idempotent)
-- Safe to run multiple times on Supabase SQL Editor.

-- =====================================================================
-- SOURCE: supabase\migrations\0001_webos_core.sql
-- =====================================================================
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


-- =====================================================================
-- SOURCE: supabase\migrations\0002_webos_users_apps_sharing.sql
-- =====================================================================
-- WebOS 0002: hồ sơ người dùng, gói ứng dụng, phát hành, cài đặt và chia sẻ
-- Có thể chạy lại nhiều lần: mọi thay đổi đều dùng IF NOT EXISTS hoặc kiểm tra pg_policies/pg_constraint.

create extension if not exists "pgcrypto";

/* ------------------------------------------------------------------ */
/* 1. Hồ sơ người dùng                                                */
/* ------------------------------------------------------------------ */

alter table public.profiles
  add column if not exists username text,
  add column if not exists avatar_url text,
  add column if not exists locale text not null default 'vi-VN',
  add column if not exists bio text not null default '',
  add column if not exists settings jsonb not null default '{}'::jsonb,
  add column if not exists last_seen_at timestamptz;

-- Mở rộng vai trò: thêm editor cho người được phép xuất bản app.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_check'
  ) then
    alter table public.profiles drop constraint profiles_role_check;
  end if;

  alter table public.profiles
    add constraint profiles_role_check
    check (role in ('admin', 'editor', 'developer', 'member', 'viewer'));
exception
  when duplicate_object then null;
end $$;

create unique index if not exists idx_profiles_username_unique
  on public.profiles (lower(username))
  where username is not null and username <> '';

create index if not exists idx_profiles_last_seen
  on public.profiles (last_seen_at desc nulls last);

-- Tự tạo hồ sơ khi có người dùng Supabase Auth mới.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_name text;
  base_slug text;
begin
  base_name := coalesce(
    nullif(new.raw_user_meta_data->>'display_name', ''),
    nullif(new.raw_user_meta_data->>'full_name', ''),
    nullif(new.raw_user_meta_data->>'name', ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Người dùng WebOS'
  );
  base_slug := lower(regexp_replace(base_name, '[^a-zA-Z0-9_-]+', '-', 'g'));
  base_slug := trim(both '-' from base_slug);
  if base_slug = '' or length(base_slug) < 3 then
    base_slug := 'user';
  end if;

  insert into public.profiles (id, display_name, username, avatar_url, locale)
  values (
    new.id::text,
    base_name,
    base_slug || '-' || substr(new.id::text, 1, 6),
    new.raw_user_meta_data->>'avatar_url',
    coalesce(nullif(new.raw_user_meta_data->>'locale', ''), 'vi-VN')
  )
  on conflict (id) do update
    set display_name = excluded.display_name,
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
        updated_at = timezone('utc', now());

  return new;
end;
$$;

-- Backfill hồ sơ cho tài khoản Auth đã tồn tại trước migration.
do $$
begin
  if to_regclass('auth.users') is not null then
    insert into public.profiles (id, display_name, username, avatar_url, locale)
    select
      u.id::text,
      coalesce(
        nullif(u.raw_user_meta_data->>'display_name', ''),
        nullif(u.raw_user_meta_data->>'full_name', ''),
        nullif(u.raw_user_meta_data->>'name', ''),
        nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
        'Người dùng WebOS'
      ),
      'user-' || substr(u.id::text, 1, 8),
      u.raw_user_meta_data->>'avatar_url',
      coalesce(nullif(u.raw_user_meta_data->>'locale', ''), 'vi-VN')
    from auth.users u
    on conflict (id) do nothing;
  end if;
end $$;

do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists on_auth_user_created on auth.users;
    create trigger on_auth_user_created
      after insert on auth.users
      for each row execute function public.handle_new_user();
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 2. Danh mục gói ứng dụng                                           */
/* ------------------------------------------------------------------ */

alter table public.app_packages
  add column if not exists icon text not null default 'monitor',
  add column if not exists entry text,
  add column if not exists supports_mobile boolean not null default true,
  add column if not exists is_default boolean not null default false,
  add column if not exists install_count integer not null default 0,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists rating numeric(3, 2) not null default 0,
  add column if not exists rating_count integer not null default 0,
  add column if not exists screenshots jsonb not null default '[]'::jsonb,
  add column if not exists homepage_url text,
  add column if not exists repository_url text,
  add column if not exists changelog text not null default '',
  add column if not exists published_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_packages'::regclass and conname = 'app_packages_rating_check'
  ) then
    alter table public.app_packages
      add constraint app_packages_rating_check check (rating >= 0 and rating <= 5);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_packages'::regclass and conname = 'app_packages_install_count_check'
  ) then
    alter table public.app_packages
      add constraint app_packages_install_count_check check (install_count >= 0);
  end if;
end $$;

create index if not exists idx_app_packages_author
  on public.app_packages (author_id, updated_at desc);

create index if not exists idx_app_packages_default
  on public.app_packages (is_default, category);

create index if not exists idx_app_packages_mobile
  on public.app_packages (supports_mobile, is_published);

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'app_packages' and policyname = 'app_packages_author_all'
  ) then
    create policy app_packages_author_all on public.app_packages
      for all
      using (auth.uid()::text = author_id)
      with check (auth.uid()::text = author_id);
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 3. Bản phát hành ứng dụng                                          */
/* ------------------------------------------------------------------ */

create table if not exists public.app_releases (
  id uuid primary key default gen_random_uuid(),
  app_id text not null references public.app_packages(app_id) on delete cascade,
  version text not null,
  manifest jsonb not null default '{}'::jsonb,
  files jsonb not null default '{}'::jsonb,
  checksum text not null default '',
  changelog text not null default '',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  is_published boolean not null default true,
  created_by text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  unique (app_id, version)
);

create index if not exists idx_app_releases_app
  on public.app_releases (app_id, created_at desc);

alter table public.app_releases enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'app_releases' and policyname = 'app_releases_public_read'
  ) then
    create policy app_releases_public_read on public.app_releases
      for select
      using (
        is_published = true
        or exists (
          select 1 from public.app_packages p
          where p.app_id = app_releases.app_id and p.author_id = auth.uid()::text
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'app_releases' and policyname = 'app_releases_author_write'
  ) then
    create policy app_releases_author_write on public.app_releases
      for all
      using (
        exists (
          select 1 from public.app_packages p
          where p.app_id = app_releases.app_id and p.author_id = auth.uid()::text
        )
      )
      with check (
        exists (
          select 1 from public.app_packages p
          where p.app_id = app_releases.app_id and p.author_id = auth.uid()::text
        )
      );
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 4. Cài đặt ứng dụng theo người dùng                                */
/* ------------------------------------------------------------------ */

alter table public.app_installs
  add column if not exists source text not null default 'store',
  add column if not exists enabled boolean not null default true,
  add column if not exists settings jsonb not null default '{}'::jsonb,
  add column if not exists last_opened_at timestamptz,
  add column if not exists updated_at timestamptz not null default timezone('utc', now());

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.app_installs'::regclass and conname = 'app_installs_source_check'
  ) then
    alter table public.app_installs
      add constraint app_installs_source_check
      check (source in ('store', 'default', 'sideload', 'shared'));
  end if;
end $$;

create index if not exists idx_app_installs_app
  on public.app_installs (app_id, installed_at desc);

drop trigger if exists trg_app_installs_updated_at on public.app_installs;
create trigger trg_app_installs_updated_at
  before update on public.app_installs
  for each row execute function public.set_updated_at();

-- Đồng bộ số lượt cài đặt trên app_packages sau mỗi thay đổi app_installs.
create or replace function public.refresh_app_install_count(target_app_id text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.app_packages p
     set install_count = (
       select count(*)::int from public.app_installs i where i.app_id = p.app_id
     )
   where p.app_id = target_app_id;
$$;

create or replace function public.trg_app_installs_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_app_install_count(old.app_id);
    return old;
  end if;

  if tg_op = 'UPDATE' and old.app_id <> new.app_id then
    perform public.refresh_app_install_count(old.app_id);
  end if;

  perform public.refresh_app_install_count(new.app_id);
  return new;
end;
$$;

drop trigger if exists trg_app_installs_count on public.app_installs;
create trigger trg_app_installs_count
  after insert or update or delete on public.app_installs
  for each row execute function public.trg_app_installs_count();

-- Backfill số lượt cài đặt hiện có.
update public.app_packages p
   set install_count = coalesce(sub.cnt, 0)
  from (
    select app_id, count(*)::int as cnt
    from public.app_installs
    group by app_id
  ) sub
 where sub.app_id = p.app_id;

/* ------------------------------------------------------------------ */
/* 5. Liên kết chia sẻ ứng dụng độc lập                                */
/* ------------------------------------------------------------------ */

create table if not exists public.app_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  app_id text not null references public.app_packages(app_id) on delete cascade,
  owner_id text not null,
  title text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  allow_data_write boolean not null default false,
  expires_at timestamptz,
  revoked boolean not null default false,
  view_count bigint not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_app_shares_owner
  on public.app_shares (owner_id, created_at desc);

create index if not exists idx_app_shares_app
  on public.app_shares (app_id, created_at desc);

drop trigger if exists trg_app_shares_updated_at on public.app_shares;
create trigger trg_app_shares_updated_at
  before update on public.app_shares
  for each row execute function public.set_updated_at();

alter table public.app_shares enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'app_shares' and policyname = 'app_shares_owner_all'
  ) then
    create policy app_shares_owner_all on public.app_shares
      for all
      using (auth.uid()::text = owner_id)
      with check (auth.uid()::text = owner_id);
  end if;
end $$;

-- RPC công khai: tra cứu liên kết chia sẻ, tăng lượt xem và trả snapshot.
-- Không cấp quyền đọc trực tiếp bảng app_shares cho người nhận liên kết.
create or replace function public.get_app_share(share_token text)
returns table (
  token text,
  app_id text,
  title text,
  snapshot jsonb,
  allow_data_write boolean,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  matched public.app_shares%rowtype;
begin
  select * into matched
    from public.app_shares s
   where s.token = share_token
     and s.revoked = false
     and (s.expires_at is null or s.expires_at > timezone('utc', now()));

  if not found then
    return;
  end if;

  update public.app_shares s
     set view_count = s.view_count + 1,
         last_viewed_at = timezone('utc', now())
   where s.id = matched.id;

  return query
    select s.token, s.app_id, s.title, s.snapshot, s.allow_data_write, s.expires_at
      from public.app_shares s
     where s.id = matched.id;
end;
$$;

revoke all on function public.get_app_share(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.get_app_share(text) to anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant execute on function public.get_app_share(text) to authenticated';
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 6. Storage cho chia sẻ ứng dụng                                     */
/* ------------------------------------------------------------------ */

insert into storage.buckets (id, name, public)
values ('app-shares', 'app-shares', false)
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'users_bucket_owner_all'
  ) then
    create policy users_bucket_owner_all on storage.objects
      for all
      using (bucket_id = 'users' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'users' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'app_shares_bucket_owner_all'
  ) then
    create policy app_shares_bucket_owner_all on storage.objects
      for all
      using (bucket_id = 'app-shares' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'app-shares' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;


-- =====================================================================
-- SOURCE: supabase\migrations\0003_webos_admin_autolang.sql
-- =====================================================================
-- WebOS reads app_metadata.role. Keep the public profile in sync.
do $$
declare
  admin_id constant uuid := 'a41439fe-3096-402b-873b-6c577daf454c';
begin
  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
                          || jsonb_build_object('role', 'admin'),
      updated_at = now()
  where id = admin_id;

  if found then
    insert into public.profiles (id, display_name, role)
    values (admin_id::text, 'WebOS Admin', 'admin')
    on conflict (id) do update set role = 'admin', updated_at = now();
  else
    raise notice 'WebOS admin % absent from auth.users. Re-run 0003 after account creation.', admin_id;
  end if;

  -- Only replace system placeholders, never another user's ID.
  update public.app_packages
  set author_id = admin_id::text, updated_at = now()
  where engine = 'autolang' and author_id in ('App Studio', 'webos');

  update public.app_releases r
  set created_by = admin_id::text
  from public.app_packages p
  where p.app_id = r.app_id and p.engine = 'autolang'
    and p.author_id = admin_id::text
    and r.created_by in ('App Studio', 'webos', '');
end $$;


-- =====================================================================
-- SOURCE: supabase\migrations\0004_webos_default_apps_autolang.sql
-- =====================================================================
-- Chuyển các ứng dụng mặc định (notepad-pro, calculator, markdown-preview, focus-clock)
-- sang engine autolang và gắn quyền sở hữu cho tài khoản quản trị viên.
do $$
declare
  admin_id constant uuid := 'a41439fe-3096-402b-873b-6c577daf454c';
begin
  update public.app_packages
  set
    author_id = admin_id::text,
    engine = 'autolang',
    entry = 'main.atl',
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('builtIn', false, 'badge', 'Autolang'),
    updated_at = timezone('utc', now())
  where app_id in ('notepad-pro', 'calculator', 'markdown-preview', 'focus-clock')
    and author_id in ('App Studio', 'webos', '', admin_id::text);

  update public.app_releases r
  set
    created_by = admin_id::text,
    manifest = coalesce(r.manifest, '{}'::jsonb) || jsonb_build_object('engine', 'autolang', 'entry', 'main.atl')
  where r.app_id in ('notepad-pro', 'calculator', 'markdown-preview', 'focus-clock')
    and r.created_by in ('App Studio', 'webos', '', admin_id::text);
end $$;


-- =====================================================================
-- SOURCE: supabase\migrations\0005_webos_scheduled_tasks.sql
-- =====================================================================
-- Hàng đợi tác vụ hẹn giờ và nhật ký thực thi Edge Function

create table if not exists public.scheduled_tasks (
  user_id text not null,
  app_id text not null,
  task_id text not null,
  app_name text not null default '',
  title text not null,
  message text not null default '',
  run_at timestamptz not null,
  repeat_minutes integer not null default 0 check (repeat_minutes >= 0),
  action_type text not null default 'notify' check (action_type in ('notify', 'webhook', 'telegram')),
  target_url text not null default '',
  payload_json text not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  last_run_at timestamptz,
  last_result text not null default '',
  last_error text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, app_id, task_id)
);

create index if not exists idx_scheduled_tasks_due
  on public.scheduled_tasks (run_at asc)
  where status = 'queued';

drop trigger if exists trg_scheduled_tasks_updated_at on public.scheduled_tasks;
create trigger trg_scheduled_tasks_updated_at
  before update on public.scheduled_tasks
  for each row execute function public.set_updated_at();

create table if not exists public.scheduled_task_runs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  app_id text not null,
  task_id text not null,
  ran_at timestamptz not null default timezone('utc', now()),
  action_type text not null default 'notify' check (action_type in ('notify', 'webhook', 'telegram')),
  status text not null check (status in ('succeeded', 'failed')),
  http_status integer,
  summary text not null default '',
  error text not null default ''
);

create index if not exists idx_scheduled_task_runs_lookup
  on public.scheduled_task_runs (user_id, app_id, ran_at desc);

alter table public.scheduled_tasks enable row level security;
alter table public.scheduled_task_runs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'scheduled_tasks' and policyname = 'scheduled_tasks_owner_all'
  ) then
    create policy scheduled_tasks_owner_all on public.scheduled_tasks
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'scheduled_task_runs' and policyname = 'scheduled_task_runs_owner_all'
  ) then
    create policy scheduled_task_runs_owner_all on public.scheduled_task_runs
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;
end $$;

-- Lấy danh sách tác vụ đến hạn theo cơ chế skip locked để tránh chạy trùng giữa nhiều worker.
create or replace function public.claim_due_scheduled_tasks(p_limit integer default 20)
returns setof public.scheduled_tasks
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with picked as (
    select user_id, app_id, task_id
    from public.scheduled_tasks
    where status = 'queued'
      and run_at <= timezone('utc', now())
    order by run_at asc
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  )
  update public.scheduled_tasks t
  set
    status = 'running',
    attempts = t.attempts + 1,
    updated_at = timezone('utc', now())
  from picked p
  where t.user_id = p.user_id
    and t.app_id = p.app_id
    and t.task_id = p.task_id
  returning t.*;
end;
$$;

-- Đăng ký bộ quét pg_cron mỗi phút nếu extension và thiết lập URL Edge Function đã sẵn sàng.
do $$
declare
  edge_url text := current_setting('app.settings.edge_function_url', true);
  cron_secret text := coalesce(current_setting('app.settings.dispatcher_secret', true), '');
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net')
     and edge_url is not null
     and length(trim(edge_url)) > 0 then
    perform cron.unschedule('webos-task-dispatcher')
    where exists (select 1 from cron.job where jobname = 'webos-task-dispatcher');

    perform cron.schedule(
      'webos-task-dispatcher',
      '* * * * *',
      format(
        $cmd$
        select net.http_post(
          url := %L,
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-dispatcher-secret', %L
          ),
          body := '{"action":"dispatch_due"}'::jsonb
        );
        $cmd$,
        trim(edge_url) || '/task-dispatcher',
        cron_secret
      )
    );
  end if;
exception
  when others then
    -- Bỏ qua nếu môi trường chưa bật pg_cron/pg_net hoặc chưa cấu hình app.settings.*
    null;
end $$;


-- =====================================================================
-- SOURCE: supabase\migrations\0006_webos_app_cloud_storage.sql
-- =====================================================================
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


-- =====================================================================
-- SOURCE: server\migrations\001_scheduler_schema.sql
-- =====================================================================
-- WebOS Autolang Scheduler Database Schema
-- PostgreSQL / Supabase compatible

CREATE TABLE IF NOT EXISTS scheduler_deployments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    compiler_version TEXT NOT NULL,
    sdk_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, version)
);

CREATE TABLE IF NOT EXISTS scheduler_scripts (
    id TEXT PRIMARY KEY,
    deployment_id TEXT NOT NULL REFERENCES scheduler_deployments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    manifest JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (deployment_id, name)
);

CREATE TABLE IF NOT EXISTS scheduler_tasks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    task_name TEXT NOT NULL,
    deployment_id TEXT NOT NULL REFERENCES scheduler_deployments(id) ON DELETE RESTRICT,
    input JSONB NOT NULL DEFAULT '{}'::jsonb,
    trigger_type TEXT NOT NULL DEFAULT 'immediate',
    trigger_config JSONB,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    next_run_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, script_name, task_name)
);

CREATE TABLE IF NOT EXISTS scheduler_runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES scheduler_tasks(id) ON DELETE CASCADE,
    script_id TEXT NOT NULL REFERENCES scheduler_scripts(id) ON DELETE RESTRICT,
    input_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'CANCELLING', 'CANCELLED', 'COMPLETED', 'FAILED', 'TIMEOUT')),
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    message TEXT NOT NULL DEFAULT '',
    output JSONB,
    error TEXT,
    checkpoint TEXT,
    attempt INTEGER NOT NULL DEFAULT 1,
    worker_id TEXT,
    lease_expires_at TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_queue
    ON scheduler_runs (status, created_at)
    WHERE status = 'QUEUED';

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_lease
    ON scheduler_runs (status, lease_expires_at)
    WHERE status = 'RUNNING';

CREATE TABLE IF NOT EXISTS scheduler_logs (
    id BIGSERIAL PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_logs_run_id
    ON scheduler_logs (run_id, created_at);

-- Atomic task naming counters scoped by (owner_id, project_id, script_name)
CREATE TABLE IF NOT EXISTS scheduler_task_counters (
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    last_number BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (owner_id, project_id, script_name)
);

-- Task lifecycle & cache metadata extensions
ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS auto_delete BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_auto_named BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS input_hash TEXT NOT NULL DEFAULT '';

ALTER TABLE scheduler_runs
    ADD COLUMN IF NOT EXISTS deployment_id TEXT,
    ADD COLUMN IF NOT EXISTS input_hash TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS has_output BOOLEAN NOT NULL DEFAULT FALSE;

-- Result persistence metadata (objects live in private Supabase Storage bucket `scheduler-results`)
-- Path: scheduler-results/{ownerId}/{projectId}/{runId}.json
CREATE TABLE IF NOT EXISTS scheduler_results (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES scheduler_tasks(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL UNIQUE REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    script_name TEXT NOT NULL,
    task_name TEXT NOT NULL,
    deployment_id TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_results_lookup
    ON scheduler_results (owner_id, project_id, script_name, task_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_results_expires_at
    ON scheduler_results (expires_at);

-- Atomic per-account storage quota tracking (default limit: 100 MB)
CREATE TABLE IF NOT EXISTS scheduler_storage_usage (
    owner_id TEXT PRIMARY KEY,
    used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
    quota_bytes BIGINT NOT NULL DEFAULT 104857600,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- =====================================================================
-- SOURCE: server\migrations\002_scheduler_engine.sql
-- =====================================================================
-- Migration 002: Scheduler Engine extensions (due task index, auto-delete grace TTL, shared modules)
-- Safe and idempotent for existing PostgreSQL / Supabase databases.

ALTER TABLE scheduler_scripts
    ADD COLUMN IF NOT EXISTS shared_modules JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS delete_after_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_due
    ON scheduler_tasks (enabled, next_run_at)
    WHERE enabled = TRUE AND next_run_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_auto_delete
    ON scheduler_tasks (auto_delete, delete_after_at)
    WHERE auto_delete = TRUE AND delete_after_at IS NOT NULL;

-- Track deployment metadata & rollback history
ALTER TABLE scheduler_deployments
    ADD COLUMN IF NOT EXISTS source_hash TEXT NOT NULL DEFAULT '';




-- SOURCE: supabase\migrations\0007_app_records_access.sql
-- Data API grants and row-level security are both required for user records.
alter table public.app_records enable row level security;
grant select, insert, update, delete on table public.app_records to authenticated;
