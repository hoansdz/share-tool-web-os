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
