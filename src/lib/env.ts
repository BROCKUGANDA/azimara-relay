import { z } from 'zod'

// Environment validation — fail fast for missing production credentials.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_URL: z.string().url().optional(),
  AUTH_SECRET: z.string().min(16).optional(),
  ENCRYPTION_KEY: z.string().min(16).optional(),
  SOLANA_NETWORK: z.enum(['devnet', 'mainnet-beta']).default('mainnet-beta'),
  SOLANA_RPC_URL: z.string().url().optional(),
  // Helius paid RPC — required before real volume: the public mainnet RPC
  // rate-limits aggressively and will drop production traffic.
  HELIUS_API_KEY: z.string().min(8).optional(),
  // SMTP transactional email (verification, password reset, invitations).
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_SECURE: z.coerce.boolean().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().email().optional(),
  SMTP_FROM_NAME: z.string().optional(),
  // Optional shared store for rate limiting across multiple instances.
  // Without it the limiter is per-process (documented in the runbook).
  REDIS_URL: z.string().optional(),
  // Resend HTTP API (preferred in environments where outbound SMTP is blocked).
  RESEND_API_KEY: z.string().optional(),
  // Where website contact submissions are delivered (best-effort email; the
  // record is always persisted to the database first).
  CONTACT_INBOX: z.string().email().optional(),
  TREASURY_ADDRESS: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Treasury address must be a base58 Solana public key').optional(),
  BILLING_MINT: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).optional(),
  BILLING_MINT_DECIMALS: z.coerce.number().int().min(0).max(11).default(6),
  BILLING_INVOICE_VALIDITY_HOURS: z.coerce.number().int().min(1).max(168).default(72),
  MULTIHOPPER_ENVIRONMENT: z.enum(['DEVNET', 'PRODUCTION']).optional(),
  MULTIHOPPER_API_KEY: z.string().optional(),
  MULTIHOPPER_WEBHOOK_SECRET: z.string().optional(),
  AI_PROVIDER: z.string().default('ZAI'),
  ZAI_API_KEY: z.string().optional(),
  ZAI_BASE_URL: z.string().url().optional(),
  ZAI_MODEL: z.string().default('glm-4.5'),
  GOOGLE_API_KEY: z.string().optional(),
  GOOGLE_MODEL: z.string().default('gemini-flash-lite-latest'),
  // Paystack payment gateway (card, bank, USSD, transfer).
  PAYSTACK_SECRET_KEY: z.string().optional(),
  PAYSTACK_PUBLIC_KEY: z.string().optional(),
  PAYSTACK_CURRENCY: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().default('NGN')),
  // Explicit USD→local rate used to price plans on the gateway. Never guessed.
  PAYSTACK_USD_RATE: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().positive().optional()),
  PAYSTACK_PLAN_STARTER: z.string().optional(),
  PAYSTACK_PLAN_GROWTH: z.string().optional(),
  PAYSTACK_PLAN_BUSINESS: z.string().optional(),
})

type Env = z.infer<typeof schema> & {
  resolvedRpcUrl: string
  rpcIsPaid: boolean
  authSecret: string
  encryptionKey: string
  resolvedTreasuryAddress: string
  resolvedBillingMint: string
}

// This deployment's configured collection treasury (a Solana PUBLIC key —
// safe to embed; funds land in the owner's wallet). Override per environment
// with TREASURY_ADDRESS. The platform never touches private keys.
export const DEFAULT_TREASURY_ADDRESS = 'FzTU9xbifKJUKfigi7LvAsmm3vCtxSLcw9SuPrAoY6Uq'
// Native USDC on Solana mainnet-beta (Circle issuer mint).
export const DEFAULT_BILLING_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

let cached: Env | null = null

export function env(): Env {
  if (cached) return cached
  const parsed = schema.safeParse(process.env)
  if (!parsed.success) {
    throw new Error(`Environment validation failed: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  const e = parsed.data
  const isProd = e.NODE_ENV === 'production'
  if (isProd && (!e.AUTH_SECRET || !e.ENCRYPTION_KEY)) {
    throw new Error('AUTH_SECRET and ENCRYPTION_KEY are mandatory in production')
  }
  // RPC resolution order: explicit URL > Helius key (paid, recommended) >
  // network default (public — rate-limited; acceptable for testing only).
  let resolvedRpcUrl: string
  let rpcIsPaid: boolean
  if (e.SOLANA_RPC_URL) {
    resolvedRpcUrl = e.SOLANA_RPC_URL
    rpcIsPaid = !/api\.(mainnet-beta|devnet)\.solana\.com/.test(e.SOLANA_RPC_URL)
  } else if (e.HELIUS_API_KEY) {
    resolvedRpcUrl =
      e.SOLANA_NETWORK === 'mainnet-beta'
        ? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(e.HELIUS_API_KEY)}`
        : `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(e.HELIUS_API_KEY)}`
    rpcIsPaid = true
  } else {
    resolvedRpcUrl = e.SOLANA_NETWORK === 'mainnet-beta' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com'
    rpcIsPaid = false
    if (e.SOLANA_NETWORK === 'mainnet-beta') {
      console.warn(JSON.stringify({ level: 'warn', msg: 'HELIUS_API_KEY not set — falling back to the public mainnet RPC. This is rate-limited and MUST NOT be used with real volume.' }))
    }
  }
  // Dev fallbacks are derived per boot and logged once; production fails fast above.
  const authSecret = e.AUTH_SECRET ?? `dev-only-auth-secret-${Date.now()}-rotate-me`
  const encryptionKey = e.ENCRYPTION_KEY ?? `dev-only-encryption-key-${Date.now()}-rotate-me`
  const resolvedTreasuryAddress = e.TREASURY_ADDRESS ?? DEFAULT_TREASURY_ADDRESS
  if (!e.TREASURY_ADDRESS) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'TREASURY_ADDRESS not set — using the deployment default treasury for subscription collection.' }))
  }
  cached = { ...e, resolvedRpcUrl, rpcIsPaid, authSecret, encryptionKey, resolvedTreasuryAddress, resolvedBillingMint: e.BILLING_MINT ?? DEFAULT_BILLING_MINT }
  if (!e.AUTH_SECRET || !e.ENCRYPTION_KEY) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'AUTH_SECRET/ENCRYPTION_KEY not configured — derived dev-only fallbacks in use. Do not run production without them.' }))
  }
  return cached
}

export function isProd(): boolean {
  return env().NODE_ENV === 'production'
}
