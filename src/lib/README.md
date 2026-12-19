# `src/lib/` — tiện ích thuần

| File | Vai trò |
| --- | --- |
| `cn.ts` | `clsx` + `tailwind-merge` |
| `use-media-query.ts` | `useSyncExternalStore` cho `matchMedia` — không nháy layout sai ở lần paint đầu |
| `sanitize.ts` | `sanitizeToolMessage`, `sanitizeLogLine`, `normalizeNotifyLevel` (chống giả mạo nhãn nguồn) |
| `format.ts` | `formatClock`, `formatBytes`, `formatDuration` |
| `install-repository.ts` | IndexedDB (`idb`) store `installs` — placeholder cho `user_installed_apps` phase 2 |

Quy ước: file ở đây không import React (trừ hook), không import runtime Worker, không có side effect khi import.
