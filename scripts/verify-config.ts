// Configuration readiness check. Prints booleans and categories only — never
// secret values. Safe to run in CI or share in a ticket.
import { env } from '../src/lib/env'
import { rpcHealthy } from '../src/lib/solana'

const e = env()
const missing: string[] = []
const optional: string[] = []

for (const k of ['AUTH_SECRET', 'ENCRYPTION_KEY', 'DATABASE_URL']) if (!process.env[k]) missing.push(k)
for (const k of ['HELIUS_API_KEY', 'SOLANA_RPC_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'RESEND_API_KEY', 'MULTIHOPPER_API_KEY', 'MULTIHOPPER_WEBHOOK_SECRET', 'REDIS_URL', 'NEXT_PUBLIC_SITE_URL']) if (!process.env[k]) optional.push(k)

const health = await rpcHealthy(e.SOLANA_NETWORK)

const result = {
  nodeEnv: e.NODE_ENV,
  network: e.SOLANA_NETWORK,
  rpc: { paid: e.rpcIsPaid, healthy: health.ok, slot: health.slot ?? null, error: health.error ?? null },
  treasuryConfigured: !!e.resolvedTreasuryAddress,
  billingMintConfigured: !!e.resolvedBillingMint,
  mail: { smtp: !!e.SMTP_HOST && !!e.SMTP_USER && !!e.SMTP_PASSWORD && !!e.SMTP_FROM, resend: !!e.RESEND_API_KEY },
  provider: {
    environment: e.MULTIHOPPER_ENVIRONMENT ?? null,
    apiKey: !!e.MULTIHOPPER_API_KEY,
    webhookSecret: !!e.MULTIHOPPER_WEBHOOK_SECRET,
    networkMatchesKey: e.MULTIHOPPER_ENVIRONMENT === (e.SOLANA_NETWORK === 'mainnet-beta' ? 'PRODUCTION' : 'DEVNET'),
  },
  sharedRateLimit: { redisConfigured: !!process.env.REDIS_URL },
  siteUrlConfigured: !!process.env.NEXT_PUBLIC_SITE_URL,
  missingRequired: missing,
  missingOptional: optional,
}

console.log(JSON.stringify(result, null, 2))
const blocking = missing.length > 0 || !health.ok || !e.rpcIsPaid || (!result.mail.smtp && !result.mail.resend)
process.exitCode = blocking ? 1 : 0
