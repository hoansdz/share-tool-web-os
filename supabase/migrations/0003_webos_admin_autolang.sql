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
