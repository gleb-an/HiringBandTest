# API Reference

Base URL: `http://localhost:3000`. All endpoints accept and return JSON. Errors share a common envelope:

```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Invalid email or password",
    "requestId": "b7e0…"
  }
}
```

`requestId` is also echoed in the `X-Request-Id` response header (incoming `X-Request-Id` is honored, otherwise a UUID is generated). Every log line carries the same `requestId`.

---

## Identity

### `POST /auth/register`

Creates a user under a brand. Email + brandId are unique together — the same email can exist under different brands.

```bash
curl -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"P@ssw0rd!","brandId":"brandA"}'
```

- **201** `{ "userId": "<uuid>" }`
- **400** `VALIDATION_ERROR` — missing/invalid fields.
- **409** `USER_ALREADY_EXISTS` — `(brandId, email)` already taken.

### `POST /auth/login`

Issues an access token and creates a `sessions` row (the JWT's `jti` claim points at that row, which the guard re-validates on every request — so revoking a session immediately invalidates the token).

```bash
curl -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"P@ssw0rd!","brandId":"brandA"}'
```

- **200** `{ "accessToken": "<jwt>", "expiresAt": "2026-…" }`
- **401** `INVALID_CREDENTIALS`.

### `GET /profile/me`

Bearer-protected. Returns the user attached to the session.

```bash
curl http://localhost:3000/profile/me -H "Authorization: Bearer $TOKEN"
```

- **200** `{ "id": "<uuid>", "email": "…", "brandId": "brandA" }`
- **401** `SESSION_INVALID`, `SESSION_MISMATCH`, or `INVALID_TOKEN`.

`brandId` is read from the verified session — never from query/body — so a tampered token claiming a different brand is rejected.

---

## Webhooks

Both PSP and GSP endpoints share the same contract:

| Header / param | Meaning |
| --- | --- |
| `:provider` (path) | Free-form provider key (e.g. `stripe`, `acme`). Stored on `RawEvent`. |
| `X-Brand-Id` | Tenant identifier. Used to pick the HMAC secret. |
| `X-Signature` | Hex HMAC-SHA256 of the **raw** request body, using the per-brand secret `<SOURCE>_SECRET_<brandId>`. |
| `Idempotency-Key` (optional) | If absent, the handler falls back to `event_id` from the JSON body. One of them must be present. |

Successful responses are `202 Accepted`:

```json
{ "eventId": "<uuid>", "replayed": false }
```

A replay of the same `(brandId, scope, key)` returns the stored response with `replayed: true`, no extra `RawEvent` row.

Error codes: `BRAND_REQUIRED`, `SIGNATURE_REQUIRED`, `PROVIDER_REQUIRED`, `BRAND_NOT_CONFIGURED`, `SIGNATURE_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`.

### `POST /webhooks/psp/:provider`

```bash
BODY='{"event_type":"payment.captured","amount":1000,"currency":"USD"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac psp-secret-brandA -hex | awk '{print $2}')
curl -X POST http://localhost:3000/webhooks/psp/stripe \
  -H 'Content-Type: application/json' \
  -H 'X-Brand-Id: brandA' \
  -H "X-Signature: $SIG" \
  -H 'Idempotency-Key: evt_1' \
  -d "$BODY"
```

### `POST /webhooks/gsp/:provider`

Identical contract, secret is `GSP_SECRET_<brandId>`.

```bash
BODY='{"event_id":"gsp-42","event_type":"game.settled","stake":100}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac gsp-secret-brandA -hex | awk '{print $2}')
curl -X POST http://localhost:3000/webhooks/gsp/acme \
  -H 'Content-Type: application/json' \
  -H 'X-Brand-Id: brandA' \
  -H "X-Signature: $SIG" \
  -d "$BODY"
```

Note the omitted `Idempotency-Key` — `event_id` in the payload is used instead.

---

## Status code reference

| Code | When |
| --- | --- |
| **400** `VALIDATION_ERROR` / `IDEMPOTENCY_KEY_REQUIRED` | Bad request payload. |
| **401** `INVALID_CREDENTIALS` / `SESSION_*` / `SIGNATURE_*` / `BRAND_*` | Auth failed. |
| **404** `USER_NOT_FOUND` | Session refers to a user that no longer exists under the brand. |
| **409** `USER_ALREADY_EXISTS` | Email already taken under this brand. |
| **202** | Webhook accepted (new or replayed). |
| **500** `INTERNAL_ERROR` | Unhandled error, logged with stack + `requestId`. |
