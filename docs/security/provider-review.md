# Execution-rail provider review — MultiHopper

Reviewed 2026-11-24 against the provider's public documentation. RELAY keeps the
provider identity internal in the product UI, but this document names it so the
review is auditable.

## Sources

- <https://dev-docs.multihopper.com/concepts/security> — Security Model / Audit Status
- <https://dev-docs.multihopper.com/protocol/architecture> — deployed program IDs
- <https://dev-docs.multihopper.com/concepts/keepers> — permissionless execution and failure recovery
- <https://dev-docs.multihopper.com/guides/agentic-integration> — required two-phase confirm-broadcast flow
- <https://dev-docs.multihopper.com/concepts/compliance> — mainnet screening and fees
- <https://dev-docs.multihopper.com/api-reference/introduction> — idempotency and recovery error codes

## On-chain guarantees (what reduces our trust surface)

The provider documents that route recipients are immutable after creation, hop
order and timing are enforced on-chain, funds cannot be withdrawn mid-route, and
the keeper cannot redirect funds. Execution is permissionless: if their scheduler
is offline, any wallet can trigger pending hops, so a keeper outage delays but
does not steal. The API server builds transactions but cannot execute them
without the user's signature. Deployed programs: Core
`3jLoS2wbNgtKzieUUxwg6Xhdv6gbZkHDtPWA9ZAgspFh`, Orchestrator
`4TPCmR2uN3hDM1FbTsf7ZtFXwXGSz4u1Kxv5YHj6eruX`, Transfer Hook Guard
`2JEv3pD6nczEvn1xDXaEzehkJofPPjoQQpnW5nGY3r52`.

## Audit status — HARD BLOCKER

The provider's Security Model states verbatim: *"MultiHopper is in active
development. Smart contract audits are planned prior to mainnet launch with
significant TVL. Do not route funds exceeding your risk tolerance until audits
are published."* No audit report was linked or found on 2026-11-24.

**Decision:** provider-routed mainnet payments stay behind
`PROVIDER_SETUP_REQUIRED` until either (a) the audit reports are published and
reviewed, or (b) the business explicitly accepts the documented smart-contract
risk in writing with a low value cap. Direct transfers (gas only) do not depend
on this rail.

## Independent findings to verify with the provider

A public devnet audit harness (Superteam Earn bounty) reported 11 API/runtime
findings and 14 documentation/OpenAPI blockers. The highest-value ones relevant
to RELAY:

| ID | Finding | Our mitigation / action |
|---|---|---|
| MH-API-001 | transfer can advance to `processing` without signed broadcasts / `confirm-broadcast` | RELAY calls `confirm-broadcast` twice per the documented flow and binds externalId `relay-<paymentId>`; verify against the live API during devnet rehearsal |
| MH-API-005 | idempotency cache replays responses across different actions for the same transfer | RELAY must use a fresh UUID per provider mutation; verify in rehearsal |
| MH-API-011 | expired transfer still returns fresh prepare bundles | add a local quote/expiry check before prepare (already present in `state-machine.ts`) |
| MH-API-008 | raw SQL/key hash leakage on auth lookup failure | provider-side; request fix before production |
| MH-API-002 | missing create idempotency returns 500 with SQL details | provider-side; request fix before production |

These are third-party findings, not independently reproduced here. Treat them as
questions for the provider, not as confirmed facts about the current deployment.

## Recovery and failure handling

Provider docs describe `refund_failed_step`, `rescue_step` (privileged escape
hatch), `close_step` and `close_orchestrator`, plus transfer-level recovery error
codes `MH_080`–`MH_083`. RELAY's reconciliation authority order remains
provider API + chain evidence > webhooks; uncertain outcomes reconcile before
any state transition. Any recovery action taken must be recorded through
`POST /api/reconciliation/actions` with a written note.

## Compliance screening (mainnet)

Every route is screened on-chain before funds move. The source wallet and every
hop are bound to the route; a flagged address causes a refund to `sourceOwner`,
the screening fee is retained, and the transfer ends `refunded` with no disclosed
reason. Fee: 0.002 SOL per screened wallet (subject to change). RELAY's funding
checklist already includes this fee, but the product makes **no sanctions or
compliance guarantee** — jurisdictional controls remain the customer's duty.

## Go / no-go checklist

- [ ] Published audit reports reviewed and linked here.
- [ ] Provider confirms fixes or mitigation for MH-API-001, -005, -008, -011.
- [ ] Devnet rehearsal passes end to end using `mh_test_` keys.
- [ ] Recovery path (`refund_failed_step` / `rescue_step`) exercised in staging.
- [ ] Written risk acceptance and a per-payment value cap if audits remain unpublished.
