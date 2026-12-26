# `public/` — tài nguyên tĩnh

Chứa tài nguyên tĩnh được phục vụ trực tiếp qua HTTP, gồm gói ứng dụng mẫu, biểu tượng PWA và tệp service worker sinh tự động khi build.

## Nội dung

| Đường dẫn | Nội dung |
| --- | --- |
| `apps/<id>/manifest.json` | Manifest của gói công cụ (xác thực bằng zod ở shell) |
| `apps/<id>/main.atl` | Mã nguồn Autolang (hoặc `main.js` cho QuickJS) |
| `apps/bundle-history.json` | Lịch sử mã băm của các gói ứng dụng đã phát hành |
| `icons/*.png` | Biểu tượng PWA 192/512/maskable, sinh bởi `scripts/generate-icons.mjs` |
| `sw.js`, `workbox-*.js`, `fallback-*.js` | Sinh tự động khi `npm run build` (đã gitignore) |

## Cách hoạt động

- Vì app được tải bằng HTTP như một gói Store thu nhỏ, thay `public/apps` bằng CDN hoặc Supabase Storage chỉ cần sửa `src/apps/registry.ts`.
- Chi tiết định dạng gói và quy ước viết app: [apps/README.md](apps/README.md).
