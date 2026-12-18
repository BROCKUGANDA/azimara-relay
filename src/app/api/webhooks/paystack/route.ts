// Public Paystack webhook receiver.
// - Verifies x-paystack-signature = HMAC-SHA512(raw body, secret key) with
//   timing-safe comparison BEFORE acting on anything.
// - Persists every delivery into PaymentGatewayEvent ([provider, eventId]
//   unique) so replays and retries are idempotent.
// - Settles invoices only after checking currency and amount against the
//   stored invoice; unmatched charges are recorded, never silently granted.

import { createHash } from 'crypto'
import { db } from '@/lib/db'
import { rateLimit, clientIp } from '@/lib/rate-limit'
import { notify } from '@/lib/audit'
import { settleInvoicePayment } from '@/lib/billing'
import { parsePaystackMetadata, verifyPaystackSignature } from '@/lib/paystack'
import { formatBaseUnits } from '@/lib/money'

type PaystackEvent = { event?: string; data?: Record<string, unknown> }

type Outcome = { status: 'PROCESSED' | 'IGNORED' | 'FAILED'; error?: string }

async function handleChargeSuccess(data: Record<string, unknown>): Promise<Outcome> {
  const reference = String(data.reference ?? '')
  const amount = Number(data.amount ?? 0)
  const currency = String(data.currency ?? '')
  const metadata = parsePaystackMetadata(data.metadata)
  const orgId = typeof metadata.orgId === 'string' ? metadata.orgId : null
  const invoice =
    (reference ? await db.subscriptionInvoice.findFirst({ where: { providerReference: reference } }) : null) ??
    (typeof metadata.invoiceId === 'string' ? await db.subscriptionInvoice.findUnique({ where: { id: metadata.invoiceId } }) : null)

  if (!invoice) {
    // Recurring plan charge or a charge created outside this platform: record
    // it honestly for reconciliation; never grant entitlements without an invoice.
    if (orgId) {
      await db.billingEvent.create({ data: { orgId, type: 'GATEWAY_CHARGE_UNMATCHED', dataJson: JSON.stringify({ provider: 'PAYSTACK', reference, amount, currency }) } })
      await notify(orgId, { type: 'GATEWAY_CHARGE_UNMATCHED', title: 'Unmatched Paystack charge', body: `A ${formatBaseUnits(String(amount), 2)} ${currency} charge (${reference}) could not be matched to an invoice. Contact support with this reference.`, link: '#/app/billing' })
    }
    return { status: 'IGNORED', error: 'NO_INVOICE_MATCH' }
  }
  if (invoice.status === 'CONFIRMED') {
    return { status: 'IGNORED', error: invoice.providerReference === reference ? 'DUPLICATE_DELIVERY' : 'RECURRING_CHARGE_NOT_PROVISIONED' }
  }
  if (currency !== invoice.currency) return { status: 'FAILED', error: `CURRENCY_MISMATCH:${currency}!=${invoice.currency}` }
  if (!Number.isFinite(amount) || BigInt(Math.trunc(amount)) < BigInt(invoice.amountBaseUnits)) {
    return { status: 'FAILED', error: 'UNDERPAID' }
  }
  const settled = await settleInvoicePayment(invoice.id, {
    provider: 'PAYSTACK',
    reference,
    amountBaseUnits: String(Math.trunc(amount)),
    currency,
    decimals: 2,
    channel: `Paystack (${String(data.channel ?? 'webhook')})`,
    paidAt: data.paid_at ? new Date(String(data.paid_at)) : new Date(),
  })
  if (!settled) {
    // Lost a race with /verify (or the invoice died meanwhile): idempotent.
    const current = await db.subscriptionInvoice.findUnique({ where: { id: invoice.id } })
    return { status: 'IGNORED', error: current?.status === 'CONFIRMED' ? 'ALREADY_SETTLED' : 'NOT_CLAIMABLE' }
  }
  return { status: 'PROCESSED' }
}

