// Paystack checkout initialization for plan upgrades/renewals.
// Creates a gateway invoice, opens a Paystack transaction and returns the
// authorization URL. Nothing is provisioned here: entitlements are applied
// only after the charge is verified (webhook or /verify).

import { z } from 'zod'
import { ok, readJson, route, ApiError } from '@/lib/api'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { PLANS, entitlementsFor } from '@/lib/entitlements'
import { audit } from '@/lib/audit'
import { createPaystackInvoiceForPlan, serializeInvoice } from '@/lib/billing'
import { initializePaystackTransaction, paystackConfig } from '@/lib/paystack'
import { safeJsonParse } from '@/lib/safe-json'

const schema = z.object({
  plan: z.enum(['STARTER', 'GROWTH', 'BUSINESS', 'ENTERPRISE']),
  months: z.coerce.number().int().min(1).max(12).default(1),
  kind: z.enum(['UPGRADE', 'RENEWAL']).optional(),
})

export const POST = route(async ({ org, auth, request }) => {
  const body = await readJson(request, schema)
  const target = PLANS[body.plan]
  if (target.priceMonthlyUsd == null) {
    throw new ApiError('CUSTOM_QUOTE_REQUIRED', 'Enterprise is priced by contract — contact sales to switch.', 422)
  }
  const current = entitlementsFor(org.org.plan)
  const isUpgrade = target.priceMonthlyUsd > (current.priceMonthlyUsd ?? 0)
  const kind = body.kind ?? (isUpgrade ? 'UPGRADE' : 'RENEWAL')
  const cfg = paystackConfig()
  if (!cfg) throw new ApiError('PROVIDER_SETUP_REQUIRED', 'Paystack is not configured on this deployment.', 409)

  const invoice = await createPaystackInvoiceForPlan(org.org.id, body.plan, kind, body.months)
  const origin = env().APP_URL ?? new URL(request.url).origin
  const callbackUrl = `${origin}/?paystack_reference=${encodeURIComponent(invoice.providerReference ?? '')}#/app/billing`
  let checkout
  try {
    checkout = await initializePaystackTransaction({
      email: auth.user.email,
      amountSubunits: Number(invoice.amountBaseUnits),
      reference: invoice.providerReference ?? '',
      callbackUrl,
      // Monthly purchases can auto-renew when a Paystack plan code exists.
      planCode: body.months === 1 ? (cfg.planCodes[body.plan] ?? null) : null,
      metadata: { invoiceId: invoice.id, orgId: org.org.id, plan: body.plan, months: body.months, kind },
    })
  } catch (err) {
    // Never leave a dangling pending invoice when the gateway refuses.
    await db.subscriptionInvoice.updateMany({ where: { id: invoice.id, status: 'PENDING' }, data: { status: 'CANCELLED' } })
    throw err
  }
  const meta = safeJsonParse<Record<string, unknown>>(invoice.metaJson ?? '{}', {})
  const updated = await db.subscriptionInvoice.update({
    where: { id: invoice.id },
    data: { metaJson: JSON.stringify({ ...meta, checkoutUrl: checkout.authorization_url, accessCode: checkout.access_code }) },
  })
  await audit({ orgId: org.org.id, actorId: auth.user.id, action: 'GATEWAY_CHECKOUT_CREATED', resourceType: 'SubscriptionInvoice', resourceId: invoice.id, data: { provider: 'PAYSTACK', plan: body.plan, amountBaseUnits: invoice.amountBaseUnits, currency: invoice.currency } })
  return ok({ invoice: serializeInvoice(updated), authorizationUrl: checkout.authorization_url, reference: checkout.reference })
}, { permission: 'billing:manage' })
