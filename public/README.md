# `public/` — tài nguyên tĩnh

| Đường dẫn | Nội dung |
| --- | --- |
| `apps/<id>/manifest.json` | Manifest của gói công cụ (validate bằng zod ở shell) |
| `apps/<id>/main.atl` | Source Autolang — **một file duy nhất** (phase 2 sẽ kèm SHA-256) |
| `icons/*.png` | Icon PWA 192/512/maskable, sinh bởi `scripts/generate-icons.mjs` |
| `sw.js`, `workbox-*.js`, `fallback-*.js` | Sinh tự động khi `npm run build` (đã gitignore) |

Vì app được tải bằng HTTP như một gói Store thu nhỏ, thay `public/apps` bằng CDN/Supabase Storage chỉ cần sửa `src/apps/registry.ts`.

Chi tiết định dạng gói và quy ước viết app: [apps/README.md](apps/README.md).
