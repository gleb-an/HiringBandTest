# Design Decisions

This document explains the choices behind the code and the trade-offs taken given the 4–8h target.

## Stack

**NestJS + TypeScript + Prisma + PostgreSQL.** The brief asks for NestJS specifically. Prisma gives a typed client, easy migrations, and a clear schema file — appropriate for a "minimal but realistic" assessment. Postgres (not SQLite) because the "Nice to Have" hints at `docker-compose` for app + database, and unique constraints + JSON columns are first-class.

## Identity

### DB-backed sessions alongside JWT

The brief lists `sessions` as a data model. A pure stateless JWT would leave that table empty. Instead:

- `auth/login` issues an HS256 JWT (`sub`, `brandId`, `jti`) **and** writes a `Session` row keyed by `jti` with `expiresAt`/`revokedAt`.
- `JwtStrategy.validate` re-checks the session row on every request: not revoked, not expired, and `userId`/`brandId` match the claims.

This gives us:

- Revocation: clearing `revokedAt` on a row instantly invalidates the token, even before expiry. (No revoke endpoint yet — see "Out of scope".)
- Tamper detection: a token whose `brandId` was swapped is rejected (`SESSION_MISMATCH`). Covered by the tenant isolation e2e.
- A real row to point at from `RawEvent` in the future when audit trails are added.

Trade-off: one extra DB read per authenticated request. Acceptable for an MVP; mitigatable later with a short-TTL in-process cache.

### Password hashing

`argon2` (Argon2id default profile). No reason to ship bcrypt in 2026.

### Email normalization

Stored lower-cased on both `register` and `login`. `(brandId, email)` unique index lets the same email exist under different brands — important for tenant isolation in the same way that GitHub Enterprise lets the same email belong to different orgs.

## Webhook handling (PSP / GSP)

### Tenant resolution: `X-Brand-Id` header + HMAC signature

Real PSPs do not know your tenant model — they sign callbacks against an account-scoped secret. We mirror that by requiring an `X-Brand-Id` header **and** an `X-Signature` over the raw body, where the secret is fetched per brand from env (`PSP_SECRET_<brandId>`, `GSP_SECRET_<brandId>`).

Why header + signature, not header alone:

- A header alone is trivial to forge — there's no proof the caller knows the brand's secret.
- A signature without an explicit brand means we'd have to try every brand's secret on every request. O(brands) HMAC compute per webhook.
- Together: cheap O(1) secret lookup, and the signature proves the caller actually holds it.

The signature is computed over the **raw** request body (Nest is bootstrapped with `rawBody: true`), not the re-serialized parsed JSON, so key ordering and whitespace can't break verification.

### Idempotency

- Key resolution: `Idempotency-Key` header wins; falls back to `event_id` in the JSON body; 400 if neither is present.
- Storage: `idempotency_keys` row with unique `(brandId, scope, key)` where `scope = "<source>:<provider>"`.
- Transaction: a single `prisma.$transaction` inserts the `RawEvent` and the `IdempotencyKey` row together. A unique-constraint violation on `IdempotencyKey` means we've already processed this event — we look up the stored response and return it with `replayed: true`.
- The stored response carries the original `eventId` so consumers can keep using it.

Trade-off: we store a small `responseBody` snapshot per key. This is the simplest correct way to make replays return the same answer; for a real system you'd also pin the response hash to catch a caller that reuses a key with a different payload.

### No direct balance updates — the ledger seam

The webhook handler's job is exactly three steps: **verify signature → persist `RawEvent` + `IdempotencyKey` in one tx → return 202**. It never touches user balances or any ledger model. This is what makes `RawEvent` an outbox: a future `BalanceLedger` consumer can stream new rows by `(brandId, source, provider, receivedAt)` and apply business rules independently. The webhook endpoint stays cheap, signature-bound, and replay-safe.

## Multi-tenant discipline

- `brandId` is **always** sourced from the verified context — JWT for user requests, `X-Brand-Id` (validated against HMAC) for webhooks. It is never read from a query/body when an authenticated context exists.
- Authenticated read paths scope by `(id, brandId)` together. `profile.controller.ts` uses `findFirst({ where: { id, brandId } })` so even a malformed token can't reach another brand's row.
- Webhook persistence writes `brandId` directly to the row; subsequent reads filter on it. The tenant isolation e2e asserts that brand A events are invisible to brand B's queries.

## Observability

- A correlation-id middleware reads `X-Request-Id` from incoming requests or mints a UUID, echoes it on the response, and stores it on the request. pino-http's `genReqId` uses the same source so log lines carry the `requestId` field.
- The error filter includes `requestId` in the JSON error body, so a caller hitting a 500 can hand the ID back to support and the logs are findable.

## Errors

Single `HttpExceptionFilter` shapes everything into `{ error: { code, message, details?, requestId } }`. `code` is a stable machine-readable string (`INVALID_CREDENTIALS`, `SIGNATURE_INVALID`, etc.) — independent of the HTTP status. Validation errors get `code: "VALIDATION_ERROR"` and a `details` array.

## Out of scope (intentionally)

- **Refresh tokens / password reset / email verification.** Outside the assessment surface area; the `sessions` model is set up to be extended.
- **Rate limiting** on `/auth/*` and `/webhooks/*`. A real production deployment must throttle.
- **Replay-window enforcement** on webhooks. Most PSPs include a `timestamp` in the signed body and reject signatures more than N minutes old; we left that to keep the brief tight.
- **A real ledger.** Documented as the consumer seam above.
- **Multi-process correlation-id propagation.** The current implementation is in-process; a real deployment would forward `X-Request-Id` to downstream HTTP/queue calls.
- **Webhook payload schema contract tests.** The "Nice to Have" mentions this; we did the structural verification (HMAC, idempotency, tenancy) but did not codify a per-provider Zod schema.
