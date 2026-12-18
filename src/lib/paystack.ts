// Paystack payment gateway adapter (card, bank, USSD, transfer).
//
// Amounts are integers in the currency subunit (NGN kobo, GHS pesewas,
// ZAR/KES/USD cents). USD plan prices are converted with an EXPLICIT
// operator-configured rate (PAYSTACK_USD_RATE) — FX is never guessed.
// Without PAYSTACK_SECRET_KEY every call raises PROVIDER_SETUP_REQUIRED:
// no mock payment ever enters an execution path.

import { createHmac, timingSafeEqual } from 'crypto'
import { env } from './env'
import { PLANS, type PlanId } from './entitlements'

export const PAYSTACK_BASE_URL = 'https://api.paystack.co'

export type PaystackConfig = {
  secretKey: string
  publicKey: string | null
  currency: string
  usdRate: number | null
  planCodes: Partial<Record<PlanId, string>>
}

export function paystackConfig(): PaystackConfig | null {
  const e = env()
  if (!e.PAYSTACK_SECRET_KEY) return null
  const planCodes: Partial<Record<PlanId, string>> = {}
  if (e.PAYSTACK_PLAN_STARTER) planCodes.STARTER = e.PAYSTACK_PLAN_STARTER
  if (e.PAYSTACK_PLAN_GROWTH) planCodes.GROWTH = e.PAYSTACK_PLAN_GROWTH
  if (e.PAYSTACK_PLAN_BUSINESS) planCodes.BUSINESS = e.PAYSTACK_PLAN_BUSINESS
  return {
    secretKey: e.PAYSTACK_SECRET_KEY,
    publicKey: e.PAYSTACK_PUBLIC_KEY ?? null,
    currency: e.PAYSTACK_CURRENCY,
    usdRate: e.PAYSTACK_USD_RATE ?? null,
    planCodes,
  }
}

export function paystackAvailable(): boolean {
  return paystackConfig() !== null
}

export class PaystackError extends Error {
  code = 'PAYSTACK_ERROR'
  status = 502
  constructor(
    message: string,
    public providerMessage?: string,
  ) {
    super(message)
  }
}

function setupRequired(message: string) {
  return Object.assign(new Error(message), { code: 'PROVIDER_SETUP_REQUIRED', status: 409 })
}

/// Charge for a plan in the gateway's subunit currency. Requires an explicit
/// USD→local rate: FX is never guessed.
export function paystackAmountSubunits(plan: PlanId, months = 1): number {
  const cfg = paystackConfig()
  if (!cfg) throw setupRequired('Paystack is not configured (PAYSTACK_SECRET_KEY missing).')
  const price = PLANS[plan]?.priceMonthlyUsd
  if (price == null) throw Object.assign(new Error('Enterprise is priced by contract.'), { code: 'CUSTOM_QUOTE_REQUIRED', status: 422 })
  if (cfg.usdRate == null) throw setupRequired(`PAYSTACK_USD_RATE is required to price plans in ${cfg.currency}.`)
  return Math.round(price * months * cfg.usdRate * 100)
}

type PaystackEnvelope<T> = { status: boolean; message: string; data: T }

export async function paystackRequest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const cfg = paystackConfig()
  if (!cfg) throw setupRequired('Paystack is not configured (PAYSTACK_SECRET_KEY missing).')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${cfg.secretKey}`, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    })
    const text = await res.text()
    let parsed: PaystackEnvelope<T> | null = null
    try {
      parsed = JSON.parse(text) as PaystackEnvelope<T>
    } catch {
      // Non-JSON gateway error: fall through to the HTTP status message.
    }
    if (!res.ok || !parsed?.status) {
      throw new PaystackError(parsed?.message ? `Paystack: ${parsed.message}` : `Paystack request failed (HTTP ${res.status}).`, parsed?.message)
    }
    return parsed.data
  } catch (err) {
    if (err instanceof PaystackError) throw err
    throw new PaystackError(`Paystack request failed: ${String(err)}`)
  } finally {
    clearTimeout(timer)
  }
}

export type PaystackCheckout = { authorization_url: string; access_code: string; reference: string }

export async function initializePaystackTransaction(input: {
  email: string
  amountSubunits: number
  reference: string
  callbackUrl?: string
  planCode?: string | null
  metadata?: Record<string, unknown>
}): Promise<PaystackCheckout> {
  const cfg = paystackConfig()
  if (!cfg) throw setupRequired('Paystack is not configured (PAYSTACK_SECRET_KEY missing).')
  if (!Number.isInteger(input.amountSubunits) || input.amountSubunits <= 0) {
    throw Object.assign(new Error('Invalid Paystack amount.'), { code: 'VALIDATION_FAILED', status: 422 })
  }
  return paystackRequest<PaystackCheckout>('/transaction/initialize', {
    method: 'POST',
    body: {
      email: input.email,
      amount: input.amountSubunits,
      currency: cfg.currency,
      reference: input.reference,
      ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
      ...(input.planCode ? { plan: input.planCode } : {}),
      ...(input.metadata ? { metadata: JSON.stringify(input.metadata) } : {}),
    },
  })
}

export type PaystackTransaction = {
  id: number
  status: string
  reference: string
  amount: number
  currency: string
  paid_at: string | null
  channel: string | null
  metadata?: unknown
  customer?: { email?: string }
  plan?: string | { plan_code?: string } | null
}

/// Server-side verification of a checkout (the webhook is a hint; this reads
/// the gateway's own record of the charge).
export async function verifyPaystackTransaction(reference: string): Promise<PaystackTransaction> {
  return paystackRequest<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`)
}

/// Webhook authenticity: x-paystack-signature is HMAC-SHA512 of the raw body
/// keyed with the secret key (timing-safe comparison).
export function verifyPaystackSignature(rawBody: string, signature: string | null): boolean {
  const cfg = paystackConfig()
  if (!cfg || !signature || !/^[0-9a-f]{128}$/i.test(signature)) return false
  const expected = createHmac('sha512', cfg.secretKey).update(rawBody).digest()
  const given = Buffer.from(signature, 'hex')
  if (given.length !== expected.length) return false
  return timingSafeEqual(expected, given)
}

/// Paystack metadata comes back as a JSON string or an object depending on the
/// channel; normalize it.
export function parsePaystackMetadata(metadata: unknown): Record<string, unknown> {
  if (!metadata) return {}
  if (typeof metadata === 'object') return metadata as Record<string, unknown>
  if (typeof metadata === 'string') {
    try {
      const parsed = JSON.parse(metadata)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  return {}
}
