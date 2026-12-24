# notify

Web Push device notifications for WebOS schedules and owner devices.

- Uses `github.com/SherClockHolmes/webpush-go` for VAPID signing and `aes128gcm` encryption.
- The server generates and persists a single VAPID key pair in `scheduler_notify_keys` on first startup (`INSERT ... ON CONFLICT DO NOTHING`, then `SELECT`). The private key is never logged or exposed via HTTP.
- Dedicated `http.Client` refuses redirects, times out after 10 seconds, and blocks non-public IP ranges at dial time via `internal/httpguard`.
- Delivery is asynchronous via the `scheduler_notify_deliveries` outbox (max 4 concurrent pushes, 60s lease, retries at 1/5/30/120 min, max 5 attempts or 24 h age). HTTP `404`/`410` removes the device.
- Inbox clearing is soft (`cleared_at`). Rows are kept for 30 days for daily quota enforcement (100/day) and project-wide key deduplication.
- Never logs or returns push endpoints, encryption keys, or push-service response bodies.
