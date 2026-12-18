# Deployment — AZIMARA RELAY

## Requirements

- Node.js 20+ or Bun 1.3+
- PostgreSQL (production) or SQLite (single-node/sandbox). The Prisma schema uses portable types only (no enums/JSON columns) and lifts to PostgreSQL without rewrites; add Row Level Security at the provider level for defense in depth.
- Optional: Redis for shared rate limiting and the queue backend at scale.

## Environment

Copy `.env.example` → `.env`. Mandatory in production: `AUTH_SECRET`, `ENCRYPTION_KEY` (startup fails fast without them), `DATABASE_URL`. Set `SOLANA_NETWORK=mainnet-beta` (the default) and `TREASURY_ADDRESS` (the public key that receives USDC) to activate on-chain subscription collection; `BILLING_*` variables control the mint, decimals and invoice validity.

RPC — paid provider REQUIRED before real volume: set `HELIUS_API_KEY` (recommended; the RPC URL is derived automatically) or `SOLANA_RPC_URL` explicitly. Without either, the platform falls back to the public `api.mainnet-beta.solana.com` endpoint, which rate-limits aggressively and logs a startup warning — acceptable for smoke testing only, never for customer traffic.

Email — SMTP is required for transactional delivery in production (verification, password reset, invitations): set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`. Without it, the platform honestly reports "delivery unavailable" and surfaces one-time links in the interface (development convenience only — never presented as a sent email).

Multi-instance: set `REDIS_URL` to share rate-limit state across processes. The limiter uses an atomic Lua sliding-window script; without Redis it is per-process. The durable job queue claims jobs with an atomic conditional DB update and renews leases during long processors, so it is safe across instances without Redis. If Redis is unreachable the limiter logs a warning and falls back to local state — never a silent fake.

Other integrations: `MULTIHOPPER_API_KEY` + `MULTIHOPPER_WEBHOOK_SECRET` (environment-validated: `mh_test_` devnet, `mh_live_` production — cross-usage is rejected; the provider identity is an internal detail, not exposed on public surfaces), AI provider keys.

Never commit real secrets; rotate `AUTH_SECRET`/`ENCRYPTION_KEY` through a secret manager. Note: rotating `ENCRYPTION_KEY` invalidates stored provider credentials and TOTP secrets — re-enter them after rotation.

## PostgreSQL production database

`db/postgres/0001_init.sql` is generated from `prisma/schema.prisma` with the
provider switched to `postgresql`, and is the authoritative production DDL.
Review it before applying; it contains no SQLite-specific types and all
financial foreign keys use `RESTRICT` so records cannot be cascade-deleted.

```bash
psql "$DATABASE_URL" -f db/postgres/0001_init.sql
bunx prisma generate   # client is provider-agnostic; regenerate after schema edits
```

`db/postgres/002_rls.sql` adds opt-in Row Level Security. **Do not apply it
until the application sets `app.current_org_id` for every request** — with no
context the policies deny all rows. The file documents the required
transaction-scoped call (`relay_set_org`) and the `relay_app` (NOBYPASSRLS) /
`relay_admin` role split. Worker and reconciliation jobs that write platform
rows with `orgId = NULL` must use the admin connection. This SQL was reviewed
and generated from the live schema but has not been executed against a live
PostgreSQL instance in this environment; run it in staging first.

## Commands

```bash
bun install
bun run db:push          # apply schema (dev)
bun run db:migrate       # migrations (review before production)
bun run dev              # development server on :3000
bun run lint && bunx tsc --noEmit
```

Production build follows the Next.js standard pipeline (`next build` + `next start`) with the same environment; containerize with the base image of your choice. The single visible page route serves the whole SPA; all state lives behind the API.

## Post-deploy checklist

1. `GET /api/health` returns healthy (database connectivity).
2. `GET /api/openapi` serves the specification.
3. Register the public webhook URL (`/api/webhooks/execution-rail`) with the provider and store the signing secret in Integrations.
4. Configure execution-rail provider credentials in Integrations → execution-rail provider and run the connectivity probe (an estimate call — no financial obligation).
5. Create the first organization (default approval policy and subscription are provisioned automatically).
6. Verify one wallet through the real signature challenge before enabling payments.
7. Confirm background workers are alive: `JobRecord` rows transition QUEUED → DONE.
8. Backup schedule active; restore tested (master prompt production gate).
9. execution-rail provider source wallet funding (per the provider's agentic integration guide): the wallet must hold the transfer amount + `requiredSolUpFrontLamports` (returned per transfer) + gas for the full broadcast sequence (keeper funding → route init → orchestrator init → session init → dispersion init) + the 0.002 SOL per-destination-wallet screening fee on mainnet (non-refundable). For pre-production validation, use `mh_test_` keys against devnet with faucet SOL instead — no real funds required. Until this gate and gate 4 pass, provider-routed payments surface `PROVIDER_SETUP_REQUIRED` and direct transfers (gas only) remain the available execution path.

## Live VPS deployment (current)

- Host: `ubuntu@57.130.80.158` (SSH key `~/.ssh/work`), Ubuntu 26.04.
- App dir: `/home/ubuntu/ai-azimara-relay`; service: `relay.service` (systemd,
  `Restart=always`), listening on `127.0.0.1:3018` behind the shared
  `edge-router` nginx container.
- Domain: `relay.aiazimara.com` → edge map `127.0.0.1:8084` (HTTP) /
  `8447` (HTTPS); Caddy route `relay.aiazimara.com` reverse-proxies to
  `127.0.0.1:3018` using the wildcard `aiazimara.com` origin certificate.
- Database: `DATABASE_URL=file:/home/ubuntu/ai-azimara-relay/db/custom.db`
  (absolute path; preserved across deploys — never overwrite it with a local DB).
- Prisma must be generated with `binaryTargets = ["native", "debian-openssl-3.0.x"]`
  in `prisma/schema.prisma` before building on Windows.
- Windows `tar` stores the generated Prisma external module as a symlink with a
  Windows target; replace `.next/standalone/.next/node_modules/@prisma/client-*`
  with a real copy of `node_modules/@prisma/client` before packaging.
- Deploy: stop `relay.service`, back up `.next/standalone`, extract the new
  standalone tarball, `chown -R ubuntu:ubuntu`, start the service, then verify
  `http://127.0.0.1:3018/api/health` and `https://relay.aiazimara.com/api/health`.
- Rollback: restore `.next/standalone.bak-<timestamp>` and restart the service.
