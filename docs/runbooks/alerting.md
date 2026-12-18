# Alerting and backups — AZIMARA RELAY

## Health probe

`bun scripts/health-probe.ts` reads the database and prints one JSON object with
`ok`, `critical`, `warnings` and raw `metrics`. Exit code is 1 when `critical` is
non-empty. Run it every minute from cron/systemd/Kubernetes and route a non-zero
exit to your pager. The probe covers the conditions most likely to lose money
silently:

| Condition | Severity | Signal |
|---|---|---|
| Dead-letter jobs | critical | `deadJobs > 0` |
| Reconciliation stuck UNRECONCILED > 24 h | critical | `stuckReconciliation > 0` |
| Webhook rejections > 10 in the last hour | critical | `rejectedWebhooks` |
| Unmatched treasury deposits in 24 h | critical | `unmatchedDeposits > 0` (real USDC not credited) |
| Billing sweep not run in 10 min | critical | `billing_sweep_stale_ms` |
| Expired-but-still-PENDING invoices | warning | `expiredInvoices` |
| Queue backlog older than 10 min | warning | `backlog` |

Also alert on application error logs `unhandled_route_error`, `job_dead_letter`,
`webhook_rejected`, `redis_rate_limit_fallback` and `redis_unavailable_fallback_local`.
Every error log carries a request ID where applicable.

## Backups

```bash
# Daily, keep 30 days (requires pg_dump / pg_restore on PATH)
BACKUP_DIR=/var/backups/relay bun scripts/backup.sh
```

`backup.sh` writes a PostgreSQL custom-format dump, verifies it with
`pg_restore --list`, then prunes old dumps. Store `BACKUP_DIR` on a different
volume/host and replicate it off-site; a backup on the application host is not
a backup.

Restore into a **staging database first**, then into production only after the
data checks pass:

```bash
CONFIRM_RESTORE=yes DATABASE_URL=postgresql://…/relay_staging bun scripts/restore.sh /var/backups/relay-….dump
```

`restore.sh` refuses to run without the explicit confirmation variable and runs
row-count checks after `pg_restore`. Schedule a quarterly restore drill and keep
the result in the operations log — an untested backup is not a recovery plan.

## Escalation order

1. Stop new financial activity (pause schedules, disable the developer API key) if
   deposits are unmatched or reconciliation is stuck.
2. Snapshot the current database before any manual repair.
3. Follow `docs/runbooks/operations.md` for reconciliation and webhook replay.
4. Manual resolution requires a written note through `POST /api/reconciliation/actions`;
   never edit payment status directly.
