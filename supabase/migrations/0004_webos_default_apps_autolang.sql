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
