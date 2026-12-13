# client-timesheet

A multi-user worklog with a read-only showcase page for clients. Specification: [docs/SPEC.md](docs/SPEC.md). API contract (v1.3): [docs/contract.md](docs/contract.md). Deployment: [docs/DEPLOY.md](docs/DEPLOY.md).

## Frontend layout

```
client/   React 18 + Vite + TypeScript (multi-page build)
server/   Express static server stub (see below)
shared/   Types shared by client and server; shared/contract.ts mirrors docs/contract.md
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

The pages are placeholders until the UI wireframes are implemented.

### API client (`client/src/api`)

- Same-origin JSON. `X-CSRF-Token` is kept in memory only, taken from any response that carries `csrfToken`.
- `403 csrf_invalid` (only): refetch `GET /api/me` once and retry once.
- `401 unauthenticated`: full-page redirect to `/login`. `403 mfa_required`: redirect by `details.state` (`/login?step=mfa` or `/login?step=enroll`; the contract does not say where enrolment lives, so both are steps of `/login`, see `routes.ts`).
- `429 too_many_attempts`: `ApiError.retryAfterSeconds` from `details.retryAfterSeconds`, falling back to the `Retry-After` header.
- Clock in/out send an `Idempotency-Key` (`crypto.randomUUID()`), reused across retries of the same action.
- `ServerClock` turns `serverNow` into a clock offset for running timers.

### Turnstile

Only imported by the login, register and redeem entries. The public site key is read **at runtime** from `GET /api/config` (`{turnstileSiteKey, appName}`), cached once per page load, so one image serves every deployment; Panda sets the key on the server. If the config cannot be loaded or has no key, the widget shows an explicit error and yields no token (no silent bypass). There is no build-time key variable.

For local development only, `vite dev` answers `GET /api/config` with Cloudflare's documented always-passing **test** site key (`vite.config.ts`, dev-only mock; set `DEV_CONFIG_MOCK=off` to forward to a real backend). It is not part of any build.

## Server stub: owned by the backend engineer

`server/` only serves the built files from `dist/client` with the per-entry security headers (`server/security-headers.ts`). **`/api` is not implemented here (it answers 404).** The backend engineer will replace or extend `server/` with the real API and must keep sending the same headers. There is no request logging on purpose, because share URLs carry their token in the path.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite on 127.0.0.1:5173 (proxies `/api` to 127.0.0.1:8787) and the server stub with `tsx watch` |
| `npm run build` | Vite build into `dist/client` |
| `npm start` | Serve `dist/client` on `HOST:PORT` (default 127.0.0.1:8787) |
| `npm test` | `tsx --test` (builds the app into a temp dir for the bundle and HTML checks) |
| `npm run typecheck` | server/shared/tests and client TypeScript checks |

## Reused code

`client/src/components/Toast.tsx`, `client/src/components/Icon.tsx` (rewritten without `dangerouslySetInnerHTML`) and the base tokens in `client/src/styles.css` come from `PandaQuQ/worklog@64775d5`. No pay, settle or overtime code is copied.
