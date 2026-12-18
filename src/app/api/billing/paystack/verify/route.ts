// Server-side verification of a Paystack checkout (callback path).
// The webhook is a hint; this reads the gateway's own record of the charge
// before settling the invoice. Idempotent: a confirmed invoice is returned
// unchanged.

import { z } from 'zod'
import { ok, readJson, route, ApiError } from '@/lib/api'
import { db } from '@/lib/db'
import { serializeInvoice, settleInvoicePayment } from '@/lib/billing'
import { verifyPaystackTransaction } from '@/lib/paystack'

const schema = z.object({ reference: z.string().min(3).max(120) })

export const POST = route(async ({ org, request }) => {
  const body = await readJson(request, schema)
  const invoice = await db.subscriptionInvoice.findFirst({ where: { providerReference: body.reference, orgId: org.org.id } })
  if (!invoice) throw new ApiError('INVOICE_NOT_FOUND', 'No Paystack invoice with that reference for this organization.', 404)
  if (invoice.status === 'CONFIRMED') return ok({ invoice: serializeInvoice(invoice), idempotent: true })

  const txn = await verifyPaystackTransaction(body.reference)
  if (txn.status !== 'success') {
    return ok({ invoice: serializeInvoice(invoice), pending: true, gatewayStatus: txn.status })
  }
  if (txn.currency !== invoice.currency) {
    throw new ApiError('CURRENCY_MISMATCH', `Gateway charged ${txn.currency}, invoice is ${invoice.currency}. Contact support.`, 409)
  }
  if (BigInt(txn.amount) < BigInt(invoice.amountBaseUnits)) {
    throw new ApiError('UNDERPAID', 'The gateway amount is less than the invoice amount. Contact support.', 409)
  }
  const settled = await settleInvoicePayment(invoice.id, {
    provider: 'PAYSTACK',
    reference: body.reference,
    amountBaseUnits: String(txn.amount),
    currency: txn.currency,
    decimals: 2,
    channel: `Paystack (${txn.channel ?? 'checkout'})`,
    paidAt: txn.paid_at ? new Date(txn.paid_at) : new Date(),
  })
  const final = settled ?? (await db.subscriptionInvoice.findUnique({ where: { id: invoice.id } }))
  return ok({ invoice: final ? serializeInvoice(final) : serializeInvoice(invoice), idempotent: !settled })
}, { permission: 'billing:manage' })
