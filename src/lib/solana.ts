// Solana service. Real address validation, real ownership verification via
// ed25519 message signatures, and real balance reads over JSON-RPC. The
// system never requests or stores seed phrases or private keys.

import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { env } from './env'

export const SOL_MINT = 'native:SOL'
export const SOL_DECIMALS = 9

const TEXT = new TextEncoder()

export function isValidSolanaAddress(address: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return false
  try {
    const decoded = bs58.decode(address)
    return decoded.length === 32
  } catch {
    return false
  }
}

export function verifyWalletOwnership(address: string, message: string, signatureBase58: string): boolean {
  try {
    return nacl.sign.detached.verify(TEXT.encode(message), bs58.decode(signatureBase58), bs58.decode(address))
  } catch {
    return false
  }
}

export function ownershipMessage(orgName: string, address: string, nonce: string): string {
  return [
    `AZIMARA RELAY — Wallet ownership verification`,
    `Organization: ${orgName}`,
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Signing this message proves you control this wallet. This is not a transaction and does not authorize any transfer.`,
  ].join('\n')
}

export async function rpc<T>(network: string, method: string, params: unknown[], timeoutMs = 15000): Promise<T> {
  const url = network === env().SOLANA_NETWORK ? env().resolvedRpcUrl : network === 'devnet' ? 'https://api.devnet.solana.com' : 'https://api.mainnet-beta.solana.com'
  // Public RPC endpoints throttle bursts (HTTP 429/503). A short bounded
  // backoff absorbs transient throttles; genuine outages still surface to the
  // caller so states stay honest instead of faking success.
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      })
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt))
        continue
      }
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`)
      const json = (await res.json()) as { result?: T; error?: { message: string } }
      if (json.error) throw new Error(`RPC error: ${json.error.message}`)
      return json.result as T
    } finally {
      clearTimeout(timer)
    }
  }
}

export async function getSolBalance(network: string, address: string): Promise<{ lamports: string; blockhashSlot: number }> {
  const result = await rpc<{ context: { slot: number }; value: number }>(network, 'getBalance', [address])
  if (result?.value == null || result?.context?.slot == null) throw new Error('RPC returned a malformed balance response')
  // Never silently round a lamport balance: numbers above MAX_SAFE_INTEGER
  // lose integer precision when stringified. Surface the limitation instead.
  if (!Number.isSafeInteger(result.value)) throw new Error('Balance exceeds safe integer precision — use a byte-encoded account read for this wallet')
  return { lamports: result.value.toString(), blockhashSlot: result.context.slot }
}

export type TokenAccount = { mint: string; amount: string; decimals: number | null }

export async function getSplBalances(network: string, address: string): Promise<TokenAccount[]> {
  const result = await rpc<{
    value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } } }[]
  }>(network, 'getTokenAccountsByOwner', [address, { encoding: 'jsonParsed' }])
  const accounts: TokenAccount[] = []
  for (const v of result?.value ?? []) {
    const info = v?.account?.data?.parsed?.info
    if (!info || info.tokenAmount.amount === '0') continue
    accounts.push({ mint: info.mint, amount: info.tokenAmount.amount, decimals: info.tokenAmount.decimals ?? null })
  }
  return accounts
}

export async function rpcHealthy(network: string): Promise<{ ok: boolean; slot?: number; error?: string }> {
  // `getHealth` returns the literal string "ok" (no slot); `getSlot` returns a
  // bare number. Normalize both so a healthy node is never reported unhealthy.
  try {
    const r = await rpc<unknown>(network, 'getHealth', [])
    if (r === 'ok') {
      try {
        const slot = await rpc<unknown>(network, 'getSlot', [])
        return { ok: true, slot: typeof slot === 'number' ? slot : undefined }
      } catch {
        return { ok: true }
      }
    }
    // Some nodes wrap getHealth in a context object — accept that shape too.
    const maybeSlot = (r as { context?: { slot?: number } })?.context?.slot
    return { ok: true, slot: typeof maybeSlot === 'number' ? maybeSlot : undefined }
  } catch {
    try {
      const r = await rpc<unknown>(network, 'getSlot', [])
      if (typeof r === 'number') return { ok: true, slot: r }
      const slot = (r as { context?: { slot?: number } })?.context?.slot
      return { ok: true, slot: typeof slot === 'number' ? slot : undefined }
    } catch (err2) {
      return { ok: false, error: String(err2) }
    }
  }
}

export async function getSignatureStatus(
  network: string,
  signature: string,
  rpcFn: typeof rpc = rpc,
): Promise<{ confirmed: boolean; status: string | null; slot?: number; err?: unknown } | null> {
  try {
    // getSignatureStatuses returns `confirmationStatus` ("processed" |
    // "confirmed" | "finalized") as a string and `status` as an object
    // ({ Ok: null } | { Err: ... }). Only `confirmationStatus` can tell us
    // whether a transaction has enough confirmations; comparing `status` to
    // a string is always false and would strand every settled payment in
    // SETTLEMENT_VERIFICATION forever. `rpcFn` is injectable for regression
    // tests that use the real JSON-RPC response shape without network access.
    const result = await rpcFn<{ value: ({ confirmationStatus?: string; status?: unknown; slot: number; err: unknown } | null)[] }>(network, 'getSignatureStatuses', [[signature], { searchTransactionHistory: true }])
    const v = result.value?.[0]
    if (!v) return null
    const status = v.confirmationStatus ?? null
    return {
      confirmed: !v.err && (status === 'confirmed' || status === 'finalized'),
      status,
      slot: v.slot,
      err: v.err ?? undefined,
    }
  } catch {
    return null
  }
}

export function explorerTxUrl(signature: string, network: string): string {
  return network === 'devnet' ? `https://explorer.solana.com/tx/${signature}?cluster=devnet` : `https://explorer.solana.com/tx/${signature}`
}

export function explorerAddressUrl(address: string, network: string): string {
  return network === 'devnet' ? `https://explorer.solana.com/address/${address}?cluster=devnet` : `https://explorer.solana.com/address/${address}`
}
