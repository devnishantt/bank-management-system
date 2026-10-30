# Bank Management System

A REST API for a small retail bank: customers sign up, open accounts, deposit, withdraw and transfer money; admins freeze accounts and read the audit trail.

It's built around the parts that are easy to get wrong with money: no floating point, no lost updates when requests race, no double charge when a client retries, and a ledger you can check against the balances.

**Stack:** TypeScript · Express 5 · PostgreSQL 17 · Prisma 7 · Zod · JWT · Vitest · Docker

---

## Design

| Concern | How it's handled |
| --- | --- |
| **Money** | Stored as `BIGINT` minor units (paise). Amounts arrive as strings like `"1250.75"` and are parsed with a strict regex; no `Number` arithmetic anywhere. |
| **Ledger** | Each transaction writes append-only `LedgerEntry` rows (one `DEBIT`, one `CREDIT` for a transfer), each with `balanceAfter`. Credits minus debits over the whole ledger always equal the sum of balances; the tests check this. |
| **Concurrency** | Every account a request touches is locked with `SELECT … FOR UPDATE`, **always in id order**, so two transfers going opposite ways queue instead of deadlocking. |
| **Database guards** | `CHECK` constraints reject negative balances and non-positive amounts, even if a code path skips the app-level check. |
| **Retries** | Money endpoints accept an `Idempotency-Key` header. A retry returns the original transaction (`200` + `Idempotent-Replayed: true`). Reusing a key with a different body returns `422`. When parallel requests race on one key, a unique index picks the winner. |
| **Sessions** | 15-minute access JWTs plus a rotating refresh token in an `HttpOnly; SameSite=Strict` cookie. Only a SHA-256 of the refresh token is stored. Presenting a token that was already rotated revokes the whole token family. |
| **Privacy** | Another customer's account returns `404` (not `403`), so ids can't be probed. The other side of a transfer is masked (`XXXXXXXX1234`). Login takes the same time whether or not the email exists. |
| **Audit** | Registrations, logins, account changes, every money movement and every admin action go to an `AuditLog`, written inside the same DB transaction as the change. |
| **Account numbers** | 12 digits: 4-digit branch code, 7 random digits and a Luhn check digit, so typos are rejected before any database lookup. |

## Getting started

### With Docker

```bash
export JWT_ACCESS_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
docker compose up --build
curl localhost:4000/health   # {"status":"ok","database":"up"}
```

Migrations run when the container starts.

### Locally

Requires Node 22+ and PostgreSQL.

```bash
cp .env.example .env          # then set DATABASE_URL and JWT_ACCESS_SECRET
npm install                   # also generates the Prisma client
npx prisma migrate deploy
npm run seed                  # optional: admin + two demo customers
npm run dev                   # http://localhost:4000
```

The seed is safe to run more than once. It upserts users and sends its deposits through the real service with fixed idempotency keys, so a rerun doesn't add money again.

| Seed user | Password |
| --- | --- |
| `admin@bank.local` (ADMIN) | value of `SEED_ADMIN_PASSWORD` |
| `alice@bank.local`, `bob@bank.local` | `Demo-Password-123` (or `SEED_DEMO_PASSWORD`) |

## API

Base path: `/api/v1`. Errors always look like:

```json
{ "error": { "code": "INSUFFICIENT_FUNDS", "message": "Account XXXXXXXX4417 has insufficient funds", "requestId": "…" } }
```

### Auth

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/auth/register` | `{ email, password, fullName }`. The password needs 10+ characters with upper, lower and a digit. |
| `POST` | `/auth/login` | Returns `accessToken` and sets the refresh cookie. Rate limited to 10 per 15 minutes. |
| `POST` | `/auth/refresh` | Rotates the refresh cookie and returns a new `accessToken`. |
| `POST` | `/auth/logout` | Revokes the session's refresh-token family. |
| `GET` | `/auth/me` | Current user. |

### Accounts (customer)

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/accounts` | `{ type: "SAVINGS" \| "CHECKING" }`, up to 5 open accounts each. |
| `GET` | `/accounts` | Your accounts. |
| `GET` | `/accounts/:id` | One account (owner or admin). |
| `GET` | `/accounts/:id/statement` | `?limit=20&cursor=…&from=…&to=…`, newest first, cursor-paginated. |

### Transactions (customer)

| Method | Path | Body |
| --- | --- | --- |
| `POST` | `/transactions/deposit` | `{ accountId, amount, description? }` |
| `POST` | `/transactions/withdraw` | `{ accountId, amount, description? }` |
| `POST` | `/transactions/transfer` | `{ fromAccountId, toAccountNumber, amount, description? }` |
| `GET` | `/transactions/:id` | Only the legs on accounts you own (all legs for an admin). |

All three `POST`s accept an optional `Idempotency-Key` header (8–64 characters from `[A-Za-z0-9_-]`).

### Admin

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/admin/users` | `?limit&offset`, with account counts. |
| `POST` | `/admin/accounts/:id/freeze` | `{ reason }`. Frozen accounts can't send or receive money. |
| `POST` | `/admin/accounts/:id/unfreeze` | `{ reason }` |
| `GET` | `/admin/audit-logs` | `?action=account.freeze&actorId=…&limit&offset` |

### Example

```bash
API=http://localhost:4000/api/v1
TOKEN=$(curl -s $API/auth/login -H 'content-type: application/json' \
  -d '{"email":"alice@bank.local","password":"Demo-Password-123"}' | jq -r .accessToken)

FROM=$(curl -s $API/accounts -H "authorization: Bearer $TOKEN" | jq -r '.accounts[0].id')

curl -s $API/transactions/transfer \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: rent-2026-10" \
  -d "{\"fromAccountId\":\"$FROM\",\"toAccountNumber\":\"<bob's number>\",\"amount\":\"2500.00\"}"
```

If you run the same command again, it returns the same transaction with `Idempotent-Replayed: true`, and no money moves a second time.

## Tests

```bash
createdb bank_test     # or set TEST_DATABASE_URL
npm test
```

The suite migrates `bank_test` once and truncates the tables between tests. Alongside unit tests for money parsing, Luhn numbers and request hashing, the integration tests run against real Postgres and cover:

- 10 parallel withdrawals of 30.00 against a balance of 100.00: exactly 3 succeed and the balance ends at 10.00
- 16 transfers crossing in both directions at once: no deadlock, and the total is unchanged
- a burst of 6 identical requests sharing one idempotency key: applied once, 5 replays
- refresh-token reuse revoking the family, admin freeze blocking money movement, and customers unable to touch other customers' accounts

CI runs typecheck, tests (Postgres 17 service) and build on every push.

## Project layout

```
src/
  config/env.ts            zod-validated environment
  lib/                     money, account numbers, tokens, idempotency, audit, errors
  middlewares/             auth, validation, request id, error handler
  modules/
    auth/                  register / login / refresh / logout
    accounts/              open, list, statement
    transactions/          deposit, withdraw, transfer (locking + idempotency)
    admin/                 users, freeze / unfreeze, audit log
prisma/
  schema.prisma
  migrations/              includes CHECK constraints
  seed.ts
tests/                     unit + integration (supertest)
```

## License

MIT
