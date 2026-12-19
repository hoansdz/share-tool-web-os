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
