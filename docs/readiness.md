# Commercialization readiness — AZIMARA RELAY

This document records what was actually verified (not just claimed) and what
must still be done before exposing the platform to the general public with real
funds. It is intentionally specific: a "pass" below means a command was run
against this checkout and produced the stated result.

## Verified in this checkout

| Gate | Command | Result |
|---|---|---|
| Type safety | `bunx tsc --noEmit` | pass |
| Lint | `bun run lint` | pass |
| Production build | `bun run build` | pass (standalone output copied) |
| Schema sync | `bun run db:generate && bun run db:push` | pass |
| Chain finality parsing | `bun scripts/verify-signature-status.ts` | 6/6 pass |
| Edge-case API audit | `RELAY_BASE_URL=… bun scripts/edge-audit.mjs` | 34/34 pass |
| Financial lifecycle | `RELAY_BASE_URL=… bun scripts/verify-lifecycle.ts` | 25/25 pass |
| Billing race hardening | `RELAY_BASE_URL=… bun scripts/verify-billing-hardening.ts` | 7/7 pass |
| Rate limiting | `bun scripts/verify-rate-limit.ts` | 5/5 pass |
| Configuration | `bun scripts/verify-config.ts` | required keys set; RPC healthy; provider keys/Redis still absent |
| PostgreSQL DDL | generated from schema into `db/postgres/0001_init.sql` | reviewed; no live PG here |
| Tenant isolation | live two-org probe (cross-org GET/PATCH → 404) | pass |
| Payment concurrency | two concurrent identical keyed requests → 200 + 409, one payment | pass |

`RELAY_BASE_URL` is honoured by the verification scripts so they can target a
non-default port (port 3000 may be occupied by another service in some
environments). `scripts/smoke.sh` is a bash script and needs a host that can
reach the server from bash/WSL; on Windows use the TypeScript suites instead.

## Money-safety defects fixed

1. **Settlements could never complete.** `getSignatureStatus` compared Solana's
   `status` object to the strings `confirmed`/`finalized`. The finality value
   lives in `confirmationStatus`; every settled provider payment was therefore
   stuck in `SETTLEMENT_VERIFICATION`. Fixed in `src/lib/solana.ts` and covered
   by `scripts/verify-signature-status.ts`.
2. **Double-click could create two payments.** The idempotency marker was
   upserted after validation, so concurrent requests both created a payment
   (and two independent provider transfers). The key is now claimed atomically
   before any write, with a `@@unique([orgId, idempotencyKey])` database
   backstop in `prisma/schema.prisma`.
3. **Invoice supersession could strand USDC.** Every upgrade cancelled all
   pending invoices, including one the customer might already have paid. Now
   invoice creation is idempotent per `(org, plan, kind, months)`, only another
   plan is superseded, and superseded/expired invoices stay matchable for a
   bounded grace window with an automatic re-match pass for `UNMATCHED`
   deposits.
4. **Cross-tenant signature claim.** Customer claims now match invoices scoped
   to the authenticated organization, so a customer cannot settle (or grief)
   another tenant's invoice.
5. **Silently dropped jobs.** `enqueue` treated every database error as a
   duplicate-key conflict. It now rethrows everything except the unique
   violation on `dedupeKey`, and job leases are heartbeated during long
   processors with lease ownership checked before finalization.
6. **Treasury sweep starvation.** Examined signatures are marked in
   `PlatformConfig` so unrelated transactions cannot consume the per-tick
   chain-read budget forever; the signature window was widened from 15 to 100.
7. **Unsafe balance precision.** `getSolBalance` now fails loudly instead of
   silently rounding lamports above `Number.MAX_SAFE_INTEGER`.

## Remaining launch gates (blocking)

These are configuration, infrastructure and assurance work — not code defects.
Do not open to real customer funds until every item is checked.

- [x] `AUTH_SECRET` and `ENCRYPTION_KEY` are set in the gitignored `.env`
      (`bun scripts/verify-config.ts` reports no missing required values).
      Confirm they came from a secret manager and rotate the dev fallbacks.
