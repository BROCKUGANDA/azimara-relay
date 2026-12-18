// Paystack adapter invariants: configuration parsing, charge math, webhook
// signature verification and metadata normalization. Run with bun.
//
// These are the pure, deterministic parts of the gateway adapter. The
// settlement path itself is shared with the Solana collector
// (settleInvoicePayment) and is exercised by scripts/verify-billing.ts.

import { createHmac } from 'crypto'

let failures = 0
function assert(cond: boolean, message: string) {
  if (cond) {
    console.log(`ok - ${message}`)
  } else {
    failures++
    console.error(`FAIL - ${message}`)
  }
}

// Environment must be set before the module (and its cached env()) loads.
process.env.NODE_ENV = 'development'
process.env.PAYSTACK_SECRET_KEY = 'sk_test_verify_secret'
process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_verify_public'
process.env.PAYSTACK_CURRENCY = 'NGN'
process.env.PAYSTACK_USD_RATE = '1500'

const { paystackConfig, paystackAmountSubunits, verifyPaystackSignature, parsePaystackMetadata, PAYSTACK_BASE_URL } = await import('../src/lib/paystack')

const cfg = paystackConfig()
assert(cfg !== null, 'config resolves when PAYSTACK_SECRET_KEY is set')
assert(cfg?.currency === 'NGN', 'currency comes from PAYSTACK_CURRENCY')
assert(cfg?.usdRate === 1500, 'USD rate comes from PAYSTACK_USD_RATE')
assert(cfg?.publicKey === 'pk_test_verify_public', 'public key exposed for checkout')
assert(PAYSTACK_BASE_URL === 'https://api.paystack.co', 'base URL is the documented API host')

// Amounts are in the currency subunit (kobo for NGN): USD × rate × 100.
assert(paystackAmountSubunits('STARTER', 1) === 49 * 1500 * 100, 'STARTER 1 month = 49 USD in kobo')
assert(paystackAmountSubunits('GROWTH', 2) === 199 * 2 * 1500 * 100, 'GROWTH 2 months = 199×2 USD in kobo')
assert(paystackAmountSubunits('BUSINESS', 1) === 499 * 1500 * 100, 'BUSINESS 1 month = 499 USD in kobo')

// Signature: HMAC-SHA512(raw body, secret), hex, timing-safe.
const body = JSON.stringify({ event: 'charge.success', data: { id: 42, reference: 'relay_test', amount: 19900000 } })
const goodSig = createHmac('sha512', 'sk_test_verify_secret').update(body).digest('hex')
assert(verifyPaystackSignature(body, goodSig), 'valid signature accepted')
assert(!verifyPaystackSignature(body + ' ', goodSig), 'tampered body rejected')
assert(!verifyPaystackSignature(body, null), 'missing signature rejected')
assert(!verifyPaystackSignature(body, 'not-hex'), 'malformed signature rejected')
const wrongKey = createHmac('sha512', 'sk_wrong').update(body).digest('hex')
assert(!verifyPaystackSignature(body, wrongKey), 'signature from another key rejected')

// Metadata arrives as a JSON string or an object depending on channel.
assert(parsePaystackMetadata('{"invoiceId":"inv_1","orgId":"org_1"}').invoiceId === 'inv_1', 'string metadata parsed')
assert(parsePaystackMetadata({ invoiceId: 'inv_2' }).invoiceId === 'inv_2', 'object metadata passed through')
assert(Object.keys(parsePaystackMetadata('not json')).length === 0, 'invalid metadata degrades to empty object')
assert(Object.keys(parsePaystackMetadata(null)).length === 0, 'null metadata degrades to empty object')

console.log(failures === 0 ? '\nAll Paystack checks passed.' : `\n${failures} Paystack check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)
