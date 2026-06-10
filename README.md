# HiringBandTest — Backend Engineer Assessment

A small NestJS + TypeScript backend demonstrating:

- **Identity basics** — register / login / me, with DB-backed sessions.
- **Safe PSP/GSP callback handling** — HMAC-verified webhooks, idempotent replay handling, raw events persisted.
- **Readiness for ledger integration** — webhook handlers persist `raw_events` only; balance mutation is a separate downstream concern (documented in `DECISIONS.md`).

Stack: NestJS 10, Prisma 5, PostgreSQL 16, JWT (HS256) + DB-backed sessions, argon2, pino, Swagger.

---

## Prerequisites

- **Docker** with `docker compose` (the one-command path).
- Optionally, Node.js 20+ if you want to run tests outside the container.

## Run the app (one command)

```bash
docker compose up --build
```

This boots PostgreSQL on host port **5433**, applies Prisma migrations on app boot, and exposes the API on **http://localhost:3000**.

- Swagger UI: <http://localhost:3000/docs>
- OpenAPI JSON: <http://localhost:3000/docs-json>

To stop: `docker compose down` (add `-v` to wipe the DB volume).

## Quick smoke test

```bash
# 1. Register
curl -s -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"P@ssw0rd!","brandId":"brandA"}'

# 2. Login -> grab accessToken
TOKEN=$(curl -s -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@example.com","password":"P@ssw0rd!","brandId":"brandA"}' \
  | jq -r .accessToken)

# 3. /profile/me
curl -s http://localhost:3000/profile/me -H "Authorization: Bearer $TOKEN"

# 4. PSP webhook (signed)
BODY='{"event_type":"payment.captured","amount":1000,"currency":"USD"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac psp-secret-brandA -hex | awk '{print $2}')
curl -s -X POST http://localhost:3000/webhooks/psp/stripe \
  -H 'Content-Type: application/json' \
  -H 'X-Brand-Id: brandA' \
  -H "X-Signature: $SIG" \
  -H 'Idempotency-Key: evt_1' \
  -d "$BODY"

# Repeat — same response, no duplicate row
curl -s -X POST http://localhost:3000/webhooks/psp/stripe \
  -H 'Content-Type: application/json' \
  -H 'X-Brand-Id: brandA' \
  -H "X-Signature: $SIG" \
  -H 'Idempotency-Key: evt_1' \
  -d "$BODY"
```

See [`API.md`](API.md) for full per-endpoint contract and examples.

## Run tests

Unit tests (no DB needed):

```bash
npm ci
npm test
```

Integration / e2e tests (require Postgres on `localhost:5433` — start it with `docker compose up -d db`):

```bash
npm ci
docker compose up -d db
DATABASE_URL='postgresql://app:app@localhost:5433/app?schema=public' npx prisma migrate deploy
DATABASE_URL='postgresql://app:app@localhost:5433/app?schema=public' npm run test:e2e
```

The e2e suite covers:

- `webhook-idempotency.e2e-spec.ts` — duplicate callbacks return the stored response and produce exactly one `RawEvent` row; signature mismatch is rejected; missing idempotency key returns 400.
- `tenant-isolation.e2e-spec.ts` — same email reused across brands without collision; a JWT whose `brandId` claim does not match the persisted session is rejected; `RawEvent` rows are visible only under the sending brand; a brand-A signature replayed against brand-B is rejected.

## Environment variables

Copy `.env.example` to `.env` for local non-Docker runs.

| Var | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `JWT_SECRET` | HMAC secret used to sign access tokens |
| `JWT_EXPIRES_IN` | Access token TTL in seconds (default 3600) |
| `PORT` | HTTP port (default 3000) |
| `LOG_LEVEL` | pino level (default `info`) |
| `PSP_SECRET_<brandId>` | Per-brand HMAC secret for PSP webhooks |
| `GSP_SECRET_<brandId>` | Per-brand HMAC secret for GSP webhooks |

## Layout

```
src/
  common/      correlation-id middleware, error filter, HMAC util
  prisma/      PrismaService + global module
  identity/    auth + profile, JWT strategy with session lookup
  callbacks/   PSP/GSP controllers, webhook auth guard, idempotent persistence
test/
  unit/        auth.service.spec.ts
  integration/ webhook-idempotency.e2e-spec.ts, tenant-isolation.e2e-spec.ts
```

See [`DECISIONS.md`](DECISIONS.md) for the design rationale and trade-offs.
