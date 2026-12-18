// Database-backed health probe for monitoring. Emits one JSON object and exits
// non-zero when a critical operational condition is present. Use it from a
// cron/monitor every minute; alert on the `critical` array.
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const now = Date.now()
const hour = 60 * 60 * 1000
const day = 24 * hour

async function main() {
  const [deadJobs, stuckReconciliation, rejectedWebhooks, unmatchedDeposits, expiredInvoices, backlog, sweep] = await Promise.all([
    db.jobRecord.count({ where: { status: 'DEAD' } }),
    db.reconciliationRecord.count({ where: { state: 'UNRECONCILED', lastCheckedAt: { lt: new Date(now - day) } } }),
    db.webhookInbox.count({ where: { status: 'REJECTED', receivedAt: { gt: new Date(now - hour) } } }),
    db.treasuryDeposit.count({ where: { status: 'UNMATCHED', createdAt: { gt: new Date(now - day) } } }),
    db.subscriptionInvoice.count({ where: { status: 'PENDING', expiresAt: { lt: new Date() } } }),
    db.jobRecord.count({ where: { status: 'QUEUED', runAt: { lt: new Date(now - 10 * 60_000) } } }),
    db.jobRecord.findUnique({ where: { dedupeKey: 'cron:billing-sweep' }, select: { status: true, updatedAt: true } }),
  ])

  const sweepAgeMs = sweep ? now - new Date(sweep.updatedAt).getTime() : Infinity
  const critical: string[] = []
  const warnings: string[] = []

  if (deadJobs > 0) critical.push(`dead_jobs=${deadJobs}`)
  if (stuckReconciliation > 0) critical.push(`reconciliation_unreconciled_over_24h=${stuckReconciliation}`)
  if (rejectedWebhooks > 10) critical.push(`webhook_rejections_last_hour=${rejectedWebhooks}`)
  if (unmatchedDeposits > 0) critical.push(`unmatched_deposits_24h=${unmatchedDeposits} (real USDC may be stranded)`)
  if (expiredInvoices > 0) warnings.push(`pending_but_expired_invoices=${expiredInvoices}`)
  if (backlog > 0) warnings.push(`queued_jobs_older_than_10m=${backlog}`)
  if (sweepAgeMs > 10 * 60_000) critical.push(`billing_sweep_stale_ms=${Math.round(sweepAgeMs)}`)

  console.log(JSON.stringify({
    ok: critical.length === 0,
    critical,
    warnings,
    metrics: { deadJobs, stuckReconciliation, rejectedWebhooks, unmatchedDeposits, expiredInvoices, backlog, sweepAgeMs: Number.isFinite(sweepAgeMs) ? sweepAgeMs : null },
    at: new Date().toISOString(),
  }, null, 2))
  if (critical.length > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, critical: ['probe_failed'], detail: String(err).slice(0, 300) }))
  process.exitCode = 1
}).finally(() => db.$disconnect())
