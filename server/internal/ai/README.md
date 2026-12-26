# ai

Server-side client for OpenAI-compatible chat completions used by `OsAi` and `/v1/ai/*`.

- `FromEnv(counter)` reads `AI_BASE_URL` (default `https://api.vilao.ai/v1`), `AI_API_KEY`, `AI_MODEL`, `AI_DAILY_LIMIT` (default `50`; `0` disables AI), `AI_MAX_PROMPT_CHARS` (default `24000`), `AI_MAX_TOKENS` (default `4000`), and `AI_DAY_TIMEZONE` (default `Asia/Ho_Chi_Minh`).
- `AI_PROVIDERS` (default `gemini,main`) lists gateways in routing order. `main` is the three variables above; any other name reads `AI_<NAME>_BASE_URL`, `_API_KEY`, `_MODEL`, `_REASONING_EFFORT`, `_PRIVATE` (dashes become underscores). `gemini` has presets, so `AI_GEMINI_API_KEY` alone enables it. Gateways missing a key, URL or model are skipped, and `main` is appended when not listed.
- Requests are private unless `Request.Public` is set (schedules with the `ai.public` permission). Private requests only go to `main` and gateways with `_PRIVATE=true`.
- A failed, slow, truncated or invalid answer moves on to the next allowed gateway; each gets an equal share of the time left. After HTTP 429 a gateway goes last for 2 minutes, after 401/403 for 10 minutes. Use one key per gateway: provider quotas are usually per project, not per key.
- `Ask` validates input, reserves one call from `Counter` before calling any gateway (never refunded; falling back does not use another call), refuses redirects, caps response reads at 1 MB, and applies a 45 second timeout. Schedules pass `Request.Timeout = ScheduleTimeout` (120 seconds) because long answers run in the background.
- Errors are `*ai.Error` formatted as `CODE: message` and never include prompts, responses, rejected JSON fragments, or gateway error bodies.
- Logs one owner-free line per gateway attempt with provider, status, duration, and token counts only.
- `Fake` serves deterministic responses for deployment trials without network or counter calls.
