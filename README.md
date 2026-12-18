# client-timesheet

A multi-user worklog with a read-only showcase page for clients. Specification: [docs/SPEC.md](docs/SPEC.md). API contract (v1.10): [docs/contract.md](docs/contract.md). Deployment: [docs/DEPLOY.md](docs/DEPLOY.md).

Requires Node 24.24.0 (pinned in `.nvmrc`). Install with `npm ci`.

## Layout

```
client/   React 18 + Vite + TypeScript (multi-page build)
server/   Express server: API for M1 to M4 and v1.10 (accounts, sessions, MFA, registration codes, members, clock, records, reimbursements, change requests, ledger settings, share pages, self-void) and static files
shared/   Types shared by client and server; shared/contract.ts mirrors docs/contract.md
docs/     SPEC, API contract, deployment guide
```

### HTML entries

The build has exactly five HTML entries. A CSP is only enforced for the document that is loaded first, so security headers are chosen **per HTML entry, not per client-side route**, and moving between entries is always a full page load.

| URL | Source | Notes |
|---|---|---|
| `/` | `client/index.html` | application shell |
| `/login` | `client/login/index.html` | Turnstile allowed |
| `/register` | `client/register/index.html` | Turnstile allowed |
| `/redeem` | `client/redeem/index.html` | redeems signup **and** password_reset codes; Turnstile allowed. There is no `/reset` entry |
| `/s/*` | `client/s/index.html` | anonymous share page; `no-referrer`, `noindex`, `no-store`; its bundle must not contain auth/session/CSRF/Turnstile code (tested) |

M1 to M4 are implemented and deployed: sign-in and two-step verification, clock in/out, records, reimbursements, change requests, ledger settings, member management and the client share pages. The v1.10 contract and specification are merged; the v1.10 backend self-void endpoint is merged, and the v1.10 frontend is in progress.

### API client (`client/src/api`)

- Same-origin JSON. `X-CSRF-Token` is kept in memory only, taken from any response that carries `csrfToken`.
- `403 csrf_invalid` (only): refetch `GET /api/me` once and retry once.
- `401 unauthenticated`: full-page redirect to `/login`. `403 mfa_required`: redirect by `details.state` (`/login?step=mfa` or `/login?step=enroll`; the contract does not say where enrolment lives, so both are steps of `/login`, see `routes.ts`).
- `429 too_many_attempts`: `ApiError.retryAfterSeconds` from `details.retryAfterSeconds`, falling back to the `Retry-After` header.
- Clock in/out send an `Idempotency-Key` (`crypto.randomUUID()`), reused across retries of the same action.
- `ServerClock` turns `serverNow` into a clock offset for running timers.

### Turnstile

Only imported by the login, register and redeem entries. The public site key is read **at runtime** from `GET /api/config` (`{turnstileSiteKey, appName}`), cached once per page load, so one image serves every deployment; Panda sets the key on the server. If the config cannot be loaded or has no key, the widget shows an explicit error and yields no token (no silent bypass). There is no build-time key variable.

For local development only, `vite dev` answers `GET /api/config` with Cloudflare's documented always-passing **test** site key (`vite.config.ts`, dev-only mock). Set `DEV_CONFIG_MOCK=off` to forward `/api/config` to the backend instead. The mock is not part of any build.

## Server

`server/` implements the API under `/api` for M1 to M4 and v1.10, and serves the built files from `dist/client` with the per-entry security headers (`server/security-headers.ts`). The routes cover:

- public config: `GET /api/config`
- login, logout and sessions: `/api/auth/login`, `/api/auth/logout`, `/api/auth/logout-all`, `GET /api/auth/session`
- second factor and enrolment: TOTP, passkeys (WebAuthn), recovery codes
- registration and password reset: `/api/auth/register/check`, `/api/auth/register`, `/api/auth/password/reset`
- own profile and password: `GET`/`PATCH /api/me`, `POST /api/auth/password`
- admin: members (`/api/users`), registration codes (`/api/registration-codes`), password reset codes, MFA reset, session revocation
- clock and records (M2): `/api/clock/in`, `/api/clock/out`, `/api/clock/status`, `GET /api/time-entries`, `GET /api/time-entries/:id`
- self-void (v1.10): `POST /api/time-entries/:id/self-void`, for one's own open entry or a closed entry within 15 minutes of clock-out
- reimbursements and receipts (M2): `/api/reimbursements`, `POST /api/files`, `GET /api/files/:id`
- change requests (M2): `/api/change-requests`, including withdraw, approve and reject
- admin review and direct edits (M2): `/api/admin/time-entries`, `/api/admin/reimbursements`, `GET /api/admin/audit-log`, totals
- ledger settings (M3): `GET/PATCH /api/admin/settings`
- share pages (M4): admin `/api/share-pages` and the anonymous `GET /api/share/:token`, shown at `/s/<token>`

Data is stored in SQLite through the built-in `node:sqlite`, at `DATABASE_PATH` (default `data/timesheet.db`). The schema is migrated automatically when the database is opened. Configuration comes from environment variables (see `.env.example` and [docs/DEPLOY.md](docs/DEPLOY.md)); the server does not load a `.env` file by itself. In production it refuses to start without the required secrets and https origins.

There is no per-request access log, because share URLs carry their token in the path. Only server errors are logged, with secrets and share tokens redacted (`server/http/logger.ts`).

### Command line

```sh
npm run cli -- bootstrap-admin --email <address>   # one admin signup code, only while no active admin exists
npm run cli -- reset-mfa --email <address>         # clears a user's second factors and sessions
```

Both use `DATABASE_PATH`. `bootstrap-admin` prints the code once; it is valid for 24 hours and is redeemed at `/redeem`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Backend with `tsx watch` on 127.0.0.1:8787 and Vite on 127.0.0.1:5173 (proxies `/api` to the backend) |
| `npm run dev:server` | Backend only, with `tsx watch` |
| `npm run dev:client` | Vite dev server only |
| `npm run build` | Vite build into `dist/client` |
| `npm start` | Production mode: serve the API and `dist/client` on `HOST:PORT` (default 127.0.0.1:8787) |
| `npm run cli` | Server-side command line (see above) |
| `npm test` | `node:test` via `tsx --test` over `shared/`, `server/` and `client/` (builds the app into a temp dir for the bundle and HTML checks) |
| `npm run typecheck` | TypeScript checks for server, shared and tests, then for the client |

For local development, `.env.example` lists the variable names. The npm scripts do not load a `.env` file, so export the variables in the shell before starting. Outside production, missing secrets are replaced by temporary random values with a warning.

## Reused code

`client/src/components/Toast.tsx`, `client/src/components/Icon.tsx` (rewritten without `dangerouslySetInnerHTML`) and the base tokens in `client/src/styles.css` come from `PandaQuQ/worklog@64775d5`. No pay, settle or overtime code is copied.
