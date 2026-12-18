# Independent assurance and legal review — scope

This is a scoping document for external reviewers, not a substitute for their
judgement. All findings should be tracked to closure before general availability.

## Penetration test scope

**In scope**

- Public website and SPA routes (`src/app/page.tsx`, `src/components/relay/**`).
- All authenticated API routes, especially auth/MFA, invitations, members,
  wallet verification, payments, approvals, batches and schedules.
- Developer API `/api/v1/*`: API-key scopes, rate limits, cross-tenant access.
- Billing: invoice creation, supersession, signature claim, sweep, entitlements.
- Webhook receiver: HMAC verification, replay/dedup, org inference.
- Background worker: job claim/lease, cron self-scheduling, retries.
- Infrastructure configuration: Caddy headers, cookies, CSP, CORS, secrets.

**Out of scope (separate engagement)**

- Execution-rail provider smart contracts — see `provider-review.md`.
- Solana runtime and Circle USDC mint.
- Social engineering, physical security, customer device compromise.

**Rules of engagement**

- Test against staging with `mh_test_` keys and devnet wallets only. No mainnet
  funds and no customer data. No destructive actions against shared services.
- Report through a coordinated channel; 90-day disclosure after fix.
- Supplying a valid test account and an API key with each role is sufficient.

**Priority test cases**

1. Concurrent payment creation with the same idempotency key; concurrent
   approvals; approval replay; payload hash mismatch after quote.
2. Two-organization Matrix: every read/write with org A's IDs under org B's
   session and `X-Organization-Id`.
3. Invoice double-click/supersession followed by payment of the cancelled
   invoice; claim of another org's signature; late finality after expiry.
4. Forged/replayed webhook signatures; attacker-controlled `X-Forwarded-For`
   against rate limits; MFA bypass and session fixation.
5. API-key scope escalation, revoked key reuse, CSV formula injection in
   exports, stored XSS in recipient names and AI proposals.
6. Provider outage mid-broadcast: uncertain transfers must reconcile before
   any `COMPLETED` transition; no job may be executed twice.

**Acceptance:** zero open critical/high findings; medium findings either fixed or
formally risk-accepted with an owner and date.

## Legal and compliance review (requires qualified counsel)

| Area | Question for counsel |
|---|---|
| Licensing | Does treasury orchestration / programmable payouts require VARA or CBUAE authorisation in the target jurisdiction, and in which customer jurisdictions? |
| Service classification | Is the product a payment service, a software tool, or both? How does non-custody affect the analysis? |
| Screening | The provider screens routes on-chain, but RELAY makes no compliance claim. What KYC/AML obligations remain for the operator and for customers? |
| Terms | Terms of service, acceptable use, subscription terms, refund/cancellation policy for on-chain payments. |
| Privacy | Privacy notice, DPA/sub-processor list (RPC, email, AI, provider), lawful basis, retention periods, cross-border transfers. |
| Data rights | Immutable audit log vs erasure requests; how to reconcile without weakening financial records. |
| Records | Statutory retention for financial/audit records and the format required. |
| Security obligations | Breach notification timelines, incident response retainer, cyber insurance, vulnerability disclosure page. |
| Marketing claims | Review "non-custodial", "audited" and "compliant" wording against actual controls. Never describe the provider as audited while its own docs say otherwise. |

**Launch gate:** written sign-off from counsel on the items above, plus a named
owner for incident response and a published security contact.