- [x] Paid Solana RPC configured and reachable: the config probe reports
      `rpc.paid = true` and a healthy mainnet slot. Re-check at launch time.
- [x] SMTP and Resend are both configured. Verify real delivery of verification,
      reset and invitation emails in the target environment.
- [ ] PostgreSQL migration reviewed and applied (the SQLite file is a
      single-node sandbox database). Add provider-level RLS as defence in depth.
- [ ] Execution-rail provider credentials + webhook URL registered, signing
      secret stored, connectivity probe passed. **Blocked:** the provider's
      published Security Model (checked 2026-11-24) says audits are planned but
      none are published. See `docs/security/provider-review.md` for the hard
      go/no-go gate, program IDs, independent findings and recovery paths.
      Mainnet provider routing stays behind `PROVIDER_SETUP_REQUIRED`.
- [ ] Fund the provider source wallet per `docs/deployment.md` (transfer amount
      + up-front SOL + gas + per-destination screening fee). Validate the whole
      path with `mh_test_` keys on devnet first.
- [x] Shared rate limiting across instances via `REDIS_URL` (atomic Lua sliding
      window, local fallback with a warning). The DB queue claims atomically and
      heartbeats leases, so it is multi-instance safe without a Redis swap.
      Redis itself must still be provisioned and its reachability monitored.
- [x] Backup/restore scripts and a database health probe with concrete alert
      thresholds are in `docs/runbooks/alerting.md`. Still required in the
      target environment: schedule the backup, ship it off-site, wire the probe
      to a pager, and perform a **real restore drill** before launch.
- [x] `NEXT_PUBLIC_SITE_URL` derived from the configured `APP_URL` and written to
      the gitignored `.env`. Confirm it is the intended production origin.
- [x] Penetration-test scope and counsel questions drafted in
      `docs/security/assurance-checklist.md`. Still required: commission the test,
      close all critical/high findings, and obtain written legal sign-off on
      licensing, VARA/CBUAE obligations, terms, privacy and DPA.
- [x] Rehearsal procedure written in `docs/runbooks/mainnet-rehearsal.md` with
      devnet-first gating, evidence capture and abort criteria. Still to be
      **executed** in the target environment with real funds before launch.

## Visual system (Precision Onchain)

The UI/UX rework is implemented in `globals.css` (tokens, glass, aurora, vinyl
motif, error motion), `src/lib/client/motion.ts` (tokens, haptics), the relay
primitives (`motion.tsx`, `glyphs.tsx`, `ui.tsx`, `states.tsx`, `app-shell.tsx`,
`public.tsx`, all views), regenerated brand/OG assets and the two vector hero
artworks in `public/brand/`. Design decisions are recorded in
`docs/superpowers/specs/2026-11-25-relay-visual-system-design.md`.

Human-facing error codes (`RLY-####`) are documented in `docs/error-codes.md`.
They map to existing API codes without changing the API contract; `notifyError()`
and `RelayErrorNotice` provide consistent toasts and inline states with
severity, recovery action, motion and haptics.

Verified after the rework: typecheck, lint, production build, 34/34 edge audit,
25/25 lifecycle, 7/7 billing hardening, 6/6 chain-finality and 5/5 rate-limit
regressions. Browser-based pixel/overflow sweeps were not run in this
environment (no local browser driver available) — run `scripts/visual-smoke.js`
and `scripts/debug-overflow.js` in a browser-equipped environment before launch.

## Known, disclosed limitations

- Rate limiting is per-instance unless `REDIS_URL` is set; the DB queue claims
  atomically and leases are heartbeated, so it works across instances.
- Routing does not provide sanctions clearance or anonymity; jurisdictional
  controls remain the customer's responsibility.
- AI output is advisory only and never authorizes a transfer.
- Provider smart-contract risk is disclosed in `docs/security/threat-model.md`.
