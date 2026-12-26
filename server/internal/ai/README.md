# ai

Server-side client for OpenAI-compatible chat completions used by `OsAi` and `/v1/ai/*`.

- `FromEnv(counter)` reads `AI_BASE_URL` (default `https://api.vilao.ai/v1`), `AI_API_KEY`, `AI_MODEL`, `AI_DAILY_LIMIT` (default `50`; `0` disables AI), `AI_MAX_PROMPT_CHARS` (default `24000`), `AI_MAX_TOKENS` (default `4000`), and `AI_DAY_TIMEZONE` (default `Asia/Ho_Chi_Minh`).
- `Ask` validates input, reserves one call from `Counter` before calling the gateway (never refunded, never retried), refuses redirects, caps response reads at 1 MB, and applies a 45 second timeout. Schedules pass `Request.Timeout = ScheduleTimeout` (120 seconds) because long answers run in the background.
- Errors are `*ai.Error` formatted as `CODE: message` and never include prompts, responses, rejected JSON fragments, or gateway error bodies.
- Logs one owner-free line per call with status, duration, and token counts only.
- `Fake` serves deterministic responses for deployment trials without network or counter calls.
