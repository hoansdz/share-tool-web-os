<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Autolang App Authoring & Verification Guide

- When creating, editing, or reviewing any Autolang (`.atl`) app or SDK capability in this repository, read [`AUTOLANG_AGENT_GUIDE.md`](AUTOLANG_AGENT_GUIDE.md) first (standardized static `Os*` services, UI enums, removed legacy APIs, and `autolang-compiler` 0.0.41 / Golang `v0.0.9` rules).
- Verify edits via `npm run test:autolang`, `npm run typecheck`, or the internal compiler endpoint `GET|POST /api/autolang/compile-all` (`src/app/api/autolang/compile-all/route.ts`).

## Non-Native App Ownership & App Studio Placement (Mandatory)

- Whenever creating or registering any non-native app (`engine: "autolang"` or `"quickjs"`), bind its ownership directly to the single admin user ID `a41439fe-3096-402b-873b-6c577daf454c` (set `manifest.author.id = "a41439fe-3096-402b-873b-6c577daf454c"`).
- Always target `~/Apps/<appId>` so the project can be opened and edited directly in App Studio. When live browser/Supabase `~/Apps` storage is not directly writable from the current environment, also generate a valid `<appId>.webos-project.json` bundle (format `"webos-project"`, version `1`) for one-click import into `~/Apps/<appId>` via App Studio.

## Documentation Sync Requirement (Mandatory)

- Every time an agent updates code, features, SDK APIs, UI components, or architecture in this repository, it MUST update all affected documentation before finishing:
  1. Root [`README.md`](README.md) (when features, setup, architecture, or workflows change).
  2. Module-level `README.md` files for every modified directory (for example `src/components/ui-renderer/README.md`, `src/runtime/contracts/README.md`, `src/runtime/worker/engine/autolang/README.md`, etc.).
  3. [`AUTOLANG_AGENT_GUIDE.md`](AUTOLANG_AGENT_GUIDE.md) (when Autolang SDK APIs, widgets, enums, modifiers, compiler rules, or verification steps change).
  4. App Studio docs in [`src/apps/native/studio/autolang-docs.ts`](src/apps/native/studio/autolang-docs.ts) (when Autolang APIs, widgets, enums, modifiers, templates, or usage guides change).
- Run `npm run test:autolang` (which includes `src/apps/native/studio/autolang-docs.test.ts`) to confirm App Studio documentation stays in sync with the SDK and compiler.

## UI Style (Mandatory)

- Before creating or changing any UI (shell, native apps, or Autolang/QuickJS apps), read [`docs/design-style.md`](docs/design-style.md) and follow it. It is light-theme only.
- When existing code differs from that document, the document wins for the parts you touch; do not copy the old style.

## Keep-Alive Cron Job (Do Not Mention 15-Minute Sleep)

- The deployed backend service already has an external cron job pinging it to keep it active continuously.
- Do NOT warn about, suggest fixing, or mention Render's 15-minute idle sleep/spin-down behavior in responses or documentation.

## Public App Bundle Sync (Mandatory)

- Whenever editing any file inside `public/apps/<appId>/`, ALWAYS run `npm run sync:bundles` so `<appId>.webos-project.json` stays in sync with the source files and `manifest.json`. It also records the released version in `public/apps/bundle-history.json`, which tells released copies from edited ones when installed apps update themselves; commit that file too and never remove hashes from it.
- Verify with `npm run check:bundles` (also enforced automatically by `src/apps/public-bundles.test.ts` inside `npm run test:autolang`).
