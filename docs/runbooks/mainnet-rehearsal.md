# End-to-end rehearsal — AZIMARA RELAY

Perform this runbook in order. **Devnet first.** Do not move to mainnet until
every devnet check passes and the provider's current security documentation has
been reviewed. Use throwaway organizations and wallets; never use customer data.

## 0. Prerequisites

- [ ] `AUTH_SECRET`, `ENCRYPTION_KEY` set from a secret manager; dev fallbacks gone.
- [ ] Paid RPC configured; `GET /api/health` and `billingRpcHealth()` both healthy.
- [ ] SMTP/Resend verified: verification, reset and invitation emails actually arrive.
- [ ] PostgreSQL database migrated with `db/postgres/0001_init.sql`.
- [ ] Backup taken, stored off-site, and a restore drill completed.
- [ ] Execution-rail credentials and webhook registered; connectivity probe passes.
- [ ] Source wallet funded with transfer amount + `requiredSolUpFrontLamports` +
      broadcast gas + per-destination screening fee.
- [ ] Health probe (`scripts/health-probe.ts`) returns `ok: true`.
- [ ] `NEXT_PUBLIC_SITE_URL` set to the production origin.

## 1. Devnet payment path (`mh_test_` keys only)

1. Register a throwaway user and organization. Verify the email with the real token.
2. Register a devnet wallet by public key. Fetch the ownership challenge, sign it
   with the wallet, and submit it. Confirm `ownershipStatus = VERIFIED`.
3. Create a small USDC payment to a second keypair you control. Confirm
   `DUPLICATE_PAYMENT` fires when the identical request is replayed.
4. Approve it as an independent approver. Confirm the payload hash is bound and a
   changed destination would void approval (use a separate throwaway payment).
5. Request a quote, prepare the bundle, sign the user transaction, run keeper
   funding + route init + final broadcast confirmation. Confirm
   `POST /api/payments/{id}/sync` returns provider settlement.
6. Wait for the webhook and the reconciliation sweep. Confirm the payment reaches
   `COMPLETED` **with** a `SettlementRecord`, a `LedgerEntry`, a confirmed
   `TransactionSignature` and a `ReconciliationRecord` in state `MATCHED`.
   A payment stuck in `SETTLEMENT_VERIFICATION` is a blocker — see the
   chain-finality regression suite.
7. Force a deliberate failure: stop the webhook, then confirm the reconciliation
   sweep still completes the payment from provider + chain evidence.

## 2. Devnet billing path

1. Request a renewal invoice; note the exact `amountUi` with its micro-suffix.
2. Pay that exact amount from a wallet you control. Verify **both** paths:
   - paste the signature through `POST /api/billing/verify`;
   - let `BILLING_SWEEP` detect a second invoice's payment on-chain.
3. Confirm entitlements activate only after settlement, the invoice is
   `CONFIRMED`, the deposit is `MATCHED`, and replaying the signature returns
   `SIGNATURE_ALREADY_RECORDED` / an idempotent result.
4. Pay a wrong amount and confirm it is recorded as `UNMATCHED`, never credited,
   and surfaces a typed error.

## 3. Mainnet rehearsal (real funds, smallest practical amount)

Only after section 1 and 2 pass completely.

1. Switch keys to `mh_live_`, `SOLANA_NETWORK=mainnet-beta`, paid RPC.
2. Repeat section 1 with the smallest economically meaningful amount. Record the
   transaction signature and verify it on a block explorer.
3. Confirm `COMPLETED` requires both provider settlement **and** a `confirmed` or
   `finalized` on-chain signature (`getSignatureStatus`).
4. Repeat section 2 with one real USDC payment from an external wallet. Verify
   the exact micro-suffix amount is matched to exactly one invoice.
5. Confirm the treasury balance changes by exactly the invoiced amount and that
   `TreasuryDeposit` has one `MATCHED` row for the signature.
6. Check the audit log: `PAYMENT_SETTLED`, `PLAN_PURCHASED`, state transitions and
   actor types are present and attributable.

## Evidence to capture

- Organization IDs, wallet public keys, payment/invoice IDs, transaction signatures.
- `/api/health`, health-probe JSON, relevant `AuditLog` rows, reconciliation rows.
- Timestamps showing webhook and sweep behaviour, including the deliberate webhook outage.

## Abort criteria

Stop and roll back (pause schedules, revoke API keys, do not enable signup) if:

- any payment reaches `COMPLETED` without chain confirmation;
- two payments are created from one idempotency key;
- a signature credits more than one invoice or organization;
- an `UNMATCHED` deposit cannot be recovered by the grace-window re-match;
- funds move without an approval record or with a mismatched payload hash;
- a job dead-letters during the happy path.

After a successful rehearsal, record the results in the operations log and attach
them to the launch approval.