async function handleEvent(eventType: string, data: Record<string, unknown>): Promise<Outcome> {
  const metadata = parsePaystackMetadata(data.metadata)
  const orgId = typeof metadata.orgId === 'string' ? metadata.orgId : null
  switch (eventType) {
    case 'charge.success':
      return handleChargeSuccess(data)
    case 'invoice.payment_failed':
      if (orgId) {
        await db.billingEvent.create({ data: { orgId, type: 'GATEWAY_PAYMENT_FAILED', dataJson: JSON.stringify({ provider: 'PAYSTACK', reference: data.reference ?? null }) } })
        await notify(orgId, { type: 'PAYMENT_FAILED', title: 'Subscription payment failed', body: 'Paystack could not charge your payment method. Update it in Billing to avoid losing access.', link: '#/app/billing' })
        return { status: 'PROCESSED' }
      }
      return { status: 'IGNORED', error: 'NO_ORG_CONTEXT' }
    case 'subscription.create':
    case 'subscription.not_renew':
    case 'subscription.disable':
      if (orgId) {
        await db.billingEvent.create({ data: { orgId, type: `GATEWAY_${eventType.toUpperCase().replace(/\./g, '_')}`, dataJson: JSON.stringify({ provider: 'PAYSTACK', code: data.subscription_code ?? null, status: data.status ?? null }) } })
        return { status: 'PROCESSED' }
      }
      return { status: 'IGNORED', error: 'NO_ORG_CONTEXT' }
    default:
      return { status: 'IGNORED', error: 'UNHANDLED_EVENT_TYPE' }
  }
}

export async function POST(request: Request) {
  const rl = await rateLimit(`${clientIp(request)}:paystack-webhook`, 60, 60_000)
  if (!rl.allowed) {
    return Response.json({ error: { code: 'RATE_LIMITED', message: 'Too many webhook attempts' } }, { status: 429 })
  }
  const raw = await request.text()
  const signature = request.headers.get('x-paystack-signature')
  let parsed: PaystackEvent
  try {
    parsed = JSON.parse(raw) as PaystackEvent
  } catch {
    return Response.json({ error: { code: 'INVALID_JSON', message: 'Body must be JSON' } }, { status: 400 })
  }
  const eventType = String(parsed.event ?? 'unknown')
  const data = (parsed.data ?? {}) as Record<string, unknown>
  const eventId = `${eventType}:${String(data.id ?? createHash('sha256').update(raw).digest('hex'))}`

  const valid = verifyPaystackSignature(raw, signature)
  if (!valid) {
    await db.paymentGatewayEvent
      .create({ data: { provider: 'PAYSTACK', eventId, eventType, payloadJson: raw.slice(0, 100_000), status: 'FAILED', error: 'INVALID_SIGNATURE' } })
      .catch(() => undefined) // duplicate → nothing new to record
    return Response.json({ error: { code: 'INVALID_SIGNATURE', message: 'Webhook signature verification failed.' } }, { status: 401 })
  }

  const existing = await db.paymentGatewayEvent.findUnique({ where: { provider_eventId: { provider: 'PAYSTACK', eventId } } })
  if (existing && (existing.status === 'PROCESSED' || existing.status === 'IGNORED')) {
    return Response.json({ received: true, deduplicated: true })
  }
  let record = existing
  if (!record) {
    try {
      record = await db.paymentGatewayEvent.create({
        data: { provider: 'PAYSTACK', eventId, eventType, payloadJson: raw.slice(0, 100_000), status: 'RECEIVED' },
      })
    } catch {
      // Concurrent duplicate delivery won the insert: let the first one process it.
      return Response.json({ received: true, deduplicated: true })
    }
  }
  try {
    const outcome = await handleEvent(eventType, data)
    await db.paymentGatewayEvent.update({
      where: { id: record.id },
      data: { status: outcome.status, error: outcome.error ?? null, processedAt: new Date() },
    })
    return Response.json({ received: true })
  } catch (err) {
    // Transient failure → 500 so Paystack retries; the row stays retryable.
    await db.paymentGatewayEvent.update({ where: { id: record.id }, data: { status: 'FAILED', error: String(err).slice(0, 400) } }).catch(() => undefined)
    return Response.json({ error: { code: 'PROCESSING_FAILED', message: 'Webhook processing failed; retry expected.' } }, { status: 500 })
  }
}
