-- Dữ liệu mẫu cho WebOS sau khi chạy 0001 đến 0003.
-- Core native là thành phần hệ thống; app từ App Studio được cài mặc định nhưng có thể xóa.

insert into public.app_packages (
  app_id, author_id, name, version, engine, category, description,
  tags, is_published, icon, entry, supports_mobile, is_default, metadata, rating
)
values
  ('files', 'webos', 'Tệp tin', '1.0.0', 'native', 'system',
   'Duyệt thư mục, sao chép, di chuyển và quản lý tệp',
   array['system', 'files'], true, 'folder', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.9),
  ('editor', 'webos', 'Soạn thảo', '1.0.0', 'native', 'system',
   'Soạn thảo văn bản và mã nguồn nhiều tab',
   array['system', 'editor'], true, 'editor', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.8),
  ('terminal', 'webos', 'Terminal', '1.0.0', 'native', 'system',
   'Thực thi dòng lệnh trực tiếp trên thư mục cá nhân',
   array['system', 'terminal'], true, 'terminal', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.9),
  ('app-studio', 'webos', 'App Studio', '1.0.0', 'native', 'dev',
   'Soạn dự án, kiểm tra mã, chạy thử ứng dụng và đọc tài liệu Autolang',
   array['ide', 'studio', 'autolang'], true, 'editor', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.9),
  ('store', 'webos', 'App Store', '1.0.0', 'native', 'system',
   'Cài đặt, gỡ bỏ và chia sẻ ứng dụng',
   array['system', 'store'], true, 'store', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.8),
  ('settings', 'webos', 'Cài đặt', '1.0.0', 'native', 'system',
   'Giao diện, không gian làm việc và phân quyền',
   array['system', 'settings'], true, 'settings', null, true, true,
   '{"builtIn":true,"badge":"Hệ thống"}'::jsonb, 4.8),
  ('notepad-pro', 'a41439fe-3096-402b-873b-6c577daf454c', 'Notepad++', '1.0.0', 'autolang', 'dev',
   'Soạn thảo nhiều tab, tô sáng cú pháp, định dạng mã và tìm kiếm thư mục',
   array['editor', 'format', 'syntax', 'autolang'], true, 'editor', 'main.atl', true, true,
   '{"builtIn":false,"badge":"Autolang"}'::jsonb, 4.9),
  ('note', 'a41439fe-3096-402b-873b-6c577daf454c', 'Lịch & Tự động hóa', '1.0.0', 'autolang', 'utility',
   'Ghi chú, đặt lịch hẹn và hàng đợi tác vụ Edge Function (Thông báo, Webhook, Telegram) viết bằng Autolang',
   array['notes', 'schedule', 'autolang'], true, 'notebook', 'main.atl', true, true,
   '{"builtIn":false,"badge":"Autolang"}'::jsonb, 4.9),
  ('calculator', 'a41439fe-3096-402b-873b-6c577daf454c', 'Máy tính', '1.0.0', 'autolang', 'utility',
   'Máy tính nhanh kèm lịch sử phép tính',
   array['calculator', 'utility', 'autolang'], true, 'monitor', 'main.atl', true, true,
   '{"builtIn":false,"badge":"Autolang"}'::jsonb, 4.8),
  ('markdown-preview', 'a41439fe-3096-402b-873b-6c577daf454c', 'Đọc Markdown', '1.0.0', 'autolang', 'utility',
   'Xem trước tài liệu Markdown và thống kê từ ~/Documents',
   array['markdown', 'viewer', 'autolang'], true, 'editor', 'main.atl', true, true,
   '{"builtIn":false,"badge":"Autolang"}'::jsonb, 4.6),
  ('focus-clock', 'a41439fe-3096-402b-873b-6c577daf454c', 'Đồng hồ tập trung', '1.0.0', 'autolang', 'fun',
   'Bộ đếm Pomodoro theo phiên kèm nhật ký làm việc',
   array['pomodoro', 'timer', 'autolang'], true, 'monitor', 'main.atl', true, true,
   '{"builtIn":false,"badge":"Autolang"}'::jsonb, 4.7)
on conflict (app_id) do update set
  author_id = case
    when public.app_packages.author_id in ('App Studio', 'webos', '') then excluded.author_id
    else public.app_packages.author_id
  end,
  name = excluded.name,
  version = excluded.version,
  engine = excluded.engine,
  category = excluded.category,
  description = excluded.description,
  tags = excluded.tags,
  is_published = excluded.is_published,
  icon = excluded.icon,
  entry = excluded.entry,
  supports_mobile = excluded.supports_mobile,
  is_default = excluded.is_default,
  metadata = excluded.metadata,
  rating = excluded.rating,
  published_at = coalesce(public.app_packages.published_at, timezone('utc', now())),
  updated_at = timezone('utc', now());

-- Gắn mẫu bản phát hành đầu tiên cho app từ App Studio.
insert into public.app_releases (app_id, version, manifest, files, checksum, changelog, created_by)
select
  p.app_id,
  p.version,
  jsonb_build_object(
    'id', p.app_id,
    'name', p.name,
    'version', p.version,
    'engine', p.engine,
    'entry', p.entry,
    'supportsMobile', p.supports_mobile
  ),
  '{}'::jsonb,
  '',
  'Bản mẫu khởi tạo từ App Studio',
  p.author_id
from public.app_packages p
where (p.author_id in ('App Studio', 'a41439fe-3096-402b-873b-6c577daf454c'))
  and p.engine <> 'native'
on conflict (app_id, version) do update set
  manifest = excluded.manifest,
  created_by = case
    when public.app_releases.created_by in ('App Studio', 'webos', '') then excluded.created_by
    else public.app_releases.created_by
  end;

-- Cài đặt mặc định cho người dùng có hồ sơ. Có thể gỡ trong App Store.
insert into public.app_installs (user_id, app_id, version, source, pinned)
select pr.id, p.app_id, p.version, 'default', p.app_id in ('files', 'note')
from public.profiles pr
cross join public.app_packages p
where p.is_default = true
on conflict (user_id, app_id) do nothing;
